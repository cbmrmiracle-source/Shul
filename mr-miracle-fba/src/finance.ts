// Profit & loss ("NetYard"-style) for the business:
//   • Amazon money from the Finances API (2024-06-19 listTransactions), one LA-time day at a time, kept as
//     day × SKU × raw category sums (fin_daily) so every fee Amazon charges shows up by its own name.
//   • COGS on a FIFO basis from the purchase orders actually paid (landed cost per received unit), consumed by units sold.
//   • Advertising (Amazon Ads upload, or ad charges taken from the seller account), indirect expenses entered by hand.
import type { Store } from "./store";
import { RateLimited } from "./amazon";
import { InvError } from "./inventory";
import { DAY_MS, addDays, dayOf, dayStart, parseCsv, round2 } from "./util";

const need = (c: any, m: string) => { if (!c) throw new InvError(m); };
const n = (v: any) => { const x = Number(String(v ?? "").replace(/[$,\s%]/g, "")); return Number.isFinite(x) ? x : 0; };
const r4 = (x: number) => Math.round(x * 10000) / 10000;
export const FIN_START = "2025-06-01";

// ======================================================================
// Amazon transactions → fin_daily
// ======================================================================
const WRAPPERS = new Set(["Sales", "Expenses", "Fees", "Other"]);
type Agg = Map<string, { amount: number; qty: number; n: number }>;
const addAgg = (agg: Agg, sku: string, cat: string, amount: number, qty = 0) => {
  const k = sku + "\u0001" + cat;
  const cur = agg.get(k) || { amount: 0, qty: 0, n: 0 };
  cur.amount += amount; cur.qty += qty; cur.n++;
  agg.set(k, cur);
};
const amt = (b: any) => Number(b?.breakdownAmount?.currencyAmount ?? b?.currencyAmount ?? 0) || 0;

/** Flattens one transaction into (sku, category, amount) sums. Item-level breakdowns when there are any (the
 *  transaction-level ones repeat them), else the transaction-level ones, else the total. */
export function flattenTx(tx: any, agg: Agg) {
  const type = String(tx.transactionType || "Other");
  const desc = String(tx.description || "").trim();
  const leafs = (list: any[], sku: string) => {
    for (const b of list || []) {
      const top = String(b.breakdownType || "");
      const kids = b.breakdowns || [];
      if (WRAPPERS.has(top) && kids.length) { leafs(kids, sku); continue; }
      if (kids.length && !(kids.length === 1 && kids[0].breakdownType === "Base")) {
        for (const c of kids) addAgg(agg, sku, `${type}|${top}|${c.breakdownType || ""}`, amt(c));
      } else addAgg(agg, sku, `${type}|${top}|`, amt(b));
    }
  };
  const items = (tx.items || []).filter((it: any) => (it.breakdowns || []).length || it.totalAmount);
  if (items.length) {
    for (const it of items) {
      const ctx = (it.contexts || []).find((c: any) => c.sku || c.asin) || {};
      const sku = String(ctx.sku || "");
      const qty = Number(ctx.quantityShipped ?? ctx.quantity ?? 0) || 0;
      if (qty) addAgg(agg, sku, `${type}|_units|`, 0, qty);
      if ((it.breakdowns || []).length) leafs(it.breakdowns, sku);
      else addAgg(agg, sku, `${type}|${desc || "Total"}|`, Number(it.totalAmount?.currencyAmount || 0));
    }
    return;
  }
  const ctx = (tx.contexts || []).find((c: any) => c.sku) || {};
  if ((tx.breakdowns || []).length) leafs(tx.breakdowns, String(ctx.sku || ""));
  else addAgg(agg, String(ctx.sku || ""), `${type}|${desc || "Total"}|`, Number(tx.totalAmount?.currencyAmount || 0));
}

// ---- Finances v0 (listFinancialEvents): page size can be set, so every response stays small ----
const money0 = (x: any) => Number(x?.CurrencyAmount ?? 0) || 0;
const ITEM_LISTS: [string, string, string][] = [
  ["ItemChargeList", "ChargeType", "ChargeAmount"], ["ItemChargeAdjustmentList", "ChargeType", "ChargeAmount"],
  ["ItemFeeList", "FeeType", "FeeAmount"], ["ItemFeeAdjustmentList", "FeeType", "FeeAmount"],
  ["PromotionList", "PromotionType", "PromotionAmount"], ["PromotionAdjustmentList", "PromotionType", "PromotionAmount"],
];
const ORDER_LISTS: [string, string, string][] = [
  ["OrderChargeList", "ChargeType", "ChargeAmount"], ["OrderChargeAdjustmentList", "ChargeType", "ChargeAmount"],
  ["ShipmentFeeList", "FeeType", "FeeAmount"], ["ShipmentFeeAdjustmentList", "FeeType", "FeeAmount"],
  ["OrderFeeList", "FeeType", "FeeAmount"], ["OrderFeeAdjustmentList", "FeeType", "FeeAmount"], ["DirectPaymentList", "DirectPaymentType", "DirectPaymentAmount"],
];
const container = (list: string) => /Charge/.test(list) ? "ItemCharge" : /Fee/.test(list) ? "ItemFee" : /Promotion/.test(list) ? "Promotion" : "Other";

