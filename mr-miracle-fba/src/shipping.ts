// FBA inbound shipments (Send to Amazon, Fulfillment Inbound API v2024-03-20), "plan, then pack" order:
//
//   draft (paste SKU<tab>qty / send from Inventory)
//   → create        createInboundPlan + packing option (auto)
//   → targeting     keep regenerating placement options on a schedule until the target warehouse (default HEA2) is offered
//   → found         a matching option exists; owner reviews the fee and confirms (never automatic)
//   → boxes         box contents per shipment (identical boxes, remembered per SKU), box labels
//   → freight       Amazon Freight pallets (LTL/FTL) or small parcel; quote → owner confirms
//   → confirmed     labels (box, pallet, FNSKU)
import type { Store } from "./store";
import { sleep } from "./util";
import { emailLayout, sendMail } from "./email";

const BASE = "/inbound/fba/2024-03-20";

export class ShipError extends Error {}

export const DEFAULT_TARGET = { warehouses: ["HEA2"] as string[], warehouse: "HEA2", match: "all" as "all" | "partial", everyHours: 2, maxFee: null as number | null };

/** Normalises a target (older plans stored a single `warehouse`). */
export function normTarget(t: any) {
  const list: string[] = (Array.isArray(t?.warehouses) && t.warehouses.length ? t.warehouses : [t?.warehouse || "HEA2"])
    .map((x: string) => String(x).toUpperCase().trim()).filter(Boolean);
  return { ...DEFAULT_TARGET, ...t, warehouses: [...new Set(list)], warehouse: list.join(", ") };
}

// ---------- helpers ----------

async function waitOp(S: Store, operationId: string, label: string, maxMs = 120_000) {
  const t0 = Date.now();
  let delay = 1200;
  for (;;) {
    await sleep(delay);
    const b = await S.amz.ok("GET", `${BASE}/operations/${operationId}`);
    if (b.operationStatus === "SUCCESS") return b;
    if (b.operationStatus === "FAILED") {
      const probs = (b.operationProblems || []).map((p: any) => `${p.code ? p.code + ": " : ""}${p.message}`).join("\n");
      throw new ShipError(`${label} failed at Amazon:\n${probs || "no details given"}`);
    }
    if (Date.now() - t0 > maxMs) throw new ShipError(`${label} is still running at Amazon — try again in a minute.`);
    delay = Math.min(delay + 800, 4000);
  }
}

async function call(S: Store, method: string, path: string, query?: any, body?: any) {
  const r = await S.amz.req(method, path, query, body);
  if (r.status >= 300) {
    const msg = r.body?.errors?.map((e: any) => e.message || e.code).join("; ") || JSON.stringify(r.body).slice(0, 400);
    throw new ShipError(`Amazon ${r.status}: ${msg}`);
  }
  return r.body;
}

async function listAll(S: Store, path: string, key: string, query: any = {}) {
  const out: any[] = [];
  let token: string | undefined;
  for (let i = 0; i < 20; i++) {
    const b = await call(S, "GET", path, { pageSize: 20, ...query, ...(token ? { paginationToken: token } : {}) });
    out.push(...(b[key] || []));
    token = b.pagination?.nextToken;
    if (!token) break;
  }
  return out;
}

async function pdfResponse(url: string, name: string) {
  const r = await fetch(url);
  if (!r.ok) throw new ShipError(`Couldn't download the label file from Amazon (HTTP ${r.status}).`);
  return new Response(r.body, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"` } });
}

const sum = (a: any[], f: (x: any) => number) => a.reduce((s, x) => s + (f(x) || 0), 0);
export const optionFee = (o: any) => sum(o.fees || [], (f) => f.value?.amount) - sum(o.discounts || [], (f) => f.value?.amount);

// ---------- plan storage ----------

export function getPlan(S: Store, id: number) {
  const p = S.one(`SELECT * FROM ship_plans WHERE id=?`, id);
  if (!p) throw new ShipError("Shipment plan not found.");
  const items = S.all(`SELECT i.*, p.title, p.image, p.fnsku AS cur_fnsku, p.asin AS cur_asin, inv.fulfillable,
                         b.units_per_box, b.length, b.width, b.height, b.weight, p.price, p.cogs,
                         f.weight AS unit_weight, f.weight_unit, f.longest AS u_long, f.median AS u_med, f.shortest AS u_short, f.dim_unit
                       FROM ship_items i LEFT JOIN products p ON p.sku=i.sku LEFT JOIN inventory inv ON inv.sku=i.sku
                       LEFT JOIN box_specs b ON b.sku=i.sku
                       LEFT JOIN fee_snapshots f ON f.sku=i.sku AND f.day=(SELECT MAX(day) FROM fee_snapshots WHERE sku=i.sku)
                       WHERE i.plan_id=? ORDER BY i.sku`, id);
  const data = JSON.parse(p.data || "{}");
  data.target = normTarget(data.target || {});
  return { ...p, data, address: JSON.parse(p.address || "null"), items };
}

function saveData(S: Store, id: number, data: any, status?: string) {
  // Amazon steps hold a copy of the plan while they wait on Amazon (seconds). Boxes added meanwhile (Shipping page,
  // scanning tablet) must never be lost, so the box list always comes from what's stored now, never from that copy.
  try {
    const cur = JSON.parse(S.one(`SELECT data FROM ship_plans WHERE id=?`, id)?.data || "{}");
    for (const k of ["boxList", "boxRev", "scanWeights", "scan"]) { if (cur[k] !== undefined) data[k] = cur[k]; else delete data[k]; }
  } catch { /* keep data as is */ }
  S.run(`UPDATE ship_plans SET data=?, updated_at=?${status ? ", status=?" : ""} WHERE id=?`,
    JSON.stringify(data), Date.now(), ...(status ? [status] : []), id);
}

/** Change only the location-scan state of a plan (other writers never touch it). */
function updScan(S: Store, id: number, fn: (sc: any) => any) {
  const cur = JSON.parse(S.one(`SELECT data FROM ship_plans WHERE id=?`, id)?.data || "{}");
  const sc = cur.scan || {};
  cur.scan = fn(sc) || sc;
  S.run(`UPDATE ship_plans SET data=? WHERE id=?`, JSON.stringify(cur), id);
  return cur.scan;
}

/** Resolves pasted identifiers (SKU, ASIN or FNSKU) to SKUs. */
export function parseLines(S: Store, text: string) {
  const ok: { sku: string; qty: number; line: string }[] = [];
  const bad: { line: string; reason: string }[] = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(.*?)[\t,;]+\s*(-?\d+)\s*$/) || line.match(/^(.*\S)\s+(-?\d+)$/);
    if (!m) { bad.push({ line, reason: "needs a quantity at the end" }); continue; }
    const id = m[1].trim(), qty = Number(m[2]);
    if (!(qty > 0)) { bad.push({ line, reason: "quantity must be more than 0" }); continue; }
    let rows = S.all(`SELECT sku FROM products WHERE sku=?`, id);
    if (!rows.length) rows = S.all(`SELECT sku FROM products WHERE lower(sku)=lower(?)`, id);
    if (!rows.length) rows = S.all(`SELECT sku FROM products WHERE fnsku=? OR asin=? ORDER BY (fulfillment='FBA') DESC`, id, id.toUpperCase());
    if (!rows.length) { bad.push({ line, reason: "unknown SKU / ASIN / FNSKU" }); continue; }
    if (rows.length > 1 && !S.one(`SELECT 1 x FROM products WHERE sku=?`, id)) { bad.push({ line, reason: `matches ${rows.length} SKUs — use the exact SKU` }); continue; }
    ok.push({ sku: rows[0].sku, qty, line });
  }
  // merge duplicates
  const merged = new Map<string, number>();
  for (const x of ok) merged.set(x.sku, (merged.get(x.sku) || 0) + x.qty);
  return { items: [...merged].map(([sku, qty]) => ({ sku, qty })), bad };
}

