import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { PrismaService } from './prisma.service';
import cookieParser from 'cookie-parser';
import { json, urlencoded } from 'express';
import type { Request, Response, NextFunction } from 'express';
import * as dotenv from 'dotenv';
import * as path from 'path';

import {PostgresRateLimiter,sharedRateLimiter} from './common/shared-rate-limiter';
import { rateLimiter } from './common/rate-limiter';
import { validateProductionConfig } from './common/production-config';
import { RequestMethod } from '@nestjs/common';
import helmet from 'helmet';

// Load .env file explicitly for production builds (from apps/api/.env)
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

async function bootstrap() {
  validateProductionConfig(process.env);
  const app = await NestFactory.create(AppModule);

  // HTTP security headers (Helmet). Applied before all other middleware so
  // every response — including the IPTV consumer endpoints that sit at the
  // server root — gets X-Content-Type-Options, HSTS (production), and other
  // hardened defaults. The Next.js web app already sets a comprehensive CSP
  // via its own headers(); Helmet's CSP is disabled here to avoid conflicts.
  // CORP is set to cross-origin because the API serves HLS manifests and
  // segments directly to the browser (the Next.js web app runs on a different
  // port). CORS remains the primary access control — only configured origins
  // can read responses. The stream proxy also sets this header explicitly.
  app.use(helmet({
    contentSecurityPolicy: false, // CSP is owned by the Next.js app
    crossOriginEmbedderPolicy: false, // media streaming requires cross-origin
    crossOriginResourcePolicy: { policy: 'cross-origin' }, // HLS streaming requires cross-origin resource access
  }));

  // Global API prefix. Xtream/IPTV consumer endpoints (player_api.php, get.php,
  // xmltv.php, /iptv/stream, /iptv/segment) sit at the server root so IPTV
  // clients can point at them like a real Xtream panel. Playback routes are
  // also excluded — the VOD delivery service generates signed URLs at
  // /playback/sessions/... (no /api/ prefix) and the web VOD bridge calls
  // these paths directly for internal API-to-API proxying.
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'player_api.php', method: RequestMethod.ALL },
      { path: 'get.php', method: RequestMethod.ALL },
      { path: 'xmltv.php', method: RequestMethod.ALL },
      { path: 'iptv/stream/(.*)', method: RequestMethod.ALL },
      { path: 'iptv/segment/(.*)', method: RequestMethod.ALL },
      { path: 'playback/(.*)', method: RequestMethod.ALL },
    ],
  });

  const prisma = app.get(PrismaService);

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // Cookie parser
  app.use(cookieParser());
  // Raw body parser for local file uploads (binary data, not JSON).
  // Only applies to the local-upload path; other routes use JSON.
  const expressLib = await import('express');
  const rawUpload = expressLib.default.raw({ type: '*/*', limit: '500mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path?.startsWith('/api/media/local-upload/')) {
      return rawUpload(req, res, (err?: unknown) => { if (err) return next(err); next(); });
    }
    next();
  });
  // Preserve the raw request body for webhook signature verification.
  // Without this, JSON.parse → JSON.stringify round-trips can alter the byte
  // stream (key ordering, whitespace) and break HMAC signature checks.
  app.use(json({ limit: '10mb', verify: (req, buf) => {
    // Attach the raw buffer so webhook routes can access the exact bytes
    // the provider signed. Only stored once; not used by non-webhook routes.
    if (Buffer.isBuffer(buf) && !(req as Request & { rawBody?: Buffer }).rawBody) (req as Request & { rawBody?: Buffer }).rawBody = buf;
  } }));
  app.use(urlencoded({ extended: true, limit: '10mb' }));

  // Rate limiting (applied to all routes)
  if(process.env.RATE_LIMIT_STORE&& !['local','postgres'].includes(process.env.RATE_LIMIT_STORE))throw new Error('RATE_LIMIT_STORE_INVALID');
  app.use(process.env.RATE_LIMIT_STORE==='postgres'?sharedRateLimiter(new PostgresRateLimiter(prisma)):rateLimiter);

  // CORS configuration
  app.enableCors({
    origin: process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',')
      : ['http://localhost:3001', 'http://localhost:3002', 'http://localhost:3003'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  });

  // Shutdown hooks
  await prisma.enableShutdownHooks(app);

  // Health check endpoint (via Express instance)
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.get('/health', async (req: Request, res: Response) => {
    try {
      await prisma.checkConnection();
      res.status(200).json({
        status: 'healthy',
        database: 'connected',
        timestamp: new Date().toISOString(),
        uptime: Math.floor(process.uptime()),
      });
    } catch (err) {
      res.status(503).json({
        status: 'unhealthy',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  const port = Number(process.env.PORT || process.env.API_PORT || 3000);
  await app.listen(port, '0.0.0.0');

  const logger = new Logger('Bootstrap');
  logger.log(`Aether API is running on port ${port}`);
  logger.log(`CORS origins: ${process.env.CORS_ORIGINS || 'localhost:3001,3002,3003'}`);
  logger.log('Rate limiting: 100 requests/min; 10 auth requests/min; store='+ (process.env.RATE_LIMIT_STORE==='postgres'?'shared PostgreSQL':'local per-instance (not distributed)'));


}

bootstrap();
