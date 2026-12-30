// Inventory & purchasing (modelled on 9Yard):
//   products (physical items, stock counted here) ←mapping (qty)→ SKUs (Amazon listings; kits = several products)
//   vendors / vendor items (what each vendor sells you, price, case qty), warehouses, stock + stock_moves ledger (qty AND $),
//   purchase orders (Draft → Working → Inbound → Receiving → Closed) with receiving into a warehouse at landed cost,
//   forecasting (lead + purchase days of cover, rounded to case qty), and shipment deductions.
import type { Store } from "./store";
import { addDays, parseCsv, round2 } from "./util";

export class InvError extends Error {}
const need = (c: any, m: string) => { if (!c) throw new InvError(m); };
const n = (v: any) => { const x = Number(String(v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(x) ? x : 0; };
const nn = (v: any) => (v === "" || v === null || v === undefined ? null : n(v));
const r4 = (x: number) => Math.round(x * 10000) / 10000;
export const PO_STATUSES = ["Draft", "Working", "Inbound", "Receiving", "Closed", "Deleted"];
const OPEN_PO = ["Working", "Inbound", "Receiving"];

// ---------- warehouses ----------
export function ensureWarehouses(S: Store) {
  if (!S.one(`SELECT 1 x FROM warehouses LIMIT 1`)) {
    S.run(`INSERT INTO warehouses (name, address, is_default, is_deduct) VALUES ('Mr Miracle', '319 Moffat Street, Brooklyn, NY 11237', 1, 1)`);
    S.run(`INSERT INTO warehouses (name, address, is_default, is_deduct) VALUES ('Mr Miracle FBA INTERIM', '', 0, 0)`);
  }
  // once: FBA shipment deductions come out of the Mr Miracle warehouse, not the interim one (changeable in Warehouses)
  if (!S.setting<any>("deduct_wh_mrm", false)) {
    const mrm = S.one(`SELECT id FROM warehouses WHERE lower(trim(name))='mr miracle' AND active=1`)?.id
      || S.one(`SELECT id FROM warehouses WHERE is_default=1 AND active=1 AND lower(name) NOT LIKE '%interim%' ORDER BY id LIMIT 1`)?.id;
    if (mrm) { S.run(`UPDATE warehouses SET is_deduct=0`); S.run(`UPDATE warehouses SET is_deduct=1 WHERE id=?`, mrm); }
    S.setSetting("deduct_wh_mrm", true);
  }
}
const whByName = (S: Store, name: string) => S.one(`SELECT id FROM warehouses WHERE lower(name)=lower(?)`, String(name || "").trim())?.id || null;
const defaultWh = (S: Store) => S.one(`SELECT id FROM warehouses WHERE is_default=1 ORDER BY id LIMIT 1`)?.id || S.one(`SELECT id FROM warehouses ORDER BY id LIMIT 1`)?.id;

// ---------- stock movements ----------
function onHand(S: Store, productId: number) { return S.one(`SELECT COALESCE(SUM(qty),0) q FROM stock WHERE product_id=?`, productId).q; }

/** Moves stock and records it in the ledger. Positive qty with a unit cost re-averages the product's cost (weighted average). */
export function move(S: Store, o: { productId: number; warehouseId: number; qty: number; unitCost?: number | null; type: string; ref?: string; note?: string; user: string }) {
  need(o.qty, "Quantity can't be zero.");
  const p = S.one(`SELECT id, avg_cost FROM inv_products WHERE id=?`, o.productId);
  need(p, "Unknown product.");
  need(S.one(`SELECT 1 x FROM warehouses WHERE id=?`, o.warehouseId), "Unknown warehouse.");
  const cost = o.unitCost === null || o.unitCost === undefined ? (p.avg_cost || 0) : o.unitCost;
  if (o.qty > 0 && o.unitCost !== null && o.unitCost !== undefined) {
    const have = Math.max(0, onHand(S, o.productId));
    const avg = have + o.qty > 0 ? (have * (p.avg_cost || 0) + o.qty * cost) / (have + o.qty) : cost;
    S.run(`UPDATE inv_products SET avg_cost=?, updated_at=? WHERE id=?`, r4(avg), Date.now(), o.productId);
  }
  S.run(`INSERT INTO stock (product_id, warehouse_id, qty) VALUES (?,?,?) ON CONFLICT(product_id, warehouse_id) DO UPDATE SET qty=stock.qty+excluded.qty`,
    o.productId, o.warehouseId, o.qty);
  S.run(`INSERT INTO stock_moves (ts, product_id, warehouse_id, qty, unit_cost, value, type, ref, note, user) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    Date.now(), o.productId, o.warehouseId, o.qty, r4(cost), round2(o.qty * cost), o.type, o.ref || null, o.note || null, o.user);
}

// ---------- product stats ----------
/** FBA shipments created on/after this day stay reserved until deducted (default: the day stock was first loaded). */
export function reserveSince(S: Store): string {
  const set = S.setting<string | null>("reserve_since", null);
  if (set) return set;
  const first = S.one(`SELECT MIN(ts) t FROM stock_moves`)?.t;
  return first ? new Date(first).toISOString().slice(0, 10) : "2100-01-01";
}

/** FBA shipments the owner chose to leave out of the inventory numbers (until their date, inclusive). */
export function ignoredShipments(S: Store): Set<string> {
  return new Set(S.all(`SELECT shipment_id FROM fba_shipments WHERE ignore_until IS NOT NULL AND ignore_until >= ?`, S.salesToday()).map((r) => r.shipment_id));
}

/** SQL: units of an `inventory` row that are physically at Amazon (not still inbound). */
export const IN_FBA = `(COALESCE(i.total,0) - COALESCE(i.inbound_working,0) - COALESCE(i.inbound_shipped,0) - COALESCE(i.inbound_receiving,0))`;

/**
 * Deducted shipments still on their way to Amazon: per product, units deducted minus units Amazon has received
 * on that shipment (never below 0). A deduction drops out once cleared by hand.
 */
export function transitList(S: Store, onlyRef?: string) {
  const maps = new Map<string, { product_id: number; qty: number }[]>();
  for (const m of S.all(`SELECT sku, product_id, qty FROM inv_mappings`)) { if (!maps.has(m.sku)) maps.set(m.sku, []); maps.get(m.sku)!.push(m); }
  const out: any[] = [];
  const ign = ignoredShipments(S);
  for (const d of S.all(`SELECT * FROM ship_deductions WHERE ${onlyRef ? "ref=?" : "cleared_at IS NULL"}`, ...(onlyRef ? [onlyRef] : []))) {
    const pm = d.ref.match(/^PLAN-(\d+)$/);
    const ships = pm ? S.all(`SELECT shipment_id, status, items_json FROM fba_shipments WHERE plan_id=?`, Number(pm[1]))
      : S.all(`SELECT shipment_id, status, items_json FROM fba_shipments WHERE shipment_id=?`, d.ref);
    if (!onlyRef && ships.length && ships.every((s) => ign.has(s.shipment_id))) continue;
    const rec = new Map<number, number>();
    for (const s of ships) for (const it of JSON.parse(s.items_json || "[]")) for (const m of maps.get(it.sku) || [])
      rec.set(m.product_id, (rec.get(m.product_id) || 0) + (it.received || 0) * m.qty);
    const lines = JSON.parse(d.lines || "[]").map((l: any) => {
      const received = Math.round(rec.get(l.productId) || 0);
      return { productId: l.productId, product: l.product, deducted: l.qty, received, transit: Math.max(0, l.qty - received) };
    });
    out.push({ ref: d.ref, at: d.at, clearedAt: d.cleared_at || null, clearedBy: d.cleared_by || null, shipments: ships.map((s) => ({ id: s.shipment_id, status: s.status })),
      link: pm ? `#/shipping?id=${pm[1]}` : `#/shipping?fba=${encodeURIComponent(d.ref)}`, lines, units: lines.reduce((a: number, l: any) => a + l.transit, 0) });
  }
  return out;
}

export function clearTransit(S: Store, ref: string, user: string, undo = false) {
  const d = S.one(`SELECT ref FROM ship_deductions WHERE ref=?`, ref);
  need(d, "This shipment hasn't been deducted.");
  if (undo) S.run(`UPDATE ship_deductions SET cleared_at=NULL, cleared_by=NULL WHERE ref=?`, ref);
  else S.run(`UPDATE ship_deductions SET cleared_at=?, cleared_by=? WHERE ref=?`, Date.now(), user, ref);
  S.audit(user, undo ? "ship.transit_unclear" : "ship.transit_clear", { ref });
  return transitList(S, ref)[0];
}
export function productStats(S: Store, onlyId?: number) {
  const d = S.salesToday(), y = addDays(d, -1);
  const maps = S.all(`SELECT m.sku, m.product_id, m.qty FROM inv_mappings m`);
  const bySku = new Map<string, { product_id: number; qty: number }[]>();
  for (const m of maps) { if (!bySku.has(m.sku)) bySku.set(m.sku, []); bySku.get(m.sku)!.push(m); }
  const add = (map: Map<number, number>, id: number, v: number) => map.set(id, (map.get(id) || 0) + v);
  const onhand = new Map<number, number>(), fba = new Map<number, number>(), inbound = new Map<number, number>(), reserved = new Map<number, number>();
  const l7 = new Map<number, number>(), l14 = new Map<number, number>(), l30 = new Map<number, number>(), skus = new Map<number, string[]>();
  for (const s of S.all(`SELECT product_id, SUM(qty) q FROM stock GROUP BY product_id`)) onhand.set(s.product_id, s.q);
  // in FBA: only what is at Amazon (Amazon's total minus its inbound working / shipped / receiving)
  for (const r of S.all(`SELECT i.sku, ${IN_FBA} q FROM inventory i WHERE i.total > 0`)) for (const m of bySku.get(r.sku) || []) add(fba, m.product_id, Math.max(0, r.q) * m.qty);
  // in transit to FBA: deducted from the warehouse, not received at Amazon yet (and not cleared by hand)
  const transit = new Map<number, number>(), transitBy = new Map<number, any[]>();
  for (const t of transitList(S)) for (const l of t.lines) if (l.transit > 0) {
    add(transit, l.productId, l.transit);
    if (onlyId === l.productId) { if (!transitBy.has(l.productId)) transitBy.set(l.productId, []); transitBy.get(l.productId)!.push({ ...t, lines: undefined, deducted: l.deducted, received: l.received, units: l.transit }); }
  }
  for (const r of S.all(`SELECT i.product_id, SUM(i.qty - i.received) q FROM po_items i JOIN purchase_orders p ON p.id=i.po_id
                         WHERE p.status IN ('Working','Inbound','Receiving') AND i.product_id IS NOT NULL GROUP BY i.product_id`)) inbound.set(r.product_id, Math.max(0, r.q));
  for (const r of S.all(`SELECT sku, SUM(CASE WHEN day > ? THEN units ELSE 0 END) a, SUM(CASE WHEN day > ? THEN units ELSE 0 END) b, SUM(units) c
                         FROM sales_daily WHERE day > ? AND day <= ? GROUP BY sku`, addDays(y, -7), addDays(y, -14), addDays(y, -30), y)) {
    for (const m of bySku.get(r.sku) || []) { add(l7, m.product_id, r.a * m.qty); add(l14, m.product_id, r.b * m.qty); add(l30, m.product_id, r.c * m.qty); }
  }
  // reserved ("In shipments"): units in shipments that have an FBA shipment ID and aren't deducted yet
  const deducted = new Set(S.all(`SELECT ref FROM ship_deductions`).map((x) => x.ref));
  // which shipments make up "In shipments" (product page lists them)
  const resBy = new Map<number, Map<string, any>>();
  const addRes = (pid: number, ref: string, info: any, sku: string, qty: number, per: number) => {
    add(reserved, pid, qty * per);
    if (!resBy.has(pid)) resBy.set(pid, new Map());
    const m = resBy.get(pid)!; const r = m.get(ref) || { ref, ...info, units: 0, lines: [] }; r.units += qty * per; r.lines.push({ sku, qty, per }); m.set(ref, r);
  };
  const fbaByPlan = new Map<number, string[]>(), ignored = ignoredShipments(S);
  const since = reserveSince(S);
  for (const f of S.all(`SELECT shipment_id, plan_id, status, name, items_json, created_day, first_seen FROM fba_shipments`)) {
    if (ignored.has(f.shipment_id)) { if (f.plan_id) { if (!fbaByPlan.has(f.plan_id)) fbaByPlan.set(f.plan_id, []); fbaByPlan.get(f.plan_id)!.push("IGNORED"); } continue; }
    if (f.plan_id) { if (!fbaByPlan.has(f.plan_id)) fbaByPlan.set(f.plan_id, []); fbaByPlan.get(f.plan_id)!.push(String(f.status || "").toUpperCase()); continue; }
    // reserved until deducted: still in the warehouse (being worked on / waiting for pickup), or shipped since the
    // start date and not deducted yet. Cancelled shipments and older ones (before stock was counted here) don't count.
    const st = String(f.status || "").toUpperCase();
    if (deducted.has(f.shipment_id) || ["CANCELLED", "DELETED", "ERROR"].includes(st)) continue;
    const day = f.created_day || (f.first_seen ? new Date(f.first_seen).toISOString().slice(0, 10) : "");
    if (!["WORKING", "READY_TO_SHIP"].includes(st) && !(day && day >= since)) continue;
    for (const it of JSON.parse(f.items_json || "[]")) for (const m of bySku.get(it.sku) || [])
      addRes(m.product_id, f.shipment_id, { name: f.name || "", status: f.status, link: `#/shipping?fba=${encodeURIComponent(f.shipment_id)}` }, it.sku, it.shipped || 0, m.qty);
  }
  // plans made here count only once Amazon gave them an FBA shipment ID, and until they're deducted
  // (drafts and plans still looking for a warehouse hold nothing)
  for (const p of S.all(`SELECT id, name, status, created_at, data FROM ship_plans WHERE status NOT IN ('cancelled','draft')`)) {
    let d: any = {}; try { d = JSON.parse(p.data || "{}"); } catch { /* bad data */ }
    const fbaIds: string[] = (d.shipments || []).map((x: any) => x.confirmationId).filter(Boolean);
    if (!fbaIds.length) continue;
    if (deducted.has(`PLAN-${p.id}`) || fbaIds.some((x) => deducted.has(x))) continue;
    const st = fbaByPlan.get(p.id) || [];
    if (st.length && st.every((x) => ["CANCELLED", "DELETED", "IGNORED"].includes(x))) continue; // cancelled at Amazon, or ignored
    const info = { name: fbaIds.join(" + "), status: st.length ? st.join("/") : p.status, plan: true, created: p.created_at, link: `#/shipping?id=${p.id}` };
    for (const it of S.all(`SELECT sku, qty FROM ship_items WHERE plan_id=?`, p.id)) for (const m of bySku.get(it.sku) || [])
      addRes(m.product_id, `PLAN-${p.id}`, info, it.sku, it.qty, m.qty);
  }
  for (const m of maps) { if (!skus.has(m.product_id)) skus.set(m.product_id, []); skus.get(m.product_id)!.push(m.sku); }
  const asinOf = new Map(S.all(`SELECT sku, asin FROM products WHERE asin IS NOT NULL`).map((r) => [r.sku, r.asin]));
  // primary (else cheapest active) vendor item per product
  const vend = new Map<number, any>();
  for (const v of S.all(`SELECT vi.*, v.name vendor, v.lead_days, v.purchase_days FROM vendor_items vi LEFT JOIN vendors v ON v.id=vi.vendor_id
                         WHERE vi.active=1 ORDER BY vi.is_primary DESC, vi.price ASC`)) if (!vend.has(v.product_id)) vend.set(v.product_id, v);
  const rows = S.all(`SELECT * FROM inv_products ${onlyId ? "WHERE id=?" : ""} ORDER BY name`, ...(onlyId ? [onlyId] : []));
  return rows.map((p) => {
    const oh = onhand.get(p.id) || 0, fb = Math.round(fba.get(p.id) || 0), ib = inbound.get(p.id) || 0, rs = Math.round(reserved.get(p.id) || 0), tr = Math.round(transit.get(p.id) || 0);
    const a = l7.get(p.id) || 0, b = l14.get(p.id) || 0, c = l30.get(p.id) || 0;
    const daily = Math.max(c, (a * 4 + b * 2 + c) / 3) / 30;
    const v = vend.get(p.id);
    const cover = v ? (n(v.lead_days) + n(v.purchase_days)) : 30;
    let suggested = Math.ceil(daily * cover - (oh + ib + tr + fb));
    if (suggested > 0 && v && n(v.case_qty) > 1 && /up|yes/i.test(v.rounding || "")) suggested = Math.ceil(suggested / n(v.case_qty)) * n(v.case_qty);
    return {
      ...p, onHand: oh, reserved: rs, ...(onlyId ? { reservedBy: [...(resBy.get(p.id)?.values() || [])].sort((a, b) => b.units - a.units) } : {}), free: oh - rs, available: oh - rs, inbound: ib, transit: tr, ...(onlyId ? { transitBy: transitBy.get(p.id) || [] } : {}), fba: fb, total: oh + ib + tr + fb,
      value: round2(oh * (p.avg_cost || 0)), totalValue: round2((oh + ib + tr + fb) * (p.avg_cost || 0)),
      sold7: Math.round(a), sold14: Math.round(b), sold30: Math.round(c), perDay: round2(daily), coverDays: cover,
      suggested: daily ? suggested : Math.min(0, suggested), skus: skus.get(p.id) || [], asins: [...new Set((skus.get(p.id) || []).map((k) => asinOf.get(k)).filter(Boolean))],
      vendor: v ? { id: v.vendor_id, name: v.vendor, itemId: v.id, price: v.price || v.avg_price || p.avg_cost || 0, caseQty: v.case_qty, moq: v.moq, leadDays: v.lead_days, purchaseDays: v.purchase_days } : null,
    };
  });
}

/** SKU cost from its mapped products' average cost (kits add up). */
export function skuCosts(S: Store) {
  const out = new Map<string, number>();
  for (const r of S.all(`SELECT m.sku, SUM(m.qty * p.avg_cost) c FROM inv_mappings m JOIN inv_products p ON p.id=m.product_id GROUP BY m.sku`)) out.set(r.sku, r4(r.c));
  return out;
}

// ---------- CSV imports (accept 9Yard export files as-is) ----------
function rowsOf(csv: string) {
  const r = parseCsv(String(csv || "").replace(/^﻿/, ""));
  need(r.length > 1, "The file is empty.");
  const h = r[0].map((x) => x.trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
  return r.slice(1).map((cells) => {
    const o: Record<string, string> = {};
    h.forEach((k, i) => { o[k] = (cells[i] ?? "").trim(); });
    return o;
  });
}
const pick = (o: Record<string, string>, ...keys: string[]) => { for (const k of keys) { const v = o[k.toLowerCase().replace(/[^a-z0-9]/g, "")]; if (v !== undefined && v !== "") return v; } return ""; };
const truthy = (v: string) => /^(true|yes|1|y)$/i.test(v || "");
const ts = (v: string) => { if (!v) return null; const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
const isoDay = (v: string) => { const t = ts(v); return t ? new Date(t).toISOString().slice(0, 10) : null; };

/** mode "add": only new rows are added, existing ones are left alone. mode "update": new rows are added and existing ones are overwritten. */
export function importCsv(S: Store, kind: string, csv: string, user: string, mode: "add" | "update" = "update") {
  const rows = rowsOf(csv);
  const addOnly = mode === "add";
  const seenSku = new Set<string>(), seenPo = new Set<number>(), skipPo = new Set<number>();
  let added = 0, updated = 0, skipped = 0;
  const errors: string[] = [];
  const now = Date.now();
  S.ctx.storage.transactionSync(() => {
    for (const [i, o] of rows.entries()) {
      try {
        if (kind === "products") {
          const name = pick(o, "Product ID", "ProductName", "Name"); if (!name) { skipped++; continue; }
          const cur = S.one(`SELECT id FROM inv_products WHERE name=?`, name);
          if (cur && addOnly) { skipped++; continue; }
          const vals = [pick(o, "ItemId") || null, pick(o, "Title") || name, pick(o, "ImageUrl", "Image") || null, pick(o, "Upc") || null, n(pick(o, "AveragePrice", "AvgCost", "Average Cost")) || n(pick(o, "VendorCost")) || 0, pick(o, "Tags", "TagMapped") || null];
          if (cur) { S.run(`UPDATE inv_products SET ext_id=COALESCE(?, ext_id), title=?, image=COALESCE(?, image), upc=COALESCE(?, upc), avg_cost=?, tags=COALESCE(?, tags), updated_at=? WHERE id=?`, ...vals, now, cur.id); updated++; }
          else { S.run(`INSERT INTO inv_products (ext_id, name, title, image, upc, avg_cost, tags, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)`, vals[0], name, ...vals.slice(1), now, now); added++; }
        } else if (kind === "vendors") {
          const name = pick(o, "VendorName", "Name", "Vendor"); if (!name) { skipped++; continue; }
          const del = truthy(pick(o, "DeleteFlag"));
          const vals = [pick(o, "VendorId") || null, pick(o, "Address1"), pick(o, "Address2"), pick(o, "City"), pick(o, "State"), pick(o, "Postal"), pick(o, "Country"), pick(o, "Phone"), pick(o, "Email"),
            nn(pick(o, "LeadDays")), nn(pick(o, "PurchaseDays")), nn(pick(o, "SafetyStock")), nn(pick(o, "OrderMinimumAmount")), pick(o, "Terms"), pick(o, "Currency") || "USD", del ? 0 : 1];
          const cur = S.one(`SELECT id FROM vendors WHERE name=?`, name.trim());
          if (cur && addOnly) { skipped++; continue; }
          if (cur) { S.run(`UPDATE vendors SET ext_id=?, address1=?, address2=?, city=?, state=?, postal=?, country=?, phone=?, email=?, lead_days=?, purchase_days=?, safety_stock=?, order_min=?, terms=?, currency=?, active=? WHERE id=?`, ...vals, cur.id); updated++; }
          else { S.run(`INSERT INTO vendors (ext_id, address1, address2, city, state, postal, country, phone, email, lead_days, purchase_days, safety_stock, order_min, terms, currency, active, name, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals, name.trim(), ts(pick(o, "AddedOn")) || now); added++; }
        } else if (kind === "vendor_items") {
          const pname = pick(o, "ProductName", "Product"), vname = pick(o, "VendorName", "Vendor");
          const prod = S.one(`SELECT id FROM inv_products WHERE name=?`, pname) || S.one(`SELECT id FROM inv_products WHERE ext_id=?`, pick(o, "ItemId"));
          const ven = S.one(`SELECT id FROM vendors WHERE name=?`, vname.trim()) || S.one(`SELECT id FROM vendors WHERE ext_id=?`, pick(o, "VendorId"));
          if (!prod || !ven) { skipped++; if (errors.length < 15) errors.push(`Row ${i + 2}: ${!prod ? `product "${pname}"` : `vendor "${vname}"`} not found — import products/vendors first`); continue; }
          const ext = pick(o, "ItemVendorId") || null;
          const vals = [prod.id, ven.id, pick(o, "VendorItemName") || pname, pick(o, "Model"), n(pick(o, "Price")), n(pick(o, "AvgPrice")) || n(pick(o, "Price")), nn(pick(o, "CaseQty")), nn(pick(o, "MinimumOrderQty", "MOQ")),
            (pick(o, "CaseRoundingSetting", "Rounding") || "none").toLowerCase(), truthy(pick(o, "OutOfStock")) ? 1 : 0, truthy(pick(o, "IsPrimary")) ? 1 : 0, pick(o, "Upc"), pick(o, "Notes"),
            nn(pick(o, "Length")), nn(pick(o, "Width")), nn(pick(o, "Height")), nn(pick(o, "Weight")), truthy(pick(o, "DeleteFlag")) ? 0 : 1];
          // 9Yard's vendor-item id identifies the row (one vendor can sell the same product under two item names)
          const cur = ext ? S.one(`SELECT id FROM vendor_items WHERE ext_id=?`, ext)
            : S.one(`SELECT id FROM vendor_items WHERE product_id=? AND vendor_id=? AND vendor_item_name=?`, prod.id, ven.id, pick(o, "VendorItemName") || pname);
          if (cur && addOnly) { skipped++; continue; }
          if (cur) { S.run(`UPDATE vendor_items SET product_id=?, vendor_id=?, vendor_item_name=?, model=?, price=?, avg_price=?, case_qty=?, moq=?, rounding=?, out_of_stock=?, is_primary=?, upc=?, notes=?, length=?, width=?, height=?, weight=?, active=? WHERE id=?`, ...vals, cur.id); updated++; }
          else { S.run(`INSERT INTO vendor_items (product_id, vendor_id, vendor_item_name, model, price, avg_price, case_qty, moq, rounding, out_of_stock, is_primary, upc, notes, length, width, height, weight, active, ext_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals, ext); added++; }
        } else if (kind === "mappings") {
          const sku = pick(o, "Sku", "SKU"), pname = pick(o, "Product", "ProductName"), qty = n(pick(o, "Qty", "Quantity"));
          const acct = pick(o, "Account");
          if (acct && !/^mr miracle$/i.test(acct)) { skipped++; continue; } // other channel accounts (Walmart) left out for now
          if (!sku || !pname || !(qty > 0)) { skipped++; continue; }
          const prod = S.one(`SELECT id FROM inv_products WHERE name=?`, pname);
          if (!prod) { skipped++; if (errors.length < 15) errors.push(`Row ${i + 2}: product "${pname}" not found`); continue; }
          let cur = S.one(`SELECT qty FROM inv_mappings WHERE sku=? AND product_id=?`, sku, prod.id);
          if (addOnly) {
            // add: only SKUs that have no mapping yet (or new lines of a SKU first mapped in this file)
            if (cur || (!seenSku.has(sku) && S.one(`SELECT 1 x FROM inv_mappings WHERE sku=?`, sku))) { skipped++; continue; }
          } else if (!seenSku.has(sku)) {
            // update: the file's lines replace the SKU's whole mapping
            const had = S.one(`SELECT COUNT(*) c FROM inv_mappings WHERE sku=?`, sku).c;
            if (had) { S.run(`DELETE FROM inv_mappings WHERE sku=?`, sku); if (!cur) updated++; }
          }
          seenSku.add(sku);
          if (!addOnly && cur && cur.qty === qty) { S.run(`INSERT OR REPLACE INTO inv_mappings (sku, product_id, qty) VALUES (?,?,?)`, sku, prod.id, qty); skipped++; continue; }
          S.run(`INSERT OR REPLACE INTO inv_mappings (sku, product_id, qty) VALUES (?,?,?)`, sku, prod.id, qty);
          cur ? updated++ : added++;
        } else if (kind === "purchase_orders") {
          const id = Math.round(n(pick(o, "PurchaseOrderId", "PO", "PO #"))); if (!id) { skipped++; continue; }
          const vname = pick(o, "Vendor", "VendorName").trim();
          const ven = S.one(`SELECT id FROM vendors WHERE name=?`, vname);
          const atts = pick(o, "FileName").split(/\s,(?=[^,]*:https?:)/).map((x) => x.trim()).filter(Boolean).map((x) => { const k = x.indexOf(":http"); return k > 0 ? { name: x.slice(0, k), url: x.slice(k + 1) } : { name: x, url: "" }; });
          const vals = [ven?.id || null, vname, pick(o, "Status") || "Draft", whByName(S, pick(o, "WharehouseName", "Warehouse")), pick(o, "WharehouseName", "Warehouse"), pick(o, "InvoiceNumber"), isoDay(pick(o, "InvoiceDate")),
            ts(pick(o, "DateCreated")) || now, ts(pick(o, "DateSubmited", "DateSubmitted")), isoDay(pick(o, "ExpectedOn")), n(pick(o, "OtherCost")), n(pick(o, "SubTotal")),
            Math.round(n(pick(o, "TotalItems"))), n(pick(o, "TotalQty")), n(pick(o, "TotalRecievedQty", "TotalReceivedQty")), n(pick(o, "TotalReceivedValue")), n(pick(o, "AmountPaid")),
            pick(o, "Currency") || "USD", pick(o, "Notes"), JSON.stringify(atts), pick(o, "SubmittedBy")];
          const cur = S.one(`SELECT id, imported FROM purchase_orders WHERE id=?`, id);
          if (cur && addOnly) { skipped++; continue; }
          if (cur && !cur.imported) { skipped++; if (errors.length < 15) errors.push(`PO ${id} was created or edited in this system — left as it is`); continue; }
          S.run(`INSERT OR REPLACE INTO purchase_orders (id, vendor_id, vendor_name, status, warehouse_id, warehouse_name, invoice_number, invoice_date, created_at, submitted_at, expected_on,
                   other_cost, subtotal, total_items, total_qty, received_qty, received_value, amount_paid, currency, notes, attachments, submitted_by, imported, items_cost, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`, id, ...vals, n(pick(o, "SubTotal")) - n(pick(o, "OtherCost")), now);
          cur ? updated++ : added++;
        } else if (kind === "po_items") {
          // accepts 9Yard's "PO detail list" (Vendor, PoNumber, Item, PurchaseQty, ReceivedQty, Cases, Price, PricePerCase, Discount, AdditionalCost)
          const po = Math.round(n(pick(o, "PurchaseOrderId", "PoNumber", "PoId", "PO")));
          if (!po) { skipped++; continue; }
          const vname = pick(o, "Vendor", "VendorName").trim();
          const pname = pick(o, "ProductName", "Product", "Product ID"), viname = pick(o, "VendorItemName", "VendorItem", "Item", "ItemName");
          if (!S.one(`SELECT 1 x FROM purchase_orders WHERE id=?`, po)) {
            // a PO newer than the PO list: create its header from the lines
            const ven = S.one(`SELECT id, name FROM vendors WHERE name=?`, vname);
            need(ven, `PO ${po}: vendor "${vname}" not found — import vendors first`);
            S.run(`INSERT INTO purchase_orders (id, vendor_id, vendor_name, status, created_at, currency, imported, notes, updated_at) VALUES (?,?,?,?,?,'USD',1,?,?)`,
              po, ven.id, ven.name, "Working", now, "Created from the PO detail import (not in the PO list)", now);
          }
          if (!seenPo.has(po)) {
            seenPo.add(po);
            if (S.one(`SELECT imported FROM purchase_orders WHERE id=?`, po)?.imported === 0) {
              skipPo.add(po); // never touch a PO made in this system
              if (errors.length < 15) errors.push(`PO ${po} was created in this system — its lines were left as they are`);
            }
            const has = skipPo.has(po) ? 0 : S.one(`SELECT COUNT(*) c FROM po_items WHERE po_id=?`, po).c;
            if (has && addOnly) skipPo.add(po); // add: POs that already have lines are left alone
            else if (has) { S.run(`DELETE FROM po_items WHERE po_id=?`, po); updated++; } // update: the file's lines replace the PO's lines
          }
          if (skipPo.has(po)) { skipped++; continue; }
          const poVendor = S.one(`SELECT vendor_id FROM purchase_orders WHERE id=?`, po)?.vendor_id;
          // vendor item by this PO's vendor + item name, then by name alone, then the product by name
          let vi = viname ? S.one(`SELECT id, product_id, case_qty FROM vendor_items WHERE vendor_id=? AND vendor_item_name=? ORDER BY active DESC LIMIT 1`, poVendor, viname) : null;
          if (!vi && viname) { const c = S.all(`SELECT id, product_id, case_qty FROM vendor_items WHERE vendor_item_name=?`, viname); if (new Set(c.map((x) => x.product_id)).size === 1) vi = c[0]; }
          let pid = vi?.product_id || S.one(`SELECT id FROM inv_products WHERE name=?`, pname || viname)?.id || null;
          if (!vi && pid) vi = S.one(`SELECT id, product_id, case_qty FROM vendor_items WHERE product_id=? AND vendor_id=? LIMIT 1`, pid, poVendor);
          if (!pid && errors.length < 15) errors.push(`Row ${i + 2}: PO ${po} item "${viname || pname}" isn't linked to a product (line kept, no FIFO cost)`);
          const qty = n(pick(o, "Qty", "PurchaseQty", "Quantity", "QtyOrdered")), price = n(pick(o, "Price", "UnitPrice"));
          const cases = n(pick(o, "Cases")), ppc = n(pick(o, "PricePerCase"));
          const caseQty = nn(pick(o, "QtyPerCase", "CaseQty")) ?? (cases > 0 && qty > 0 ? Math.round(qty / cases * 1000) / 1000 : ppc > 0 && price > 0 ? Math.round(ppc / price) : vi?.case_qty ?? null);
          S.run(`INSERT INTO po_items (po_id, product_id, vendor_item_id, name, qty, case_qty, price, discount, extra_cost, received) VALUES (?,?,?,?,?,?,?,?,?,?)`,
            po, pid, vi?.id || null, viname || pname, qty, caseQty, price,
            n(pick(o, "Discount")), n(pick(o, "AdditionalCost", "ExtraCost")), n(pick(o, "Received", "QtyReceived", "ReceivedQty")));
          added++;
        } else throw new InvError(`Unknown import type ${kind}`);
      } catch (e: any) {
        skipped++;
        if (errors.length < 15) errors.push(`Row ${i + 2}: ${e.message}`);
      }
    }
  });
  if (kind === "po_items") S.ctx.storage.transactionSync(() => { for (const po of seenPo) recalcPo(S, po); });
  S.audit(user, `import.${kind}`, { added, updated, skipped });
  return { rows: rows.length, added, updated, skipped, errors };
}

// ---------- stock counts (bulk) ----------
/** Rows: Product (name), Warehouse (blank = default), Count/Qty, UnitCost (optional).
 *  mode "set": the count becomes the stock (stock take / opening balance); "add": the qty is added to what's there. */
export function importStock(S: Store, csv: string, mode: "set" | "add", user: string, note = "") {
  const rows = rowsOf(csv);
  const defWh = defaultWh(S);
  let changed = 0, same = 0, skipped = 0, units = 0, value = 0;
  const errors: string[] = [];
  const seen = new Set<string>();
  S.ctx.storage.transactionSync(() => {
    for (const [i, o] of rows.entries()) {
      const name = pick(o, "Product", "ProductName", "Product ID", "Name", "Item");
      const raw = pick(o, "Count", "NewCount", "Qty", "Quantity", "Stock", "OnHand");
      if (!name && !raw) continue;
      if (raw === "") { skipped++; continue; } // blank count = not counted, leave as is
      const p = S.one(`SELECT id, avg_cost FROM inv_products WHERE name=?`, name) || S.one(`SELECT id, avg_cost FROM inv_products WHERE ext_id=?`, pick(o, "ItemId"));
      if (!p) { skipped++; if (errors.length < 20) errors.push(`Row ${i + 2}: product "${name}" not found`); continue; }
      const whName = pick(o, "Warehouse", "WarehouseName", "Location");
      const wh = whName ? S.one(`SELECT id FROM warehouses WHERE lower(name)=lower(?)`, whName.trim())?.id : defWh;
      if (!wh) { skipped++; if (errors.length < 20) errors.push(`Row ${i + 2}: warehouse "${whName}" not found`); continue; }
      const key = `${p.id}:${wh}`;
      if (seen.has(key) && mode === "set") { skipped++; if (errors.length < 20) errors.push(`Row ${i + 2}: "${name}" is in the file twice for the same warehouse — the first count was used`); continue; }
      seen.add(key);
      const qty = n(raw);
      const have = S.one(`SELECT qty FROM stock WHERE product_id=? AND warehouse_id=?`, p.id, wh)?.qty || 0;
      const delta = mode === "set" ? qty - have : qty;
      if (!delta) { same++; continue; }
      const cost = nn(pick(o, "UnitCost", "Cost", "AvgCost"));
      move(S, { productId: p.id, warehouseId: wh, qty: delta, unitCost: delta > 0 ? cost : null, type: "adjust", ref: mode === "set" ? "Stock count" : "Stock upload", note: note || (mode === "set" ? "Bulk stock count" : "Bulk stock added"), user });
      changed++; units += delta; value += delta * (cost ?? (p.avg_cost || 0));
    }
  });
  S.audit(user, "stock.import", { mode, changed, units });
  return { rows: rows.length, changed, same, skipped, units, value: round2(value), errors };
}

// ---------- purchase orders ----------
export function recalcPo(S: Store, id: number) {
  const items = S.all(`SELECT qty, price, discount, extra_cost, received FROM po_items WHERE po_id=?`, id);
  if (!items.length) return; // imported headers keep their own totals until lines exist
  const p = S.one(`SELECT shipping_cost, other_cost, discount FROM purchase_orders WHERE id=?`, id);
  const itemsCost = items.reduce((a, x) => a + x.qty * x.price - (x.discount || 0) + (x.extra_cost || 0), 0);
  S.run(`UPDATE purchase_orders SET items_cost=?, subtotal=?, total_items=?, total_qty=?, received_qty=?, updated_at=? WHERE id=?`,
    round2(itemsCost), round2(itemsCost + (p.shipping_cost || 0) + (p.other_cost || 0) - (p.discount || 0)), items.length,
    items.reduce((a, x) => a + x.qty, 0), items.reduce((a, x) => a + (x.received || 0), 0), Date.now(), id);
}

export function getPo(S: Store, id: number) {
  const po = S.one(`SELECT * FROM purchase_orders WHERE id=?`, id);
  need(po, "Purchase order not found.");
  const items = S.all(`SELECT i.*, p.name product, p.title, p.image, vi.vendor_item_name, vi.case_qty vi_case FROM po_items i
                       LEFT JOIN inv_products p ON p.id=i.product_id LEFT JOIN vendor_items vi ON vi.id=i.vendor_item_id WHERE i.po_id=? ORDER BY i.id`, id);
  // last few orders of each product on other POs (any vendor), newest first
  const hist = new Map<number, any[]>();
  const pids = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
  if (pids.length) {
    for (const r of S.all(`SELECT i.product_id, i.po_id, i.qty, i.case_qty, i.price, o.vendor_name, o.status, COALESCE(o.submitted_at, o.created_at) at
                           FROM po_items i JOIN purchase_orders o ON o.id=i.po_id
                           WHERE i.product_id IN (${pids.map(() => "?").join(",")}) AND i.po_id<>? AND o.status NOT IN ('Deleted','Draft')
                           ORDER BY COALESCE(o.submitted_at, o.created_at) DESC, i.id DESC`, ...pids, id)) {
      const l = hist.get(r.product_id) || [];
      if (l.length < 5) { l.push({ po: r.po_id, vendor: r.vendor_name, at: r.at, qty: r.qty, caseQty: r.case_qty, price: r.price, status: r.status }); hist.set(r.product_id, l); }
    }
  }
  for (const i of items) i.history = hist.get(i.product_id) || [];
  return { ...po, attachments: JSON.parse(po.attachments || "[]"), items };
}

export function savePo(S: Store, b: any, user: string) {
  const now = Date.now();
  let id = Number(b.id) || 0;
  if (!id) {
    need(b.vendorId, "Pick a vendor.");
    const v = S.one(`SELECT name FROM vendors WHERE id=?`, b.vendorId);
    need(v, "Unknown vendor.");
    id = Math.max(Number(S.one(`SELECT MAX(id) m FROM purchase_orders WHERE id >= 5000`).m || 0) + 1, 5000); // 9Yard's numbers stay below 5000
    const wh = Number(b.warehouseId) || defaultWh(S);
    S.run(`INSERT INTO purchase_orders (id, vendor_id, vendor_name, status, warehouse_id, warehouse_name, created_at, submitted_by, currency, imported, updated_at, notes)
           VALUES (?,?,?,'Draft',?,?,?,?,'USD',0,?,?)`, id, b.vendorId, v.name, wh, S.one(`SELECT name FROM warehouses WHERE id=?`, wh)?.name || "", now, user, now, b.notes || "");
  }
  const po = S.one(`SELECT * FROM purchase_orders WHERE id=?`, id);
  need(po, "Purchase order not found.");
  const priceUpdates: { name: string; old: number; price: number; caseQty: number | null }[] = [];
  const set: string[] = [], args: any[] = [];
  const f = (col: string, v: any) => { set.push(`${col}=?`); args.push(v); };
  if (b.status !== undefined) {
    need(PO_STATUSES.includes(b.status), "Unknown status.");
    f("status", b.status);
    if (b.status !== "Draft" && !po.submitted_at) f("submitted_at", now);
  }
  for (const [k, col] of [["invoiceNumber", "invoice_number"], ["invoiceDate", "invoice_date"], ["expectedOn", "expected_on"], ["notes", "notes"]] as const) if (b[k] !== undefined) f(col, b[k] || null);
  for (const [k, col] of [["shippingCost", "shipping_cost"], ["otherCost", "other_cost"], ["discount", "discount"], ["amountPaid", "amount_paid"]] as const) if (b[k] !== undefined) f(col, n(b[k]));
  if (b.warehouseId !== undefined) { f("warehouse_id", Number(b.warehouseId)); f("warehouse_name", S.one(`SELECT name FROM warehouses WHERE id=?`, Number(b.warehouseId))?.name || ""); }
  if (set.length) S.run(`UPDATE purchase_orders SET ${set.join(",")}, imported=0, updated_at=? WHERE id=?`, ...args, now, id);
  if (Array.isArray(b.items)) {
    // replace lines, keeping what was already received on existing lines
    const old = new Map(S.all(`SELECT id, received FROM po_items WHERE po_id=?`, id).map((x) => [x.id, x.received]));
    const keep = new Set<number>();
    for (const it of b.items) {
      need(n(it.qty) >= 0, "Quantities can't be negative.");
      if (it.id && old.has(Number(it.id))) {
        keep.add(Number(it.id));
        need(n(it.qty) >= (old.get(Number(it.id)) || 0), "A line's quantity can't be less than what was already received.");
        S.run(`UPDATE po_items SET product_id=?, vendor_item_id=?, name=?, qty=?, case_qty=?, price=?, discount=?, extra_cost=? WHERE id=?`,
          it.productId || null, it.vendorItemId || null, it.name || "", n(it.qty), nn(it.caseQty), n(it.price), n(it.discount), n(it.extraCost), Number(it.id));
      } else {
        S.run(`INSERT INTO po_items (po_id, product_id, vendor_item_id, name, qty, case_qty, price, discount, extra_cost, received) VALUES (?,?,?,?,?,?,?,?,?,0)`,
          id, it.productId || null, it.vendorItemId || null, it.name || "", n(it.qty), nn(it.caseQty), n(it.price), n(it.discount), n(it.extraCost));
      }
    }
    for (const [oid, rec] of old) if (!keep.has(oid)) { need(!rec, "A line that has received units can't be removed."); S.run(`DELETE FROM po_items WHERE id=?`, oid); }
    // a new price on a PO becomes the vendor item's price for future orders (and its case size, if it changed)
    for (const it of b.items) {
      const vi = it.vendorItemId ? S.one(`SELECT id, price, case_qty, vendor_item_name FROM vendor_items WHERE id=?`, Number(it.vendorItemId)) : null;
      if (!vi || !(n(it.price) > 0)) continue;
      const priceChanged = Math.abs((vi.price || 0) - n(it.price)) > 0.00005;
      const caseChanged = nn(it.caseQty) != null && n(it.caseQty) > 0 && n(it.caseQty) !== (vi.case_qty || 0);
      if (!priceChanged && !caseChanged) continue;
      S.run(`UPDATE vendor_items SET price=?, case_qty=? WHERE id=?`, priceChanged ? n(it.price) : vi.price, caseChanged ? n(it.caseQty) : vi.case_qty, vi.id);
      priceUpdates.push({ name: vi.vendor_item_name, old: vi.price, price: n(it.price), caseQty: caseChanged ? n(it.caseQty) : null });
    }
  }
  recalcPo(S, id);
  return { ...getPo(S, id), priceUpdates };
}

/** Receive units into the PO's (or chosen) warehouse at landed cost: line price/discount/extra + PO shipping & other − discount, spread by line value. */
export function receivePo(S: Store, id: number, b: any, user: string) {
  const po = getPo(S, id);
  need(po.items.length, "This purchase order has no line items yet — add them (or import the PO items) first.");
  need(!["Closed", "Deleted"].includes(po.status), `This PO is ${po.status}.`);
  const wh = Number(b.warehouseId) || po.warehouse_id || defaultWh(S);
  const lines: { itemId: number; qty: number }[] = b.all
    ? po.items.map((i: any) => ({ itemId: i.id, qty: i.qty - (i.received || 0) })).filter((x: any) => x.qty > 0)
    : (b.lines || []).map((x: any) => ({ itemId: Number(x.itemId), qty: n(x.qty) })).filter((x: any) => x.qty);
  need(lines.length, "Nothing to receive.");
  // header costs are shared by line value; when every line is priced $0 they are shared by units instead
  const totVal = po.items.reduce((a: number, i: any) => a + i.qty * i.price, 0);
  const totQty = po.items.reduce((a: number, i: any) => a + i.qty, 0) || 1;
  const share = (i: any) => totVal > 0 ? i.qty * i.price / totVal : i.qty / totQty;
  const headerExtra = (po.shipping_cost || 0) + (po.other_cost || 0) - (po.discount || 0);
  let units = 0, value = 0;
  S.ctx.storage.transactionSync(() => {
    for (const l of lines) {
      const it = po.items.find((i: any) => i.id === l.itemId);
      need(it, "Unknown PO line.");
      need(it.product_id, `"${it.name}" isn't linked to a product — edit the line first.`);
      need((it.received || 0) + l.qty <= it.qty + 1e-9 || b.allowOver, `${it.product || it.name}: receiving ${l.qty} would exceed the ${it.qty} ordered.`);
      const unit = it.qty ? (it.price + ((it.extra_cost || 0) - (it.discount || 0)) / it.qty + headerExtra * share(it) / it.qty) : it.price;
      move(S, { productId: it.product_id, warehouseId: wh, qty: l.qty, unitCost: r4(unit), type: l.qty > 0 ? "receive" : "unreceive", ref: `PO ${id}`, note: it.name, user });
      S.run(`UPDATE po_items SET received=received+? WHERE id=?`, l.qty, it.id);
      units += l.qty; value += l.qty * unit;
    }
    recalcPo(S, id);
    const left = S.one(`SELECT COALESCE(SUM(qty - received),0) q FROM po_items WHERE po_id=?`, id).q;
    S.run(`UPDATE purchase_orders SET status=?, received_value=COALESCE(received_value,0)+?, received_at=CASE WHEN ? THEN ? ELSE received_at END, updated_at=? WHERE id=?`,
      left <= 0 && b.closeWhenDone !== false ? "Closed" : "Receiving", round2(value), left <= 0 ? 1 : 0, Date.now(), Date.now(), id);
  });
  S.audit(user, "po.receive", { id, units, value: round2(value) });
  return getPo(S, id);
}

/** Draft POs from forecast lines, one per vendor. */
export function posFromForecast(S: Store, lines: { productId: number; qty: number; vendorItemId?: number }[], user: string) {
  const byVendor = new Map<number, any[]>();
  for (const l of lines) {
    if (!(n(l.qty) > 0)) continue;
    const vi = l.vendorItemId ? S.one(`SELECT * FROM vendor_items WHERE id=?`, l.vendorItemId)
      : S.one(`SELECT * FROM vendor_items WHERE product_id=? AND active=1 ORDER BY is_primary DESC, price ASC LIMIT 1`, l.productId);
    need(vi, `No vendor item for product ${S.one(`SELECT name FROM inv_products WHERE id=?`, l.productId)?.name || l.productId} — add one under Vendor items.`);
    if (!byVendor.has(vi.vendor_id)) byVendor.set(vi.vendor_id, []);
    byVendor.get(vi.vendor_id)!.push({ productId: vi.product_id, vendorItemId: vi.id, name: vi.vendor_item_name, qty: n(l.qty), caseQty: vi.case_qty, price: vi.price || vi.avg_price || S.one(`SELECT avg_cost FROM inv_products WHERE id=?`, vi.product_id)?.avg_cost || 0 });
  }
  const ids: number[] = [];
  for (const [vendorId, items] of byVendor) ids.push(savePo(S, { vendorId, items }, user).id);
  return ids;
}

// ---------- purchase orders from a SKU list ----------
/** SKU + qty list → product lines via mappings, with every vendor option, the last purchase and open drafts per vendor. */
export function poBySkuPreview(S: Store, csv: string) {
  const rows = rowsOf(csv);
  const perProduct = new Map<number, { qty: number; from: { sku: string; skuQty: number; per: number }[] }>();
  const unmapped: { sku: string; qty: number; known: boolean }[] = [];
  let skuCount = 0;
  for (const o of rows) {
    const sku = pick(o, "SKU", "Sku", "SellerSku", "MSKU"), qty = n(pick(o, "Qty", "Quantity", "Units"));
    if (!sku || !(qty > 0)) continue;
    skuCount++;
    let maps = S.all(`SELECT product_id, qty FROM inv_mappings WHERE sku=?`, sku);
    if (!maps.length) {
      // a product name typed instead of a SKU counts as one unit of that product
      const p = S.one(`SELECT id FROM inv_products WHERE name=? AND active=1`, sku);
      if (p) maps = [{ product_id: p.id, qty: 1 }];
    }
    if (!maps.length) { unmapped.push({ sku, qty, known: !!S.one(`SELECT 1 x FROM products WHERE sku=?`, sku) }); continue; }
    for (const m of maps) {
      const cur = perProduct.get(m.product_id) || { qty: 0, from: [] };
      cur.qty += qty * m.qty; cur.from.push({ sku, skuQty: qty, per: m.qty });
      perProduct.set(m.product_id, cur);
    }
  }
  need(skuCount, "No rows with a SKU and a quantity — use the template (columns SKU, Qty).");
  const stats = new Map(productStats(S).map((p) => [p.id, p]));
  const vendorIds = new Set<number>();
  const lines = [...perProduct].map(([pid, v]) => {
    const p = stats.get(pid);
    const options = S.all(`SELECT vi.id, vi.vendor_id, v.name vendor, vi.vendor_item_name, vi.model, COALESCE(NULLIF(vi.price,0), NULLIF(vi.avg_price,0), ?, 0) price,
                             vi.case_qty, vi.moq, vi.rounding, vi.is_primary, vi.out_of_stock, v.lead_days
                           FROM vendor_items vi JOIN vendors v ON v.id=vi.vendor_id WHERE vi.product_id=? AND vi.active=1 AND COALESCE(v.active,1)=1
                           ORDER BY vi.is_primary DESC, price ASC`, p?.avg_cost || 0, pid);
    const last = S.one(`SELECT po.id po, po.vendor_id, po.vendor_name vendor, po.created_at at, po.status, i.price, i.qty, i.vendor_item_id FROM po_items i JOIN purchase_orders po ON po.id=i.po_id
                        WHERE i.product_id=? AND po.status NOT IN ('Deleted','Draft') ORDER BY po.created_at DESC, po.id DESC LIMIT 1`, pid);
    // default: the item last bought, else primary, else cheapest
    const def = (last && options.find((o) => o.id === last.vendor_item_id)) || (last && options.find((o) => o.vendor_id === last.vendor_id)) || options[0] || null;
    for (const o of options) vendorIds.add(o.vendor_id);
    return { productId: pid, name: p?.name, title: p?.title, image: p?.image, avgCost: p?.avg_cost || 0, qty: v.qty, from: v.from,
      onHand: p?.onHand || 0, available: p?.free || 0, inbound: p?.inbound || 0, fba: p?.fba || 0, perDay: p?.perDay || 0,
      options, last: last || null, vendorItemId: def?.id || null };
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const drafts = vendorIds.size ? S.all(`SELECT id, vendor_id, vendor_name, created_at, subtotal, total_qty, (SELECT COUNT(*) FROM po_items WHERE po_id=purchase_orders.id) lines
                                         FROM purchase_orders WHERE status='Draft' AND vendor_id IN (${[...vendorIds].map(() => "?").join(",")}) ORDER BY id DESC`, ...vendorIds) : [];
  return { lines, unmapped, drafts, skuCount };
}

/** Lines → new draft POs (one per vendor) and/or appended to existing drafts. */
export function poBySkuCreate(S: Store, lines: { productId: number; vendorItemId: number; qty: number; price?: number; target: string | number }[], user: string) {
  const fresh = new Map<number, any[]>(), into = new Map<number, any[]>();
  for (const l of lines) {
    if (!(n(l.qty) > 0)) continue;
    const vi = S.one(`SELECT vi.*, p.avg_cost FROM vendor_items vi JOIN inv_products p ON p.id=vi.product_id WHERE vi.id=?`, Number(l.vendorItemId));
    const pname = S.one(`SELECT name FROM inv_products WHERE id=?`, l.productId)?.name || l.productId;
    need(vi, `Pick a vendor for ${pname}.`);
    const line = { productId: vi.product_id, vendorItemId: vi.id, name: vi.vendor_item_name, qty: n(l.qty), caseQty: vi.case_qty,
      price: l.price !== undefined && l.price !== null && String(l.price) !== "" ? n(l.price) : (vi.price || vi.avg_price || vi.avg_cost || 0) };
    if (l.target === "new" || !l.target) { if (!fresh.has(vi.vendor_id)) fresh.set(vi.vendor_id, []); fresh.get(vi.vendor_id)!.push(line); }
    else {
      const po = S.one(`SELECT id, status, vendor_id FROM purchase_orders WHERE id=?`, Number(l.target));
      need(po && po.status === "Draft", `PO ${l.target} is not a draft any more.`);
      need(po.vendor_id === vi.vendor_id, `PO ${l.target} is for a different vendor than ${pname}'s item.`);
      if (!into.has(po.id)) into.set(po.id, []); into.get(po.id)!.push(line);
    }
  }
  need(fresh.size || into.size, "Nothing to order.");
  const created: number[] = [], updated: number[] = [];
  S.ctx.storage.transactionSync(() => {
    for (const [vendorId, items] of fresh) created.push(savePo(S, { vendorId, items, notes: "Created from a SKU upload" }, user).id);
    for (const [poId, items] of into) {
      for (const it of items) {
        const same = S.one(`SELECT id FROM po_items WHERE po_id=? AND vendor_item_id=? AND price=?`, poId, it.vendorItemId, it.price);
        if (same) S.run(`UPDATE po_items SET qty=qty+? WHERE id=?`, it.qty, same.id);
        else S.run(`INSERT INTO po_items (po_id, product_id, vendor_item_id, name, qty, case_qty, price, discount, extra_cost, received) VALUES (?,?,?,?,?,?,?,0,0,0)`,
          poId, it.productId, it.vendorItemId, it.name, it.qty, it.caseQty ?? null, it.price);
      }
      recalcPo(S, poId);
      S.run(`UPDATE purchase_orders SET updated_at=? WHERE id=?`, Date.now(), poId);
      updated.push(poId);
    }
  });
  S.audit(user, "po.from_skus", { created, updated });
  return { created, updated };
}

// ---------- shipment deduction ----------
/** Lines of a shipment (our plan or an Amazon shipment) → product quantities via mappings. */
export function deductionPreview(S: Store, ref: string, skuLines: { sku: string; qty: number }[], warehouseId: number) {
  const unmapped: string[] = [], perProduct = new Map<number, number>();
  for (const l of skuLines) {
    const maps = S.all(`SELECT product_id, qty FROM inv_mappings WHERE sku=?`, l.sku);
    if (!maps.length) { unmapped.push(l.sku); continue; }
    for (const m of maps) perProduct.set(m.product_id, (perProduct.get(m.product_id) || 0) + l.qty * m.qty);
  }
  const lines = [...perProduct].map(([pid, qty]) => {
    const p = S.one(`SELECT name, avg_cost FROM inv_products WHERE id=?`, pid);
    const have = S.one(`SELECT COALESCE(qty,0) q FROM stock WHERE product_id=? AND warehouse_id=?`, pid, warehouseId)?.q || 0;
    return { productId: pid, product: p?.name, qty, have, after: have - qty, unitCost: p?.avg_cost || 0, value: round2(qty * (p?.avg_cost || 0)) };
  });
  return { ref, warehouseId, unmapped, lines, negative: lines.filter((l) => l.after < 0), already: !!S.one(`SELECT 1 x FROM ship_deductions WHERE ref=?`, ref) };
}

export function deduct(S: Store, ref: string, skuLines: { sku: string; qty: number }[], warehouseId: number, user: string, allowNegative: boolean) {
  const pv = deductionPreview(S, ref, skuLines, warehouseId);
  need(!pv.already, "This shipment was already deducted.");
  need(!pv.unmapped.length, `Map these SKUs to products first: ${pv.unmapped.join(", ")}`);
  need(allowNegative || !pv.negative.length, `Not enough stock for: ${pv.negative.map((x) => `${x.product} (have ${x.have}, need ${x.qty})`).join("; ")}`);
  S.ctx.storage.transactionSync(() => {
    for (const l of pv.lines) move(S, { productId: l.productId, warehouseId, qty: -l.qty, type: "deduct", ref, note: "Shipment deduction", user });
    S.run(`INSERT INTO ship_deductions (ref, warehouse_id, at, user, units, value, lines) VALUES (?,?,?,?,?,?,?)`, ref, warehouseId, Date.now(), user,
      pv.lines.reduce((a, x) => a + x.qty, 0), round2(pv.lines.reduce((a, x) => a + x.value, 0)), JSON.stringify(pv.lines));
  });
  return pv;
}

export function undoDeduct(S: Store, ref: string, user: string) {
  const d = S.one(`SELECT * FROM ship_deductions WHERE ref=?`, ref);
  need(d, "Nothing to undo.");
  S.ctx.storage.transactionSync(() => {
    for (const l of JSON.parse(d.lines || "[]")) move(S, { productId: l.productId, warehouseId: d.warehouse_id, qty: l.qty, unitCost: l.unitCost, type: "undeduct", ref, note: "Deduction undone", user });
    S.run(`DELETE FROM ship_deductions WHERE ref=?`, ref);
  });
}

/**
 * How the forecast for one product is worked out (product page): sales per mapped SKU, the velocity formula,
 * stock counted against it, the order suggestion, monthly history and a same-time-last-year seasonal check.
 */
export function forecastDetail(S: Store, id: number) {
  const st = productStats(S, id)[0];
  if (!st) return null;
  const d = S.salesToday(), y = addDays(d, -1);
  const maps = S.all(`SELECT m.sku, m.qty, p.asin, p.title, p.status, p.image FROM inv_mappings m LEFT JOIN products p ON p.sku=m.sku WHERE m.product_id=?`, id);
  const qtyOf = new Map(maps.map((m) => [m.sku, n(m.qty) || 1]));
  const skus = maps.map((m) => m.sku);
  const ph = skus.map(() => "?").join(",") || "''";
  // last 7 / 14 / 30 days per SKU (yesterday back, same window the forecast uses)
  const win = new Map(S.all(`SELECT sku, SUM(CASE WHEN day > ? THEN units ELSE 0 END) a, SUM(CASE WHEN day > ? THEN units ELSE 0 END) b, SUM(units) c
                              FROM sales_daily WHERE day > ? AND day <= ? AND sku IN (${ph}) GROUP BY sku`, addDays(y, -7), addDays(y, -14), addDays(y, -30), y, ...skus).map((r) => [r.sku, r]));
  const bySku = maps.map((m) => {
    const w = win.get(m.sku) || { a: 0, b: 0, c: 0 }, q = qtyOf.get(m.sku)!;
    return { sku: m.sku, asin: m.asin, title: m.title, status: m.status, image: m.image, perSku: q,
      sold7: w.a || 0, sold14: w.b || 0, sold30: w.c || 0, units7: (w.a || 0) * q, units14: (w.b || 0) * q, units30: (w.c || 0) * q };
  }).sort((a, b) => b.units30 - a.units30);
  const a = bySku.reduce((t, x) => t + x.units7, 0), b = bySku.reduce((t, x) => t + x.units14, 0), c = bySku.reduce((t, x) => t + x.units30, 0);
  const weighted = (a * 4 + b * 2 + c) / 3;            // 7 days ×4 and 14 days ×2 ≈ 28 days each, averaged with the 30 days
  const daily = Math.max(c, weighted) / 30;
  const cover = st.coverDays;
  const have = st.onHand + st.inbound + st.transit + st.fba;
  const need = daily * cover;
  const raw = Math.ceil(need - have);

  // monthly units (product units) for up to 25 months, for the history chart
  const monthly = new Map<string, number>();
  for (const r of S.all(`SELECT substr(day,1,7) m, sku, SUM(units) u FROM sales_daily WHERE day > ? AND sku IN (${ph}) GROUP BY m, sku`, addDays(d, -760), ...skus))
    monthly.set(r.m, (monthly.get(r.m) || 0) + r.u * (qtyOf.get(r.sku) || 1));
  const first = S.one(`SELECT MIN(day) d FROM sales_daily WHERE sku IN (${ph})`, ...skus)?.d || null;

  // seasonal check: in the same weeks of earlier years (364 days back keeps weekdays lined up), how did the
  // coming `cover` days sell compared with the 30 days before them? factor > 1 = sales usually rise from here.
  const sumRange = (from: string, to: string) => S.all(`SELECT sku, SUM(units) u FROM sales_daily WHERE day > ? AND day <= ? AND sku IN (${ph}) GROUP BY sku`, from, to, ...skus)
    .reduce((t, r) => t + r.u * (qtyOf.get(r.sku) || 1), 0);
  const years: any[] = [];
  for (const k of [1, 2]) {
    const yy = addDays(y, -364 * k);
    if (!first || first > addDays(yy, -30)) continue;     // no history that far back
    const before = sumRange(addDays(yy, -30), yy), ahead = sumRange(yy, addDays(yy, cover));
    const usable = before >= 30;                          // too few sales to compare
    years.push({ yearsAgo: k, beforeFrom: addDays(yy, -29), beforeTo: yy, aheadFrom: addDays(yy, 1), aheadTo: addDays(yy, cover),
      before, ahead, beforePerDay: round2(before / 30), aheadPerDay: round2(ahead / cover), factor: usable ? round2((ahead / cover) / (before / 30)) : null });
  }
  const fs = years.map((x) => x.factor).filter((x) => x !== null) as number[];
  const factor = fs.length ? round2(Math.min(3, Math.max(0.33, fs.reduce((t, x) => t + x, 0) / fs.length))) : null;
  let seasonalSuggested: number | null = null;
  if (factor !== null) {
    seasonalSuggested = Math.ceil(daily * factor * cover - have);
    const v = st.vendor;
    if (seasonalSuggested > 0 && v && n(v.caseQty) > 1 && st.suggested > 0 && st.suggested % n(v.caseQty) === 0) seasonalSuggested = Math.ceil(seasonalSuggested / n(v.caseQty)) * n(v.caseQty);
  }
  return {
    bySku, totals: { sold7: a, sold14: b, sold30: c },
    rates: { r7: round2(a / 7), r14: round2(b / 14), r30: round2(c / 30), weighted30: round2(weighted), weightedPerDay: round2(weighted / 30), perDay: round2(daily), used: c >= weighted ? "30" : "weighted" },
    cover, coverFrom: st.vendor ? "vendor" : "default", vendor: st.vendor,
    stock: { onHand: st.onHand, inbound: st.inbound, transit: st.transit, fba: st.fba, total: have },
    need: Math.round(need), raw, suggested: st.suggested, rounded: st.suggested !== raw && st.suggested > 0,
    monthly: [...monthly].sort((x, z) => x[0].localeCompare(z[0])).map(([m, u]) => ({ m, u: Math.round(u) })), historyFrom: first,
    seasonal: { years, factor, perDay: factor !== null ? round2(daily * factor) : null, suggested: seasonalSuggested },
  };
}
