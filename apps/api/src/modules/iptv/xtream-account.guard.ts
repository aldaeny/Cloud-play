/**
 * Authenticates Xtream-style IPTV clients (username/password query params)
 * against IPTVAccount. Distinct from the platform Jwt/Supabase guards because
 * IPTV clients cannot present bearer tokens. On success the account is attached
 * to the request as `iptvAccount`; on failure a 401 is returned before any DB
 * catalog access (satisfying the protected-endpoint denial matrix).
 */
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { IptvAccountService, AuthenticatedAccount } from './iptv-account.service';

declare module 'express' {
  interface Request {
    iptvAccount?: AuthenticatedAccount;
  }
}

@Injectable()
export class XtreamAccountGuard implements CanActivate {
  constructor(private readonly accounts: IptvAccountService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const username = typeof req.query.username === 'string' ? req.query.username : '';
    const password = typeof req.query.password === 'string' ? req.query.password : '';
    if (!username || !password) throw new UnauthorizedException('IPTV_CREDENTIALS_REQUIRED');
    const account = await this.accounts.authenticate(username, password);
    if (!account) throw new UnauthorizedException('INVALID_IPTV_CREDENTIALS');
    req.iptvAccount = account;
    return true;
  }
}