export function createDraft(S: Store, name: string, items: { sku: string; qty: number }[], user: string) {
  const clean = items.filter((i) => i.sku && Number(i.qty) > 0);
  if (!clean.length) throw new ShipError("Add at least one product with a quantity.");
  S.run(`INSERT INTO ship_plans (name, status, data, created_by, created_at, updated_at) VALUES (?, 'draft', ?, ?, ?, ?)`,
    name || `Shipment ${new Date().toISOString().slice(0, 10)}`, JSON.stringify({ target: { ...DEFAULT_TARGET, ...S.setting("ship_target", {}) } }), user, Date.now(), Date.now());
  const id = S.one(`SELECT MAX(id) id FROM ship_plans`).id;
  setItems(S, id, clean);
  return id;
}

export function setItems(S: Store, id: number, items: { sku: string; qty: number }[]) {
  const p = S.one(`SELECT status FROM ship_plans WHERE id=?`, id);
  if (!p) throw new ShipError("Plan not found.");
  if (p.status !== "draft") throw new ShipError("Products can only be changed before the plan is sent to Amazon.");
  S.run(`DELETE FROM ship_items WHERE plan_id=?`, id);
  for (const it of items) {
    if (!(Number(it.qty) > 0)) continue;
    const pr = S.one(`SELECT asin, fnsku FROM products WHERE sku=?`, it.sku);
    if (!pr) throw new ShipError(`Unknown SKU ${it.sku}`);
    S.run(`INSERT OR REPLACE INTO ship_items (plan_id, sku, asin, fnsku, qty) VALUES (?,?,?,?,?)`, id, it.sku, pr.asin, pr.fnsku, Math.round(Number(it.qty)));
  }
  S.run(`UPDATE ship_plans SET updated_at=? WHERE id=?`, Date.now(), id);
}

export async function defaultAddress(S: Store) {
  const saved = S.setting<any>("ship_from", null);
  if (saved) return saved;
  try {
    const b = await call(S, "GET", `${BASE}/inboundPlans`, { pageSize: 1, sortBy: "LAST_UPDATED_TIME", sortOrder: "DESC" });
    const a = b.inboundPlans?.[0]?.sourceAddress;
    if (a) return { name: a.name || "", companyName: a.companyName || "", addressLine1: a.addressLine1 || "", addressLine2: a.addressLine2 || "",
      city: a.city || "", stateOrProvinceCode: a.stateOrProvinceCode || "", postalCode: a.postalCode || "", countryCode: a.countryCode || "US",
      phoneNumber: a.phoneNumber || "", email: a.email || "" };
  } catch { /* not connected */ }
  return null;
}

// ---------- labels ----------

export async function unitLabels(S: Store, list: { sku: string; qty: number }[], kind: string) {
  const mskuQuantities = list.filter((x) => x.qty > 0).map((x) => ({ msku: x.sku, quantity: Math.round(x.qty) }));
  if (!mskuQuantities.length) throw new ShipError("Nothing to print.");
  const body: any = { marketplaceId: S.amz.marketplaceId, mskuQuantities, localeCode: "en_US" };
  if (kind === "thermal") Object.assign(body, { labelType: "THERMAL_PRINTING", width: 57, height: 32 });
  else Object.assign(body, { labelType: "STANDARD_FORMAT", pageType: "Letter_30" });
  const b = await call(S, "POST", `${BASE}/items/labels`, null, body);
  const url = b.documentDownloads?.[0]?.uri;
  if (!url) throw new ShipError("Amazon didn't return a label file.");
  return pdfResponse(url, "unit-labels.pdf");
}

export async function shipmentLabels(S: Store, plan: any, shipmentId: string, kind: string) {
  const sh = await call(S, "GET", `${BASE}/inboundPlans/${plan.inbound_plan_id}/shipments/${shipmentId}`);
  const confirmationId = sh.shipmentConfirmationId;
  if (!confirmationId) throw new ShipError("This shipment has no Amazon shipment ID yet.");
  let q: any;
  if (kind === "pallet") {
    const s = (plan.data.shipments || []).find((x: any) => x.shipmentId === shipmentId);
    const pallets = s?.freight?.pallets || 0;
    if (!pallets) throw new ShipError("Enter the pallets in the freight step first.");
    q = { PageType: "PackageLabel_Letter_4", LabelType: "PALLET", NumberOfPallets: pallets };
  } else {
    const boxes = await listAll(S, `${BASE}/inboundPlans/${plan.inbound_plan_id}/shipments/${shipmentId}/boxes`, "boxes");
    const ids = boxes.map((b) => b.boxId).filter(Boolean);
    if (!ids.length) throw new ShipError("Amazon has no boxes on this shipment yet — submit the boxes first.");
    q = { PageType: kind === "box6" ? "PackageLabel_Letter_6" : "PackageLabel_Letter_2", LabelType: "UNIQUE", PackageLabelsToPrint: ids.join(",") };
  }
  const b = await call(S, "GET", `/fba/inbound/v0/shipments/${confirmationId}/labels`, q);
  const url = b.payload?.DownloadURL;
  if (!url) throw new ShipError("Amazon didn't return a label file.");
  return pdfResponse(url, `${kind}-labels-${confirmationId}.pdf`);
}

// ---------- warehouse targeting ----------

/** Products Amazon put in one destination of a warehouse option (saved on the option once fetched). */
export async function destinationItems(S: Store, id: number, shipmentId: string) {
  const plan = getPlan(S, id);
  if (!plan.inbound_plan_id) throw new ShipError("This plan isn't in Amazon.");
  const items = await listAll(S, `${BASE}/inboundPlans/${plan.inbound_plan_id}/shipments/${shipmentId}/items`, "items");
  const list = items.map((x: any) => ({ msku: x.msku, quantity: x.quantity }));
  const data = plan.data;
  for (const o of data.placementOptions || []) for (const d of o.destinations || []) if (d.shipmentId === shipmentId) d.items = list;
  saveData(S, id, data);
  return list;
}

function evaluate(opts: any[], target: any) {
  const wanted = new Set(normTarget(target).warehouses);
  for (const o of opts) {
    const dests = (o.destinations || []).map((d: any) => String(d.warehouse || "").toUpperCase());
    const hits = dests.filter((d: string) => wanted.has(d)).length;
    o.matchesTarget = !!dests.length && (target.match === "partial" ? hits > 0 : hits === dests.length)
      && (target.maxFee === null || target.maxFee === undefined || optionFee(o) <= Number(target.maxFee));
  }
  return opts.filter((o) => o.matchesTarget).sort((a, b) => optionFee(a) - optionFee(b));
}