/** One v0 FinancialEvents page → (sku, category, amount) sums. Categories: "<EventType>|<kind>|<name>". */
export function flattenV0(fe: any, agg: Agg) {
  for (const [listKey, events] of Object.entries(fe || {})) {
    if (!Array.isArray(events) || !events.length) continue;
    const T = listKey.replace(/EventList$/, "");
    for (const ev of events as any[]) {
      if (/^(Shipment|Refund|GuaranteeClaim|Chargeback)$/.test(T)) {
        const items = ev.ShipmentItemList || ev.ShipmentItemAdjustmentList || [];
        for (const it of items) {
          const sku = String(it.SellerSKU || "");
          const q = Math.abs(Number(it.QuantityShipped ?? it.Quantity ?? 0) || 0);
          if (q) addAgg(agg, sku, `${T}|_units|`, 0, q);
          for (const [lk, tk, ak] of ITEM_LISTS) for (const x of it[lk] || []) { const v = money0(x[ak]); if (v) addAgg(agg, sku, `${T}|${container(lk)}|${x[tk] || "Other"}`, v); }
          for (const tw of it.ItemTaxWithheldList || []) for (const x of tw.TaxesWithheld || []) { const v = money0(x.ChargeAmount); if (v) addAgg(agg, sku, `${T}|TaxWithheld|${x.ChargeType || "Tax"}`, v); }
        }
        for (const [lk, tk, ak] of ORDER_LISTS) for (const x of ev[lk] || []) { const v = money0(x[ak]); if (v) addAgg(agg, "", `${T}|${container(lk)}|${x[tk] || "Other"}`, v); }
      } else if (T === "ServiceFee") {
        const sku = String(ev.SellerSKU || "");
        for (const x of ev.FeeList || []) { const v = money0(x.FeeAmount); if (v) addAgg(agg, sku, `ServiceFee|${x.FeeType || "Fee"}|${ev.FeeReason || ""}`.slice(0, 160), v); }
      } else if (T === "Adjustment") {
        const items = ev.AdjustmentItemList || [];
        const skus = [...new Set(items.map((i: any) => i.SellerSKU).filter(Boolean))];
        if (skus.length > 1) for (const i of items) addAgg(agg, String(i.SellerSKU || ""), `Adjustment|${ev.AdjustmentType || "Adjustment"}|`, money0(i.TotalAmount));
        else addAgg(agg, String(skus[0] || ""), `Adjustment|${ev.AdjustmentType || "Adjustment"}|`, money0(ev.AdjustmentAmount));
      } else if (T === "ProductAdsPayment") {
        addAgg(agg, "", `ProductAdsPayment|${ev.transactionType || "Charge"}|`, money0(ev.baseValue));
        if (money0(ev.taxValue)) addAgg(agg, "", `ProductAdsPayment|Tax|`, money0(ev.taxValue));
      } else if (T === "RemovalShipment" || T === "RemovalShipmentAdjustment") {
        for (const i of ev.RemovalShipmentItemList || ev.RemovalShipmentItemAdjustmentList || []) {
          const sku = String(i.SellerSKU || "");
          if (money0(i.Revenue || i.RevenueAdjustment)) addAgg(agg, sku, `${T}|Revenue|`, money0(i.Revenue || i.RevenueAdjustment));
          if (money0(i.FeeAmount)) addAgg(agg, sku, `${T}|RemovalFee|`, money0(i.FeeAmount));
          if (money0(i.TaxAmount || i.TaxAmountAdjustment)) addAgg(agg, sku, `${T}|Tax|`, money0(i.TaxAmount || i.TaxAmountAdjustment));
        }
      } else {
        // everything else (coupons, deals, Vine, liquidations, SAFE-T, retrocharges, debt recovery, capacity, imaging…):
        // record each top-level amount under its own name, plus fee/charge lists inside the event
        let any = false;
        for (const [k, v] of Object.entries(ev)) {
          if (v && typeof v === "object" && !Array.isArray(v) && "CurrencyAmount" in (v as any) && !/^Total|PerUnit|Balance/i.test(k)) { addAgg(agg, String(ev.SellerSKU || ev.SKU || ""), `${T}|${k}|${ev.FeeReason || ev.Reason || ev.TransactionType || ev.DealDescription || ""}`.slice(0, 160), money0(v)); any = true; }
        }
        for (const k of ["FeeList", "ChargeList", "ChargeComponents"]) for (const x of ev[k] || []) { const v = money0(x.FeeAmount || x.ChargeAmount); if (v) { addAgg(agg, String(ev.SellerSKU || ""), `${T}|${x.FeeType || x.ChargeType || k}|`, v); any = true; } }
        for (const k of ["FeeComponent", "ChargeComponent"]) { const x = ev[k]; const v = money0(x?.FeeAmount || x?.ChargeAmount); if (v) { addAgg(agg, String(ev.SellerSKU || ""), `${T}|${x.FeeType || x.ChargeType || k}|`, v); any = true; } }
        if (!any && money0(ev.TotalAmount)) addAgg(agg, String(ev.SellerSKU || ""), `${T}|${T}|`, money0(ev.TotalAmount));
      }
    }
  }
}

