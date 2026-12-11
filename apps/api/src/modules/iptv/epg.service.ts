/**
 * EPG service: imports parsed XMLTV documents into EPGChannel/EPGProgram,
 * serves current/next/full schedule, and detects missing data.
 *
 * Import is tenant-scoped and idempotent: EPGChannel is upserted by (tenantId,
 * xmltvId) and EPGProgram rows are replaced within the imported window. Arabic
 * and English metadata are both preserved (pickName selects at read time).
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { parseXmltv, XmltvDocument, pickName } from './xmltv-parser';
import { currentProgram, nextProgram, programmesInRange, detectEpgGaps } from './epg-time';

export interface EpgImportResult {
  channels: number;
  programmes: number;
  invalid: number;
}

@Injectable()
export class EpgService {
  constructor(private readonly prisma: PrismaService) {}

  /** Parse + import an XMLTV document for a tenant. Returns counts. */
  async importXmltv(tenantId: string, xml: string): Promise<EpgImportResult> {
    const doc = await parseXmltv(xml);
    return this.importDocument(tenantId, doc);
  }

  /** Import an already-parsed document (used by sync/test paths). */
  async importDocument(tenantId: string, doc: XmltvDocument): Promise<EpgImportResult> {
    let programmes = 0;
    // Upsert channels within a transaction; replace programmes per channel.
    await this.prisma.$transaction(async (tx) => {
      for (const ch of doc.channels) {
      const saved = await tx.ePGChannel.upsert({
        where: { tenantId_xmltvId: { tenantId, xmltvId: ch.id } },
        create: {
            tenantId, xmltvId: ch.id,
            displayName: pickName(ch.displayNames, 'ar') || ch.id,
            icon: ch.icon ?? null, lang: 'ar',
          },
          update: {
            displayName: pickName(ch.displayNames, 'ar') || ch.id,
            icon: ch.icon ?? null,
          },
        });
        // Replace programmes for this channel in the imported range.
        const chProgs = doc.programmes.filter(p => p.channel === ch.id);
        if (chProgs.length) {
          const minStart = chProgs.reduce((m, p) => (p.start < m ? p.start : m), chProgs[0].start);
          const maxStop = chProgs.reduce((m, p) => (p.stop > m ? p.stop : m), chProgs[0].stop);
          await tx.ePGProgram.deleteMany({ where: { epgChannelId: saved.id, start: { gte: minStart, lte: maxStop } } });
        }
        for (const p of chProgs) {
          await tx.ePGProgram.create({
            data: {
              tenantId, epgChannelId: saved.id, start: p.start, stop: p.stop,
              title: pickName(p.titles, 'ar') || 'Untitled',
              subTitle: p.subTitles.length ? pickName(p.subTitles, 'en') : null,
              desc: p.descriptions.length ? pickName(p.descriptions, 'en') : null,
              category: p.categories.length ? pickName(p.categories, 'en') : null,
              language: p.titles[0]?.lang ?? null, icon: p.icon ?? null,
            },
          });
          programmes++;
        }
      }
    });
    const invalid = doc.programmes.length - programmes; // dropped invalid ones are already excluded by the parser
    return { channels: doc.channels.length, programmes, invalid };
  }

  /** Current + next programme for a channel (xmltvId). */
  async nowNext(tenantId: string, xmltvId: string, now = new Date()) {
    const channel = await this.prisma.ePGChannel.findFirst({
      where: { tenantId, xmltvId },
      include: { programs: { orderBy: { start: 'asc' }, take: 500 } },
    });
    if (!channel) return { current: null, next: null };
    const progs = channel.programs.map(p => ({ id: p.id, start: p.start, stop: p.stop, title: p.title, desc: p.desc ?? null }));
    return {
      current: currentProgram(now, progs) ?? null,
      next: nextProgram(now, progs) ?? null,
    };
  }

  /** Full schedule slice [from, to] for a channel. */
  async schedule(tenantId: string, xmltvId: string, from: Date, to: Date) {
    const channel = await this.prisma.ePGChannel.findFirst({
      where: { tenantId, xmltvId },
      include: { programs: { where: { start: { gte: from, lte: to } }, orderBy: { start: 'asc' }, take: 1000 } },
    });
    if (!channel) return [];
    return programmesInRange(from, to, channel.programs.map(p => ({ start: p.start, stop: p.stop, title: p.title })));
  }

  /** Detect channels with no EPG and invalid programmes in a window. */
  async detectGaps(tenantId: string, channelIds: string[], from: Date, to: Date) {
    const channels = await this.prisma.ePGChannel.findMany({
      where: { tenantId }, include: { programs: { where: { start: { gte: from, lte: to } } } },
    });
    const map = new Map(channels.map(c => [c.xmltvId, c.programs.map(p => ({ start: p.start, stop: p.stop }))]));
    return detectEpgGaps(channelIds, map, from, to);
  }
}