async function placementFor(S: Store, pid: string, withItems = true) {
  const g = await call(S, "POST", `${BASE}/inboundPlans/${pid}/placementOptions`);
  await waitOp(S, g.operationId, "Getting warehouse options");
  const opts = await listAll(S, `${BASE}/inboundPlans/${pid}/placementOptions`, "placementOptions");
  for (const o of opts) {
    o.destinations = [];
    for (const sid of o.shipmentIds || []) {
      try {
        const sh = await call(S, "GET", `${BASE}/inboundPlans/${pid}/shipments/${sid}`);
        const d: any = { shipmentId: sid, warehouse: sh.destination?.warehouseId || "", city: sh.destination?.address?.city || "",
          state: sh.destination?.address?.stateOrProvinceCode || "" };
        if (withItems) await addItems(S, pid, d);
        o.destinations.push(d);
      } catch { o.destinations.push({ shipmentId: sid }); }
    }
  }
  return opts;
}

async function addItems(S: Store, pid: string, d: any) {
  const items = await listAll(S, `${BASE}/inboundPlans/${pid}/shipments/${d.shipmentId}/items`, "items");
  d.units = sum(items, (x) => x.quantity);
  d.items = items.map((x: any) => ({ msku: x.msku, quantity: x.quantity }));
}

async function checkPlacement(S: Store, id: number) {
  const plan = getPlan(S, id);
  const data = plan.data, pid = plan.inbound_plan_id;
  const opts = await placementFor(S, pid, true);
  learnLocations(S, plan.address, opts);
  const matches = evaluate(opts, data.target);
  data.placementOptions = opts;
  data.checks = (data.checks || 0) + 1;
  data.lastCheck = Date.now();
  data.history = [...(data.history || []), { at: Date.now(), offered: [...new Set(opts.flatMap((o: any) => o.destinations.map((d: any) => d.warehouse)))].join(", "), match: matches.length > 0 }].slice(-30);
  if (matches.length) {
    data.nextCheck = null;
    saveData(S, id, data, "found");
    if (plan.status !== "found") await notifyFound(S, plan, matches[0]);
  } else {
    data.nextCheck = null;
    saveData(S, id, data, "targeting");
  }
  return getPlan(S, id);
}

async function notifyFound(S: Store, plan: any, o: any) {
  try {
    const extra = String(plan.data?.scan?.auto?.email || "").split(/[\s,;]+/).filter((x: string) => x.includes("@"));
    const to = [...new Set([...S.alertRecipients(), ...extra])];
    if (!to.length) return;
    const link = S.publicOrigin() ? `${S.publicOrigin()}/#/shipping?id=${plan.id}` : undefined;
    await sendMail(S.secretGetter(), {
      to, subject: `${(o.destinations || []).map((d: any) => d.warehouse).join(" + ")} offered for "${plan.name}"`,
      html: emailLayout(`Your warehouse is available`, `<p>Amazon now offers <b>${(o.destinations || []).map((d: any) => d.warehouse).join(" + ")}</b> for <b>${plan.name}</b> (you're accepting ${plan.data.target.warehouses.join(", ")}).</p>
        <p>${(o.destinations || []).map((d: any) => `${d.warehouse} ${d.city || ""} — ${d.units || "?"} units`).join("<br>")}</p>
        ${o.searchedFrom ? `<p class="small">Found by searching from ${o.searchedFrom}.</p>` : ""}
        <p>Placement fee: <b>$${optionFee(o).toFixed(2)}</b>. Open the shipment to confirm — options expire, so don't wait too long.</p>`, link),
    });
    S.mailLog("shipping", `Target warehouse found for ${plan.name}`, "sent");
  } catch (e: any) { S.mailLog("shipping", `Target warehouse found for ${plan.name}`, "error", e.message); }
}

/** Scheduler hook: plans hunting for their target warehouse run their location scan, one test plan per tick. */
export async function runTargeting(S: Store) {
  const plans = S.all(`SELECT id, data FROM ship_plans WHERE status='targeting'`);
  const now = Date.now();
  for (const p of plans) {
    const d = JSON.parse(p.data || "{}");
    const sc = d.scan || {};
    if (d.paused) continue;
    if (sc.running && now - sc.running.at < 10 * 60_000) continue; // a test plan is being made right now
    if (!sc.auto) { // plans that were already searching before the location scan existed
      updScan(S, p.id, (x) => { x.auto = { on: true, everyHours: Number(normTarget(d.target || {}).everyHours) || 2, until: now + 3 * 86_400_000, email: "" }; });
      sc.auto = { on: true };
    }
    if (!(sc.queue || []).length && sc.auto?.on) {
      if (sc.auto.until && now > sc.auto.until) { updScan(S, p.id, (x) => { x.auto.on = false; x.auto.ended = now; }); continue; }
      if (!sc.nextAuto || sc.nextAuto <= now) {
        const locs = scanLocations(S, normTarget(d.target || {}).warehouses, true);
        updScan(S, p.id, (x) => { x.queue = locs; x.nextAuto = now + Math.max(1, Number(x.auto.everyHours) || 2) * 3_600_000; x.round = (x.round || 0) + 1; });
      }
    }
    const fresh = JSON.parse(S.one(`SELECT data FROM ship_plans WHERE id=?`, p.id)?.data || "{}").scan || {};
    if (!(fresh.queue || []).length) continue;
    if (S.budgetLeft() < 26) return;
    await probeNext(S, p.id);
    return; // one test plan per tick
  }
}

// ---------- location scan ----------
// Amazon picks the warehouses from the ship-from address on the plan. Like 9Yard's "Scan FC", each try creates a
// fresh inbound plan with the same products and street but another city / state / ZIP; if Amazon offers the
// target warehouse that plan is kept (and the old one cancelled), otherwise the test plan is cancelled right away
// (free — nothing was confirmed). Locations that ever produced a warehouse are remembered per warehouse and tried
// first. After the warehouses are confirmed the ship-from is changed back to the real address.

/** Spread across the US: Amazon's placement depends on the origin, so these cover every region. */
export const SCAN_ZIPS: { city: string; state: string; zip: string }[] = [
  ["Center", "CO", "81125"], ["Hayward", "CA", "94542"], ["Healdsburg", "CA", "95448"], ["Lucerne", "CA", "95458"], ["Chico", "CA", "95926"],
  ["Seattle", "WA", "98108"], ["Portland", "OR", "97230"], ["Sacramento", "CA", "95828"], ["Fresno", "CA", "93725"], ["Ontario", "CA", "91761"],
  ["Phoenix", "AZ", "85043"], ["Las Vegas", "NV", "89115"], ["Salt Lake City", "UT", "84104"], ["Boise", "ID", "83709"], ["Denver", "CO", "80239"],
  ["Albuquerque", "NM", "87121"], ["Dallas", "TX", "75241"], ["Houston", "TX", "77038"], ["San Antonio", "TX", "78244"], ["Oklahoma City", "OK", "73179"],
  ["Kansas City", "KS", "66106"], ["Minneapolis", "MN", "55432"], ["Chicago", "IL", "60638"], ["Indianapolis", "IN", "46241"], ["Columbus", "OH", "43217"],
  ["Detroit", "MI", "48210"], ["Louisville", "KY", "40218"], ["Memphis", "TN", "38118"], ["Nashville", "TN", "37211"], ["Atlanta", "GA", "30344"],
  ["Charlotte", "NC", "28214"], ["Jacksonville", "FL", "32218"], ["Orlando", "FL", "32824"], ["Miami", "FL", "33178"], ["Richmond", "VA", "23231"],
  ["Baltimore", "MD", "21224"], ["Allentown", "PA", "18106"], ["Newark", "NJ", "07105"], ["Boston", "MA", "02136"], ["Albany", "NY", "12205"],
].map(([city, state, zip]) => ({ city, state, zip }));

