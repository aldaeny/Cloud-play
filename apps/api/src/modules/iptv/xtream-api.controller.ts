/**
 * Xtream-compatible IPTV server endpoints.
 *
 * Serves the consumer-facing protocol surface an IPTV client points at:
 *   - GET /player_api.php   (auth + catalog: categories, streams, series, EPG)
 *   - GET /get.php          (stream issuance → signed token → secure proxy)
 *   - GET /xmltv.php        (XMLTV EPG feed)
 *   - GET /iptv/stream/:token.m3u8|ts|mp4   (secure manifest/byte proxy)
 *   - GET /iptv/segment/:token/:enc         (secure segment proxy)
 *
 * These routes are excluded from the `api` global prefix in main.ts so they sit
 * at the server root like a real Xtream panel. Authentication is via the
 * `XtreamAccountGuard` (username/password query params → IPTVAccount), NOT the
 * platform Jwt/Supabase guards — IPTV clients cannot present those.
 */
import { Controller, Get, Query, Req, Res, Param, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { XtreamApiService } from './xtream-api.service';
import { IptvStreamProxyService } from './iptv-stream-proxy.service';
import { XtreamAccountGuard } from './xtream-account.guard';

@Controller()
export class XtreamApiController {
  constructor(
    private readonly api: XtreamApiService,
    private readonly proxy: IptvStreamProxyService,
  ) {}

  @Get('player_api.php')
  @UseGuards(XtreamAccountGuard)
  async playerApi(@Query() query: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const { status, body } = await this.api.handlePlayerApi(req.iptvAccount!, query, req);
    res.status(status).json(body);
  }

  @Get('get.php')
  @UseGuards(XtreamAccountGuard)
  async get(@Query() query: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const result = await this.api.handleGet(req.iptvAccount!, query);
    if (result.location) {
      res.status(result.status).redirect(result.location);
    } else {
      res.status(result.status).json(result.body);
    }
  }

  @Get('xmltv.php')
  @UseGuards(XtreamAccountGuard)
  async xmltv(@Req() req: Request, @Res() res: Response) {
    const { status, body, contentType } = await this.api.handleXmltv(req.iptvAccount!);
    res.status(status).setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(body);
  }

  /** Secure stream proxy: /iptv/stream/:token.(m3u8|ts|mp4)
   * The token is `<base64url-body>.<base64url-signature>` — it contains ONE dot.
   * Appending the extension (`.m3u8`) adds a second dot, so we split on the LAST
   * dot only, not `split('.')` which would truncate the signature. */
  @Get('iptv/stream/:token')
  async stream(@Param('token') tokenWithExt: string, @Req() req: Request, @Res() res: Response) {
    const lastDot = tokenWithExt.lastIndexOf('.');
    const token = lastDot > 0 ? tokenWithExt.slice(0, lastDot) : tokenWithExt;
    const ext = lastDot > 0 ? tokenWithExt.slice(lastDot + 1) : 'm3u8';
    await this.proxy.serveStream(token, ext, req, res);
  }

  /** Secure segment proxy: /iptv/segment/:token/:enc */
  @Get('iptv/segment/:token/:enc')
  async segment(@Param('token') token: string, @Param('enc') enc: string, @Req() req: Request, @Res() res: Response) {
    await this.proxy.serveSegment(token, decodeURIComponent(enc), req, res);
  }
}
