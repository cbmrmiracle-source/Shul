import { computeZmanim } from "@/lib/calendar/zmanim";
import { eventDayName } from "./event-day";
import { resolveLayout, type NewsletterBlock, type NewsletterSlot } from "@/lib/newsletter-layout";
import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Organization, Week } from "@/db/schema";
import type { CalendarEvent, DayInfo } from "@/lib/calendar/week";
import { listPublications, listWeekContent } from "@/lib/content/service";
import type { ContentTypeKey, PublicationKey } from "@/lib/content/types";
import type { ScheduleGroup } from "@/lib/schedule/rules";
import { formatTime, formatTimeValue, type TimeValue } from "@/lib/time";
import { storage } from "@/lib/storage";
import { scheduleTimeFor } from "./schedule-match";
import { buildDaySections, type DaySection } from "@/lib/schedule/days";
import { effectiveCalendar, effectiveValue, getOrganization, listEntries } from "@/lib/weeks";

export interface ScheduleRow {
  key: string;
  group: ScheduleGroup;
  /** Sunday–Thursday rows set to particular days this week (null = the group's usual days). */
  days?: number[] | null;
  label: string;
  note: string;
  /** "7:27PM", "6:30 / 7:30AM", "B'zman" */
  display: string;
  value: TimeValue | null;
}

export interface RenderItem {
  id: number;
  type: ContentTypeKey;
  title: string;
  body: string;
  fields: Record<string, string>;
  eventDate: string | null;
  eventTime: string;
  hebrewDate: string;
  linkUrl: string;
  linkLabel: string;
  /** data: URL, or null */
  image: string | null;
  /** Storage key of the image, for building a public URL (email). */
  imageKey: string | null;
  /** Day of eventDate: "Monday"…, "Shabbos" or "Motzei Shabbos". Unset in older test data. */
  dayName?: string;
}

export interface RenderData {
  org: Pick<Organization, "name" | "address" | "phone" | "email" | "website" | "emailSettings">;
  /** data: URL of the logo */
  logo: string;
  /** Storage key of the uploaded logo; null means the bundled placeholder. */
  logoKey: string | null;
  titleEn: string;
  titleHe: string;
  yearHe: string;
  days: DayInfo[];
  /** Rosh Chodesh, fasts, holidays, Mevorchim, molad… for the week. */
  events: CalendarEvent[];
  schedule: Record<ScheduleGroup, ScheduleRow[]>;
  /** Sunday–Thursday split into sections of days with the same davening ("Sunday", "Monday – Thursday"). */
  weekdaySections: DaySection<ScheduleRow>[];
  candleLighting: string;
  shabbosEnds: string;
  /** This week's text for the print newsletter's "This Week" box, when typed by hand ("" = no box). */
  thisWeekNotes?: string;
  /** Shiurim follow their hand-set order rather than day and time. */
  manualShiurOrder?: boolean;
  /** Print newsletter: which page/column each box goes in (unset = defaults). */
  newsletterLayout?: Record<NewsletterBlock, NewsletterSlot>;
  /** Approved, visible items placed in each publication, in display order. */
  items: Partial<Record<PublicationKey, RenderItem[]>>;
  /** Placed items left out because they still need review. */
  pendingCount: Partial<Record<PublicationKey, number>>;
}

const PLACEHOLDER_LOGO = path.join(process.cwd(), "public/brand/logo-placeholder.png");

async function assetDataUrl(assetId: number | null): Promise<string | null> {
  if (!assetId) return null;
  const [asset] = await db.select().from(schema.asset).where(eq(schema.asset.id, assetId));
  if (!asset) return null;
  const data = await storage.get(asset.storageKey).catch(() => null);
  return data ? `data:${asset.mime};base64,${data.toString("base64")}` : null;
}

async function logoDataUrl(org: Organization): Promise<string> {
  const uploaded = await assetDataUrl(org.logoAssetId);
  if (uploaded) return uploaded;
  return `data:image/png;base64,${(await readFile(PLACEHOLDER_LOGO)).toString("base64")}`;
}

/** The value shown for a schedule row with this key, or a zman fallback. */
function rowDisplay(rows: ScheduleRow[], key: string, fallback: number | null, fmt: (n: number) => string) {
  const row = rows.find((r) => r.key === key);
  if (row?.display) return row.display;
  return fallback === null ? "" : fmt(fallback);
}

/** Merge Sunday and Monday–Thursday rows (in schedule order) into day sections. */
export function weekdaySections(schedule: Record<ScheduleGroup, ScheduleRow[]>): DaySection<ScheduleRow>[] {
  return buildDaySections([...schedule.sunday, ...schedule.weekday], (r) => `${r.label}=${r.display}=${r.note}`);
}