/** Locations known to have produced a warehouse (learned from every plan; HEA2 seeded with recent known hits). */
function learned(S: Store): Record<string, any[]> {
  const L = S.setting<any>("fc_locations", null);
  if (L) return L;
  const t = Date.parse("2026-12-22T16:00:00Z");
  const seed = { HEA2: [["Center", "CO", "81125"], ["Hayward", "CA", "94542"], ["Healdsburg", "CA", "95448"], ["Lucerne", "CA", "95458"], ["Chico", "CA", "95926"]]
    .map(([city, state, zip], i) => ({ city, state, zip, lastFound: t - i * 60_000, hits: 1 })) };
  S.setSetting("fc_locations", seed);
  return seed;
}

function learnLocations(S: Store, addr: any, opts: any[]) {
  if (!addr?.postalCode) return;
  const L = learned(S);
  const zip = String(addr.postalCode).slice(0, 5);
  for (const fc of new Set(opts.flatMap((o: any) => (o.destinations || []).map((d: any) => String(d.warehouse || "").toUpperCase())).filter(Boolean))) {
    const arr = (L[fc] || []).filter((x: any) => x.zip !== zip);
    const prev = (L[fc] || []).find((x: any) => x.zip === zip);
    arr.unshift({ city: addr.city, state: addr.stateOrProvinceCode, zip, lastFound: Date.now(), hits: (prev?.hits || 0) + 1 });
    L[fc] = arr.slice(0, 25);
  }
  S.setSetting("fc_locations", L);
}

/** Locations to try for these warehouses: ones that produced them before (newest first), then the US-wide list. */
export function scanLocations(S: Store, fcs: string[], bare = false) {
  const L = learned(S), out: any[] = [], seen = new Set<string>();
  const known = fcs.flatMap((fc) => (L[fc] || []).map((x: any) => ({ ...x, fc }))).sort((a, b) => (b.lastFound || 0) - (a.lastFound || 0));
  for (const x of known) if (!seen.has(x.zip)) { seen.add(x.zip); out.push(bare ? { city: x.city, state: x.state, zip: x.zip } : { city: x.city, state: x.state, zip: x.zip, found: x.fc, lastFound: x.lastFound, hits: x.hits }); }
  for (const x of SCAN_ZIPS) if (!seen.has(x.zip)) { seen.add(x.zip); out.push({ ...x }); }
  return out;
}

const locLabel = (l: any) => `${l.city}, ${l.state} ${l.zip}`;

/** Packing option for a plan (Amazon normally offers one). Returns its id. */
async function confirmPacking(S: Store, pid: string) {
  let popts = await listAll(S, `${BASE}/inboundPlans/${pid}/packingOptions`, "packingOptions");
  const accepted = popts.find((o: any) => o.status === "ACCEPTED");
  if (accepted) return accepted.packingOptionId;
  if (!popts.length) {
    const g = await call(S, "POST", `${BASE}/inboundPlans/${pid}/packingOptions`);
    await waitOp(S, g.operationId, "Getting packing options");
    popts = await listAll(S, `${BASE}/inboundPlans/${pid}/packingOptions`, "packingOptions");
  }
  if (!popts.length) throw new ShipError("Amazon offered no packing option for these products.");
  popts.sort((x: any, y: any) => (x.packingGroups || []).length - (y.packingGroups || []).length);
  const c = await call(S, "POST", `${BASE}/inboundPlans/${pid}/packingOptions/${popts[0].packingOptionId}/confirmation`);
  await waitOp(S, c.operationId, "Confirming packing");
  return popts[0].packingOptionId;
}

async function cancelPlan(S: Store, pid: string) {
  try {
    const c = await call(S, "PUT", `${BASE}/inboundPlans/${pid}/cancellation`);
    if (c.operationId) await waitOp(S, c.operationId, "Cancelling a test plan", 60_000);
  } catch { /* already cancelled / gone: fine */ }
}

/** Take the next location off the plan's queue and try it. */
export async function probeNext(S: Store, id: number) {
  let loc: any = null;
  updScan(S, id, (x) => { loc = (x.queue || []).shift() || null; x.running = loc ? { ...loc, at: Date.now() } : null; });
  if (!loc) return null;
  try { return await probe(S, id, loc); }
  catch (e: any) {
    updScan(S, id, (x) => { x.runs = [...(x.runs || []), { at: Date.now(), ...loc, error: String(e.message || e).slice(0, 300) }].slice(-80); });
    S.log("ship_scan", `Plan ${id} ${locLabel(loc)}: ${e.message}`);
    return null;
  } finally { updScan(S, id, (x) => { x.running = null; }); }
}

async function probe(S: Store, id: number, loc: any) {
  const plan = getPlan(S, id);
  if (plan.status !== "targeting") return null;
  const real = plan.address;
  if (!real?.addressLine1) throw new ShipError("No ship-from address on this plan.");
  const addr: any = { ...real, city: loc.city, stateOrProvinceCode: loc.state, postalCode: loc.zip, countryCode: "US" };
  for (const k of Object.keys(addr)) if (addr[k] === "" || addr[k] === null || addr[k] === undefined) delete addr[k];
  const owners = plan.data.itemOwners && plan.items.every((i: any) => plan.data.itemOwners[i.sku]) ? plan.data.itemOwners
    : await ownersFor(S, plan.items.map((i: any) => ({ sku: i.sku, fnsku: i.fnsku || i.cur_fnsku })), plan.data.prepDefault || S.setting("prep_default", "NONE"), plan.data.ownerOverrides || {});
  const items = plan.items.map((i: any) => ({ msku: i.sku, quantity: i.qty, labelOwner: owners[i.sku].labelOwner, prepOwner: owners[i.sku].prepOwner }));
  const b = await call(S, "POST", `${BASE}/inboundPlans`, null, {
    destinationMarketplaces: [S.amz.marketplaceId], sourceAddress: addr, items, name: `${plan.name.slice(0, 26)} scan ${loc.zip}`,
  });
  const pid2 = b.inboundPlanId;
  let keep = false;
  try {
    await waitOp(S, b.operationId, "Creating a test plan");
    const packingOptionId = await confirmPacking(S, pid2);
    const opts = await placementFor(S, pid2, false);
    learnLocations(S, addr, opts);
    const matches = evaluate(opts, plan.data.target);
    const offered = [...new Set(opts.flatMap((o: any) => o.destinations.map((d: any) => d.warehouse)))].join(", ");
    const run = { at: Date.now(), ...loc, offered, match: matches.length > 0, fee: matches.length ? optionFee(matches[0]) : null };
    if (!matches.length) { updScan(S, id, (x) => { x.runs = [...(x.runs || []), run].slice(-80); }); return run; }
    for (const o of opts) for (const d of o.destinations) if (d.shipmentId && o.matchesTarget) { try { await addItems(S, pid2, d); } catch { /* shown later */ } }
    for (const o of opts) o.searchedFrom = locLabel(loc);
    const fresh = getPlan(S, id);
    if (fresh.status !== "targeting") { updScan(S, id, (x) => { x.runs = [...(x.runs || []), { ...run, note: "found, but the plan had moved on" }].slice(-80); }); return run; }
    keep = true;
    const data = fresh.data, old = fresh.inbound_plan_id;
    data.placementOptions = opts;
    data.packingOptionId = packingOptionId;
    data.probeAddress = addr;
    data.checks = (data.checks || 0) + 1;
    data.lastCheck = Date.now();
    data.nextCheck = null;
    data.history = [...(data.history || []), { at: Date.now(), offered: `${offered} (from ${locLabel(loc)})`, match: true }].slice(-30);
    if (old && old !== pid2) data.oldInboundPlans = [...(data.oldInboundPlans || []), { id: old, at: Date.now() }].slice(-10);
    S.run(`UPDATE ship_plans SET inbound_plan_id=?, last_error=NULL WHERE id=?`, pid2, id);
    saveData(S, id, data, "found");
    updScan(S, id, (x) => { x.runs = [...(x.runs || []), run].slice(-80); x.queue = []; x.foundAt = Date.now(); x.foundFrom = loc; });
    if (old && old !== pid2) await cancelPlan(S, old);
    await notifyFound(S, getPlan(S, id), matches[0]);
    return run;
  } finally {
    if (!keep) await cancelPlan(S, pid2);
  }
}

