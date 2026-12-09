// FBA → Warehouse scanning: a full-screen tablet mode where the warehouse packs FBA boxes by scanning each unit.
// Pick an open shipment once, pick a box size, scan items into the box, "Close box" → the box is saved on the
// shipment (same box list as the Shipping page) and its thermal label prints. An admin turns the mode on/off.
import type { Store } from "./store";
import { InvError } from "./inventory";
import { getPlan } from "./shipping";

const need = (c: any, m: string) => { if (!c) throw new InvError(m); };

export const SCAN_DEFAULTS = {
  enabled: false,
  sizes: [
    { name: "62", length: 24, width: 20, height: 18 },
    { name: "58", length: 23, width: 18, height: 16 },
    { name: "Half", length: 20, width: 18, height: 12 },
  ],
  custom: { length: 5, width: 5, height: 5 },
  askWeight: true,        // ask for the box weight on "Close box" (Amazon needs it)
  defaultWeight: null as number | null,
  labelFormat: "4x6",     // thermal 4×6
  autoPrint: true,        // print the label as soon as the box is closed
  learnCodes: true,       // unknown barcode → worker picks the item, and the code is remembered
  overScan: false,        // allow scanning more units than the shipment has (normally blocked)
};
export type ScanCfg = typeof SCAN_DEFAULTS;

export function scanCfg(S: Store): ScanCfg {
  const c = { ...SCAN_DEFAULTS, ...S.setting<any>("scan_cfg", {}) };
  if (!Array.isArray(c.sizes) || !c.sizes.length) c.sizes = SCAN_DEFAULTS.sizes;
  const OLD: Record<string, string> = { "Size 62": "62", "Size 58": "58", "Half size": "Half" }; // short names
  c.sizes = c.sizes.map((z: any) => (OLD[z.name] ? { ...z, name: OLD[z.name] } : z));
  return c;
}
export const scanEnabled = (S: Store) => !!scanCfg(S).enabled;

const num = (v: any) => (v === "" || v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v));
const cleanCode = (v: any) => String(v ?? "").trim().toUpperCase().replace(/\s+/g, "");
/** Barcode variants that mean the same product: UPC-A (12) ↔ EAN-13 with a leading 0. */
const variants = (code: string) => {
  const c = cleanCode(code); if (c.length < 4) return [];   // ignore blanks / junk like "0"
  const out = [c];
  if (/^\d{12}$/.test(c)) out.push("0" + c);
  if (/^0\d{12}$/.test(c)) out.push(c.slice(1));
  return out;
};

const boxedOf = (boxes: any[], msku: string) => boxes.reduce((a, b) => a + (b.items || []).reduce((x: number, i: any) => x + (i.msku === msku ? Number(i.qty) || 0 : 0), 0), 0);

/** Shipments that are being boxed (plan step "boxes"), with progress. */
function openShipments(S: Store) {
  const plans = S.all(`SELECT id, name, data, updated_at FROM ship_plans WHERE status='boxes' ORDER BY id DESC`);
  const out: any[] = [];
  for (const p of plans) {
    let d: any = {}; try { d = JSON.parse(p.data || "{}"); } catch { /* skip */ }
    for (const s of d.shipments || []) {
      const boxes = d.boxList?.[s.shipmentId] || [];
      const units = (s.items || []).reduce((a: number, x: any) => a + (Number(x.quantity) || 0), 0);
      const boxed = (s.items || []).reduce((a: number, x: any) => a + Math.min(Number(x.quantity) || 0, boxedOf(boxes, x.msku)), 0);
      out.push({ planId: p.id, planName: p.name, shipmentId: s.shipmentId, confirmationId: s.confirmationId || null, warehouse: s.warehouse || s.destAddress?.name || "",
        name: s.name || null, skus: (s.items || []).length, units, boxed, boxes: boxes.length, updatedAt: p.updated_at });
    }
  }
  return out;
}