/** Pulls one LA-time day of financial events (resuming a half-done day), then replaces that day's rows. */
async function syncDay(S: Store, day: string, maxCalls: number): Promise<{ done: boolean; calls: number }> {
  const start = dayStart(day), end = Math.min(dayStart(addDays(day, 1)), Date.now() - 3 * 60_000);
  if (end <= start) return { done: true, calls: 0 };
  const part = S.setting("fin_partial", null);
  const agg: Agg = new Map(part && part.day === day ? part.agg : []);
  let token: string | undefined = part && part.day === day ? part.token : undefined, calls = 0, events = part && part.day === day ? part.events : 0;
  const size = Number(S.setting("fin_page_size", 16)) || 16;
  let more = true;
  while (more) {
    if (calls >= maxCalls) { S.setSetting("fin_partial", { day, token, agg: [...agg], events }); return { done: false, calls }; }
    const q: Record<string, string | number> = token ? { NextToken: token } : { PostedAfter: new Date(start).toISOString(), PostedBefore: new Date(end).toISOString(), MaxResultsPerPage: size };
    let b: any;
    try { b = await S.amz.ok("GET", "/finances/v0/financialEvents", q); }
    catch (e: any) {
      if (/next ?token|TTL|expired|invalid/i.test(e.message) && token) {
        // the saved page token ran out between runs: start this day again from the first page
        S.setSetting("fin_partial", null); agg.clear(); events = 0; token = undefined; calls++;
        continue;
      }
      throw e;
    }
    calls++;
    if (b?.raw) { S.setSetting("fin_page_size", Math.max(3, Math.floor(size / 2))); S.setSetting("fin_partial", null); throw new Error(`response too large for ${day}; page size lowered to ${Math.max(3, Math.floor(size / 2))}`); }
    const p = b?.payload || b || {};
    const fe = p.FinancialEvents || {};
    for (const v of Object.values(fe)) if (Array.isArray(v)) events += v.length;
    flattenV0(fe, agg);
    token = p.NextToken || undefined;
    more = !!token;
    if (token) await new Promise((r) => setTimeout(r, 2050)); // 0.5 requests / second
  }
  S.ctx.storage.transactionSync(() => {
    S.run(`DELETE FROM fin_daily WHERE day=?`, day);
    for (const [k, v] of agg) {
      if (!v.amount && !v.qty) continue;
      const [sku, cat] = k.split("\u0001");
      S.run(`INSERT INTO fin_daily (day, sku, cat, amount, qty, n) VALUES (?,?,?,?,?,?)`, day, sku, cat, r4(v.amount), v.qty, v.n);
    }
    S.run(`INSERT OR REPLACE INTO fin_days (day, fetched_at, tx, deferred, deferred_n) VALUES (?,?,?,0,2)`, day, Date.now(), events); // deferred_n=2: written by the v0 sync
    S.setSetting("fin_partial", null);
  });
  return { done: true, calls };
}

/** Background job: backfill from FIN_START (newest days first), then keep the last week fresh. */
export async function financeTick(S: Store): Promise<string | false> {
  if (!S.setting("fin_v0", 0)) { // first run with Finances v0: drop what the first attempt stored
    S.run(`DELETE FROM fin_daily`); S.run(`DELETE FROM fin_days`); S.setSetting("fin_partial", null); S.setSetting("fin_v0", 1);
  }
  const cfg = { start: FIN_START, ...S.setting("fin_sync", {}) };
  const today = S.salesToday();
  // only days stored by this sync count (deferred_n=2); anything else is redone
  const have = new Map(S.all(`SELECT day, fetched_at, tx FROM fin_days WHERE day >= ? AND (deferred_n=2 OR tx < 0)`, cfg.start).map((r) => [r.day, r]));
  const todo: string[] = [], fresh: string[] = [];
  for (let d = today; d >= cfg.start; d = addDays(d, -1)) {
    const row = have.get(d), f = row?.fetched_at;
    const age = f ? Date.now() - f : Infinity;
    if (row && row.tx < 0) { if (age > 3600_000) todo.push(d); continue; } // failed: retry after an hour
    const recent = d >= addDays(today, -7);
    // today every hour, the last week every 6 hours (Amazon keeps releasing deferred money), older days once (+ refresh after 3 days)
    const settled = dayStart(addDays(d, 3)); // Amazon finishes posting a day's money within a few days
    if (!f) fresh.push(d);
    else if ((d === today && age > 3600_000) || (recent && age > 6 * 3600_000) || (d >= addDays(today, -30) && f < settled && Date.now() > settled)) todo.push(d);
  }
  // today first, then days never loaded (newest first), then refreshes of recent days
  if (todo[0] === today) todo.splice(0, 1, today, ...fresh); else todo.unshift(...fresh);
  const part = S.setting("fin_partial", null);
  if (part && todo.includes(part.day)) { todo.splice(todo.indexOf(part.day), 1); todo.unshift(part.day); }
  if (!todo.length) return "up to date";
  const perRun = Number(S.setting("fin_calls_per_run", 100)) || 100;
  let budget = perRun, done = 0;
  const t0 = Date.now();
  for (const d of todo) {
    if (budget < 2 || Date.now() - t0 > 230_000) break;
    try {
      const r = await syncDay(S, d, 400); // a day always finishes in one run (Amazon's page tokens don't survive until the next)
      budget -= r.calls;
      if (!r.done) break;
      done++;
    } catch (e: any) {
      if (e instanceof RateLimited) break;
      if (/CPU time/i.test(e.message)) { console.error("finance", d, "CPU limit — stopping this run"); S.setSetting("fin_calls_per_run", Math.max(8, Math.floor((perRun - budget) / 2) || 8)); break; }
      S.log("finance", `${d}: ${e.message}`); console.error("finance", d, e.message);
      S.run(`INSERT OR REPLACE INTO fin_days (day, fetched_at, tx, deferred, deferred_n) VALUES (?,?,-1,0,2)`, d, Date.now());
    }
  }
  S.setSetting("fin_progress", { remaining: todo.length - done, at: Date.now() });
  console.log("finance", JSON.stringify({ done, remaining: todo.length - done, rows: S.one(`SELECT COUNT(*) c FROM fin_daily`).c }));
  return todo.length - done > 0 ? false : `${done} days synced`;
}