/** After the warehouses are confirmed on a plan found from another location: put the real ship-from back. */
async function restoreSource(S: Store, id: number) {
  const plan = getPlan(S, id), data = plan.data, pid = plan.inbound_plan_id;
  if (!data.probeAddress || !plan.address) return;
  const address: any = { ...plan.address, countryCode: plan.address.countryCode || "US" };
  for (const k of Object.keys(address)) if (address[k] === "" || address[k] === null) delete address[k];
  const errs: string[] = [];
  for (const s of data.shipments || []) {
    try {
      const r = await call(S, "PUT", `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}/sourceAddress`, null, { address });
      if (r?.operationId) await waitOp(S, r.operationId, "Changing the ship-from address");
    } catch (e: any) { errs.push(`${s.warehouse || s.shipmentId}: ${e.message}`); }
  }
  const d2 = getPlan(S, id).data;
  d2.sourceFix = errs.length ? { at: Date.now(), error: errs.join("\n") } : { at: Date.now(), ok: true };
  saveData(S, id, d2);
}

// ---------- workflow steps ----------

const OWNER_OF: Record<string, string> = { SELLER_ONLY: "SELLER", NONE_ONLY: "NONE", AMAZON_ONLY: "AMAZON" };

/**
 * Who preps / labels each SKU. Amazon publishes hard constraints per SKU (SELLER_ONLY, NONE_ONLY, AMAZON_ONLY, and
 * "owners must match"); those always win. Where Amazon allows a choice we use the per-item override, else the plan's
 * default (`prepDefault`: SELLER or NONE).
 */
export async function ownersFor(S: Store, items: { sku: string; fnsku?: string }[], prepDefault = "NONE", overrides: Record<string, any> = {}) {
  const details: Record<string, any> = {};
  const skus = items.map((i) => i.sku);
  for (let i = 0; i < skus.length; i += 50) {
    try {
      const b = await call(S, "GET", `${BASE}/items/prepDetails`, { marketplaceId: S.amz.marketplaceId, mskus: skus.slice(i, i + 50) });
      for (const d of b.mskuPrepDetails || []) details[d.msku] = d;
    } catch { /* fall back to defaults */ }
  }
  const out: Record<string, any> = {};
  for (const it of items) {
    const d = details[it.sku] || {};
    const ov = overrides[it.sku] || {};
    const prepFixed = OWNER_OF[d.prepOwnerConstraint];
    const labelFixed = OWNER_OF[d.labelOwnerConstraint];
    let prepOwner = prepFixed || ov.prepOwner || prepDefault;
    // Amazon-barcode FNSKUs (X0…) always need a label; so does any SKU whose prep details list ITEM_LABELING
    // (e.g. manufacturer-barcode listings whose FNSKU is the ASIN but which Amazon still wants labelled)
    const needsLabel = (it.fnsku && /^X0/.test(it.fnsku)) || (d.prepTypes || []).includes("ITEM_LABELING");
    let labelOwner = labelFixed || ov.labelOwner || (needsLabel ? "SELLER" : "NONE");
    if (d.allOwnersConstraint === "MUST_MATCH") {
      // label and prep owner must be the same party
      if (prepFixed && !labelFixed) labelOwner = prepOwner;
      else if (labelFixed && !prepFixed) prepOwner = labelOwner;
      else if (!prepFixed && !labelFixed) prepOwner = labelOwner;
    }
    out[it.sku] = {
      prepOwner, labelOwner, prepFixed: !!prepFixed, labelFixed: !!labelFixed, mustMatch: d.allOwnersConstraint === "MUST_MATCH",
      prepTypes: (d.prepTypes || []).filter((t: string) => t !== "ITEM_LABELING"), prepCategory: d.prepCategory || null, known: !!details[it.sku],
      allPrepTypes: d.prepTypes || [],
    };
  }
  return out;
}

/** Recent ship-from addresses used on this account (newest first, de-duplicated). */
export async function recentAddresses(S: Store) {
  const cached = S.setting<any>("recent_ship_from", null);
  if (cached && Date.now() - cached.at < 6 * 3600_000) return cached.list;
  const seen = new Set<string>(), list: any[] = [];
  try {
    const plans = await call(S, "GET", `${BASE}/inboundPlans`, { pageSize: 30, sortBy: "CREATION_TIME", sortOrder: "DESC" });
    for (const pl of plans.inboundPlans || []) {
      const a = pl.sourceAddress; if (!a) continue;
      const key = [a.addressLine1, a.city, a.stateOrProvinceCode, a.postalCode, a.countryCode].join("|").toLowerCase();
      if (seen.has(key)) continue; seen.add(key);
      list.push({ name: a.name || "", companyName: a.companyName || "", addressLine1: a.addressLine1 || "", addressLine2: a.addressLine2 || "", city: a.city || "",
        stateOrProvinceCode: a.stateOrProvinceCode || "", postalCode: a.postalCode || "", countryCode: a.countryCode || "US", phoneNumber: a.phoneNumber || "", email: a.email || "" });
    }
  } catch { /* not connected */ }
  S.setSetting("recent_ship_from", { at: Date.now(), list });
  return list;
}

/** Fulfillment centers this account has shipped to in the last year, with counts (cached daily). */
export async function knownWarehouses(S: Store) {
  const cached = S.setting<any>("known_fcs", null);
  if (cached && Date.now() - cached.at < 24 * 3600_000) return cached.list;
  const counts: Record<string, { code: string; shipments: number; last: string | null }> = {};
  let token: string | undefined;
  const after = new Date(Date.now() - 365 * 86_400_000).toISOString(), before = new Date(Date.now() - 60_000).toISOString();
  for (let i = 0; i < 15; i++) {
    const q: any = token ? { QueryType: "NEXT_TOKEN", NextToken: token }
      : { QueryType: "DATE_RANGE", LastUpdatedAfter: after, LastUpdatedBefore: before, ShipmentStatusList: "WORKING,SHIPPED,RECEIVING,CLOSED,IN_TRANSIT,DELIVERED,CHECKED_IN" };
    let b: any;
    try { b = await call(S, "GET", "/fba/inbound/v0/shipments", q); } catch { break; }
    for (const sh of b.payload?.ShipmentData || []) {
      const c = sh.DestinationFulfillmentCenterId; if (!c) continue;
      counts[c] = counts[c] || { code: c, shipments: 0, last: null };
      counts[c].shipments++;
    }
    token = b.payload?.NextToken;
    if (!token) break;
  }
  const list = Object.values(counts).sort((x, y) => y.shipments - x.shipments);
  if (list.length) S.setSetting("known_fcs", { at: Date.now(), list });
  return list;
}

