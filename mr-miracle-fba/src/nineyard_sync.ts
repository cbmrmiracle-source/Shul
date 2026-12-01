// Pulls every purchase order straight from 9Yard (through the owner's logged-in Chrome, via commerce-mcp's
// nineyard tools), keeping 9Yard's PO numbers, all line items, and copies each attachment into our own storage (KV).
// Runs in its own invocation from the every-minute cron while a pull is active (setting "ny_sync").
import type { Store } from "./store";
import { recalcPo } from "./inventory";
import { invalidateFifo } from "./finance";
import { randomToken } from "./util";

const ms = (v: any) => { if (!v) return null; const t = Date.parse(String(v).endsWith("Z") || /[+-]\d\d:\d\d$/.test(String(v)) ? v : v + "Z"); return Number.isFinite(t) ? t : null; };
const day = (v: any) => { const t = ms(v); return t ? new Date(t).toISOString().slice(0, 10) : null; };
const num = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

export interface NySync { status: "list" | "details" | "files" | "done" | "error"; ids: number[]; next: number; total: number; files: number; filesDone: number; filesFailed: number;
  conflicts: number[]; errors: string[]; started: number; finished?: number; msg?: string }

export function startNySync(S: Store) {
  const st: NySync = { status: "list", ids: [], next: 0, total: 0, files: 0, filesDone: 0, filesFailed: 0, conflicts: [], errors: [], started: Date.now() };
  S.setSetting("ny_sync", st);
  return st;
}