// ======================================================================
// Category → P&L line
// ======================================================================
const human = (s: string) => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
export const GROUPS: [string, string][] = [
  ["sales", "Sales"], ["promos", "Promotions & discounts"], ["refunds", "Refunds"],
  ["selling_fees", "Referral & selling fees"], ["fba_fees", "FBA fulfillment fees"], ["refund_fees", "Refund fees"],
  ["storage_fees", "Storage fees"], ["inbound_fees", "Inbound, placement & prep fees"], ["account_fees", "Subscription & service fees"],
  ["other_fees", "Other Amazon charges"], ["reimburse", "Reimbursements & adjustments"], ["ads", "Advertising"],
  ["tax", "Sales tax (collected & remitted by Amazon — excluded)"], ["payout", "Payouts & reserves (excluded)"],
];
export function classify(cat: string): { g: string; label: string } {
  let [t, a = "", b = ""] = cat.split("|");
  if (a === "ItemCharge" || a === "ItemFee") { a = b; b = ""; } // Finances v0 names
  if (a === "Promotion") return /Refund|Chargeback|GuaranteeClaim/i.test(t) ? { g: "refunds", label: "Promotions returned on refunds" } : { g: "promos", label: "Promotions (coupons, Subscribe & Save, deals)" };
  const all = `${t} ${a} ${b}`;
  if (a === "_units") return { g: "units", label: "Units" };
  if (/tax/i.test(a) || /tax/i.test(b)) return { g: "tax", label: human(b || a) };
  if (/Transfer|Disburse|Payout|DebtRecovery|DebtPayment|ReserveEvent|ReserveDebit|ReserveCredit|LoanServicing|PaymentRetraction|Withdraw/i.test(`${t} ${a}`)) return { g: "payout", label: human(`${t} ${b || a}`) };
  if (/ProductAds|Advertis|Sponsored|AdsPayment|CostOfAdvertising/i.test(all)) return { g: "ads", label: "Amazon Ads charged to seller account" };
  const refundish = /Refund|Chargeback|GuaranteeClaim|AtoZ|A-to-z/i.test(t);
  if (/^(ProductCharges|Principal|ItemPrice)$/i.test(a)) return refundish ? { g: "refunds", label: "Refunded sales" } : { g: "sales", label: "Product sales" };
  if (/^(Shipping|ShippingCharges|GiftWrap|GiftWrapCharges|ShippingCharge)$/i.test(a)) return refundish ? { g: "refunds", label: "Refunded shipping & gift wrap" } : { g: "sales", label: "Shipping & gift wrap credits" };
  if (/Promo|Discount|Rebate|Coupon(?!Fee)/i.test(a) && !/Fee/i.test(b)) return refundish ? { g: "refunds", label: "Promotions returned on refunds" } : { g: "promos", label: human(b && b !== a ? `${a} · ${b}` : a) };
  if (/Reimburs|SAFE|Warehouse_?Lost|Warehouse_?Damage|Liquidation|FreeReplacement|Compensat|MissingFromInbound|LostInbound|Lost_?Inbound|Damaged/i.test(all) || (t === "Adjustment" && !/Postage|Fee|Charge|Debt|Reserve/i.test(a))) return { g: "reimburse", label: human((b || a || t).replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())) };
  if (refundish) { const nm = b || a; return { g: "refund_fees", label: /RefundCommission/i.test(nm) ? "Refund administration fee" : /Commission/i.test(nm) ? "Referral fee returned on refunds" : /FBA|Fulfil/i.test(nm) ? "FBA fee returned on refunds" : human(nm) }; }
  if (/Commission|Referral|ClosingFee|VariableClosing|DigitalServicesFee/i.test(`${a} ${b}`)) return { g: "selling_fees", label: /Closing/i.test(b) ? "Closing fees" : /DigitalServices/i.test(b) ? "Digital services fee" : "Referral fees" };
  if (/FBAPerUnit|FBAPerOrder|Fulfil|FBAWeight|PickAndPack|WeightBased|FBATransactionFee|ShippingChargeback|ShippingHB/i.test(`${a} ${b}`)) return { g: "fba_fees", label: /Chargeback|ShippingHB/i.test(b) ? human(b) : "FBA fulfillment fees" };
  if (/Storage|LongTerm|AgedInventory|Overage|CapacityFee|Utilization/i.test(all)) return { g: "storage_fees", label: human(b || a || t) };
  if (/Inbound|Placement|Transportation|Prep|Label|Partnered|Carrier|Defect|LowInventory|LowLevel/i.test(all)) return { g: "inbound_fees", label: human(b || a || t) };
  if (/Subscription|ServiceFee|Service Fee|Vine|Deal|Coupon|Lightning|PrimeExclusive|Brand/i.test(all)) return { g: "account_fees", label: human(b || a || t) };
  if (/Removal|Disposal|Return|Retrocharge|RetroCharge|Adjustment|Debt|Fee|Charge/i.test(all)) return { g: "other_fees", label: human(b && !/^Base$/.test(b) ? `${a} · ${b}` : `${t} · ${a}`) };
  return { g: "other_fees", label: human(`${t} ${a} ${b}`) };
}

// ======================================================================
// FIFO cost of goods
// ======================================================================
export interface Fifo {
  at: number; start: string;
  /** product → day → unit cost of the units sold that day (or the next unit in line on days without sales) */
  dayCost: Map<number, { days: string[]; costs: number[] }>;
  remaining: Map<number, { qty: number; value: number }>;
  uncovered: Map<number, number>;
  layers: number; skuParts: Map<string, { productId: number; qty: number }[]>;
}
let fifoCache: { key: string; fifo: Fifo } | null = null;
export function invalidateFifo() { fifoCache = null; }

function layerDay(p: any, today: string) {
  if (p.received_at) return dayOf(p.received_at);
  if (p.expected_on && /^\d{4}-\d{2}-\d{2}/.test(p.expected_on) && p.expected_on <= today) return p.expected_on.slice(0, 10);
  return dayOf(p.submitted_at || p.created_at || Date.now());
}

