// Send-to-FBA lists (replaces the "Ship to FBA Lists" Google Sheet):
//   the owner builds a list from FBA inventory status → the warehouse works each line through statuses
//   (Pending → Boxing → Labels printed → In Progress → Pallet; Need to order / Ordered / Backordered / Out Of Stock / Issue / Other)
//   → lines go into an FBA shipment plan. Pack settings per ASIN (style, units per case, units per pallet, priority)
//   give cases-to-pack and the pallet estimate (max 26 pallets per send by default).
import type { Store } from "./store";
import { createDraft } from "./shipping";
import { InvError } from "./inventory";
import { addDays, parseCsv } from "./util";

export const SEND_STATUSES = ["Pending", "Boxing", "Labels printed", "In Progress", "Pallet", "Need to order", "Ordered", "Backordered", "Out Of Stock", "Issue", "Other"];
export const STYLES = ["Packing", "Label Only"];
const AUTO = new Set(["Pending", "Need to order", "Ordered", "Out Of Stock"]);
const need = (c: any, m: string) => { if (!c) throw new InvError(m); };
const n = (v: any) => { const x = Number(String(v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(x) ? x : 0; };
const nn = (v: any) => (v === "" || v === null || v === undefined ? null : n(v));

export function sendSettings(S: Store) {
  return { maxPallets: 26, autoStatus: null as boolean | null, ...S.setting("send_settings", {}) };
}
/** Auto statuses only make sense once warehouse stock is being counted. */
function autoOn(S: Store) {
  const s = sendSettings(S);
  if (s.autoStatus !== null && s.autoStatus !== undefined) return !!s.autoStatus;
  return !!S.one(`SELECT 1 x FROM stock WHERE qty > 0 LIMIT 1`);
}

function packMap(S: Store) {
  return new Map<string, any>(S.all(`SELECT * FROM asin_pack`).map((r) => [r.asin, r]));
}

/** Lines whose shipment draft was deleted or cancelled become free to ship again. */
export function releaseDeadPlans(S: Store) {
  S.run(`UPDATE send_items SET plan_id=NULL WHERE plan_id IS NOT NULL AND (plan_id NOT IN (SELECT id FROM ship_plans) OR plan_id IN (SELECT id FROM ship_plans WHERE status='cancelled'))`);
}

/** Enriched lines of a list (or of every open list). */
export function listItems(S: Store, listId: number | null) {
  const items = S.all(`SELECT i.*, l.name list_name FROM send_items i JOIN send_lists l ON l.id=i.list_id
                       WHERE ${listId ? "i.list_id=?" : "l.status='open'"} ORDER BY COALESCE(i.sort, i.id)`, ...(listId ? [listId] : []));
  if (!items.length) return [];
  const skus = [...new Set(items.map((i) => i.sku))];
  const ph = skus.map(() => "?").join(",");
  const prod = new Map(S.all(`SELECT p.sku, p.asin, p.fnsku, p.title, p.image, p.price, i.fulfillable, i.total fba FROM products p LEFT JOIN inventory i ON i.sku=p.sku WHERE p.sku IN (${ph})`, ...skus).map((r) => [r.sku, r]));
  const y = addDays(S.salesToday(), -1);
  const sold = new Map(S.all(`SELECT sku, SUM(units) u FROM sales_daily WHERE day > ? AND day <= ? AND sku IN (${ph}) GROUP BY sku`, addDays(y, -30), y, ...skus).map((r) => [r.sku, r.u]));
  const maps = new Map<string, any[]>();
  for (const m of S.all(`SELECT m.sku, m.qty, p.id, p.name FROM inv_mappings m JOIN inv_products p ON p.id=m.product_id WHERE m.sku IN (${ph})`, ...skus)) {
    if (!maps.has(m.sku)) maps.set(m.sku, []); maps.get(m.sku)!.push(m);
  }
  const stock = new Map(S.all(`SELECT product_id, SUM(qty) q FROM stock GROUP BY product_id`).map((r) => [r.product_id, r.q]));
  const openPo = new Set(S.all(`SELECT DISTINCT i.product_id FROM po_items i JOIN purchase_orders p ON p.id=i.po_id WHERE p.status IN ('Draft','Working','Inbound','Receiving') AND i.qty > i.received`).map((r) => r.product_id));
  const pack = packMap(S);
  const plans = new Map<number, any>();
  for (const pid of new Set(items.map((i) => i.plan_id).filter(Boolean))) {
    const p = S.one(`SELECT id, name, status, data FROM ship_plans WHERE id=?`, pid);
    if (p) { let d: any = {}; try { d = JSON.parse(p.data || "{}"); } catch {} plans.set(pid, { id: p.id, name: p.name, status: p.status, fbaIds: (d.shipments || []).map((x: any) => x.confirmationId).filter(Boolean) }); }
  }
  return items.map((i) => {
    const p = prod.get(i.sku) || {}, pk = (p.asin && pack.get(p.asin)) || {};
    const caseUnits = pk.case_units || null, palletUnits = pk.pallet_units || null;
    const parts = (maps.get(i.sku) || []).map((m) => ({ productId: m.id, name: m.name, per: m.qty, need: m.qty * i.qty, onHand: stock.get(m.id) || 0, onPo: openPo.has(m.id) }));
    const l30 = sold.get(i.sku) || 0;
    const plan = i.plan_id ? plans.get(i.plan_id) : null;
    return {
      ...i, asin: p.asin || null, fnsku: p.fnsku || null, title: p.title || "", image: p.image || null, price: p.price ?? null,
      style: i.style || pk.style || null, styleDefault: pk.style || null, priority: i.priority ?? pk.priority ?? null,
      caseUnits, palletUnits, cases: caseUnits ? i.qty / caseUnits : null, pallets: palletUnits ? i.qty / palletUnits : null,
      parts, l30, perDay: l30 / 30, fba: p.fba ?? null, fulfillable: p.fulfillable ?? null,
      daysLeft: l30 ? Math.round(((p.fulfillable || 0) / (l30 / 30)) * 10) / 10 : null,
      plan, fbaIds: plan?.fbaIds || (i.fba_id ? [i.fba_id] : []),
    };
  });
}

/** Moves auto-managed lines between Pending / Need to order / Ordered from warehouse stock and open POs. */
export function applyAutoStatus(S: Store, items: any[], user = "system") {
  if (!autoOn(S)) return 0;
  // stock is shared between every open line, in list order
  const left = new Map<number, number>();
  let changed = 0;
  for (const i of items) {
    if (i.status_manual || !AUTO.has(i.status) || i.plan_id) continue;
    for (const p of i.parts) if (!left.has(p.productId)) left.set(p.productId, p.onHand);
    if (!i.parts.length) continue; // unmapped: leave it
    const short = i.parts.filter((p: any) => (left.get(p.productId) || 0) < p.need);
    let next = "Pending";
    if (short.length) next = short.every((p: any) => p.onPo) ? "Ordered" : "Need to order";
    else for (const p of i.parts) left.set(p.productId, (left.get(p.productId) || 0) - p.need);
    if (next !== i.status) {
      S.run(`UPDATE send_items SET status=?, updated_at=?, updated_by=? WHERE id=?`, next, Date.now(), user, i.id);
      i.status = next; changed++;
    }
  }
  return changed;
}

export function summary(items: any[], maxPallets: number) {
  const fbaIds = new Set(items.flatMap((i) => i.fbaIds));
  const pallets = items.reduce((a, i) => a + (i.pallets || 0), 0);
  const byStatus: Record<string, number> = {};
  for (const i of items) byStatus[i.status] = (byStatus[i.status] || 0) + 1;
  return {
    asins: new Set(items.map((i) => i.asin || i.sku)).size, lines: items.length, units: items.reduce((a, i) => a + i.qty, 0),
    cases: Math.round(items.reduce((a, i) => a + (i.cases || 0), 0) * 10) / 10, fbaIds: fbaIds.size, pallets: Math.round(pallets * 10) / 10,
    noPallet: items.filter((i) => !i.palletUnits).length, maxPallets, over: pallets > maxPallets, byStatus,
  };
}

/** Pasted lines "SKU qty" / "ASIN qty" (tab, comma or space before the qty). An ASIN with several SKUs
 *  goes to its active FBA SKU that sells most. */
export function parsePaste(S: Store, text: string) {
  const items: { sku: string; qty: number }[] = [], bad: { line: string; reason: string }[] = [], picked: { line: string; sku: string; of: number }[] = [];
  const y = addDays(S.salesToday(), -1);
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(.*?)[\t,;]+\s*(\d+(?:\.\d+)?)\s*$/) || line.match(/^(.*\S)\s+(\d+(?:\.\d+)?)$/);
    if (!m) { bad.push({ line, reason: "needs a quantity at the end" }); continue; }
    const id = m[1].trim().replace(/^["']|["']$/g, ""), qty = Math.round(Number(m[2]));
    if (!(qty > 0)) { bad.push({ line, reason: "quantity must be more than 0" }); continue; }
    let sku = S.one(`SELECT sku FROM products WHERE sku=?`, id)?.sku || S.one(`SELECT sku FROM products WHERE lower(sku)=lower(?)`, id)?.sku;
    if (!sku) {
      const c = S.all(`SELECT p.sku, p.status, p.fulfillment, COALESCE((SELECT SUM(units) FROM sales_daily s WHERE s.sku=p.sku AND s.day > ?), 0) u30
                       FROM products p WHERE p.asin=? OR p.fnsku=? ORDER BY (p.fulfillment='FBA') DESC, (p.status LIKE 'Active%') DESC, u30 DESC, p.sku`, addDays(y, -30), id.toUpperCase(), id.toUpperCase());
      if (!c.length) { bad.push({ line, reason: "unknown SKU / ASIN" }); continue; }
      sku = c[0].sku;
      if (c.length > 1) picked.push({ line, sku: sku!, of: c.length });
    }
    items.push({ sku: sku!, qty });
  }
  return { items, bad, picked };
}

function addItems(S: Store, listId: number, items: { sku: string; qty: number; style?: string; note?: string }[], user: string) {
  const now = Date.now();
  let sort = S.one(`SELECT COALESCE(MAX(sort), 0) m FROM send_items WHERE list_id=?`, listId).m;
  let added = 0, merged = 0;
  for (const it of items) {
    const sku = String(it.sku || "").trim(), qty = n(it.qty);
    if (!sku || !(qty > 0)) continue;
    const cur = S.one(`SELECT id FROM send_items WHERE list_id=? AND sku=? AND plan_id IS NULL`, listId, sku);
    if (cur) { S.run(`UPDATE send_items SET qty=qty+?, updated_at=?, updated_by=? WHERE id=?`, qty, now, user, cur.id); merged++; continue; }
    S.run(`INSERT INTO send_items (list_id, sku, qty, style, status, status_manual, note, sort, updated_at, updated_by) VALUES (?,?,?,?,'Pending',0,?,?,?,?)`,
      listId, sku, qty, it.style || null, it.note || null, ++sort, now, user);
    added++;
  }
  return { added, merged };
}

export async function sendRoutes(S: Store, request: Request, path: string, method: string, q: URLSearchParams, body: () => Promise<any>, who: string, role: string): Promise<any> {
  if (!path.startsWith("/api/send/")) return undefined;
  const isMgr = role === "admin" || role === "manager";

  if (path === "/api/send/check" && method === "POST") { const b = await body(); return parsePaste(S, b.text || ""); }
  if (path === "/api/send/lists" && method === "GET") {
    const lists = S.all(`SELECT l.*, (SELECT COUNT(*) FROM send_items WHERE list_id=l.id) lines, (SELECT COALESCE(SUM(qty),0) FROM send_items WHERE list_id=l.id) units
                         FROM send_lists l ORDER BY (l.status='open') DESC, l.id DESC LIMIT 300`);
    const st = S.all(`SELECT list_id, status, COUNT(*) c FROM send_items GROUP BY list_id, status`);
    for (const l of lists) l.byStatus = Object.fromEntries(st.filter((x) => x.list_id === l.id).map((x) => [x.status, x.c]));
    return { lists, statuses: SEND_STATUSES, settings: sendSettings(S) };
  }
  if (path === "/api/send/lists" && method === "POST") {
    const b = await body();
    let id = Number(b.listId) || 0;
    if (id) need(S.one(`SELECT 1 x FROM send_lists WHERE id=? AND status='open'`, id), "That list is closed.");
    else {
      const name = String(b.name || "").trim() || new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: S.tz() });
      S.run(`INSERT INTO send_lists (name, created_at, created_by, status, note) VALUES (?,?,?,'open',?)`, name, Date.now(), who, b.note || null);
      id = S.one(`SELECT MAX(id) id FROM send_lists`).id;
    }
    const pv = b.text ? parsePaste(S, b.text) : null;
    const r = addItems(S, id, pv ? pv.items : b.items || [], who);
    applyAutoStatus(S, listItems(S, id), who);
    S.audit(who, "send.add", { id, ...r });
    return { ok: true, id, ...r, bad: pv?.bad || [], picked: pv?.picked || [] };
  }
  const lm = path.match(/^\/api\/send\/lists\/(\d+)(?:\/([a-z]+))?$/);
  if (lm) {
    const id = Number(lm[1]), sub = lm[2];
    const list = S.one(`SELECT * FROM send_lists WHERE id=?`, id);
    need(list, "List not found.");
    if (!sub && method === "GET") {
      releaseDeadPlans(S);
      let items = listItems(S, id);
      if (list.status === "open" && applyAutoStatus(S, items, "auto")) items = listItems(S, id);
      const set = sendSettings(S);
      return { list, items, summary: summary(items, set.maxPallets), statuses: SEND_STATUSES, styles: STYLES, settings: { ...set, autoActive: autoOn(S) },
        openLists: S.all(`SELECT id, name FROM send_lists WHERE status='open' AND id<>? ORDER BY id DESC`, id) };
    }
    if (!sub && method === "PUT") {
      const b = await body();
      if (b.name !== undefined) S.run(`UPDATE send_lists SET name=? WHERE id=?`, String(b.name).trim() || list.name, id);
      if (b.note !== undefined) S.run(`UPDATE send_lists SET note=? WHERE id=?`, b.note, id);
      if (b.status === "open" || b.status === "done") S.run(`UPDATE send_lists SET status=?, closed_at=? WHERE id=?`, b.status, b.status === "done" ? Date.now() : null, id);
      return { ok: true };
    }
    if (!sub && method === "DELETE") {
      need(isMgr, "Only a manager or admin can delete a list.");
      S.run(`DELETE FROM send_items WHERE list_id=?`, id);
      S.run(`DELETE FROM send_lists WHERE id=?`, id);
      S.audit(who, "send.delete", { id, name: list.name });
      return { ok: true };
    }
    if (sub === "add" && method === "POST") {
      const b = await body();
      const pv = b.text ? parsePaste(S, b.text) : null;
      const r = addItems(S, id, pv ? pv.items : b.items || [], who);
      applyAutoStatus(S, listItems(S, id), who);
      return { ok: true, ...r, bad: pv?.bad || [], picked: pv?.picked || [] };
    }

    if (sub === "duplicate" && method === "POST") {
      // new list with the lines that haven't gone into a shipment yet (the sheet's "Duplicate" button)
      const b = await body();
      const name = String(b.name || "").trim() || new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: S.tz() });
      S.run(`INSERT INTO send_lists (name, created_at, created_by, status, note) VALUES (?,?,?,'open',?)`, name, Date.now(), who, `Copied from ${list.name}`);
      const nid = S.one(`SELECT MAX(id) id FROM send_lists`).id;
      releaseDeadPlans(S);
      const src = S.all(`SELECT * FROM send_items WHERE list_id=? ${b.all ? "" : "AND plan_id IS NULL"} ORDER BY COALESCE(sort, id)`, id);
      let k = 0;
      for (const it of src) S.run(`INSERT INTO send_items (list_id, sku, qty, style, status, status_manual, note, priority, sort, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        nid, it.sku, it.qty, it.style, it.status, it.status_manual, it.note, it.priority, ++k, Date.now(), who);
      if (b.closeOld) S.run(`UPDATE send_lists SET status='done', closed_at=? WHERE id=?`, Date.now(), id);
      return { ok: true, id: nid, lines: k };
    }
    if (sub === "plan" && method === "POST") {
      const b = await body();
      const ids: number[] = (b.itemIds || []).map(Number);
      need(ids.length, "Tick the lines to ship first.");
      releaseDeadPlans(S);
      const rows = S.all(`SELECT * FROM send_items WHERE list_id=? AND id IN (${ids.map(() => "?").join(",")})`, id, ...ids);
      need(rows.length, "No lines found.");
      const done = rows.filter((r) => r.plan_id);
      need(!done.length, `${done.length} of these lines are already in a shipment.`);
      const unknown = rows.filter((r) => !S.one(`SELECT 1 x FROM products WHERE sku=?`, r.sku)).map((r) => r.sku);
      need(!unknown.length, `Not an Amazon SKU on this account: ${unknown.join(", ")}`);
      const planId = createDraft(S, `Send list ${list.name}`, rows.map((r) => ({ sku: r.sku, qty: r.qty })), who);
      for (const r of rows) S.run(`UPDATE send_items SET plan_id=?, updated_at=?, updated_by=? WHERE id=?`, planId, Date.now(), who, r.id);
      S.audit(who, "send.plan", { id, planId, lines: rows.length });
      return { ok: true, planId };
    }
  }

  // ----- lines -----
  if (path === "/api/send/items/bulk" && method === "POST") {
    const b = await body();
    const ids: number[] = (b.ids || []).map(Number);
    need(ids.length, "Nothing selected.");
    for (const iid of ids) await updateItem(S, iid, b, who);
    return { ok: true, n: ids.length };
  }
  const im = path.match(/^\/api\/send\/items\/(\d+)$/);
  if (im && method === "POST") { const b = await body(); return updateItem(S, Number(im[1]), b, who); }
  if (im && method === "DELETE") {
    const it = S.one(`SELECT * FROM send_items WHERE id=?`, Number(im[1]));
    need(it, "Line not found.");
    S.run(`DELETE FROM send_items WHERE id=?`, it.id);
    return { ok: true };
  }

  // ----- things to order (for the owner) -----
  if (path === "/api/send/need-order" && method === "GET") {
    const items = listItems(S, null).filter((i) => ["Need to order", "Backordered", "Out Of Stock"].includes(i.status));
    return items.map((i) => ({ id: i.id, list_id: i.list_id, list_name: i.list_name, sku: i.sku, asin: i.asin, title: i.title, image: i.image, qty: i.qty, status: i.status, note: i.note, parts: i.parts }));
  }

  // ----- pack settings (per ASIN) -----
  if (path === "/api/send/pack" && method === "GET") {
    return S.all(`SELECT a.*, (SELECT title FROM products WHERE asin=a.asin LIMIT 1) title, (SELECT GROUP_CONCAT(sku, ' · ') FROM products WHERE asin=a.asin) skus FROM asin_pack a
                  UNION ALL SELECT p.asin, NULL, NULL, NULL, NULL, NULL, MIN(p.title), GROUP_CONCAT(p.sku, ' · ') FROM products p
                  WHERE p.asin IS NOT NULL AND p.asin NOT IN (SELECT asin FROM asin_pack) AND p.status LIKE 'Active%' GROUP BY p.asin ORDER BY 1`);
  }
  if (path === "/api/send/pack" && method === "POST") {
    const b = await body();
    const asin = String(b.asin || "").trim().toUpperCase();
    need(/^[A-Z0-9]{10}$/.test(asin), "Enter an ASIN.");
    S.run(`INSERT INTO asin_pack (asin, style, case_units, pallet_units, priority, updated_at) VALUES (?,?,?,?,?,?)
           ON CONFLICT(asin) DO UPDATE SET style=excluded.style, case_units=excluded.case_units, pallet_units=excluded.pallet_units, priority=excluded.priority, updated_at=excluded.updated_at`,
      asin, b.style || null, nn(b.caseUnits), nn(b.palletUnits), nn(b.priority), Date.now());
    return { ok: true };
  }
  if (path === "/api/send/pack/import" && method === "POST") {
    const b = await body();
    const rows = parseCsv(String(b.csv || "").replace(/^﻿/, ""));
    need(rows.length > 1, "The file is empty.");
    const h = rows[0].map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const col = (...k: string[]) => h.findIndex((x) => k.includes(x));
    const ca = col("asin"), cs = col("style"), cc = col("unitspercase", "qtypercase", "caseunits", "casequantity"), cp = col("unitsperpallet", "palletunits"), cr = col("priority", "order", "orderofimportance");
    need(ca >= 0, "The file needs an ASIN column.");
    let added = 0, updated = 0, skipped = 0;
    for (const r of rows.slice(1)) {
      const asin = (r[ca] || "").trim().toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) { skipped++; continue; }
      const cur = S.one(`SELECT * FROM asin_pack WHERE asin=?`, asin);
      if (cur && b.mode === "add") { skipped++; continue; }
      const v = (i: number, old: any) => (i >= 0 && (r[i] || "").trim() !== "" ? r[i].trim() : old ?? null);
      S.run(`INSERT OR REPLACE INTO asin_pack (asin, style, case_units, pallet_units, priority, updated_at) VALUES (?,?,?,?,?,?)`,
        asin, v(cs, cur?.style), nn(v(cc, cur?.case_units)), nn(v(cp, cur?.pallet_units)), nn(v(cr, cur?.priority)), Date.now());
      cur ? updated++ : added++;
    }
    return { ok: true, added, updated, skipped, errors: [] };
  }
  if (path === "/api/send/settings" && method === "PUT") {
    need(isMgr, "Only a manager or admin can change this.");
    const b = await body();
    S.setSetting("send_settings", { maxPallets: Math.max(1, n(b.maxPallets) || 26), autoStatus: b.autoStatus === "auto" || b.autoStatus === null ? null : !!b.autoStatus });
    return { ok: true };
  }
  return undefined;
}

async function updateItem(S: Store, id: number, b: any, who: string) {
  const it = S.one(`SELECT * FROM send_items WHERE id=?`, id);
  need(it, "Line not found.");
  const set: string[] = [], args: any[] = [];
  const f = (c: string, v: any) => { set.push(`${c}=?`); args.push(v); };
  if (b.status !== undefined) {
    if (b.status === "auto") { f("status_manual", 0); f("status", "Pending"); }
    else { need(SEND_STATUSES.includes(b.status), "Unknown status."); f("status", b.status); f("status_manual", 1); }
  }
  if (b.qty !== undefined) { need(n(b.qty) > 0, "Quantity must be more than 0."); f("qty", n(b.qty)); }
  if (b.style !== undefined) f("style", b.style || null);
  if (b.note !== undefined) f("note", String(b.note || "").slice(0, 500) || null);
  if (b.fbaId !== undefined) f("fba_id", String(b.fbaId || "").trim().toUpperCase() || null);
  if (b.priority !== undefined) f("priority", nn(b.priority));
  if (!set.length) return { ok: true };
  f("updated_at", Date.now()); f("updated_by", who);
  S.run(`UPDATE send_items SET ${set.join(", ")} WHERE id=?`, ...args, id);
  if (b.status === "auto") applyAutoStatus(S, listItems(S, it.list_id), who);
  return { ok: true, item: S.one(`SELECT * FROM send_items WHERE id=?`, id) };
}