/** After the plan exists in Amazon: make sure a packing option is confirmed, then start the warehouse search. Safe to repeat. */
async function resumeCreate(S: Store, id: number, pid: string) {
  const data = getPlan(S, id).data;
  if (!data.packingOptionId) data.packingOptionId = await confirmPacking(S, pid);
  saveData(S, id, data, "targeting");
  updScan(S, id, (x) => {
    if (!x.auto) x.auto = { on: true, everyHours: Number(data.target.everyHours) || 2, until: Date.now() + 3 * 86_400_000, email: "" };
    x.nextAuto = x.nextAuto || null;
  });
  return checkPlacement(S, id);
}

/** Actions a Warehouse-role user may run (no fees involved). */
export const WAREHOUSE_ACTIONS = new Set(["boxes_submit", "refresh"]);

export async function step(S: Store, id: number, action: string, args: any) {
  const plan = getPlan(S, id);
  const data = plan.data;
  const pid = plan.inbound_plan_id;
  const need = (cond: any, msg: string) => { if (!cond) throw new ShipError(msg); };

  switch (action) {
    case "create": {
      // a plan that failed part-way (already created in Amazon) is resumed, not created again
      if (plan.status === "creating" && pid) return resumeCreate(S, id, pid);
      need(plan.status === "draft", "This plan was already sent to Amazon.");
      need(plan.items.length, "Add products first.");
      const a = args.address || plan.address;
      need(a && a.addressLine1 && a.city && a.postalCode && a.stateOrProvinceCode && a.phoneNumber && a.name, "Fill in the full ship-from address (name, street, city, state, ZIP, phone).");
      S.setSetting("ship_from", a);
      if (args.target) { data.target = normTarget({ ...data.target, ...args.target }); S.setSetting("ship_target", { warehouses: data.target.warehouses, match: data.target.match, everyHours: data.target.everyHours }); }
      if (args.prepDefault) { data.prepDefault = args.prepDefault; S.setSetting("prep_default", args.prepDefault); }
      if (args.owners) data.ownerOverrides = args.owners;
      S.run(`UPDATE ship_plans SET address=? WHERE id=?`, JSON.stringify(a), id);
      const address: any = { ...a, countryCode: a.countryCode || "US" };
      for (const k of Object.keys(address)) if (address[k] === "" || address[k] === null) delete address[k];
      let items: any[] = [], b: any;
      for (let attempt = 0; ; attempt++) {
        const owners = await ownersFor(S, plan.items.map((i: any) => ({ sku: i.sku, fnsku: i.fnsku || i.cur_fnsku })),
          data.prepDefault || S.setting("prep_default", "NONE"), data.ownerOverrides || {});
        items = plan.items.map((i: any) => ({
          msku: i.sku, quantity: i.qty, labelOwner: owners[i.sku].labelOwner, prepOwner: owners[i.sku].prepOwner,
        }));
        try {
          b = await call(S, "POST", `${BASE}/inboundPlans`, null, {
            destinationMarketplaces: [S.amz.marketplaceId], sourceAddress: address, items, name: plan.name.slice(0, 40),
          });
          break;
        } catch (e: any) {
          // "MSKU requires labelOwner but NONE was assigned. Accepted values: [AMAZON, SELLER]": take Amazon's word
          // for it (seller does it when allowed), remember it on this plan, and send again
          const fixes = [...String(e.message).matchAll(/(\S+) requires (labelOwner|prepOwner) but (\w+) was assigned\. Accepted values: \[([^\]]*)\]/g)];
          if (!fixes.length || attempt >= 2) throw e;
          data.ownerOverrides = { ...(data.ownerOverrides || {}) };
          for (const [, sku, field, , accepted] of fixes) {
            const ok = accepted.split(/[\s,]+/).filter(Boolean);
            data.ownerOverrides[sku] = { ...(data.ownerOverrides[sku] || {}), [field]: ok.includes("SELLER") ? "SELLER" : ok[0] };
          }
          saveData(S, id, data);
        }
      }
      S.run(`UPDATE ship_plans SET inbound_plan_id=?, status='creating', updated_at=? WHERE id=?`, b.inboundPlanId, Date.now(), id);
      data.itemOwners = Object.fromEntries(items.map((x: any) => [x.msku, { labelOwner: x.labelOwner, prepOwner: x.prepOwner }]));
      saveData(S, id, data);
      await waitOp(S, b.operationId, "Creating the plan");
      return resumeCreate(S, id, b.inboundPlanId);
    }

    case "check": {
      need(pid && ["targeting", "found"].includes(plan.status), "Nothing to check at this stage.");
      return checkPlacement(S, id);
    }

    case "edit_items": {
      // products can change until Amazon gives the FBA shipment ID (warehouses confirmed). Amazon can't edit the
      // products of an inbound plan, so a plan already in Amazon is cancelled (free) and sent again with the new list.
      need(["draft", "creating", "targeting", "found"].includes(plan.status) && !data.placementOptionId,
        "The FBA shipment ID already exists — products can't be changed here any more.");
      const list = (args.items || []).filter((x: any) => x.sku && Number(x.qty) > 0);
      need(list.length, "A shipment needs at least one product.");
      if (plan.status === "draft") { setItems(S, id, list); return getPlan(S, id); }
      await step(S, id, "reopen", {});
      setItems(S, id, list);
      return step(S, id, "create", {});
    }

    case "scan": { // try locations now: one runs right away, more are queued (one a minute)
      need(pid && plan.status === "targeting", "The location scan runs while looking for a warehouse.");
      need(plan.address?.addressLine1, "This plan has no ship-from address.");
      const all = scanLocations(S, data.target.warehouses, true);
      let locs: any[] = args.all ? all : (args.zips || []).map((z: string) => all.find((x) => x.zip === z)).filter(Boolean);
      if (args.custom) {
        const c = args.custom;
        need(c.city && /^[A-Z]{2}$/i.test(c.state || "") && /^\d{5}$/.test(c.zip || ""), "Enter a city, a 2-letter state and a 5-digit ZIP.");
        locs = [{ city: String(c.city).trim(), state: String(c.state).toUpperCase(), zip: c.zip }];
      }
      need(locs.length, "Pick a location.");
      updScan(S, id, (x) => { const q = (x.queue || []).filter((l: any) => !locs.some((n) => n.zip === l.zip)); x.queue = [...locs, ...q]; });
      if (!args.all && locs.length === 1) await probeNext(S, id);
      return getPlan(S, id);
    }

    case "scan_stop": {
      updScan(S, id, (x) => { x.queue = []; });
      return getPlan(S, id);
    }

    case "scan_auto": { // the automatic scan: on/off, how often, until when, who gets the email
      const a = args.auto || {};
      updScan(S, id, (x) => {
        const cur = x.auto || {};
        x.auto = { on: a.on !== undefined ? !!a.on : !!cur.on, everyHours: Math.max(1, Number(a.everyHours ?? cur.everyHours) || 2),
          until: a.days !== undefined ? Date.now() + Math.max(1, Number(a.days)) * 86_400_000 : cur.until || Date.now() + 3 * 86_400_000,
          email: a.email !== undefined ? String(a.email).trim() : cur.email || "" };
        if (a.on && !cur.on) x.nextAuto = null; // turning on starts a round right away
      });
      return getPlan(S, id);
    }

    case "target": { // change target / schedule while hunting
      data.target = normTarget({ ...data.target, ...args.target });
      if (args.paused !== undefined) data.paused = !!args.paused;
      if (data.placementOptions && evaluate(data.placementOptions, data.target).length) { saveData(S, id, data, "found"); }
      else { data.nextCheck = Date.now() + Math.max(1, Number(data.target.everyHours) || 2) * 3_600_000; saveData(S, id, data, pid ? "targeting" : plan.status); }
      return getPlan(S, id);
    }

    case "placement_confirm": {
      need(pid && args.placementOptionId, "Pick a warehouse option.");
      const opt = (data.placementOptions || []).find((o: any) => o.placementOptionId === args.placementOptionId);
      need(opt, "That option is no longer listed — check again.");
      need(!opt.expiration || Date.parse(opt.expiration) > Date.now(), "That option has expired — check again for fresh options.");
      const c = await call(S, "POST", `${BASE}/inboundPlans/${pid}/placementOptions/${args.placementOptionId}/confirmation`);
      await waitOp(S, c.operationId, "Confirming warehouses");
      data.placementOptionId = args.placementOptionId;
      data.placementFee = optionFee(opt);
      data.shipments = [];
      for (const d of opt.destinations || []) {
        const items = await listAll(S, `${BASE}/inboundPlans/${pid}/shipments/${d.shipmentId}/items`, "items");
        data.shipments.push({ ...d, items: items.map((x: any) => ({ msku: x.msku, fnsku: x.fnsku || null, asin: x.asin || null, quantity: x.quantity })) });
      }
      saveData(S, id, data, "boxes");
      updScan(S, id, (x) => { x.queue = []; if (x.auto) x.auto.on = false; });
      if (data.probeAddress) await restoreSource(S, id);
      return step(S, id, "refresh", {});
    }

    case "boxes_submit": {
      need(pid && data.shipments?.length, "Confirm the warehouses first.");
      // args.boxes: { [shipmentId]: [{ count, length, width, height, weight, items: [{ msku, qty }] }] }
      const input = args.boxes || {};
      const owners = data.itemOwners || {};
      const packageGroupings = data.shipments.map((s: any) => {
        const lines: any[] = input[s.shipmentId] || [];
        need(lines.length, `Enter the boxes for the shipment to ${s.warehouse || s.shipmentId}.`);
        const totals: Record<string, number> = {};
        const boxes = lines.map((l) => {
          const count = Math.max(1, Math.round(Number(l.count) || 1));
          const items = (l.items || []).filter((x: any) => Number(x.qty) > 0).map((x: any) => {
            totals[x.msku] = (totals[x.msku] || 0) + Number(x.qty) * count;
            return { msku: x.msku, quantity: Math.round(Number(x.qty)), labelOwner: owners[x.msku]?.labelOwner || "SELLER", prepOwner: owners[x.msku]?.prepOwner || "NONE" };
          });
          need(items.length, "Every box needs at least one product.");
          for (const k of ["length", "width", "height", "weight"]) need(Number(l[k]) > 0, "Every box needs its size and weight.");
          need(Math.max(+l.length, +l.width, +l.height) <= 25, "Boxes can't be longer than 25 inches on any side.");
          need(+l.weight <= 50, "Boxes can't weigh more than 50 lb.");
          return {
            contentInformationSource: "BOX_CONTENT_PROVIDED", quantity: count, items,
            dimensions: { length: +l.length, width: +l.width, height: +l.height, unitOfMeasurement: "IN" },
            weight: { value: +l.weight, unit: "LB" },
          };
        });
        for (const it of s.items || []) {
          need((totals[it.msku] || 0) === it.quantity, `${s.warehouse}: ${it.msku} — boxes hold ${totals[it.msku] || 0} units but the shipment has ${it.quantity}.`);
        }
        return { shipmentId: s.shipmentId, boxes };
      });
      data.boxes = input;
      saveData(S, id, data);
      const r = await call(S, "POST", `${BASE}/inboundPlans/${pid}/packingInformation`, null, { packageGroupings });
      await waitOp(S, r.operationId, "Submitting box contents");
      // remember single-product box specs for next time
      for (const lines of Object.values(input) as any[][]) for (const l of lines) {
        const its = (l.items || []).filter((x: any) => Number(x.qty) > 0);
        if (its.length === 1) S.run(`INSERT OR REPLACE INTO box_specs (sku, units_per_box, length, width, height, weight, updated_at) VALUES (?,?,?,?,?,?,?)`,
          its[0].msku, Number(its[0].qty), +l.length, +l.width, +l.height, +l.weight, Date.now());
      }
      saveData(S, id, data, "freight");
      return step(S, id, "refresh", {});
    }

    case "freight_quote": {
      need(pid && data.placementOptionId, "Confirm the warehouses first.");
      const ready = args.readyDate || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const mode = args.mode === "parcel" ? "parcel" : "freight";
      const contact = args.contact || data.contact || {};
      if (mode === "freight") need(contact.name && contact.phoneNumber && contact.email, "Enter the freight contact (name, phone, email).");
      data.freightMode = mode; data.readyDate = ready; data.contact = contact;
      S.setSetting("freight_contact", contact);
      const cfgs = data.shipments.map((s: any) => {
        const f = (args.freight || {})[s.shipmentId] || s.freight || {};
        s.freight = f;
        const base: any = { shipmentId: s.shipmentId, readyToShipWindow: { start: `${ready}T12:00:00Z` } };
        if (mode === "freight") {
          need(Number(f.pallets) > 0 && Number(f.length) > 0 && Number(f.width) > 0 && Number(f.height) > 0 && Number(f.weight) > 0,
            `Enter pallet count, size and weight for ${s.warehouse || s.shipmentId}.`);
          base.contactInformation = { name: contact.name, phoneNumber: contact.phoneNumber, email: contact.email };
          base.pallets = [{ quantity: Math.round(+f.pallets), stackability: f.stackable === false ? "NON_STACKABLE" : "STACKABLE",
            dimensions: { length: +f.length, width: +f.width, height: +f.height, unitOfMeasurement: "IN" }, weight: { value: +f.weight, unit: "LB" } }];
          base.freightInformation = { declaredValue: { amount: Number(f.declaredValue) || 1000, code: "USD" }, freightClass: f.freightClass || "FC_125" };
        }
        return base;
      });
      saveData(S, id, data);
      const g = await call(S, "POST", `${BASE}/inboundPlans/${pid}/transportationOptions`, null, {
        placementOptionId: data.placementOptionId, shipmentTransportationConfigurations: cfgs,
      });
      await waitOp(S, g.operationId, "Getting freight quotes");
      for (const s of data.shipments) {
        const opts = await listAll(S, `${BASE}/inboundPlans/${pid}/transportationOptions`, "transportationOptions",
          { placementOptionId: data.placementOptionId, shipmentId: s.shipmentId });
        s.transportOptions = opts.map((o: any) => ({
          transportationOptionId: o.transportationOptionId, carrier: o.carrier?.name || o.carrier?.alphaCode || "", mode: o.shippingMode,
          solution: o.shippingSolution, cost: o.quote?.cost?.amount ?? null, preconditions: o.preconditions || [], expiration: o.quote?.expiration || null,
        })).sort((a: any, b: any) => {
          const pa = /FREIGHT/.test(a.mode) === (mode === "freight") ? 0 : 1, pb = /FREIGHT/.test(b.mode) === (mode === "freight") ? 0 : 1;
          return pa - pb || (a.solution === "AMAZON_PARTNERED_CARRIER" ? -1 : 1) - (b.solution === "AMAZON_PARTNERED_CARRIER" ? -1 : 1) || (a.cost ?? 1e9) - (b.cost ?? 1e9);
        });
      }
      saveData(S, id, data, "freight");
      return getPlan(S, id);
    }

    case "freight_confirm": {
      need(pid && data.shipments?.length, "Get quotes first.");
      const sel: Record<string, string> = args.selections || {};
      for (const s of data.shipments) {
        need(sel[s.shipmentId], "Pick an option for every shipment.");
        const opt = (s.transportOptions || []).find((o: any) => o.transportationOptionId === sel[s.shipmentId]);
        if (opt?.preconditions?.includes("CONFIRMED_DELIVERY_WINDOW") && !s.deliveryWindowConfirmed) {
          const g = await call(S, "POST", `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}/deliveryWindowOptions`);
          await waitOp(S, g.operationId, "Getting delivery windows");
          const w = await listAll(S, `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}/deliveryWindowOptions`, "deliveryWindowOptions");
          need(w.length, "Amazon offered no delivery window for this shipment.");
          const c = await call(S, "POST", `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}/deliveryWindowOptions/${w[0].deliveryWindowOptionId}/confirmation`);
          await waitOp(S, c.operationId, "Confirming delivery window");
          s.deliveryWindowConfirmed = { start: w[0].startDate, end: w[0].endDate };
          saveData(S, id, data);
        }
      }
      const c = await call(S, "POST", `${BASE}/inboundPlans/${pid}/transportationOptions/confirmation`, null, {
        transportationSelections: data.shipments.map((s: any) => ({ shipmentId: s.shipmentId, transportationOptionId: sel[s.shipmentId] })),
      });
      await waitOp(S, c.operationId, "Confirming freight");
      for (const s of data.shipments) s.selected = sel[s.shipmentId];
      saveData(S, id, data, "confirmed");
      return step(S, id, "refresh", {});
    }

    case "refresh": {
      need(pid, "Not sent to Amazon yet.");
      for (const s of data.shipments || []) {
        try {
          const sh = await call(S, "GET", `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}`);
          Object.assign(s, { confirmationId: sh.shipmentConfirmationId || null, status: sh.status || null, warehouse: sh.destination?.warehouseId || s.warehouse,
            city: sh.destination?.address?.city || s.city, state: sh.destination?.address?.stateOrProvinceCode || s.state, amazonReferenceId: sh.amazonReferenceId || null,
            destAddress: sh.destination?.address || s.destAddress || null, name: sh.name || s.name || null });
          const boxes = await listAll(S, `${BASE}/inboundPlans/${pid}/shipments/${s.shipmentId}/boxes`, "boxes");
          s.boxCount = boxes.length;
          if (s.confirmationId) { // received quantities (older v0 API still reports these)
            try {
              const r = await call(S, "GET", `/fba/inbound/v0/shipments/${s.confirmationId}/items`, { MarketplaceId: S.amz.marketplaceId });
              const items = r.payload?.ItemData || [];
              s.received = Object.fromEntries(items.map((x: any) => [x.SellerSKU, x.QuantityReceived || 0]));
              s.receivedTotal = items.reduce((a: number, x: any) => a + (x.QuantityReceived || 0), 0);
            } catch { /* not available yet */ }
          }
        } catch { /* keep old */ }
      }
      saveData(S, id, data);
      const ids = (data.shipments || []).map((s: any) => s.confirmationId).filter(Boolean);
      if (ids.length && /^(Shipment |Send list )/.test(plan.name)) S.run(`UPDATE ship_plans SET name=? WHERE id=?`, ids.join(" + "), id);
      return getPlan(S, id);
    }

    case "reopen": {
      // Amazon can't change the products of an inbound plan: cancel it (free before warehouses are confirmed)
      // and go back to draft, keeping the products, address and target, so it can be edited and sent again
      need(["creating", "targeting", "found"].includes(plan.status) && !data.placementOptionId, "The warehouses are already confirmed — this shipment can't go back to draft.");
      if (pid) {
        try {
          const c = await call(S, "PUT", `${BASE}/inboundPlans/${pid}/cancellation`);
          if (c.operationId) await waitOp(S, c.operationId, "Cancelling the old plan in Amazon");
        } catch (e: any) { if (!/cancel/i.test(String(e.message))) throw e; } // already cancelled is fine
      }
      data.oldInboundPlans = [...(data.oldInboundPlans || []), { id: pid, at: Date.now() }].slice(-10);
      for (const k of ["placementOptions", "checks", "lastCheck", "nextCheck", "history", "itemOwners", "packingOptionId", "shipments", "paused", "probeAddress"]) delete data[k];
      updScan(S, id, (x) => { x.queue = []; x.running = null; x.nextAuto = null; x.foundAt = null; });
      S.run(`UPDATE ship_plans SET inbound_plan_id=NULL, last_error=NULL WHERE id=?`, id);
      saveData(S, id, data, "draft");
      return getPlan(S, id);
    }

    case "cancel": {
      if (pid) {
        const c = await call(S, "PUT", `${BASE}/inboundPlans/${pid}/cancellation`);
        if (c.operationId) await waitOp(S, c.operationId, "Cancelling");
      }
      // never got an FBA shipment ID from Amazon: it's deleted (hidden from All), not a cancelled shipment
      const hadId = (data.shipments || []).some((x: any) => x.confirmationId);
      saveData(S, id, data, hadId ? "cancelled" : "deleted");
      updScan(S, id, (x) => { x.queue = []; if (x.auto) x.auto.on = false; });
      return getPlan(S, id);
    }
  }
  throw new ShipError(`Unknown step ${action}`);
}