export function fifo(S: Store): Fifo {
  const key = [S.one(`SELECT COUNT(*) c, COALESCE(MAX(id),0) m, COALESCE(SUM(received),0) r FROM po_items`), S.one(`SELECT COUNT(*) c, COALESCE(SUM(qty),0) q FROM inv_mappings`),
    S.one(`SELECT MAX(day) d, COUNT(*) c FROM sales_daily WHERE day >= ?`, addDays(S.salesToday(), -3)), S.setting("fifo_opening_days", 90)].map((x) => JSON.stringify(x)).join("|");
  if (fifoCache && fifoCache.key === key && Date.now() - fifoCache.fifo.at < 30 * 60_000) return fifoCache.fifo;
  const today = S.salesToday();
  // ---- layers (landed cost per received unit) ----
  const lines = S.all(`SELECT i.product_id, i.qty, i.received, i.price, i.discount, i.extra_cost, p.id po, p.status, p.created_at, p.submitted_at, p.received_at, p.expected_on,
                         COALESCE(p.shipping_cost,0) + COALESCE(p.other_cost,0) - COALESCE(p.discount,0) hdr
                       FROM po_items i JOIN purchase_orders p ON p.id=i.po_id WHERE p.status NOT IN ('Deleted','Draft')`);
  const poVal = new Map<number, number>();
  for (const l of lines) poVal.set(l.po, (poVal.get(l.po) || 0) + l.qty * l.price);
  const layers = new Map<number, { day: string; qty: number; cost: number; po: number }[]>();
  let nLayers = 0;
  for (const l of lines) {
    if (!l.product_id) continue;
    const units = l.received > 0 ? l.received : l.status === "Closed" ? l.qty : 0;
    if (!(units > 0) || !(l.qty > 0)) continue;
    const share = (poVal.get(l.po) || 0) > 0 ? (l.qty * l.price) / poVal.get(l.po)! : 0;
    const cost = l.price + ((l.extra_cost || 0) - (l.discount || 0)) / l.qty + (l.hdr * share) / l.qty;
    if (!layers.has(l.product_id)) layers.set(l.product_id, []);
    layers.get(l.product_id)!.push({ day: layerDay(l, today), qty: units, cost: Math.max(0, cost), po: l.po });
    nLayers++;
  }
  for (const ls of layers.values()) ls.sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.po - b.po);
  // ---- units sold per product per day (kits split into parts) ----
  const skuParts = new Map<string, { productId: number; qty: number }[]>();
  for (const m of S.all(`SELECT sku, product_id, qty FROM inv_mappings`)) { if (!skuParts.has(m.sku)) skuParts.set(m.sku, []); skuParts.get(m.sku)!.push({ productId: m.product_id, qty: m.qty }); }
  const sold = new Map<number, Map<string, number>>();
  const start = S.one(`SELECT MIN(day) d FROM sales_daily WHERE units > 0`)?.d || today;
  for (const r of S.all(`SELECT day, sku, SUM(units) u FROM sales_daily WHERE units > 0 GROUP BY day, sku`)) {
    for (const p of skuParts.get(r.sku) || []) {
      if (!sold.has(p.productId)) sold.set(p.productId, new Map());
      const m = sold.get(p.productId)!; m.set(r.day, (m.get(r.day) || 0) + r.u * p.qty);
    }
  }
  // ---- opening stock: of the layers bought before sales history starts, keep the newest ones covering N days of sales ----
  const openDays = Number(S.setting("fifo_opening_days", 90)) || 90;
  const dayCost = new Map<number, { days: string[]; costs: number[] }>();
  const remaining = new Map<number, { qty: number; value: number }>(), uncovered = new Map<number, number>();
  const pids = new Set<number>([...layers.keys(), ...sold.keys()]);
  for (const pid of pids) {
    let ls = (layers.get(pid) || []).map((x) => ({ ...x }));
    const s = sold.get(pid) || new Map<string, number>();
    const pre = ls.filter((x) => x.day < start);
    if (pre.length) {
      let want = 0; for (const [d, u] of s) if (d < addDays(start, openDays)) want += u;
      const keep: typeof ls = [];
      for (let i = pre.length - 1; i >= 0 && (want > 0 || !keep.length); i--) { keep.unshift(pre[i]); want -= pre[i].qty; } // at least the latest purchase
      ls = [...keep.map((x) => ({ ...x, day: start })), ...ls.filter((x) => x.day >= start)];
    }
    const days = [...new Set([...s.keys(), ...ls.map((x) => x.day)])].sort();
    const out = { days: [] as string[], costs: [] as number[] };
    let li = 0, avail: typeof ls = [], lastCost = ls[0]?.cost ?? null, miss = 0;
    for (const d of days) {
      while (li < ls.length && ls[li].day <= d) avail.push({ ...ls[li++] });
      let u = s.get(d) || 0, cost = 0, units = u;
      while (u > 0 && avail.length) {
        const take = Math.min(u, avail[0].qty);
        cost += take * avail[0].cost; lastCost = avail[0].cost; u -= take; avail[0].qty -= take;
        if (avail[0].qty <= 1e-9) avail.shift();
      }
      if (u > 0) { // sold more than was bought: price the rest at the next purchase (or the last one)
        const c = li < ls.length ? ls[li].cost : lastCost ?? 0;
        cost += u * c; miss += u;
      }
      out.days.push(d);
      out.costs.push(units ? cost / units : (avail[0]?.cost ?? (li < ls.length ? ls[li].cost : lastCost ?? 0)));
    }
    dayCost.set(pid, out);
    remaining.set(pid, { qty: avail.reduce((a, x) => a + x.qty, 0) + ls.slice(li).reduce((a, x) => a + x.qty, 0), value: avail.reduce((a, x) => a + x.qty * x.cost, 0) + ls.slice(li).reduce((a, x) => a + x.qty * x.cost, 0) });
    if (miss) uncovered.set(pid, miss);
  }
  const f: Fifo = { at: Date.now(), start, dayCost, remaining, uncovered, layers: nLayers, skuParts };
  fifoCache = { key, fifo: f };
  return f;
}

/** Unit cost of a product on a day (binary search in its FIFO day list). */
function productCostOn(f: Fifo, pid: number, day: string): number | null {
  const dc = f.dayCost.get(pid);
  if (!dc || !dc.days.length) return null;
  let lo = 0, hi = dc.days.length - 1, ans = 0;
  if (day < dc.days[0]) return dc.costs[0];
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dc.days[mid] <= day) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return dc.costs[ans];
}
export function skuCostOn(S: Store, f: Fifo, sku: string, day: string, manual: Map<string, number>): { cost: number | null; source: string } {
  const parts = f.skuParts.get(sku);
  if (parts?.length) {
    let c = 0;
    for (const p of parts) { const x = productCostOn(f, p.productId, day); if (x === null) return manual.has(sku) ? { cost: manual.get(sku)!, source: "manual" } : { cost: null, source: "no purchases" }; c += x * p.qty; }
    return { cost: c, source: "fifo" };
  }
  return manual.has(sku) ? { cost: manual.get(sku)!, source: "manual" } : { cost: null, source: "not mapped" };
}

