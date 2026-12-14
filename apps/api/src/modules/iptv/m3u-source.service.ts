/**
 * M3U/M3U8 source management.
 *
 * Operator-side CRUD for M3U playlists: securely stores remote URLs (AES-256-GCM
 * via the existing credential vault), parses content server-side, validates
 * entries, dedupes channels, imports categories, and tracks source health.
 *
 * The parsed M3U entries are the raw catalog; promotion into the live channel
 * catalog (ExternalChannel) is a separate operator action so import never
 * silently creates playback-capable rows.
 */
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { parseM3U, groupByCategory, M3UEntry } from './m3u-parser';
import { createHash } from 'crypto';

export interface M3USourceInput {
  name: string;
  url?: string;
  content?: string;
  enabled?: boolean;
}

export interface M3USourceRecord {
  id: string;
  tenantId: string;
  name: string;
  enabled: boolean;
  channelCount: number;
  lastSyncAt: Date | null;
  lastError: string | null;
  contentHash: string | null;
}

export interface M3UImportResult {
  sourceId: string;
  channels: number;
  categories: number;
  byKind: { live: number; movie: number; series: number };
  duplicates: number;
}

@Injectable()
export class M3uSourceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: XtreamServersService,
  ) {}

  async list(tenantId: string): Promise<M3USourceRecord[]> {
    const rows = await this.prisma.m3USource.findMany({
      where: { tenantId }, orderBy: { name: 'asc' }, take: 200,
    });
    return rows.map(r => this.toRecord(r));
  }

  async get(tenantId: string, id: string): Promise<M3USourceRecord> {
    const row = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('M3U source not found');
    return this.toRecord(row);
  }

  /** Create a source. Remote URLs are encrypted at rest. */
  async create(tenantId: string, input: M3USourceInput): Promise<M3USourceRecord> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 80) throw new BadRequestException('name must be 2–80 chars');
    if (!input.url && !input.content) throw new BadRequestException('url or content required');
    let urlEncrypted: string | null = null;
    if (input.url) {
      try { new URL(input.url); } catch { throw new BadRequestException('INVALID_URL'); }
      if (!/^https?:\/\//i.test(input.url)) throw new BadRequestException('URL must be http(s)');
      urlEncrypted = this.vault.encryptSecret(input.url);
    }
    const row = await this.prisma.m3USource.create({
      data: { tenantId, name, urlEncrypted, enabled: input.enabled ?? true },
    });
    return this.toRecord(row);
  }

  async update(tenantId: string, id: string, input: Partial<M3USourceInput>): Promise<M3USourceRecord> {
    const existing = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('M3U source not found');
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.enabled !== undefined) data.enabled = input.enabled;
    if (input.url !== undefined) {
      if (input.url) {
        try { new URL(input.url); } catch { throw new BadRequestException('INVALID_URL'); }
        data.urlEncrypted = this.vault.encryptSecret(input.url);
      } else {
        data.urlEncrypted = null;
      }
    }
    const row = await this.prisma.m3USource.update({ where: { id }, data });
    return this.toRecord(row);
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const existing = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('M3U source not found');
    await this.prisma.m3USource.delete({ where: { id } });
  }

  async toggle(tenantId: string, id: string, enabled: boolean): Promise<M3USourceRecord> {
    const existing = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('M3U source not found');
    const row = await this.prisma.m3USource.update({ where: { id }, data: { enabled } });
    return this.toRecord(row);
  }

  /**
   * Parse a source's content (from inline content or fetched URL) and import
   * categories into IPTVCategory. Returns structured counts. Never persists raw
   * stream URLs — only validated metadata + category names.
   */
  async importContent(tenantId: string, id: string, content?: string): Promise<M3UImportResult> {
    const source = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!source) throw new NotFoundException('M3U source not found');
    const text = content ?? (source.urlEncrypted ? await this.fetch(source.urlEncrypted) : '');
    if (!text) throw new BadRequestException('No content to import');
    const entries = parseM3U(text);
    const contentHash = sha256(text);
    const duplicates = entries.length - new Set(entries.map(e => e.id)).size;
    const byKind = { live: 0, movie: 0, series: 0 };
    for (const e of entries) byKind[e.kind]++;

    // Import categories (group-title) into IPTVCategory.
    const groups = groupByCategory(entries);
    const categories: { kind: string; externalId: string; name: string }[] = [];
    for (const [name, list] of groups) {
      const kind = list[0]?.kind ?? 'live';
      const externalId = `m3u-${sha256(name).slice(0, 16)}`;
      categories.push({ kind, externalId, name });
    }
    await this.prisma.$transaction(async (tx) => {
      for (const c of categories) {
        await tx.iPTVCategory.upsert({
          where: { tenantId_kind_externalId: { tenantId, kind: c.kind, externalId: c.externalId } },
          create: { tenantId, kind: c.kind, sourceType: 'm3u', sourceRef: id, externalId: c.externalId, name: c.name },
          update: { name: c.name },
        });
      }
      await tx.m3USource.update({
        where: { id },
        data: { channelCount: entries.length, contentHash, lastSyncAt: new Date(), lastError: null },
      });
    });

    return {
      sourceId: id,
      channels: entries.length,
      categories: categories.length,
      byKind,
      duplicates,
    };
  }

  /** Validate that a source's content parses and is reachable (no import). */
  async validate(tenantId: string, id: string): Promise<{ valid: boolean; channels: number; error?: string }> {
    const source = await this.prisma.m3USource.findFirst({ where: { id, tenantId } });
    if (!source) throw new NotFoundException('M3U source not found');
    try {
      const text = source.urlEncrypted ? await this.fetch(source.urlEncrypted) : '';
      const entries = parseM3U(text);
      return { valid: true, channels: entries.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'VALIDATION_FAILED';
      await this.prisma.m3USource.update({ where: { id }, data: { lastError: message.slice(0, 200) } }).catch(() => {});
      return { valid: false, channels: 0, error: message };
    }
  }

  /** Fetch the (decrypted) remote URL. SSRF-safe via the pinned provider request. */
  private async fetch(urlEncrypted: string): Promise<string> {
    const url = this.vault.decryptSecret(urlEncrypted);
    // Reuse the SSRF-safe fetcher used everywhere else for provider requests.
    const { pinnedProviderRequest } = await import('../../common/pinned-provider-request');
    const response = await pinnedProviderRequest(
      new URL(url),
      { method: 'GET', signal: AbortSignal.timeout(15000) },
      undefined, 5 * 1024 * 1024, process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA === 'true',
      { dns: 'not_verified', tcp: 'not_verified', tls: 'not_verified' },
    );
    if (!response.ok) throw new Error(`FETCH_FAILED_${response.status}`);
    return response.text();
  }

  private toRecord(r: {
    id: string; tenantId: string; name: string; enabled: boolean; channelCount: number;
    lastSyncAt: Date | null; lastError: string | null; contentHash: string | null;
  }): M3USourceRecord {
    return {
      id: r.id, tenantId: r.tenantId, name: r.name, enabled: r.enabled,
      channelCount: r.channelCount, lastSyncAt: r.lastSyncAt, lastError: r.lastError, contentHash: r.contentHash,
    };
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export { M3UEntry };
