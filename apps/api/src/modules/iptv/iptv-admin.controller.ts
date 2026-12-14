/**
 * Admin IPTV management surface.
 *
 * Operator-facing REST endpoints (under the `api` prefix, admin-guarded with the
 * `iptv:manage` permission) for the consumer-facing IPTV platform built in the
 * IptvModule: unified source inventory, M3U source CRUD + import, source sync,
 * IPTV account (lineup) management, EPG import, and EPG now/next lookup.
 *
 * These back the Admin Dashboard screens (Sources, Live Channels, EPG, Users,
 * Subscriptions, Streaming Sessions). All writes are tenant-scoped via
 * CurrentAdmin.tenantId; credentials are encrypted at rest and never returned.
 */
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AdminJwtGuard, CurrentAdmin, AdminPrincipal, RequirePermissions } from '../../common';
import { IptvSourceManagerService } from './iptv-source-manager.service';
import { M3uSourceService, M3USourceInput } from './m3u-source.service';
import { IptvAccountService, AccountInput } from './iptv-account.service';
import { EpgService } from './epg.service';

@Controller('iptv/admin')
@UseGuards(AdminJwtGuard)
@RequirePermissions('iptv:manage')
export class IptvAdminController {
  constructor(
    private readonly sources: IptvSourceManagerService,
    private readonly m3u: M3uSourceService,
    private readonly accounts: IptvAccountService,
    private readonly epg: EpgService,
  ) {}

  // ─── unified source inventory + sync ────────────────────────────────────────
  @Get('sources')
  inventory(@CurrentAdmin() admin: AdminPrincipal) {
    return this.sources.inventory(admin.tenantId);
  }

  @Get('sync-jobs')
  syncJobs(@CurrentAdmin() admin: AdminPrincipal) {
    return this.sources.syncJobs(admin.tenantId);
  }

  @Post('sources/sync')
  sync(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body() body: { type: 'xtream' | 'm3u' | 'local' | 'xmltv'; sourceId: string; xmltv?: string; content?: string },
  ) {
    return this.sources.sync(admin.tenantId, body.type, body.sourceId, { xmltv: body.xmltv, content: body.content });
  }

  @Get('sources/:type/:id/health')
  health(@CurrentAdmin() admin: AdminPrincipal, @Param('type') type: 'xtream' | 'm3u' | 'local' | 'xmltv', @Param('id') id: string) {
    return this.sources.health(admin.tenantId, type, id);
  }

  // ─── M3U sources ─────────────────────────────────────────────────────────────
  @Get('m3u')
  listM3u(@CurrentAdmin() admin: AdminPrincipal) {
    return this.m3u.list(admin.tenantId);
  }

  @Post('m3u')
  createM3u(@CurrentAdmin() admin: AdminPrincipal, @Body() body: M3USourceInput) {
    return this.m3u.create(admin.tenantId, body);
  }

  @Patch('m3u/:id')
  updateM3u(@CurrentAdmin() admin: AdminPrincipal, @Param('id') id: string, @Body() body: Partial<M3USourceInput>) {
    return this.m3u.update(admin.tenantId, id, body);
  }

  @Delete('m3u/:id')
  async removeM3u(@CurrentAdmin() admin: AdminPrincipal, @Param('id') id: string) {
    await this.m3u.remove(admin.tenantId, id);
    return { deleted: true };
  }

  @Post('m3u/:id/import')
  importM3u(@CurrentAdmin() admin: AdminPrincipal, @Param('id') id: string, @Body() body: { content?: string }) {
    return this.m3u.importContent(admin.tenantId, id, body.content);
  }

  @Post('m3u/:id/validate')
  validateM3u(@CurrentAdmin() admin: AdminPrincipal, @Param('id') id: string) {
    return this.m3u.validate(admin.tenantId, id);
  }

  // ─── IPTV accounts (lineups) ─────────────────────────────────────────────────
  @Get('accounts')
  listAccounts(@CurrentAdmin() admin: AdminPrincipal) {
    return this.accounts.list(admin.tenantId);
  }

  @Post('accounts')
  async createAccount(@CurrentAdmin() admin: AdminPrincipal, @Body() body: AccountInput) {
    return this.accounts.create(admin.tenantId, body);
  }

  // ─── EPG ─────────────────────────────────────────────────────────────────────
  @Post('epg/import')
  importEpg(@CurrentAdmin() admin: AdminPrincipal, @Body() body: { xmltv: string }) {
    return this.epg.importXmltv(admin.tenantId, body.xmltv);
  }

  @Get('epg/:xmltvId/now-next')
  nowNext(@CurrentAdmin() admin: AdminPrincipal, @Param('xmltvId') xmltvId: string) {
    return this.epg.nowNext(admin.tenantId, xmltvId);
  }
}