/** Writes FIFO average cost of the units still in stock onto each product (used for stock value & SKU costs). */
export function applyFifoAvgCost(S: Store) {
  const f = fifo(S);
  let n = 0;
  const cur = new Map(S.all(`SELECT id, avg_cost FROM inv_products`).map((r) => [r.id, r.avg_cost]));
  S.ctx.storage.transactionSync(() => {
    for (const [pid, r] of f.remaining) {
      if (!(r.qty > 0) || !cur.has(pid)) continue;
      const avg = r4(r.value / r.qty);
      if (Math.abs((cur.get(pid) || 0) - avg) > 0.00005) { S.run(`UPDATE inv_products SET avg_cost=?, updated_at=? WHERE id=?`, avg, Date.now(), pid); n++; }
    }
  });
  return n;
}

// ======================================================================
// Expenses & ads
// ======================================================================
export function expenseDays(e: any, from: string, to: string): { day: string; amount: number }[] {
  const out: { day: string; amount: number }[] = [];
  const s = e.start_day, end = e.end_day && e.end_day < to ? e.end_day : to;
  if (!s) return out;
  if (e.repeat === "once" || !e.repeat) { if (s >= from && s <= to) out.push({ day: s, amount: e.amount }); return out; }
  if (e.repeat === "spread") { // amount per month spread evenly over the days
    for (let d = s > from ? s : from; d <= end; d = addDays(d, 1)) {
      const [y, m] = d.split("-").map(Number);
      out.push({ day: d, amount: e.amount / new Date(Date.UTC(y, m, 0)).getUTCDate() });
    }
    return out;
  }
  let d = s, i = 0;
  while (d <= end && i < 5000) {
    if (d >= from) out.push({ day: d, amount: e.amount });
    i++;
    if (e.repeat === "daily") d = addDays(s, i);
    else if (e.repeat === "weekly") d = addDays(s, 7 * i);
    else if (e.repeat === "yearly") { const [y, mo, dd] = s.split("-").map(Number); d = new Date(Date.UTC(y + i, mo - 1, dd)).toISOString().slice(0, 10); }
    else { const [y, mo, dd] = s.split("-").map(Number); const t = new Date(Date.UTC(y, mo - 1 + i, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(dd, last))).toISOString().slice(0, 10); }
  }
  return out;
}

export function importAds(S: Store, csv: string, user: string) {
  const rows = parseCsv(String(csv || "").replace(/^﻿/, ""));
  need(rows.length > 1, "The file is empty.");
  const h = rows[0].map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const col = (...k: string[]) => h.findIndex((x) => k.some((y) => x === y || x.startsWith(y)));
  const cd = col("date", "startdate", "day"), cs = col("advertisedsku", "sku"), csp = col("spend", "cost", "totalcost"),
    csa = col("7daytotalsales", "14daytotalsales", "sales", "attributedsales"), co = col("7daytotalorders", "14daytotalorders", "orders"), cc = col("clicks"), ci = col("impressions");
  need(cd >= 0 && csp >= 0, "The file needs a Date and a Spend column (Sponsored Products → Advertised product report, daily).");
  const agg = new Map<string, any>();
  for (const r of rows.slice(1)) {
    const t = Date.parse(r[cd]); if (!Number.isFinite(t)) continue;
    const day = new Date(t).toISOString().slice(0, 10), sku = cs >= 0 ? (r[cs] || "").trim() : "";
    const k = day + "\u0001" + sku;
    const a = agg.get(k) || { day, sku, spend: 0, sales: 0, orders: 0, clicks: 0, impressions: 0 };
    a.spend += n(r[csp]); if (csa >= 0) a.sales += n(r[csa]); if (co >= 0) a.orders += n(r[co]); if (cc >= 0) a.clicks += n(r[cc]); if (ci >= 0) a.impressions += n(r[ci]);
    agg.set(k, a);
  }
  need(agg.size, "No dated rows found.");
  const days = [...new Set([...agg.values()].map((a) => a.day))];
  S.ctx.storage.transactionSync(() => {
    for (const d of days) S.run(`DELETE FROM ad_daily WHERE day=? AND source='upload'`, d);
    for (const a of agg.values()) S.run(`INSERT OR REPLACE INTO ad_daily (day, sku, spend, sales, orders, clicks, impressions, source) VALUES (?,?,?,?,?,?,?,'upload')`,
      a.day, a.sku, round2(a.spend), round2(a.sales), a.orders, a.clicks, a.impressions);
  });
  S.audit(user, "ads.import", { rows: agg.size, days: days.length });
  return { added: agg.size, updated: 0, skipped: 0, days: days.length, from: days.sort()[0], to: days.sort().slice(-1)[0], spend: round2([...agg.values()].reduce((x, a) => x + a.spend, 0)) };
}

// ======================================================================
// The P&L
// ======================================================================
const periodKey = (day: string, g: string) => {
  if (g === "month") return day.slice(0, 7);
  if (g === "week") { const t = Date.parse(day + "T00:00:00Z"); const wd = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - wd * DAY_MS).toISOString().slice(0, 10); }
  if (g === "year") return day.slice(0, 4);
  return day;
};

