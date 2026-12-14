/**
 * IPTV account & connection management.
 *
 * An IPTVAccount is the end-user credential set an IPTV client presents to
 * player_api.php / get.php / xmltv.php (Xtream-style username + password).
 * It is distinct from AppUser (the platform identity). Passwords are hashed
 * with argon2id; concurrent connections are enforced via IPTVConnection rows.
 *
 * Tenant resolution: Xtream clients send only username/password. We look up the
 * account by username (findFirst) and then scope every downstream query to the
 * account's tenantId. In multi-tenant deployments the operator must keep IPTV
 * usernames globally unique (or set DEFAULT_TENANT_ID to pin a single tenant).
 */
import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import type { Request } from 'express';
import { PrismaService } from '../../prisma.service';
import { randomUUID } from 'crypto';

const CONNECTION_TTL_SEC = 60 * 60; // 1 hour; renewed by player_api heartbeats / get.php hits

export interface AccountInput {
  username: string;
  password: string;
  userId?: string;
  maxConnections?: number;
  expiresAt?: Date;
  status?: string;
}

export interface AuthenticatedAccount {
  id: string;
  tenantId: string;
  username: string;
  status: string;
  maxConnections: number;
  expiresAt: Date | null;
}

@Injectable()
export class IptvAccountService {
  constructor(private readonly prisma: PrismaService) {}

  /** Create a new IPTV lineup. Password is hashed with argon2id. */
  async create(tenantId: string, input: AccountInput) {
    const username = input.username.trim();
    if (username.length < 3 || username.length > 64) throw new Error('INVALID_USERNAME');
    if (input.password.length < 6) throw new Error('PASSWORD_TOO_SHORT');
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    return this.prisma.iPTVAccount.create({
      data: {
        tenantId,
        username,
        passwordHash,
        userId: input.userId ?? null,
        maxConnections: input.maxConnections ?? 1,
        expiresAt: input.expiresAt ?? null,
        status: input.status ?? 'active',
      },
      select: { id: true, tenantId: true, username: true, status: true, maxConnections: true, expiresAt: true },
    });
  }

  /** List lineups for a tenant. Never returns password hashes. */
  async list(tenantId: string) {
    return this.prisma.iPTVAccount.findMany({
      where: { tenantId },
      orderBy: { username: 'asc' },
      take: 500,
      select: { id: true, tenantId: true, username: true, status: true, maxConnections: true, expiresAt: true, createdAt: true },
    });
  }

  /** Verify credentials and account validity. Returns the account or null. */
  async authenticate(username: string, password: string): Promise<AuthenticatedAccount | null> {
    const account = await this.prisma.iPTVAccount.findFirst({
      where: { username, status: 'active' },
      select: {
        id: true, tenantId: true, username: true, status: true,
        maxConnections: true, expiresAt: true, passwordHash: true,
      },
    });
    if (!account) return null;
    const valid = await argon2.verify(account.passwordHash, password).catch(() => false);
    if (!valid) return null;
    if (account.expiresAt && account.expiresAt.getTime() <= Date.now()) return null;
    return {
      id: account.id,
      tenantId: account.tenantId,
      username: account.username,
      status: account.status,
      maxConnections: account.maxConnections,
      expiresAt: account.expiresAt,
    };
  }

  /** Re-verify an account by id (used by the stream proxy on every segment).
   * No password needed — the token already proved identity; this checks the
   * account is still active and unexpired (rights can be revoked mid-session). */
  async authenticateById(accountId: string): Promise<AuthenticatedAccount | null> {
    const account = await this.prisma.iPTVAccount.findUnique({
      where: { id: accountId },
      select: { id: true, tenantId: true, username: true, status: true, maxConnections: true, expiresAt: true },
    });
    if (!account || account.status !== 'active') return null;
    if (account.expiresAt && account.expiresAt.getTime() <= Date.now()) return null;
    return {
      id: account.id, tenantId: account.tenantId, username: account.username,
      status: account.status, maxConnections: account.maxConnections, expiresAt: account.expiresAt,
    };
  }

  /** Xtream-style status string for the user_info block. */
  accountStatus(account: AuthenticatedAccount): string {
    if (account.expiresAt && account.expiresAt.getTime() <= Date.now()) return 'Banned';
    return account.status === 'active' ? 'Active' : 'Disabled';
  }

  /** Count currently-live connections for an account. */
  async activeConnectionCount(accountId: string): Promise<number> {
    return this.prisma.iPTVConnection.count({
      where: { accountId, expiresAt: { gt: new Date() } },
    });
  }

  /**
   * Register a connection, enforcing maxConnections. Throws 403-equivalent
   * (returns null) when the limit is exceeded rather than throwing, so the
   * caller can produce the standard Xtream "max_connections_reached" response.
   */
  async registerConnection(account: AuthenticatedAccount, req?: Request): Promise<string | null> {
    const now = new Date();
    // Prune expired first for an honest count.
    await this.prisma.iPTVConnection.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {});
    const active = await this.activeConnectionCount(account.id);
    if (active >= account.maxConnections) return null;
    const id = randomUUID();
    await this.prisma.iPTVConnection.create({
      data: {
        id,
        tenantId: account.tenantId,
        accountId: account.id,
        userAgent: req?.headers?.['user-agent']?.slice(0, 200) ?? null,
        ipAddress: this.clientIp(req),
        expiresAt: new Date(now.getTime() + CONNECTION_TTL_SEC * 1000),
      },
    });
    return id;
  }

  /** Renew (extend) an existing connection's expiry. */
  async renewConnection(accountId: string, connectionId: string): Promise<void> {
    await this.prisma.iPTVConnection.updateMany({
      where: { id: connectionId, accountId, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(Date.now() + CONNECTION_TTL_SEC * 1000) },
    });
  }

  async revokeConnection(accountId: string, connectionId: string): Promise<void> {
    await this.prisma.iPTVConnection.deleteMany({ where: { id: connectionId, accountId } });
  }

  /** Remove expired connections (housekeeping). */
  async pruneExpired(): Promise<number> {
    const r = await this.prisma.iPTVConnection.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return r.count;
  }

  private clientIp(req?: Request): string | null {
    const xff = req?.headers?.['x-forwarded-for'];
    if (typeof xff === 'string') {
      const ip = xff.split(',')[0].trim();
      if (/^[0-9a-fA-F.:]{1,64}$/.test(ip)) return ip.slice(0, 64);
    }
    return req?.socket?.remoteAddress?.slice(0, 64) ?? null;
  }

  /** Resolve the tenant for an account lookup. Single-tenant default support. */
  resolveTenant(): string | null {
    const t = process.env.DEFAULT_TENANT_ID;
    return t && t.length > 0 ? t : null;
  }
}