/** Everything the scanner needs for one shipment: items, the barcodes that mean each item, label data. */
function shipmentView(S: Store, planId: number, shipmentId: string) {
  const p = getPlan(S, planId);
  need(p.status === "boxes", "This shipment isn't in the boxing step any more.");
  const s = (p.data.shipments || []).find((x: any) => x.shipmentId === shipmentId);
  need(s, "Shipment not found on this plan.");
  const boxes = p.data.boxList?.[shipmentId] || [];
  const info: Record<string, any> = Object.fromEntries(p.items.map((i: any) => [i.sku, i]));
  const codes: Record<string, string> = {};
  const add = (code: any, msku: string) => { for (const v of variants(code)) if (!codes[v]) codes[v] = msku; };
  const items = (s.items || []).map((x: any) => {
    const pi = info[x.msku] || S.one(`SELECT title, image, fnsku AS cur_fnsku, asin AS cur_asin FROM products WHERE sku=?`, x.msku) || {};
    const fnsku = x.fnsku || pi.fnsku || pi.cur_fnsku || "", asin = x.asin || pi.asin || pi.cur_asin || "";
    return { msku: x.msku, fnsku, asin, quantity: Number(x.quantity) || 0, boxed: boxedOf(boxes, x.msku), title: pi.title || x.msku, image: pi.image || null };
  });
  // most specific first: FNSKU, then UPCs of the products the SKU is made of, then learned codes, then SKU / ASIN
  for (const it of items) add(it.fnsku, it.msku);
  for (const it of items) {
    const maps = S.all(`SELECT m.product_id, m.qty, p.upc FROM inv_mappings m JOIN inv_products p ON p.id=m.product_id WHERE m.sku=?`, it.msku);
    if (maps.length === 1) {   // only a single-product SKU: scanning that product's UPC is one unit of the SKU
      add(maps[0].upc, it.msku);
      for (const v of S.all(`SELECT upc FROM vendor_items WHERE product_id=? AND upc IS NOT NULL AND upc<>''`, maps[0].product_id)) add(v.upc, it.msku);
    }
  }
  const mskus = new Set(items.map((i: any) => i.msku));
  for (const r of S.all(`SELECT code, sku FROM scan_codes`)) if (mskus.has(r.sku)) add(r.code, r.sku);
  for (const it of items) { add(it.msku, it.msku); add(it.asin, it.msku); }
  return {
    planId, planName: p.name, from: p.address || {}, shipment: { shipmentId, confirmationId: s.confirmationId || null, warehouse: s.warehouse || "", name: s.name || null, destAddress: s.destAddress || {} },
    items, codes, boxes: boxes.length, boxRev: p.data.boxRev || 0,
    lastWeights: p.data.scanWeights || {},
  };
}