export function pnl(S: Store, from: string, to: string, group: string) {
  const f = fifo(S);
  const manual = new Map<string, number>(S.all(`SELECT sku, cogs FROM products WHERE cogs IS NOT NULL`).map((r) => [r.sku, r.cogs]));
  const fin = S.all(`SELECT day, sku, cat, amount, qty FROM fin_daily WHERE day >= ? AND day <= ?`, from, to);
  // advertising per day: the Amazon Ads API when it has that day, else an uploaded report, else ad charges in the seller account
  const apiDays = new Set(S.all(`SELECT DISTINCT day FROM ad_api WHERE day >= ? AND day <= ?`, from, to).map((r) => r.day));
  const ads = [...S.all(`SELECT day, sku, SUM(spend) spend, SUM(sales) sales, SUM(clicks) clicks, SUM(impressions) impressions, SUM(orders) orders FROM ad_api WHERE day >= ? AND day <= ? GROUP BY day, sku`, from, to),
    ...S.all(`SELECT day, sku, spend, sales, clicks, impressions, orders FROM ad_daily WHERE day >= ? AND day <= ?`, from, to).filter((r) => !apiDays.has(r.day))];
  const adDays = new Set(ads.map((r) => r.day));
  const titles = new Map(S.all(`SELECT sku, title, asin, image FROM products`).map((r) => [r.sku, r]));
  const L = (): any => ({ sales: 0, promos: 0, refunds: 0, selling_fees: 0, fba_fees: 0, refund_fees: 0, storage_fees: 0, inbound_fees: 0, account_fees: 0, other_fees: 0,
    reimburse: 0, ads: 0, cogs: 0, expenses: 0, units: 0, refundUnits: 0, orders: 0 });
  const tot = L(), per = new Map<string, any>(), bySku = new Map<string, any>();
  const cats = new Map<string, { cat: string; g: string; label: string; amount: number; n: number }>();
  const add = (o: any, k: string, v: number) => { o[k] = (o[k] || 0) + v; };
  const P = (d: string) => { const k = periodKey(d, group); if (!per.has(k)) per.set(k, L()); return per.get(k); };
  const K = (sku: string) => { if (!bySku.has(sku)) bySku.set(sku, { ...L(), sku }); return bySku.get(sku); };
  const noCost = new Map<string, number>();
  for (const r of fin) {
    const c = classify(r.cat);
    if (c.g === "units") {
      if (/^Shipment\|/.test(r.cat)) {
        add(tot, "units", r.qty); add(P(r.day), "units", r.qty); add(K(r.sku), "units", r.qty);
        // FIFO cost of these units on that day
        const sc = skuCostOn(S, f, r.sku, r.day, manual);
        if (sc.cost === null) noCost.set(r.sku, (noCost.get(r.sku) || 0) + r.qty);
        const v = -(sc.cost || 0) * r.qty;
        add(tot, "cogs", v); add(P(r.day), "cogs", v); add(K(r.sku), "cogs", v);
      } else if (/Refund/.test(r.cat)) { add(tot, "refundUnits", r.qty); add(K(r.sku), "refundUnits", r.qty); }
      continue;
    }
    const key = r.cat;
    const ce = cats.get(key) || { cat: key, g: c.g, label: c.label, amount: 0, n: 0 };
    ce.amount += r.amount; ce.n++; cats.set(key, ce);
    if (c.g === "tax" || c.g === "payout") continue;
    if (c.g === "ads" && adDays.has(r.day)) continue; // that day's ads come from the Amazon Ads data instead
    add(tot, c.g, r.amount); add(P(r.day), c.g, r.amount); add(K(r.sku || "(account level)"), c.g, r.amount);
  }
  for (const a of ads) { add(tot, "ads", -a.spend); add(P(a.day), "ads", -a.spend); add(K(a.sku || "(account level)"), "ads", -a.spend); }
  const expCats = new Map<string, number>();
  for (const e of S.all(`SELECT * FROM expenses`)) for (const x of expenseDays(e, from, to)) {
    add(tot, "expenses", -x.amount); add(P(x.day), "expenses", -x.amount);
    const k = e.category || "Other"; expCats.set(k, (expCats.get(k) || 0) - x.amount);
  }
  const finish = (o: any) => {
    o.netSales = o.sales + o.promos + o.refunds;
    o.amazonFees = o.selling_fees + o.fba_fees + o.refund_fees + o.storage_fees + o.inbound_fees + o.account_fees + o.other_fees + o.reimburse;
    o.grossProfit = o.netSales + o.amazonFees + o.cogs;
    o.netProfit = o.grossProfit + o.ads + o.expenses;
    o.margin = o.netSales ? o.netProfit / o.netSales : null;
    o.grossMargin = o.netSales ? o.grossProfit / o.netSales : null;
    o.roi = o.cogs ? o.netProfit / -o.cogs : null;
    o.tacos = o.netSales ? -o.ads / o.netSales : null;
    o.refundRate = o.units ? (o.refundUnits || 0) / o.units : null;
    o.perUnit = o.units ? o.netProfit / o.units : null;
    for (const k of Object.keys(o)) if (typeof o[k] === "number" && !/margin|roi|tacos|refundRate|perUnit/.test(k)) o[k] = round2(o[k]);
    return o;
  };
  finish(tot);
  const periods = [...per].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, v]) => ({ period: k, ...finish(v) }));
  const skus = [...bySku.values()].map((o) => { finish(o); const t = titles.get(o.sku) || {}; return { ...o, title: t.title || "", asin: t.asin || "", image: t.image || null }; });
  const syncedDays = S.all(`SELECT day, deferred, deferred_n FROM fin_days WHERE day >= ? AND day <= ? AND tx >= 0 AND deferred_n=2`, from, to);
  const span = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
  return {
    from, to, group, totals: tot, periods, skus, expenseCats: [...expCats].map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => a.amount - b.amount),
    categories: [...cats.values()].map((c) => ({ ...c, amount: round2(c.amount) })).sort((a, b) => a.g.localeCompare(b.g) || a.amount - b.amount),
    groups: GROUPS,
    coverage: { financeDays: syncedDays.length, days: span, deferred: round2(syncedDays.reduce((a, r) => a + (r.deferred || 0), 0)), progress: S.setting("fin_progress", null),
      adDays: adDays.size, noCost: [...noCost].map(([sku, units]) => ({ sku, units })).sort((a, b) => b.units - a.units), fifoStart: f.start, layers: f.layers },
  };
}