/** Everything a template needs for one week, with overrides applied and hidden things removed. */
export async function buildRenderData(week: Week): Promise<RenderData> {
  const [org, entries, items, pubs] = await Promise.all([
    getOrganization(),
    listEntries(week.id),
    listWeekContent(week),
    listPublications(),
  ]);
  const cal = effectiveCalendar(week.calendarAuto, week.calendarOverrides);

  const schedule: Record<ScheduleGroup, ScheduleRow[]> = { friday: [], shabbos: [], sunday: [], weekday: [] };
  for (const e of entries) {
    if (e.hidden) continue;
    const value = effectiveValue(e);
    schedule[e.group].push({
      key: e.key,
      group: e.group,
      days: e.days,
      label: e.label,
      note: e.note,
      value,
      display: formatTimeValue(value),
    });
  }

  const visible = items.filter((i) => !i.hidden && !i.skipped);
  const imageIds = [...new Set(visible.map((i) => i.imageAssetId).filter((x): x is number => x !== null))];
  const images = new Map<number, string>();
  const imageKeys = new Map<number, string>();
  if (imageIds.length) {
    const assets = await db.select().from(schema.asset).where(inArray(schema.asset.id, imageIds));
    for (const a of assets) {
      imageKeys.set(a.id, a.storageKey);
      const data = await storage.get(a.storageKey).catch(() => null);
      if (data) images.set(a.id, `data:${a.mime};base64,${data.toString("base64")}`);
    }
  }

  // Shabbos-ends time for each Saturday an event falls on (Shabbos vs Motzei Shabbos).
  const endsCache = new Map<string, number | null>();
  const shabbosEndsOn = (date: string) => {
    if (!endsCache.has(date)) endsCache.set(date, computeZmanim(date, org.zmanim).shabbosEnds);
    return endsCache.get(date)!;
  };

  const byPub: RenderData["items"] = {};
  const pendingCount: RenderData["pendingCount"] = {};
  for (const pub of pubs) {
    const key = pub.key as PublicationKey;
    const placed = visible.filter((i) => i.placements.has(pub.id));
    pendingCount[key] = placed.filter((i) => i.reviewStatus === "pending").length;
    byPub[key] = placed
      .filter((i) => i.reviewStatus === "approved")
      .map((i) => {
        const v = i.placements.get(pub.id) ?? {};
        return {
          id: i.id,
          type: i.type,
          title: v.title || i.title,
          body: v.body || i.body,
          fields: i.fields,
          eventDate: i.eventDate,
          eventTime: i.eventTime || (i.type === "shiur" ? scheduleTimeFor(schedule, i.title) : ""),
          dayName: i.eventDate ? eventDayName(i.eventDate, i.eventTime, shabbosEndsOn(i.eventDate)) : "",
          hebrewDate: i.hebrewDate,
          linkUrl: i.linkUrl,
          linkLabel: i.linkLabel,
          image: v.hideImage || !i.imageAssetId ? null : (images.get(i.imageAssetId) ?? null),
          imageKey: v.hideImage || !i.imageAssetId ? null : (imageKeys.get(i.imageAssetId) ?? null),
        };
      });
  }

  return {
    org: {
      name: org.name,
      address: org.address,
      phone: org.phone,
      email: org.email,
      website: org.website,
      emailSettings: org.emailSettings,
    },
    logo: await logoDataUrl(org),
    logoKey: org.logoAssetId
      ? ((await db.select({ k: schema.asset.storageKey }).from(schema.asset).where(eq(schema.asset.id, org.logoAssetId)))[0]?.k ?? null)
      : null,
    titleEn: cal.shabbosTitle.en,
    titleHe: cal.shabbosTitle.he,
    yearHe: cal.hebrewYearHe,
    days: cal.days,
    events: cal.events,
    schedule,
    weekdaySections: weekdaySections(schedule),
    candleLighting: rowDisplay(schedule.friday, "candle_lighting", cal.days[0].zmanim.candleLighting, formatTime),
    shabbosEnds: rowDisplay(schedule.shabbos, "shabbos_ends", cal.days[1].zmanim.shabbosEnds, formatTime),
    manualShiurOrder: org.manualShiurOrder,
    thisWeekNotes: week.calendarOverrides.thisWeekNotes,
    newsletterLayout: resolveLayout(org.newsletterLayout, week.newsletterLayout),
    items: byPub,
    pendingCount,
  };
}