// ---------- prep classification (Seller Central) ----------

export const PREP_CATEGORIES = ["NONE", "ADULT", "BABY", "FC_PROVIDED", "FRAGILE", "GRANULAR", "HANGER", "LIQUID", "PERFORATED", "SET", "SHARP", "SMALL", "TEXTILE"];
export const PREP_TYPES = ["ITEM_NO_PREP", "ITEM_LABELING", "ITEM_POLYBAGGING", "ITEM_BUBBLEWRAP", "ITEM_TAPING", "ITEM_BLACK_SHRINKWRAP", "ITEM_BOXING",
  "ITEM_CAP_SEALING", "ITEM_DEBUNDLE", "ITEM_HANG_GARMENT", "ITEM_REMOVE_HANG_GARMENT", "ITEM_SETCREAT", "ITEM_SETSTK", "ITEM_SIOC", "ITEM_SUFFOSTK", "ITEM_BLANKSTK"];

/** Saves the prep category / prep types of SKUs in Seller Central (Amazon checks the combination). */
export async function setPrep(S: Store, list: { sku: string; prepCategory: string; prepTypes: string[] }[]) {
  if (!list.length) throw new ShipError("Nothing to save.");
  for (const x of list) {
    if (!PREP_CATEGORIES.includes(x.prepCategory)) throw new ShipError(`Unknown prep category ${x.prepCategory}.`);
    const bad = (x.prepTypes || []).filter((t) => !PREP_TYPES.includes(t));
    if (bad.length) throw new ShipError(`Unknown prep type ${bad.join(", ")}.`);
    if (!(x.prepTypes || []).length) throw new ShipError(`Pick at least one prep type for ${x.sku} (No prep if none).`);
  }
  const b = await call(S, "POST", `${BASE}/items/prepDetails`, null, {
    marketplaceId: S.amz.marketplaceId, mskuPrepDetails: list.map((x) => ({ msku: x.sku, prepCategory: x.prepCategory, prepTypes: x.prepTypes })),
  });
  if (b.operationId) await waitOp(S, b.operationId, "Saving prep details in Seller Central");
  return { ok: true };
}
