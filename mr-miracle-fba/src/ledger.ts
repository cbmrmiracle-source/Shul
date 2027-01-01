// Amazon's FBA Inventory Ledger → ledger_daily (per SKU per day: received, sold, returned, removed, lost, damaged…)
// and ledger_receipts (units received per SKU per FBA shipment). Feeds the FBA stage of the FIFO cost of goods.
// Amazon keeps ~18 months; we back-fill month by month, then refresh the last 10 days daily.
import type { Store } from "./store";
import { PROCESSORS, pendingReport, requestReport } from "./sync";
import { addDays, streamTsv } from "./util";
import { RateLimited } from "./amazon";

const cell = (r: Record<string, string>, k: string) => String(r[`"${k}"`] ?? r[k] ?? "").replace(/^"|"$/g, "").trim();
const int = (v: string) => { const x = Math.round(Number(v.replace(/[",\s]/g, ""))); return Number.isFinite(x) ? x : 0; };
const isoDay = (v: string) => { const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; };
const monthEnd = (d: string) => { const [y, m] = d.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const nextMonth = (d: string) => addDays(monthEnd(d), 1);
const range = (from: string, to: string) => [new Date(`${from}T07:00:00Z`).toISOString(), new Date(Date.parse(`${addDays(to, 1)}T07:00:00Z`) - 1000).toISOString()];

const COLS: [string, string][] = [["rec", "Receipts"], ["ship", "Customer Shipments"], ["ret", "Customer Returns"], ["vend", "Vendor Returns"], ["xfer", "Warehouse Transfer In/Out"],
  ["found", "Found"], ["lost", "Lost"], ["dmg", "Damaged"], ["disp", "Disposed"], ["other", "Other Events"], ["unk", "Unknown Events"]];

PROCESSORS.ledger_sum = async (S, res, gzip, p: { from: string; to: string }) => {
  const agg = new Map<string, any>();
  let n = 0;
  await streamTsv(res, gzip, (r) => {
    const day = isoDay(cell(r, "Date")), sku = cell(r, "MSKU");
    if (!day || !sku || day < p.from || day > p.to) return;
    n++;
    const k = day + "\u0001" + sku;
    const a = agg.get(k) || { day, sku, start_bal: 0, end_bal: 0, ...Object.fromEntries(COLS.map(([c]) => [c, 0])) };
    for (const [c, h] of COLS) a[c] += int(cell(r, h));
    a.start_bal += int(cell(r, "Starting Warehouse Balance")); a.end_bal += int(cell(r, "Ending Warehouse Balance"));
    agg.set(k, a);
  });
  S.ctx.storage.transactionSync(() => {
    S.run(`DELETE FROM ledger_daily WHERE day >= ? AND day <= ?`, p.from, p.to);
    for (const a of agg.values()) {
      // keep days with movement, plus every SKU's balance on the first day of the whole ledger (opening stock)
      if (!COLS.some(([c]) => a[c]) && !((p as any).first && a.day === p.from)) continue;
      S.run(`INSERT INTO ledger_daily (day, sku, ${COLS.map(([c]) => c).join(", ")}, start_bal, end_bal) VALUES (?,?,${COLS.map(() => "?").join(",")},?,?)`,
        a.day, a.sku, ...COLS.map(([c]) => a[c]), a.start_bal, a.end_bal);
    }
  });
  console.log("ledger summary", p.from, p.to, "rows", n, "sku-days", agg.size);
  return n;
};

PROCESSORS.ledger_rec = async (S, res, gzip, p: { from: string; to: string }) => {
  const agg = new Map<string, any>();
  let n = 0;
  await streamTsv(res, gzip, (r) => {
    if (!/Receipts/i.test(cell(r, "Event Type"))) return;
    const day = isoDay(cell(r, "Date")), sku = cell(r, "MSKU"), ref = cell(r, "Reference ID").toUpperCase();
    if (!day || !sku || day < p.from || day > p.to) return;
    n++;
    const k = [day, sku, ref].join("\u0001");
    const a = agg.get(k) || { day, sku, ref, qty: 0 };
    a.qty += int(cell(r, "Quantity")); agg.set(k, a);
  });
  S.ctx.storage.transactionSync(() => {
    S.run(`DELETE FROM ledger_receipts WHERE day >= ? AND day <= ?`, p.from, p.to);
    for (const a of agg.values()) if (a.qty) S.run(`INSERT INTO ledger_receipts (day, sku, shipment_id, qty) VALUES (?,?,?,?)`, a.day, a.sku, a.ref, a.qty);
  });
  console.log("ledger receipts", p.from, p.to, "rows", n, "lines", agg.size);
  return n;
};

interface LedgerState { start: string; next: string | null; to?: string | null; daily?: boolean; tries: number; lastDaily: number; firstOk: boolean; waitUntil?: number; waits?: number }

/** One step of the ledger sync per tick (one report request at most). Returns a status line, or false while working. */
export async function syncLedger(S: Store): Promise<string | false> {
  if (pendingReport(S, "ledger_sum") || pendingReport(S, "ledger_rec")) return false;
  const today = S.salesToday(), y = addDays(today, -1);
  let st = S.setting<LedgerState | null>("ledger_sync", null);
  if (!st) { const s0 = addDays(today, -610).slice(0, 8) + "01"; st = { start: s0, next: s0, tries: 0, lastDaily: 0, firstOk: false }; }
  if ((st.waitUntil || 0) > Date.now()) return false;
  const save = () => S.setSetting("ledger_sync", st);
  if (!st.next) {
    // daily: the last 10 days again (Amazon adds and corrects ledger lines for a few days)
    if (Date.now() - st.lastDaily < 20 * 3600_000) return "up to date";
    st.next = addDays(y, -9) < st.start ? st.start : addDays(y, -9); st.to = y; st.daily = true; st.tries = 0; save();
  }
  // back-fill 3 months per report (Amazon throttles ledger reports on their own), the first month alone (it may be too old)
  const from = st.next!, span = st.firstOk ? monthEnd(nextMonth(nextMonth(from))) : monthEnd(from);
  const to = st.daily ? (st.to || y) : (span < y ? span : y);
  if (from > y) { st.next = null; st.daily = false; st.lastDaily = Date.now(); save(); return "ledger back-filled"; }
  const last = (kind: string) => S.one(`SELECT status, params FROM report_jobs WHERE kind=? ORDER BY id DESC LIMIT 1`, kind);
  const mine = (j: any) => { if (!j) return false; const p = JSON.parse(j.params || "{}"); return p.from === from && p.to === to; };
  const a = last("ledger_sum"), b = last("ledger_rec");
  const [a0, b0] = range(from, to);
  const params = { from, to, first: from === st.start };
  if (!mine(a) || !mine(b)) {
    try {
      if (!mine(a)) await requestReport(S, "ledger_sum", "GET_LEDGER_SUMMARY_VIEW_DATA", params, a0, b0, { aggregateByLocation: "COUNTRY", aggregatedByTimePeriod: "DAILY" });
      else await requestReport(S, "ledger_rec", "GET_LEDGER_DETAIL_VIEW_DATA", params, a0, b0, { eventType: "Receipts" });
      st.waits = 0; save();
    } catch (e) {
      if (!(e instanceof RateLimited)) throw e;
      st.waits = (st.waits || 0) + 1; st.waitUntil = Date.now() + Math.min(60, 5 * 2 ** (st.waits - 1)) * 60_000; save(); // 5, 10, 20, 40, 60 min
    }
    return false;
  }
  // both reports for this window have finished
  const ok = (j: any) => ["done", "empty"].includes(j.status);
  if (ok(a) && ok(b)) {
    st.firstOk = true; st.tries = 0;
    if (st.daily) { st.next = null; st.daily = false; st.lastDaily = Date.now(); save(); return `daily refresh ${from} → ${to}`; }
    st.next = to >= y ? null : addDays(to, 1);
    if (!st.next) st.lastDaily = Date.now();
  } else if (!st.firstOk && !st.daily) { st.start = nextMonth(from); st.next = st.start; st.tries = 0; } // older than Amazon keeps: start a month later
  else if (++st.tries >= 3) { S.log("ledger", `skipping ${from} after 3 failures`); st.tries = 0; if (st.daily) { st.next = null; st.daily = false; st.lastDaily = Date.now(); } else st.next = nextMonth(from); }
  else { // retry this window: request both again
    S.run(`UPDATE report_jobs SET params=? WHERE kind IN ('ledger_sum','ledger_rec') AND status NOT IN ('requested','processing') AND params LIKE ?`, JSON.stringify({ retry: true }), `%"from":"${from}"%`);
  }
  save();
  return st.next ? false : "ledger back-filled";
}

export const ledgerStatus = (S: Store) => {
  const st = S.setting<LedgerState | null>("ledger_sync", null);
  const r = S.one(`SELECT MIN(day) a, MAX(day) b, COUNT(*) c FROM ledger_daily`);
  return { start: st?.start || null, backfilling: !!st?.next, next: st?.next || null, from: r?.a || null, to: r?.b || null, rows: r?.c || 0 };
};
