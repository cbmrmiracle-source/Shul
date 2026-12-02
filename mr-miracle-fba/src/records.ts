// Monitoring → Record: a log of changes made to each ASIN (price, image, coupon, case…) with a reminder date to
// follow up, a daily "Daily ASIN changes" email of due reminders, and automatic entries for manual price changes
// and image updates made in this system.
import type { Store } from "./store";
import { InvError } from "./inventory";
import { emailLayout, emailTable, sendMail } from "./email";
import { addDays, esc, parseCsv, tzParts } from "./util";

export const CHANGE_TYPES = ["Price", "Pricing Scheme", "Image", "Coupon", "Deal", "Advertising", "Case", "Listing", "Other"];
const need = (c: any, m: string) => { if (!c) throw new InvError(m); };
const cleanAsin = (a: any) => String(a || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const isoDay = (v: any) => {
  const s = String(v || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};

export const DEFAULT_RECORD_SETTINGS = { emailEnabled: true, hour: 8, recipients: [] as string[], defaultReminderDays: 7, autoPrice: true, autoImage: true };
export const recordSettings = (S: Store) => ({ ...DEFAULT_RECORD_SETTINGS, ...S.setting("record_settings", {}) });

/** Adds an entry (used by the page, uploads and the system's own price / image changes). */
export function addRecord(S: Store, r: { asin: string; change: string; note?: string; day?: string; reminder?: string | null; sku?: string | null; source?: string; user: string }) {
  const asin = cleanAsin(r.asin);
  if (!/^[A-Z0-9]{10}$/.test(asin)) return null;
  const day = r.day || S.salesToday();
  const reminder = r.reminder === undefined ? addDays(day, recordSettings(S).defaultReminderDays) : r.reminder;
  S.run(`INSERT INTO asin_records (day, asin, change, reminder, note, source, sku, user, created_at, done) VALUES (?,?,?,?,?,?,?,?,?,0)`,
    day, asin, r.change || "Other", reminder || null, r.note || null, r.source || "manual", r.sku || null, r.user, Date.now());
  return S.one(`SELECT MAX(id) id FROM asin_records`).id;
}

/** Called after a price change from this system reaches Amazon (not the repricer). */
export function recordPriceChange(S: Store, sku: string, oldPrice: number | null, newPrice: number, source: string, user: string) {
  const st = recordSettings(S);
  if (!st.autoPrice || source === "repricer") return;
  const p = S.one(`SELECT asin FROM products WHERE sku=?`, sku);
  if (!p?.asin) return;
  const dir = oldPrice == null ? "set to" : newPrice > oldPrice ? "increased from" : newPrice < oldPrice ? "decreased from" : "kept at";
  addRecord(S, { asin: p.asin, sku, change: "Price", source: "system", user,
    note: oldPrice == null ? `Price set to $${newPrice.toFixed(2)} (${sku})` : `Price ${dir} $${oldPrice.toFixed(2)} to $${newPrice.toFixed(2)} (${sku}${source === "bulk" ? ", bulk change" : ""})` });
}
/** Called after an image update from this system is accepted by Amazon. */
export function recordImageChange(S: Store, sku: string, asin: string, slots: Record<string, string | null>, user: string) {
  if (!recordSettings(S).autoImage || !asin) return;
  const names = Object.entries(slots).map(([k, v]) => (v === null ? `removed ${k}` : k === "MAIN" ? "main image" : k.replace(/^PT0?/, "image ").toLowerCase())).join(", ");
  addRecord(S, { asin, sku, change: "Image", source: "system", user, note: `New ${names} (${sku})` });
}

// ---------- daily email ----------
export function buildRecordEmail(S: Store) {
  const today = S.salesToday();
  const due = S.all(`SELECT r.*, (SELECT title FROM products WHERE asin=r.asin LIMIT 1) title FROM asin_records r WHERE r.done=0 AND r.reminder IS NOT NULL AND r.reminder <= ? ORDER BY r.reminder, r.asin`, today);
  const yesterday = S.all(`SELECT r.*, (SELECT title FROM products WHERE asin=r.asin LIMIT 1) title FROM asin_records r WHERE r.day = ? ORDER BY r.asin`, addDays(today, -1));
  const row = (r: any) => [r.reminder || "", `<b>${esc(r.asin)}</b><br><span style="color:#5b6575;font-size:12px">${esc((r.title || "").slice(0, 70))}</span>`, esc(r.change), r.day, esc(r.note || "")];
  const link = S.publicOrigin() ? S.publicOrigin() + "/#/records" : undefined;
  let html = `<p style="margin-top:0">${due.length ? `<b>${due.length}</b> reminder${due.length === 1 ? "" : "s"} to check up on today` : "No reminders due today."}</p>`;
  const todayList = due.filter((r) => r.reminder === today), overdue = due.filter((r) => r.reminder < today);
  if (todayList.length) html += `<h3 style="margin:18px 0 8px;font-size:16px">Due today (${todayList.length})</h3>` + emailTable(["Reminder", "ASIN", "Change", "Changed on", "Note"], todayList.map(row));
  if (overdue.length) html += `<h3 style="margin:18px 0 8px;font-size:16px">Still open from earlier (${overdue.length})</h3>` + emailTable(["Reminder", "ASIN", "Change", "Changed on", "Note"], overdue.map(row));
  if (yesterday.length) html += `<h3 style="margin:18px 0 8px;font-size:16px">Changes recorded yesterday (${yesterday.length})</h3>` + emailTable(["Reminder", "ASIN", "Change", "Changed on", "Note"], yesterday.map(row));
  html += `<p style="color:#5b6575;font-size:12px">Mark reminders done on the Record page so they stop showing here.</p>`;
  return { subject: `Daily ASIN changes ${today}${due.length ? ` — ${due.length} to check` : ""}`, html: emailLayout("Daily ASIN changes", html, link), count: due.length };
}
export async function maybeSendRecordEmail(S: Store) {
  const st = recordSettings(S);
  if (!st.emailEnabled) return;
  const p = tzParts(Date.now(), S.tz());
  const localDay = `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  if (p.h < st.hour || S.setting("record_email_day", "") === localDay) return;
  S.setSetting("record_email_day", localDay);
  const m = buildRecordEmail(S);
  try {
    await sendMail(S.secretGetter(), { to: st.recipients.length ? st.recipients : S.alertRecipients(), subject: m.subject, html: m.html });
    S.mailLog("records", m.subject, "sent");
  } catch (e: any) { S.mailLog("records", m.subject, "error", e.message); }
}

// ---------- routes ----------
export async function recordRoutes(S: Store, path: string, method: string, q: URLSearchParams, body: () => Promise<any>, who: string): Promise<any> {
  if (!path.startsWith("/api/records")) return undefined;
  const today = S.salesToday();
  if (path === "/api/records" && method === "GET") {
    const w: string[] = [], a: any[] = [];
    const asin = cleanAsin(q.get("asin"));
    if (asin) { w.push("r.asin LIKE ?"); a.push(`%${asin}%`); }
    if (q.get("change")) { w.push("r.change=?"); a.push(q.get("change")); }
    const rem = q.get("reminder") || "";
    if (rem === "due") { w.push("r.done=0 AND r.reminder IS NOT NULL AND r.reminder <= ?"); a.push(today); }
    else if (rem === "today") { w.push("r.reminder = ?"); a.push(today); }
    else if (rem === "upcoming") { w.push("r.done=0 AND r.reminder > ?"); a.push(today); }
    else if (rem === "on" && q.get("on")) { w.push("r.reminder = ?"); a.push(q.get("on")); }
    if (q.get("from")) { w.push("r.day >= ?"); a.push(q.get("from")); }
    if (q.get("to")) { w.push("r.day <= ?"); a.push(q.get("to")); }
    if (q.get("q")) { w.push("(r.note LIKE ? OR r.asin LIKE ? OR r.sku LIKE ?)"); const t = `%${q.get("q")}%`; a.push(t, t, t); }
    const rows = S.all(`SELECT r.*, (SELECT title FROM products WHERE asin=r.asin LIMIT 1) title, (SELECT image FROM products WHERE asin=r.asin AND image IS NOT NULL LIMIT 1) image
                        FROM asin_records r ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY ${rem === "due" || rem === "upcoming" ? "r.reminder ASC," : ""} r.day DESC, r.id DESC LIMIT 3000`, ...a);
    return {
      rows, types: CHANGE_TYPES, settings: recordSettings(S), today,
      counts: { due: S.one(`SELECT COUNT(*) n FROM asin_records WHERE done=0 AND reminder IS NOT NULL AND reminder <= ?`, today).n,
        today: S.one(`SELECT COUNT(*) n FROM asin_records WHERE done=0 AND reminder = ?`, today).n,
        upcoming: S.one(`SELECT COUNT(*) n FROM asin_records WHERE done=0 AND reminder > ?`, today).n, all: S.one(`SELECT COUNT(*) n FROM asin_records`).n },
    };
  }
  if (path === "/api/records" && method === "POST") {
    const b = await body();
    const asin = cleanAsin(b.asin);
    need(/^[A-Z0-9]{10}$/.test(asin), "Enter a 10-character ASIN.");
    need(b.change, "Pick the change type.");
    const day = isoDay(b.day) || today, reminder = b.reminder === "" || b.reminder === null ? null : isoDay(b.reminder);
    if (b.id) {
      S.run(`UPDATE asin_records SET day=?, asin=?, change=?, reminder=?, note=? WHERE id=?`, day, asin, b.change, reminder, b.note || null, Number(b.id));
      return { ok: true, id: b.id };
    }
    return { ok: true, id: addRecord(S, { asin, change: b.change, note: b.note, day, reminder, user: who, source: "manual" }) };
  }
  const dm = path.match(/^\/api\/records\/(\d+)(?:\/(done|snooze))?$/);
  if (dm && method === "POST" && dm[2] === "done") {
    const b = await body();
    S.run(`UPDATE asin_records SET done=?, done_at=?, done_by=? WHERE id=?`, b.done === false ? 0 : 1, b.done === false ? null : Date.now(), b.done === false ? null : who, Number(dm[1]));
    return { ok: true };
  }
  if (dm && method === "POST" && dm[2] === "snooze") {
    const b = await body();
    S.run(`UPDATE asin_records SET reminder=?, done=0 WHERE id=?`, isoDay(b.reminder) || addDays(today, Number(b.days) || 7), Number(dm[1]));
    return { ok: true };
  }
  if (dm && !dm[2] && method === "DELETE") { S.run(`DELETE FROM asin_records WHERE id=?`, Number(dm[1])); return { ok: true }; }
  if (path === "/api/records/import" && method === "POST") {
    const b = await body();
    const rows = parseCsv(String(b.csv || "").replace(/^﻿/, ""));
    need(rows.length > 1, "The file is empty.");
    const h = rows[0].map((x) => x.toLowerCase().replace(/[^a-z]/g, ""));
    const col = (...k: string[]) => h.findIndex((x) => k.includes(x));
    const cd = col("date", "day", "changedon"), ca = col("asin"), cc = col("change", "changetype", "type"), cr = col("reminder", "reminderdate", "followup"), cn = col("note", "notes", "description");
    need(ca >= 0, "The file needs an ASIN column (Date, ASIN, Change, Reminder, Note).");
    let added = 0, skipped = 0, dupes = 0;
    const errors: string[] = [];
    S.ctx.storage.transactionSync(() => {
      for (const [i, r] of rows.slice(1).entries()) {
        const asin = cleanAsin(r[ca]);
        if (!/^[A-Z0-9]{10}$/.test(asin)) { if (r.some((x) => x.trim())) { skipped++; if (errors.length < 15) errors.push(`Row ${i + 2}: "${r[ca]}" isn't an ASIN`); } continue; }
        const day = (cd >= 0 && isoDay(r[cd])) || today, change = (cc >= 0 && r[cc].trim()) || "Other", note = cn >= 0 ? r[cn].trim() : "";
        const reminder = cr >= 0 && r[cr].trim() ? isoDay(r[cr]) : null;
        if (S.one(`SELECT 1 x FROM asin_records WHERE day=? AND asin=? AND change=? AND COALESCE(note,'')=?`, day, asin, change, note)) { dupes++; continue; }
        S.run(`INSERT INTO asin_records (day, asin, change, reminder, note, source, user, created_at, done) VALUES (?,?,?,?,?,'upload',?,?,?)`,
          day, asin, change, reminder, note || null, who, Date.now(), b.markPastDone && reminder && reminder < today ? 1 : 0);
        added++;
      }
    });
    return { added, updated: 0, skipped: skipped + dupes, dupes, errors };
  }
  if (path === "/api/records/settings" && method === "PUT") {
    const b = await body();
    S.setSetting("record_settings", { emailEnabled: !!b.emailEnabled, hour: Math.min(23, Math.max(0, Number(b.hour ?? 8))), defaultReminderDays: Math.max(0, Math.min(365, Number(b.defaultReminderDays) || 7)),
      autoPrice: !!b.autoPrice, autoImage: !!b.autoImage, recipients: String(b.recipients || "").split(/[,\s]+/).filter((x: string) => /@/.test(x)) });
    return { ok: true };
  }
  if (path === "/api/records/email/preview" && method === "GET") return new Response(buildRecordEmail(S).html, { headers: { "content-type": "text/html; charset=utf-8" } });
  if (path === "/api/records/email/send" && method === "POST") {
    const st = recordSettings(S), m = buildRecordEmail(S);
    await sendMail(S.secretGetter(), { to: st.recipients.length ? st.recipients : S.alertRecipients(), subject: m.subject, html: m.html });
    S.mailLog("records", m.subject + " (manual)", "sent");
    return { ok: true, count: m.count };
  }
  return undefined;
}