// ======================================================================
// routes
// ======================================================================
export async function financeRoutes(S: Store, request: Request, path: string, method: string, q: URLSearchParams, body: () => Promise<any>, who: string, role: string): Promise<any> {
  if (!/^\/api\/(pnl|expenses|ads|fifo|fin)\b/.test(path)) return undefined;
  const mgr = role === "admin" || role === "manager";
  if (path === "/api/pnl" && method === "GET") {
    const to = q.get("to") || addDays(S.salesToday(), -1), from = q.get("from") || addDays(to, -29);
    const r = pnl(S, from, to, q.get("group") || "day");
    if (q.get("compare") === "1") {
      const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
      const pt = addDays(from, -1), pf = addDays(pt, -(days - 1));
      (r as any).previous = { from: pf, to: pt, totals: pnl(S, pf, pt, "month").totals };
    }
    return r;
  }
  if (path === "/api/fin/status" && method === "GET") {
    return { start: FIN_START, progress: S.setting("fin_progress", null), days: S.one(`SELECT COUNT(*) c, MIN(day) a, MAX(day) b FROM fin_days`), rows: S.one(`SELECT COUNT(*) c FROM fin_daily`).c };
  }
  if (path === "/api/fin/resync" && method === "POST") {
    need(mgr, "Managers only.");
    const b = await body();
    if (b.from && b.to) S.run(`DELETE FROM fin_days WHERE day >= ? AND day <= ?`, b.from, b.to);
    S.run(`DELETE FROM jobs_state WHERE name='finance'`);
    return { ok: true };
  }
  if (path === "/api/fifo" && method === "GET") {
    const f = fifo(S);
    const prods = S.all(`SELECT id, name, title, image, avg_cost FROM inv_products WHERE active=1 ORDER BY name`);
    const today = S.salesToday();
    return {
      start: f.start, layers: f.layers, openingDays: S.setting("fifo_opening_days", 90),
      products: prods.map((p) => {
        const r = f.remaining.get(p.id) || { qty: 0, value: 0 };
        return { ...p, fifoQty: Math.round(r.qty), fifoValue: round2(r.value), fifoAvg: r.qty > 0 ? r4(r.value / r.qty) : null, costToday: (() => { const dc = f.dayCost.get(p.id); return dc && dc.costs.length ? r4(productCostOn(f, p.id, today) || 0) : null; })(), uncovered: Math.round(f.uncovered.get(p.id) || 0) };
      }),
    };
  }
  if (path === "/api/fifo/layers" && method === "GET") {
    const pid = Number(q.get("product"));
    return S.all(`SELECT p.id po, p.vendor_name, p.status, p.created_at, p.expected_on, p.received_at, i.qty, i.received, i.price, i.case_qty FROM po_items i JOIN purchase_orders p ON p.id=i.po_id
                  WHERE i.product_id=? AND p.status NOT IN ('Deleted','Draft') ORDER BY COALESCE(p.received_at, p.created_at) DESC LIMIT 200`, pid);
  }
  if (path === "/api/fifo/apply" && method === "POST") { need(mgr, "Managers only."); return { ok: true, updated: applyFifoAvgCost(S) }; }
  if (path === "/api/fifo/settings" && method === "PUT") { need(mgr, "Managers only."); const b = await body(); S.setSetting("fifo_opening_days", Math.max(0, Math.min(730, n(b.openingDays) || 90))); invalidateFifo(); return { ok: true }; }
  if (path === "/api/expenses" && method === "GET") return { expenses: S.all(`SELECT * FROM expenses ORDER BY start_day DESC, id DESC`), categories: [...new Set(["Trucking & freight", "Warehouse rent", "Wages", "Software", "Packaging & supplies", "Utilities", "Insurance", "Accounting & legal", "Other", ...S.all(`SELECT DISTINCT category c FROM expenses`).map((r) => r.c).filter(Boolean)])] };
  if (path === "/api/expenses" && method === "POST") {
    need(mgr, "Managers only.");
    const b = await body();
    need(String(b.name || "").trim(), "Give the expense a name.");
    need(/^\d{4}-\d{2}-\d{2}$/.test(b.startDay || ""), "Pick a date.");
    need(n(b.amount) !== 0, "Enter an amount.");
    const rep = ["once", "daily", "weekly", "monthly", "yearly", "spread"].includes(b.repeat) ? b.repeat : "once";
    const vals = [String(b.name).trim(), b.category || "Other", n(b.amount), b.startDay, b.endDay || null, rep, b.note || null];
    if (b.id) S.run(`UPDATE expenses SET name=?, category=?, amount=?, start_day=?, end_day=?, repeat=?, note=? WHERE id=?`, ...vals, b.id);
    else S.run(`INSERT INTO expenses (name, category, amount, start_day, end_day, repeat, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`, ...vals, who, Date.now());
    return { ok: true };
  }
  const em = path.match(/^\/api\/expenses\/(\d+)$/);
  if (em && method === "DELETE") { need(mgr, "Managers only."); S.run(`DELETE FROM expenses WHERE id=?`, Number(em[1])); return { ok: true }; }
  if (path === "/api/ads/import" && method === "POST") { need(mgr, "Managers only."); const b = await body(); return importAds(S, b.csv, who); }
  if (path === "/api/ads/summary" && method === "GET") return S.all(`SELECT substr(day,1,7) month, ROUND(SUM(spend),2) spend, ROUND(SUM(sales),2) sales, MIN(day) a, MAX(day) b, source FROM ad_daily GROUP BY month, source ORDER BY month DESC`);
  return undefined;
}