/** One chunk of work (~3 minutes). */
export async function nySyncRun(S: Store) {
  const st: NySync = S.setting("ny_sync", null);
  if (!st || !["list", "details", "files"].includes(st.status)) return st;
  const t0 = Date.now();
  const save = () => S.setSetting("ny_sync", st);
  try {
    if (st.status === "list") {
      const ids: number[] = [];
      for (let start = 0; ; start += 200) {
        const r = await S.amz.tool("nineyard_list", { grid: "purchase_orders", start, limit: 200, filters: {}, columns: ["PurchaseOrderId"], sort: [{ colId: "PurchaseOrderId", sort: "asc" }] });
        const rows = r.rows || [];
        for (const x of rows) if (x.PurchaseOrderId) ids.push(Number(x.PurchaseOrderId));
        st.total = r.totalCount || ids.length;
        if (rows.length < 200 || ids.length >= st.total) break;
      }
      st.ids = [...new Set(ids)].sort((a, b) => a - b); st.total = st.ids.length; st.next = 0; st.status = "details";
      st.msg = `${st.total} purchase orders found in 9Yard`;
      save();
    }
    while (st.status === "details" && Date.now() - t0 < 200_000) {
      if (st.next >= st.ids.length) { st.status = "files"; st.msg = "copying attachments"; save(); break; }
      const id = st.ids[st.next];
      try { await importPo(S, id, st); }
      catch (e: any) {
        if (/Chrome|9222|bridge|computer/i.test(e.message)) throw e; // stop: the browser link is down, retry next minute
        if (st.errors.length < 40) st.errors.push(`PO ${id}: ${e.message}`.slice(0, 300));
      }
      st.next++;
      if (st.next % 10 === 0) save();
    }
    save();
    while (st.status === "files" && Date.now() - t0 < 200_000) {
      const po = S.one(`SELECT id, attachments FROM purchase_orders WHERE imported=1 AND attachments LIKE '%"pending":true%' LIMIT 1`);
      if (!po) { st.status = "done"; st.finished = Date.now(); st.msg = "finished"; invalidateFifo(); save(); break; }
      const atts = JSON.parse(po.attachments || "[]");
      for (const a of atts) {
        if (!a.pending) continue;
        if (Date.now() - t0 > 200_000) break;
        try {
          const res = await fetch(a.source, { headers: { "user-agent": "Mozilla/5.0 (Mr Miracle FBA System)" } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = await res.arrayBuffer();
          const ext = (String(a.name).split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
          const key = `${randomToken(12)}.${ext}`;
          await S.env.IMAGES.put(key, buf, { metadata: { type: res.headers.get("content-type") || "application/octet-stream", name: a.name } });
          a.url = `/api/purch/file/${key}`; a.type = res.headers.get("content-type") || ""; a.size = buf.byteLength; delete a.pending; st.filesDone++;
        } catch (e: any) {
          a.failed = (a.failed || 0) + 1;
          if (a.failed >= 3) { delete a.pending; a.url = a.source; st.filesFailed++; if (st.errors.length < 40) st.errors.push(`PO ${po.id} file ${a.name}: ${e.message}`); }
        }
      }
      S.run(`UPDATE purchase_orders SET attachments=? WHERE id=?`, JSON.stringify(atts), po.id);
      save();
    }
  } catch (e: any) {
    st.msg = `waiting: ${e.message}`.slice(0, 300);
    save();
  }
  return st;
}

async function importPo(S: Store, id: number, st: NySync) {
  const r = await S.amz.tool("nineyard_request", { method: "POST", path: "/api/purchasing/GetPoDetails", body: { poId: id } });
  if (r.status && r.status !== 200) throw new Error(`9Yard answered ${r.status}`);
  const d = r.body || r;
  if (!d || !d.purchaseOrderId) throw new Error("no details returned");
  const cur = S.one(`SELECT imported FROM purchase_orders WHERE id=?`, id);
  if (cur && cur.imported === 0) { if (!st.conflicts.includes(id)) st.conflicts.push(id); return; } // a PO made in this system has this number
  const ven = S.one(`SELECT id, name FROM vendors WHERE name=?`, String(d.vendor || "").trim());
  const wh = S.one(`SELECT id, name FROM warehouses WHERE lower(name)=lower(?)`, String(d.wharehouseName || d.wharehouse || "").trim());
  const atts = (d.poAttachements || []).map((a: any) => ({ name: a.fileName || "file", source: a.attachmentPath, url: a.attachmentPath, nyId: a.poAttachementId, pending: true }));
  st.files += atts.length;
  const now = Date.now();
  S.ctx.storage.transactionSync(() => {
    S.run(`DELETE FROM po_items WHERE po_id=?`, id);
    S.run(`INSERT OR REPLACE INTO purchase_orders (id, vendor_id, vendor_name, status, warehouse_id, warehouse_name, invoice_number, invoice_date, created_at, submitted_at, expected_on,
             received_at, items_cost, shipping_cost, discount, other_cost, subtotal, total_items, total_qty, received_qty, received_value, amount_paid, currency, notes, attachments,
             submitted_by, imported, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
      id, ven?.id || null, d.vendor || "", d.status || "Draft", wh?.id || null, d.wharehouseName || d.wharehouse || "", d.invoiceNumber || null, day(d.invoiceDate),
      ms(d.dateCreated) || now, ms(d.dateSubmited), day(d.expectedOn), ms(d.recievedDate) || ms(d.arrivedOn),
      num(d.itemsCost), num(d.shippingCost), num(d.discountAmount), num(d.otherCost), num(d.subTotal), num(d.totalItems), num(d.totalQty), num(d.totalRecievedQty),
      num(d.totalReceivedValue), d.amountPaid == null ? null : num(d.amountPaid), d.currency || "USD", d.notes || null, JSON.stringify(atts), d.submittedBy || null, now);
    for (const it of d.purchaseOrderItems || []) {
      const vi = S.one(`SELECT id, product_id FROM vendor_items WHERE ext_id=?`, String(it.itemVendorId ?? ""))
        || (ven ? S.one(`SELECT id, product_id FROM vendor_items WHERE vendor_id=? AND vendor_item_name=?`, ven.id, it.vendorItemName) : null);
      const pid = vi?.product_id || S.one(`SELECT id FROM inv_products WHERE name=?`, it.itemName)?.id || S.one(`SELECT id FROM inv_products WHERE ext_id=?`, String(it.itemId ?? ""))?.id || null;
      const extra = num(it.additionalCostAmount) || (num(it.additionalCostPct) ? num(it.qty) * num(it.price) * num(it.additionalCostPct) / 100 : 0);
      const disc = num(it.discountAmount) || (num(it.discountPct) ? num(it.qty) * num(it.price) * num(it.discountPct) / 100 : 0);
      S.run(`INSERT INTO po_items (po_id, product_id, vendor_item_id, name, qty, case_qty, price, discount, extra_cost, received) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, pid, vi?.id || null, it.vendorItemName || it.itemName || "", num(it.qty), it.qtyPerCase ? num(it.qtyPerCase) : null, num(it.price), disc, extra, num(it.receivedQty));
    }
    recalcPo(S, id);
    // keep 9Yard's own totals for the header (they include costs that aren't on lines)
    S.run(`UPDATE purchase_orders SET subtotal=?, items_cost=?, received_value=? WHERE id=?`, num(d.subTotal), num(d.itemsCost), num(d.totalReceivedValue), id);
  });
}