export async function scanRoutes(S: Store, path: string, method: string, q: URLSearchParams, body: () => Promise<any>, who: string, role: string): Promise<any> {
  if (!path.startsWith("/api/ship/scan/")) return undefined;
  const cfg = scanCfg(S);
  if (path === "/api/ship/scan/config" && method === "GET") return cfg;
  if (path === "/api/ship/scan/config" && method === "PUT") {
    need(role === "admin", "Only an admin can change Warehouse scanning settings.");
    const b = await body();
    const sizes = (Array.isArray(b.sizes) ? b.sizes : cfg.sizes).map((z: any) => ({ name: String(z.name || "").slice(0, 40).trim(), length: num(z.length), width: num(z.width), height: num(z.height), weight: num(z.weight) }))
      .filter((z: any) => z.name && z.length! > 0 && z.width! > 0 && z.height! > 0);
    for (const z of sizes) need(Math.max(z.length!, z.width!, z.height!) <= 25, `${z.name}: Amazon boxes can't be longer than 25 inches on any side.`);
    const next: any = { ...cfg, ...b, sizes: sizes.length ? sizes : cfg.sizes };
    next.custom = { length: num(b.custom?.length) ?? cfg.custom.length, width: num(b.custom?.width) ?? cfg.custom.width, height: num(b.custom?.height) ?? cfg.custom.height };
    next.defaultWeight = num(next.defaultWeight);
    next.labelFormat = next.labelFormat === "6up" ? "6up" : "4x6";
    for (const k of ["enabled", "askWeight", "autoPrint", "learnCodes", "overScan"]) next[k] = !!next[k];
    S.setSetting("scan_cfg", next);
    S.audit(who, "scan.config", { enabled: next.enabled });
    return next;
  }
  need(cfg.enabled, "Warehouse scanning is turned off. An admin can turn it on in Settings.");
  if (path === "/api/ship/scan/shipments" && method === "GET") return openShipments(S);
  if (path === "/api/ship/scan/shipment" && method === "GET") return shipmentView(S, Number(q.get("plan")), String(q.get("sid") || ""));
  if (path === "/api/ship/scan/learn" && method === "POST") {
    need(cfg.learnCodes, "Learning new barcodes is turned off.");
    const b = await body();
    const code = cleanCode(b.code), sku = String(b.sku || "");
    need(code.length >= 4 && code.length <= 64, "That barcode doesn't look right.");
    need(S.one(`SELECT 1 FROM products WHERE sku=?`, sku), "Unknown SKU.");
    S.run(`INSERT OR REPLACE INTO scan_codes (code, sku, created_by, created_at) VALUES (?,?,?,?)`, code, sku, who, Date.now());
    return { ok: true };
  }
  if (path === "/api/ship/scan/box" && method === "POST") {
    const b = await body();
    const planId = Number(b.plan), sid = String(b.sid || "");
    const p = getPlan(S, planId);
    need(p.status === "boxes", "This shipment isn't in the boxing step any more — box content may already be submitted.");
    const s = (p.data.shipments || []).find((x: any) => x.shipmentId === sid);
    need(s, "Shipment not found on this plan.");
    const dims: any = { length: num(b.length), width: num(b.width), height: num(b.height), weight: num(b.weight) };
    for (const k of ["length", "width", "height"]) need(dims[k] > 0, "The box needs a length, width and height.");
    need(Math.max(dims.length, dims.width, dims.height) <= 25, "Boxes can't be longer than 25 inches on any side.");
    if (dims.weight !== null) need(dims.weight > 0 && dims.weight <= 50, "Boxes can't weigh more than 50 lb.");
    const qty: Record<string, number> = {};
    for (const it of b.items || []) { const n = Math.round(Number(it.qty) || 0); if (n > 0) qty[it.msku] = (qty[it.msku] || 0) + n; }
    const items = Object.entries(qty).map(([msku, n]) => ({ msku, qty: n }));
    need(items.length, "The box is empty — scan at least one item.");
    const list = (p.data.boxList ||= {});
    const boxes = (list[sid] ||= []);
    for (const it of items) {
      const line = (s.items || []).find((x: any) => x.msku === it.msku);
      need(line, `${it.msku} isn't in this shipment.`);
      if (!cfg.overScan) {
        const left = (Number(line.quantity) || 0) - boxedOf(boxes, it.msku);
        need(it.qty <= left, `${it.msku}: only ${Math.max(0, left)} left to box, this box has ${it.qty}.`);
      }
    }
    const box: any = { items, length: dims.length, width: dims.width, height: dims.height, weight: dims.weight, scanned: { by: who, at: Date.now(), size: String(b.size || "").slice(0, 40) } };
    boxes.push(box);
    if (b.size && dims.weight) p.data.scanWeights = { ...(p.data.scanWeights || {}), [String(b.size).slice(0, 40)]: dims.weight };
    p.data.boxRev = (p.data.boxRev || 0) + 1;
    S.run(`UPDATE ship_plans SET data=?, updated_at=? WHERE id=?`, JSON.stringify(p.data), Date.now(), planId);
    S.audit(who, "scan.box", { plan: planId, sid, box: boxes.length, units: items.reduce((a, x) => a + x.qty, 0) });
    return { ok: true, index: boxes.length - 1, boxNo: boxes.length, of: boxes.length };
  }
  if (path === "/api/ship/scan/printed" && method === "POST") {
    // mark the box label as printed (same flag the Shipping page shows)
    const b = await body();
    const p = getPlan(S, Number(b.plan));
    const box = p.data.boxList?.[String(b.sid)]?.[Number(b.index)];
    if (box) { box.printed = (box.printed || 0) + 1; box.reprint = false; S.run(`UPDATE ship_plans SET data=? WHERE id=?`, JSON.stringify(p.data), p.id); }
    return { ok: true };
  }
  if (path === "/api/ship/scan/undo" && method === "POST") {
    // remove the last box this shipment got (only a scanned one, and only if nothing came after it)
    const b = await body();
    const p = getPlan(S, Number(b.plan));
    need(p.status === "boxes", "This shipment isn't in the boxing step any more.");
    const boxes = p.data.boxList?.[String(b.sid)] || [];
    const last = boxes[boxes.length - 1];
    need(last && last.scanned, "The last box wasn't made by scanning — change it on the Shipping page.");
    need(Number(b.index) === boxes.length - 1, "Another box was added after this one — change it on the Shipping page.");
    boxes.pop();
    p.data.boxRev = (p.data.boxRev || 0) + 1;
    S.run(`UPDATE ship_plans SET data=?, updated_at=? WHERE id=?`, JSON.stringify(p.data), Date.now(), p.id);
    S.audit(who, "scan.undo", { plan: p.id, sid: b.sid });
    return { ok: true };
  }
  return undefined;
}
