/**
 * IPTV module — the consumer-facing server surface plus source management.
 *
 * Wires:
 *  - XtreamApiController (player_api.php, get.php, xmltv.php, /iptv/stream, /iptv/segment)
 *  - XtreamAccountGuard (IPTVAccount username/password auth)
 *  - IptvAccountService, XtreamApiService, IptvStreamProxyService
 *  - M3uSourceService, EpgService, IptvSourceManagerService
 *
 * Reuses the existing AdminModule's XtreamServersService (credential vault +
 * health) and PrismaService; no duplication of storage or crypto.
 */
import { Module } from '@nestjs/common';
import { XtreamApiController } from './xtream-api.controller';
import { IptvAdminController } from './iptv-admin.controller';
import { XtreamAccountGuard } from './xtream-account.guard';
import { IptvAccountService } from './iptv-account.service';
import { XtreamApiService } from './xtream-api.service';
import { IptvStreamProxyService } from './iptv-stream-proxy.service';
import { M3uSourceService } from './m3u-source.service';
import { EpgService } from './epg.service';
import { IptvSourceManagerService } from './iptv-source-manager.service';
import { AdminModule } from '../admin/admin.module';
import { MediaModule } from '../media/media.module';
import { PROXY_HTTP_CLIENT, PinnedProxyHttpClient } from '../../common/proxy-http-client';

@Module({
  imports: [AdminModule, MediaModule],
  controllers: [XtreamApiController, IptvAdminController],
  providers: [
    { provide: PROXY_HTTP_CLIENT, useClass: PinnedProxyHttpClient },
    IptvAccountService,
    XtreamApiService,
    IptvStreamProxyService,
    M3uSourceService,
    EpgService,
    IptvSourceManagerService,
    XtreamAccountGuard,
  ],
  exports: [IptvAccountService, XtreamApiService, M3uSourceService, EpgService, IptvSourceManagerService],
})
export class IptvModule {}
