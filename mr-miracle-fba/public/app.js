/* Mr Miracle FBA System — dashboard (vanilla JS, no build step). */
(() => {
"use strict";

// ---------------- helpers ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// "Install app" (Android / Samsung / Zebra): Chrome offers it once the page qualifies
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.__mmInstall = e; const b = document.getElementById("install-btn"); if (b) b.style.display = ""; });
window.addEventListener("appinstalled", () => { window.__mmInstall = null; const b = document.getElementById("install-btn"); if (b) b.style.display = "none"; });
const fmtN = (n, d = 0) => n === null || n === undefined || !isFinite(n) ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt$ = (n, d = 2) => n === null || n === undefined || !isFinite(n) ? "—" : (n < 0 ? "-$" : "$") + fmtN(Math.abs(n), d);
const fmt$0 = (n) => fmt$(n, 0);
const fmtPct = (n, d = 1) => n === null || n === undefined || !isFinite(n) ? "—" : (n > 0 ? "+" : "") + fmtN(n, d) + "%";
const signCls = (n, invert = false) => !n ? "" : (n > 0) !== invert ? "good" : "bad";
const ago = (ts) => {
  if (!ts) return "never";
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago"; return Math.round(s / 86400) + " d ago";
};
const dt = (ts) => ts ? new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const dayFmt = (d) => { if (!d) return "—"; const [y, m, dd] = d.split("-"); return new Date(+y, m - 1, +dd).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }); };
const dayShort = (d) => { const [y, m, dd] = d.split("-"); return `${+m}/${+dd}`; };
const wd = (d) => { const [y, m, dd] = d.split("-"); return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(+y, m - 1, +dd).getDay()]; };
const addDays = (d, n) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const todayLA = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

function toast(msg, err = false) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.textContent = msg;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}

async function api(method, path, body, raw = false) {
  const opt = { method, headers: {} };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers["content-type"] = "application/json"; opt.body = JSON.stringify(body); }
  const r = await fetch("/api" + path, opt);
  if (r.status === 401 && path !== "/login" && path !== "/me") { state.me = null; renderLogin(); throw new Error("Please sign in."); }
  if (raw) return r;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}
const GET = (p) => api("GET", p);
// an id chip (ASIN / SKU / FNSKU) with a copy button that shows on hover
const COPY_ICON = `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 2 3v6.5A1.5 1.5 0 0 0 3.5 11H4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
const copyChip = (text, cls = "", title = "") => text ? `<span class="badge cpchip ${cls}"${title ? ` title="${esc(title)}"` : ""}>${esc(text)}<button type="button" class="cpb" data-copy="${esc(text)}" title="Copy ${esc(text)}">${COPY_ICON}</button></span>` : "";
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("[data-copy]");
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const t = b.dataset.copy;
  try { await navigator.clipboard.writeText(t); }
  catch { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove(); }
  b.classList.add("done"); setTimeout(() => b.classList.remove("done"), 900);
  toast(`Copied ${t}`);
}, true);
const qs = (o) => "?" + new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""))).toString();

function thumb(src, size = 38) {
  return src ? `<img class="thumb" loading="lazy" src="${esc(src)}" style="width:${size}px;height:${size}px" alt="">`
    : `<span class="thumb ph" style="width:${size}px;height:${size}px">—</span>`;
}
function prodCell(p) {
  const asin = p.asin || "";
  return `<div class="prod-cell">${thumb(p.image)}<div class="meta">
    <div><b class="mono">${esc(p.sku || p.key || asin)}</b>${p.mrm ? ' <span class="badge brand">MrM</span>' : ""}</div>
    ${asin && asin !== (p.sku || p.key) ? `<div class="small"><a href="https://www.amazon.com/dp/${esc(asin)}" target="_blank" rel="noopener">${esc(asin)}</a></div>` : ""}
    <div class="ttl" title="${esc(p.title)}">${esc(p.title || "")}</div></div></div>`;
}

function downloadCsv(name, headers, rows) {
  const q = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [headers.map(q).join(","), ...rows.map((r) => r.map(q).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name; a.click();
}

function modal(html, wide = false) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal ${wide ? "wide" : ""}">${html}</div>`;
  bg.addEventListener("click", (e) => { if (e.target === bg) bg.remove(); });
  document.body.appendChild(bg);
  const onKey = (e) => { if (e.key === "Escape" && !bg.querySelector(".spinner")) close(); };
  const close = () => { bg.remove(); document.removeEventListener("keydown", onKey); };
  document.addEventListener("keydown", onKey);
  $$("[data-close]", bg).forEach((b) => b.addEventListener("click", close));
  return { el: $(".modal", bg), close };
}
function confirmBox(title, html, okLabel = "Confirm") {
  return new Promise((res) => {
    const m = modal(`<h2>${esc(title)}</h2><div>${html}</div><div class="foot"><button data-close>Cancel</button><button class="primary" id="cf-ok">${esc(okLabel)}</button></div>`);
    $("#cf-ok", m.el).onclick = () => { m.close(); res(true); };
    m.el.parentElement.addEventListener("click", (e) => { if (e.target === m.el.parentElement) res(false); });
    $$("[data-close]", m.el).forEach((b) => b.addEventListener("click", () => res(false)));
  });
}

// sortable table: rows = data array, cols = [{k, l, f(row)->html, n:true, sort(row)->value}]
function table(el, cols, rows, opts = {}) {
  let sortK = opts.sort || null, dir = opts.dir || -1;
  const draw = () => {
    let data = rows.slice();
    if (sortK) {
      const c = cols.find((x) => x.k === sortK);
      const val = c.sort || ((r) => r[c.k]);
      data.sort((a, b) => {
        const x = val(a), y = val(b);
        if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1;
        return (x > y ? 1 : -1) * dir;
      });
    }
    const limit = opts.limit || 2000;
    el.innerHTML = `<div class="tbl-wrap ${opts.tall === false ? "" : "tall"}"><table class="t">
      <thead><tr>${cols.map((c) => `<th class="${c.n ? "n" : ""} ${c.noSort ? "" : "sortable"} ${c.sticky ? "sticky-col" : ""}" data-k="${c.k}">${c.l}${sortK === c.k ? (dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${data.slice(0, limit).map((r, i) => `<tr data-i="${rows.indexOf(r)}">${cols.map((c) => `<td class="${c.n ? "n" : ""} ${c.cls || ""} ${c.sticky ? "sticky-col" : ""}">${c.f ? c.f(r, i) : esc(r[c.k])}</td>`).join("")}</tr>`).join("")}
      ${data.length === 0 ? `<tr><td colspan="${cols.length}" class="empty">${opts.empty || "Nothing to show yet."}</td></tr>` : ""}</tbody>
      ${opts.foot ? `<tfoot><tr>${opts.foot(data)}</tr></tfoot>` : ""}</table></div>
      ${data.length > limit ? `<div class="small muted" style="padding:8px">Showing ${limit} of ${data.length}. Narrow the filters or export CSV to see all.</div>` : ""}`;
    $$("th.sortable", el).forEach((th) => th.onclick = () => {
      const k = th.dataset.k; if (sortK === k) dir = -dir; else { sortK = k; dir = -1; } draw();
    });
    opts.after && opts.after(el, data);
  };
  draw();
  return { redraw: draw, setRows: (r) => { rows = r; draw(); } };
}

/** Cap a table's scroll box to its header + n rows (the rest scroll). */
function rowsScroll(el, n) {
  const w = el.querySelector(".tbl-wrap"); if (!w) return;
  const rows = w.querySelectorAll("tbody tr"); if (rows.length <= n) return;
  requestAnimationFrame(() => {
    const h = w.querySelector("thead").offsetHeight + [...rows].slice(0, n).reduce((a, r) => a + r.offsetHeight, 0);
    w.style.maxHeight = h + 2 + "px"; w.classList.add("rows-scroll");
  });
}

// --------------- charts ---------------
const charts = new Map();
function chart(canvas, cfg) {
  if (!window.Chart) return;
  charts.get(canvas)?.destroy();
  Chart.defaults.color = css("--muted");
  Chart.defaults.borderColor = css("--line-2");
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const c = new Chart(canvas, cfg);
  charts.set(canvas, c);
  return c;
}
const COLORS = () => [css("--c1"), css("--c2"), css("--c3"), css("--c4"), css("--c5")];
// Multi-hue heat scale: pale yellow → orange → green → deep green (darker = better day). Returns [background, text color].
const HEAT = [[255, 247, 188], [254, 196, 79], [173, 221, 142], [65, 171, 93], [0, 104, 55], [0, 69, 41]];
function heat(t) {
  if (!(t > 0)) return ["transparent", "inherit"];
  t = Math.min(1, t);
  const x = t * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(x)), f = x - i;
  const c = HEAT[i].map((v, k) => Math.round(v + (HEAT[i + 1][k] - v) * f));
  return [`rgb(${c.join(",")})`, t > 0.62 ? "#ffffff" : "#1c2330"];
}

// --------------- product picker ---------------
let productsCache = null;
async function products(force = false) {
  if (!productsCache || force) productsCache = await GET("/products");
  return productsCache;
}
/** Multi-select by SKU or ASIN. onChange(ids[]) */
async function picker(el, { selected = [], placeholder = "All products — type to pick SKUs or ASINs", single = false, onChange, filter } = {}) {
  const list = await products();
  let sel = selected.slice();
  el.innerHTML = `<div class="picker"><div class="box"></div><div class="dd hidden"></div></div>`;
  const box = $(".box", el), dd = $(".dd", el);
  const drawBox = () => {
    box.innerHTML = sel.map((s) => `<span class="chip">${esc(s)}<button type="button" data-x="${esc(s)}" title="Remove">×</button></span>`).join("")
      + `<input placeholder="${sel.length ? "Add more…" : esc(placeholder)}">`;
    const inp = $("input", box);
    inp.oninput = () => drawDd(inp.value);
    inp.onfocus = () => drawDd(inp.value);
    inp.onkeydown = (e) => {
      if (e.key === "Enter") { const first = $(".opt", dd); if (first) first.click(); else if (inp.value.trim()) add(inp.value.trim().toUpperCase().startsWith("B0") ? inp.value.trim().toUpperCase() : inp.value.trim()); e.preventDefault(); }
      if (e.key === "Backspace" && !inp.value && sel.length) { sel.pop(); changed(); }
      if (e.key === "Escape") dd.classList.add("hidden");
    };
    $$("[data-x]", box).forEach((b) => b.onclick = () => { sel = sel.filter((x) => x !== b.dataset.x); changed(); });
  };
  const add = (id) => { if (single) sel = [id]; else if (!sel.includes(id)) sel.push(id); changed(); dd.classList.add("hidden"); };
  const changed = () => { drawBox(); onChange && onChange(sel.slice()); if (!single) $("input", box).focus(); };
  const drawDd = (term) => {
    term = term.trim().toLowerCase();
    let items = filter ? list.filter(filter) : list;
    if (term) items = items.filter((p) => (p.sku + " " + p.asin + " " + (p.title || "")).toLowerCase().includes(term));
    const asinGroups = new Map();
    items.forEach((p) => { if (p.asin && !asinGroups.has(p.asin)) asinGroups.set(p.asin, p); });
    const opts = [];
    if (term && !single) {
      for (const [asin, p] of asinGroups) if (asin.toLowerCase().includes(term)) opts.push({ id: asin, label: `ASIN ${asin}`, p, kind: "ASIN" });
    }
    items.slice(0, 60).forEach((p) => opts.push({ id: p.sku, label: p.sku, p, kind: "SKU" }));
    dd.innerHTML = opts.length ? opts.slice(0, 60).map((o) => `<div class="opt" data-id="${esc(o.id)}">${thumb(o.p.image, 28)}<div><b class="mono">${esc(o.label)}</b> <span class="faint">${o.kind === "SKU" ? esc(o.p.asin || "") : ""} · ${fmtN(o.p.units30)} sold/30d</span><div class="small muted" style="max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.p.title || "")}</div></div></div>`).join("")
      : `<div class="opt muted">No matches</div>`;
    dd.classList.remove("hidden");
    $$(".opt[data-id]", dd).forEach((o) => o.onclick = () => add(o.dataset.id));
  };
  document.addEventListener("click", (e) => { if (!el.contains(e.target)) dd.classList.add("hidden"); });
  drawBox();
  return { get: () => sel.slice(), set: (s) => { sel = s.slice(); drawBox(); } };
}

// --------------- date range control ---------------
const PRESETS = [
  ["yesterday", "Yesterday"], ["7", "Last 7 days"], ["14", "Last 14 days"], ["30", "Last 30 days"], ["60", "Last 60 days"], ["90", "Last 90 days"],
  ["mtd", "Month to date"], ["lastmonth", "Last month"], ["ytd", "Year to date"], ["365", "Last 12 months"], ["custom", "Custom…"],
];
function presetRange(p) {
  const t = todayLA(), y = addDays(t, -1);
  if (p === "yesterday") return [y, y];
  if (p === "mtd") return [t.slice(0, 8) + "01", y < t.slice(0, 8) + "01" ? t : y];
  if (p === "lastmonth") { const e = addDays(t.slice(0, 8) + "01", -1); return [e.slice(0, 8) + "01", e]; }
  if (p === "ytd") return [t.slice(0, 5) + "01-01", y];
  const n = Number(p) || 30; return [addDays(y, -(n - 1)), y];
}
function rangeCtl(el, init = "30", onChange) {
  let [from, to] = presetRange(init);
  el.innerHTML = `<label class="f">Period<select class="rp">${PRESETS.map(([k, l]) => `<option value="${k}" ${k === init ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="f cust ${init === "custom" ? "" : "hidden"}">From<input type="date" class="rf" value="${from}"></label>
    <label class="f cust ${init === "custom" ? "" : "hidden"}">To<input type="date" class="rt" value="${to}"></label>`;
  const sel = $(".rp", el), rf = $(".rf", el), rt = $(".rt", el);
  sel.onchange = () => {
    $$(".cust", el).forEach((x) => x.classList.toggle("hidden", sel.value !== "custom"));
    if (sel.value !== "custom") { [from, to] = presetRange(sel.value); rf.value = from; rt.value = to; onChange && onChange(from, to); }
  };
  rf.onchange = rt.onchange = () => { from = rf.value; to = rt.value; if (from && to) onChange && onChange(from, to); };
  return { get: () => [from, to], set: (f, t) => { from = f; to = t; rf.value = f; rt.value = t; sel.value = "custom"; $$(".cust", el).forEach((x) => x.classList.remove("hidden")); } };
}

// --------------- app shell ---------------
const state = { me: null, route: "" };
const ICONS = {
  dash: '<path d="M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z"/>',
  sales: '<path d="M3 3v18h18" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 15l4-4 3 3 5-6" fill="none" stroke="currentColor" stroke-width="2"/>',
  price: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  grid: '<path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  compare: '<path d="M7 4v16M17 4v16M3 8h8M13 16h8" fill="none" stroke="currentColor" stroke-width="2"/>',
  repricer: '<path d="M4 4v6h6M20 20v-6h-6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 10a8 8 0 00-14.9-3M4 14a8 8 0 0014.9 3" fill="none" stroke="currentColor" stroke-width="2"/>',
  tag: '<path d="M12 2l2.9 6.3 6.9.6-5.2 4.6 1.6 6.8L12 16.8 5.8 20.3l1.6-6.8L2.2 8.9l6.9-.6z" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  fees: '<rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2 10h20" stroke="currentColor" stroke-width="2"/>',
  sellers: '<circle cx="9" cy="8" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2 20c0-3.9 3.1-6 7-6s7 2.1 7 6M16 4.5a3.5 3.5 0 010 7M18 14c2.4.6 4 2.6 4 6" fill="none" stroke="currentColor" stroke-width="2"/>',
  inv: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4M12 11v10" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  img: '<rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21" fill="none" stroke="currentColor" stroke-width="2"/>',
  gear: '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  truck: '<path d="M1 4h14v11H1zM15 8h4l3 3v4h-7z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="6" cy="17.5" r="2"/><circle cx="18" cy="17.5" r="2"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M3 7l9 4 9-4M12 11v10" fill="none" stroke="currentColor" stroke-width="2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  home: '<path d="M3 11l9-7 9 7v9H3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 20v-6h6v6" fill="none" stroke="currentColor" stroke-width="2"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  doc: '<path d="M6 2h9l5 5v15H6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 12h8M9 16h8M14 2v6h6" fill="none" stroke="currentColor" stroke-width="2"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4 5.5l1 1 2-2M4 11.5l1 1 2-2M4 17.5l1 1 2-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  money: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  users: '<circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="none" stroke="currentColor" stroke-width="2"/>',
};
// menu: sections (an admin can give each user only some of them) → pages
const NAV_GROUPS = [
  { key: "overview", label: "Overview", icon: "dash", items: [["overview", "Business overview", "dash"]] },
  { key: "sales", label: "Sales", icon: "sales", items: [["dashboard", "Sales dashboard", "sales"], ["pnl", "Profit & loss", "money"], ["sales", "Sales analysis", "sales"], ["price", "Price vs sales", "price"], ["grid", "Daily grid", "grid"], ["compare", "Compare periods", "compare"], ["expenses", "Expenses", "doc"], ["fifo", "FIFO costs", "chart"]] },
  { key: "pricing", label: "Pricing", icon: "tag", items: [["repricer", "Repricer", "repricer"], ["pricing", "Mr Miracle pricing", "tag"]] },
  { key: "monitoring", label: "Monitoring", icon: "fees", items: [["records", "Record", "list"], ["fees", "FBA fee changes", "fees"], ["sellers", "Seller count", "sellers"]] },
  { key: "fba", label: "FBA", icon: "truck", items: [["inventory", "Inventory status", "inv"], ["send", "Send lists", "list"], ["send-pack", "Pack settings", "box"], ["shipping", "Shipping", "truck"], ["scan", "Warehouse scanning", "box"]] },
  { key: "inventory", label: "Inventory", icon: "box", items: [["inv-products", "Products", "box"], ["inv-skus", "SKUs & mappings", "link"], ["inv-vendors", "Vendors", "users"], ["inv-vendor-items", "Vendor items", "tag"], ["inv-moves", "Stock movements", "swap"], ["inv-warehouses", "Warehouses", "home"], ["inv-import", "Uploads", "upload"]] },
  { key: "purchasing", label: "Purchasing", icon: "doc", items: [["purch-forecast", "Forecasting", "chart"], ["purch-pos", "Purchase orders", "doc"]] },
  { key: "listings", label: "Listings", icon: "img", items: [["images", "Image updates", "img"]] },
  { key: "admin", label: "Admin", icon: "gear", items: [["settings", "Settings & sync", "gear"], ["users", "Users", "users", "admin"]] },
];
const SECTION_LABELS = Object.fromEntries(NAV_GROUPS.map((g) => [g.key, g.label]));
// pages reached from inside a section (not in the menu)
const EXTRA_PAGES = { "purch-by-sku": "purchasing" };
const PAGE_SECTION = { ...Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i[0], g.key]))), ...EXTRA_PAGES };
// warehouse accounts: only these pages, whatever sections they have
const WAREHOUSE_PAGES = new Set(["overview", "inventory", "send", "send-pack", "shipping", "scan", "inv-products", "inv-moves", "purch-pos"]);
const hasSection = (k) => k === "overview" || state.me.role === "admin" || !state.me.sections || state.me.sections.includes(k);
const pageAllowed = (p) => {
  const sec = PAGE_SECTION[p];
  if (!sec || !hasSection(sec)) return false;
  if (state.me.role === "warehouse" && !WAREHOUSE_PAGES.has(p)) return false;
  if (p === "users" && state.me.role !== "admin") return false;
  if (p === "scan" && !state.me.features?.scan) return false; // turned off by an admin: not shown at all
  return true;
};
const navGroups = () => NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => pageAllowed(i[0])) })).filter((g) => g.items.length);
const navOpen = () => { try { return new Set(JSON.parse(localStorage.getItem("mm-nav-open") || "[]")); } catch { return new Set(); } };
const saveNavOpen = (set) => { try { localStorage.setItem("mm-nav-open", JSON.stringify([...set])); } catch {} };
const miniSide = () => { try { return localStorage.getItem("mm-side-mini") === "1"; } catch { return false; } };

function drawNav() {
  const open = navOpen(), cur = PAGE_SECTION[state.route];
  if (cur) open.add(cur);
  $("#nav").innerHTML = navGroups().map((g) => g.key === "overview"
    ? g.items.map((i) => `<a href="#/${i[0]}" data-r="${i[0]}" title="${i[1]}"><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[i[2]]}</svg><span>${i[1]}</span></a>`).join("")
    : `<div class="grp ${open.has(g.key) ? "open" : ""}" data-g="${g.key}">
        <button class="grp-h" data-gh="${g.key}" title="${g.label}"><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[g.icon]}</svg><span>${g.label}</span><i class="caret">›</i></button>
        <div class="grp-b">${g.items.map((i) => `<a href="#/${i[0]}" data-r="${i[0]}" title="${i[1]}"><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[i[2]]}</svg><span>${i[1]}</span></a>`).join("")}</div></div>`).join("");
  $$("#nav [data-gh]").forEach((b) => b.onclick = () => {
    const k = b.dataset.gh, set = navOpen();
    if ($("#app").classList.contains("mini")) { setMini(false); set.add(k); }
    else if (b.parentElement.classList.contains("open")) set.delete(k); else set.add(k);
    saveNavOpen(set);
    b.parentElement.classList.toggle("open", set.has(k));
  });
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.r === state.route));
}
function setMini(on) {
  $("#app").classList.toggle("mini", on);
  try { localStorage.setItem("mm-side-mini", on ? "1" : "0"); } catch {}
  $("#side-tog").textContent = on ? "»" : "«";
  $("#side-tog").title = on ? "Open the menu" : "Collapse the menu";
}

function shell() {
  $("#root").innerHTML = `<div class="app ${miniSide() ? "mini" : ""}" id="app">
    <aside class="side" id="side">
      <div class="logo"><img class="mark-img" src="/logo-mark.svg" alt="Mr Miracle"><div class="logo-t"><div class="t1">Mr Miracle</div><div class="t2">FBA System</div></div>
        <button class="side-tog" id="side-tog" title="${miniSide() ? "Open the menu" : "Collapse the menu"}">${miniSide() ? "»" : "«"}</button></div>
      <nav class="nav" id="nav"></nav>
      <div class="who"><div><b>${esc(state.me.name || state.me.email)}</b></div><div style="opacity:.7">${esc(state.me.email)} · ${state.me.role}</div>
        <div class="row" style="margin-top:8px"><button class="sm" id="pw-btn">Password</button><button class="sm" id="theme-btn">Theme</button><button class="sm" id="logout-btn">Sign out</button><button class="sm primary" id="install-btn" style="${window.__mmInstall ? "" : "display:none"}">Install app</button></div></div>
    </aside>
    <main class="main" id="main"></main></div>`;
  $("#side-tog").onclick = () => setMini(!$("#app").classList.contains("mini"));
  drawNav();
  $("#logout-btn").onclick = async () => { await api("POST", "/logout"); state.me = null; renderLogin(); };
  $("#install-btn").onclick = async () => {
    const p = window.__mmInstall; if (!p) return;
    p.prompt(); try { await p.userChoice; } catch { /* ignore */ }
    window.__mmInstall = null; $("#install-btn").style.display = "none";
  };
  $("#theme-btn").onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("mm-theme", next); } catch {}
    route();
  };
  $("#pw-btn").onclick = changePassword;
}

function changePassword() {
  const m = modal(`<h2>Change password</h2><div class="stack">
    <label class="f">Current password<input type="password" id="pw-cur"></label>
    <label class="f">New password (8+ characters)<input type="password" id="pw-new"></label></div>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="pw-save">Save</button></div>`);
  $("#pw-save", m.el).onclick = async () => {
    try { await api("PUT", "/me/password", { current: $("#pw-cur", m.el).value, password: $("#pw-new", m.el).value }); toast("Password changed"); m.close(); }
    catch (e) { toast(e.message, true); }
  };
}

function header(title, sub, actions = "") {
  return `<div class="topbar"><div class="row"><button class="menu-btn" id="menu-btn">☰</button><div><h1>${title}</h1>${sub ? `<div class="muted small">${sub}</div>` : ""}</div></div><div class="actions">${actions}</div></div>`;
}
const canEdit = () => state.me && state.me.role !== "viewer";

async function route() {
  if (!state.me) return;
  let r = (location.hash.replace(/^#\/?/, "").split("?")[0] || "overview");
  if (!pageAllowed(r)) r = "overview";
  state.route = r;
  $("#app").classList.toggle("scan-mode", r === "scan");
  drawNav();
  $("#side").classList.remove("open");
  const main = $("#main");
  charts.forEach((c) => c.destroy()); charts.clear();
  $$(".modal-bg").forEach((m) => { if (!m.querySelector(".spinner")) m.remove(); });
  main.innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
  const page = PAGES[r] || PAGES.dashboard;
  try { await page(main, new URLSearchParams(location.hash.split("?")[1] || "")); }
  catch (e) { main.innerHTML = header("Something went wrong") + `<div class="banner bad"><div class="txt">${esc(e.message)}</div></div>`; }
  const mb = $("#menu-btn"); if (mb) mb.onclick = () => $("#side").classList.toggle("open");
}

// ---------------- login ----------------
async function renderLogin() {
  const st = await GET("/setup-status").catch(() => ({}));
  const setup = st.needsSetup;
  $("#root").innerHTML = `<div class="login-wrap"><div class="login">
    <div class="logo"><img class="mark-img" src="/logo-mark.svg" alt="Mr Miracle"><div><div class="t1">Mr Miracle</div><div class="t2">FBA System</div></div></div>
    <form id="lf">
      ${setup ? `<div class="banner info"><div class="txt">First-time setup: create the admin account. You need the setup code you were given.</div></div>
        <input name="code" placeholder="Setup code" required autocomplete="off">
        <input name="name" placeholder="Your name">` : ""}
      <input name="email" type="email" placeholder="Email" required autocomplete="username">
      <input name="password" type="password" placeholder="${setup ? "Choose a password (8+ characters)" : "Password"}" required autocomplete="${setup ? "new-password" : "current-password"}">
      <div class="err-msg" id="lerr"></div>
      <button class="primary" type="submit">${setup ? "Create admin account" : "Sign in"}</button>
    </form></div></div>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      await api("POST", setup ? "/setup" : "/login", fd);
      await boot();
    } catch (err) { $("#lerr").textContent = err.message; }
  };
}

async function boot() {
  try { state.me = await api("GET", "/me"); } catch { state.me = null; }
  if (!state.me) return renderLogin();
  shell(); route();
}
window.addEventListener("hashchange", route);
try { const t = localStorage.getItem("mm-theme"); if (t) document.documentElement.dataset.theme = t; } catch {}

// ======================================================================
// PAGES
// ======================================================================
const PAGES = {};

// ---------------- dashboard ----------------
PAGES.dashboard = async (el) => {
  const d = await GET("/dashboard");
  const k = d.kpi, s = d.sync;
  let banner = "";
  if (!s.connected) banner = `<div class="banner warn"><div class="txt"><b>Amazon isn't connected yet.</b> An admin needs to add the commerce-mcp secret in <a href="#/settings">Settings → Connections</a>. Data starts flowing within minutes after that.</div></div>`;
  else if (s.backfill && !s.backfill.done) banner = `<div class="banner info"><div class="txt"><b>Loading sales history:</b> ${fmtN(s.backfill.daysLoaded)} of ${s.backfill.total} days so far${s.backfill.oldest ? ` (back to ${dayFmt(s.backfill.oldest)})` : ""}. Amazon generates one report per 30 days, so the full 2 years takes a few hours.</div></div>`;
  if (s.connected && !s.email) banner += `<div class="banner warn"><div class="txt"><b>Email isn't set up.</b> Fee reports and seller alerts can't be sent until an admin adds Gmail or Resend in <a href="#/settings">Settings → Connections</a>.</div></div>`;
  const kp = (l, v, sub, href) => `<${href ? `a href="${href}"` : "div"} class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub || ""}</div></${href ? "a" : "div"}>`;
  const a = d.alerts;
  el.innerHTML = header("Sales dashboard", `Sales days are in Amazon Pacific time · yesterday = ${dayFmt(d.yesterday)}`,
    `<span class="small muted">Today so far: <b>${fmt$0(k.todaySoFar.r)}</b> · ${fmtN(k.todaySoFar.u)} units</span>`) + banner + `
    <div class="grid g4" style="margin-bottom:16px">
      ${kp("Yesterday", fmt$0(k.yesterday.r), fmtN(k.yesterday.u) + " units", "#/sales")}
      ${kp("Last 7 days", fmt$0(k.last7.r), fmtN(k.last7.u) + " units", "#/sales")}
      ${kp("Last 14 days", fmt$0(k.last14.r), fmtN(k.last14.u) + " units", "#/sales")}
      ${kp("Last 30 days", fmt$0(k.last30.r), fmtN(k.last30.u) + " units", "#/sales")}
    </div>
    <div class="grid g3" style="margin-bottom:16px">
      ${kp("This month so far", fmt$0(k.mtd.r), fmtN(k.mtd.u) + " units")}
      ${kp("Last month", fmt$0(k.lastMonth.r), fmtN(k.lastMonth.u) + " units")}
      ${kp("This month's trajectory", fmt$0(k.trajectory), k.trajectory && k.lastMonth.r ? `<span class="${signCls(k.trajectory - k.lastMonth.r)}">${fmtPct((k.trajectory / k.lastMonth.r - 1) * 100)}</span> vs last month` : "")}
    </div>
    <div class="grid g6" style="margin-bottom:16px">
      ${kp("Fee changes (2 days)", fmtN(a.feeChanges), "dimensions, low-inventory & rates", "#/fees")}
      ${kp("Paying low-inventory fee", fmtN(a.lowInvFee), "SKUs this week", "#/fees")}
      ${kp("Seller count changes", fmtN(a.sellerChanges), "last 24 hours", "#/sellers")}
      ${kp("Need shipping", fmtN(a.lowStock), "below minimum days", "#/inventory?f=low")}
      ${kp("Out of stock", fmtN(a.oos), "that sold in the last 30 days", "#/inventory?f=oos")}
      ${kp("Buy Box lost", fmtN(a.bbLost), "on listings we check", "#/repricer")}
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>Daily sales — last 60 days</h2></div><div class="chart-box"><canvas id="c-daily"></canvas></div></div>
      <div class="card"><div class="card-h"><h2>Monthly sales — last 12 months</h2></div><div class="chart-box"><canvas id="c-month"></canvas></div></div>
    </div>
    <div class="card flush"><div class="card-h"><h2>Product sales trend — yesterday</h2><a href="#/sales" class="small">Full analysis →</a></div><div id="top"></div></div>`;
  const C = COLORS();
  chart($("#c-daily"), {
    data: { labels: d.daily.map((x) => dayShort(x.day)), datasets: [
      { type: "bar", label: "Sales $", data: d.daily.map((x) => Math.round(x.r)), backgroundColor: C[0], yAxisID: "y", borderRadius: 3 },
      { type: "line", label: "Units", data: d.daily.map((x) => x.u), borderColor: C[1], backgroundColor: C[1], yAxisID: "y1", tension: .3, pointRadius: 0, borderWidth: 2 },
    ] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, scales: { y: { ticks: { callback: (v) => "$" + fmtN(v / 1000) + "k" } }, y1: { position: "right", grid: { display: false } } }, plugins: { legend: { position: "bottom" } } },
  });
  chart($("#c-month"), {
    type: "bar",
    data: { labels: d.months.map((x) => new Date(x.m + "-15").toLocaleDateString("en-US", { month: "short", year: "2-digit" })), datasets: [{ label: "Sales $", data: d.months.map((x) => Math.round(x.r)), backgroundColor: C[0], borderRadius: 4 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => fmt$0(c.raw) } } }, scales: { y: { ticks: { callback: (v) => "$" + fmtN(v / 1000) + "k" } } } },
  });
  table($("#top"), [
    { k: "asin", l: "Product", f: (r) => prodCell({ ...r, sku: r.asin }), sort: (r) => r.asin },
    { k: "y", l: "Yesterday", n: 1, f: (r) => fmtN(r.y) },
    { k: "yr", l: "Yesterday $", n: 1, f: (r) => fmt$0(r.yr) },
    { k: "l7", l: "Last 7 days", n: 1, f: (r) => fmtN(r.l7) },
    { k: "l30", l: "Last 30 days", n: 1, f: (r) => fmtN(r.l30) },
    { k: "trend", l: "7d vs 30d pace", n: 1, f: (r) => `<span class="${signCls(r.trend)}">${fmtPct(r.trend, 0)}</span>` },
    { k: "x", l: "", noSort: 1, f: (r) => `<a href="#/price?ids=${r.asin}" class="small">Price vs sales</a>` },
  ], d.top, { sort: "y", tall: false, empty: "No sales loaded yet." });
};

// ---------------- sales analysis ----------------
PAGES.sales = async (el, params) => {
  el.innerHTML = header("Sales analysis", "Units and dollars for all products or the ones you pick", `<button id="csv">Export CSV</button>`) + `
    <div class="card"><div class="filters">
      <div class="row" id="rng"></div>
      <div class="f" style="flex:1;min-width:280px">Products<div id="pk"></div></div>
      <label class="f">Group by<select id="grp"><option value="asin">ASIN</option><option value="sku">SKU</option></select></label>
      <label class="f">Chart by<select id="ivl"><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option></select></label>
      <label class="f">Show<select id="mrm"><option value="">All products</option><option value="1">Mr Miracle only</option><option value="0">Non–Mr Miracle</option></select></label>
    </div></div>
    <div class="grid g4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card"><div class="chart-box lg"><canvas id="c"></canvas></div></div>
    <div class="card flush"><div class="card-h"><h2>By product</h2><span class="small muted" id="cnt"></span></div><div id="tbl"></div></div>`;
  let ids = (params.get("ids") || "").split(",").filter(Boolean);
  let rows = [];
  const load = debounce(async () => {
    const [from, to] = rng.get();
    $("#kpis").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    const r = await GET("/sales" + qs({ from, to, ids: ids.join(","), group: $("#grp").value, interval: $("#ivl").value }));
    const mf = $("#mrm").value;
    rows = mf === "" ? r.items : r.items.filter((x) => String(x.mrm) === mf);
    const t = mf === "" ? r.totals : {
      units: rows.reduce((s, x) => s + x.units, 0), revenue: rows.reduce((s, x) => s + x.revenue, 0),
      profit: rows.some((x) => x.profit !== null) ? rows.reduce((s, x) => s + (x.profit || 0), 0) : null,
    };
    const days = r.days;
    $("#kpis").innerHTML = `
      <div class="kpi"><div class="l">Sales</div><div class="v">${fmt$0(t.revenue)}</div><div class="s">${fmt$0(t.revenue / days)} per day</div></div>
      <div class="kpi"><div class="l">Units</div><div class="v">${fmtN(t.units)}</div><div class="s">${fmtN(t.units / days, 1)} per day</div></div>
      <div class="kpi"><div class="l">Average price</div><div class="v">${fmt$(t.units ? t.revenue / t.units : null)}</div><div class="s">${dayFmt(from)} – ${dayFmt(to)} · ${days} days</div></div>
      <div class="kpi"><div class="l">Est. profit</div><div class="v">${fmt$0(t.profit)}</div><div class="s">${mf === "" && r.totals.profitCoverage < 100 ? `covers ${fmtN(r.totals.profitCoverage)}% of sales — add costs in Settings` : "after Amazon fees & product cost"}</div></div>`;
    const C = COLORS();
    const ser = mf === "" ? r.series : null;
    if (ser) {
      chart($("#c"), {
        data: { labels: ser.map((x) => $("#ivl").value === "day" ? dayShort(x.key) : x.key), datasets: [
          { type: "bar", label: "Sales $", data: ser.map((x) => x.revenue), backgroundColor: C[0], yAxisID: "y", borderRadius: 3 },
          { type: "line", label: "Units", data: ser.map((x) => x.units), borderColor: C[1], backgroundColor: C[1], yAxisID: "y1", tension: .25, pointRadius: 2, borderWidth: 2 },
        ] },
        options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => c.dataset.label === "Sales $" ? "Sales " + fmt$0(c.raw) : "Units " + fmtN(c.raw) } } },
          scales: { y: { ticks: { callback: (v) => fmt$0(v) } }, y1: { position: "right", grid: { display: false } } } },
      });
    } else {
      $("#c").parentElement.innerHTML = `<div class="empty">The chart shows all products. Use the Products box to chart a specific set.</div>`;
    }
    $("#cnt").textContent = `${rows.length} products`;
    table($("#tbl"), [
      { k: "key", l: "Product", f: (x) => prodCell({ ...x, sku: x.key }), cls: "prod" },
      { k: "units", l: "Units", n: 1, f: (x) => fmtN(x.units) },
      { k: "perday", l: "Units/day", n: 1, f: (x) => fmtN(x.units / days, 1), sort: (x) => x.units },
      { k: "revenue", l: "Sales", n: 1, f: (x) => fmt$0(x.revenue) },
      { k: "avgPrice", l: "Avg price", n: 1, f: (x) => fmt$(x.avgPrice) },
      { k: "profit", l: "Est. profit", n: 1, f: (x) => fmt$0(x.profit) },
      { k: "share", l: "Share", n: 1, f: (x) => t.revenue ? fmtN(x.revenue / t.revenue * 100, 1) + "%" : "—", sort: (x) => x.revenue },
      { k: "a", l: "", noSort: 1, f: (x) => `<a class="small" href="#/price?ids=${encodeURIComponent(x.key)}">Price vs sales</a>` },
    ], rows, { sort: "revenue", foot: (data) => `<td>Total (${data.length})</td><td class="n">${fmtN(data.reduce((s, x) => s + x.units, 0))}</td><td></td><td class="n">${fmt$0(data.reduce((s, x) => s + x.revenue, 0))}</td><td></td><td></td><td></td><td></td>` });
  });
  const rng = rangeCtl($("#rng"), params.get("p") || "30", load);
  await picker($("#pk"), { selected: ids, onChange: (s) => { ids = s; load(); } });
  ["#grp", "#ivl", "#mrm"].forEach((s) => $(s).onchange = load);
  $("#csv").onclick = () => downloadCsv(`sales-${rng.get().join("_")}.csv`, ["Key", "ASIN", "SKUs", "Title", "Units", "Sales", "Avg price", "Est profit"],
    rows.map((x) => [x.key, x.asin, x.skus.join(" "), x.title, x.units, x.revenue, x.avgPrice, x.profit]));
  load();
};

// ---------------- price vs sales ----------------
PAGES.price = async (el, params) => {
  el.innerHTML = header("Price vs sales", "How each price change affected units and revenue") + `
    <div class="card"><div class="filters">
      <div class="f" style="flex:1;min-width:300px">Products (one chart each)<div id="pk"></div></div>
      <div class="row" id="rng"></div>
      <label class="f" title="How many days before and after each price change to compare">Compare window<select id="win"><option>7</option><option selected>14</option><option>21</option><option>30</option></select></label>
      <label class="f" title="Smallest price move counted as a price change">Min change<select id="th"><option value="1">1%</option><option value="2">2%</option><option value="3" selected>3%</option><option value="5">5%</option><option value="10">10%</option></select></label>
      <label class="chk" style="padding-bottom:8px"><input type="checkbox" id="comb"> Combine selected</label>
    </div>
    <div class="small muted" style="margin-top:10px">Price comes from your actual selling price on Amazon orders (before promotions), plus every price change made in this system. Each change compares the average per day in the window before vs. after (stopping at the next change).</div></div>
    <div id="out"><div class="empty">Pick one or more products to see how price changes moved sales.</div></div>`;
  let ids = (params.get("ids") || "").split(",").filter(Boolean);
  const load = debounce(async () => {
    if (!ids.length) { $("#out").innerHTML = `<div class="empty">Pick one or more products to see how price changes moved sales.</div>`; return; }
    const [from, to] = rng.get();
    $("#out").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    const r = await GET("/price-analysis" + qs({ ids: ids.join(","), from, to, window: $("#win").value, threshold: $("#th").value, combine: $("#comb").checked ? 1 : "" }));
    $("#out").innerHTML = r.items.map((it, i) => `<div class="card">
      <div class="card-h"><div>${prodCell({ sku: it.key, title: it.title, image: it.image })}</div>
        <div class="row small muted">${it.events.length} price change${it.events.length === 1 ? "" : "s"} · ${fmtN(it.series.reduce((s, x) => s + x.units, 0))} units · ${fmt$0(it.series.reduce((s, x) => s + x.revenue, 0))}</div></div>
      <div class="chart-box lg"><canvas id="pc${i}"></canvas></div>
      <div id="pe${i}" style="margin-top:12px"></div></div>`).join("") || `<div class="empty">No data.</div>`;
    const C = COLORS();
    r.items.forEach((it, i) => {
      const evDays = new Set(it.events.map((e) => e.day));
      chart($("#pc" + i), {
        data: { labels: it.series.map((x) => dayShort(x.day)), datasets: [
          { type: "bar", label: "Units", data: it.series.map((x) => x.units), backgroundColor: it.series.map((x) => evDays.has(x.day) ? C[3] : C[0]), yAxisID: "y", borderRadius: 2 },
          { type: "line", label: "Price", data: it.series.map((x) => x.price), borderColor: C[1], backgroundColor: C[1], yAxisID: "y1", stepped: true, pointRadius: it.series.map((x) => evDays.has(x.day) ? 5 : 0), borderWidth: 2, spanGaps: true },
          { type: "line", label: "Actual avg price", data: it.series.map((x) => x.asp), borderColor: C[2], backgroundColor: C[2], yAxisID: "y1", pointRadius: 1.5, showLine: false, hidden: true },
        ] },
        options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => c.dataset.yAxisID === "y1" ? `${c.dataset.label}: ${fmt$(c.raw)}` : `Units: ${fmtN(c.raw)}` } } },
          scales: { y: { title: { display: true, text: "Units / day" } }, y1: { position: "right", grid: { display: false }, title: { display: true, text: "Price" }, ticks: { callback: (v) => "$" + v } } } },
      });
      table($("#pe" + i), [
        { k: "day", l: "Date", f: (e) => `<b>${dayFmt(e.day)}</b><div class="small faint">${e.source === "detected" ? "from orders" : esc(e.source) + (e.user ? " · " + esc(e.user) : "")}</div>` },
        { k: "newPrice", l: "Price change", f: (e) => `${fmt$(e.oldPrice)} → <b>${fmt$(e.newPrice)}</b><div class="small ${e.pricePct > 0 ? "warn" : "info"}">${fmtPct(e.pricePct)}</div>` },
        { k: "bu", l: "Units/day before → after", n: 1, f: (e) => `${fmtN(e.before.unitsPerDay, 1)} → <b>${fmtN(e.after.unitsPerDay, 1)}</b><div class="small ${signCls(e.unitsPct)}">${fmtPct(e.unitsPct)}</div>`, sort: (e) => e.unitsPct },
        { k: "br", l: "Sales/day before → after", n: 1, f: (e) => `${fmt$0(e.before.revenuePerDay)} → <b>${fmt$0(e.after.revenuePerDay)}</b><div class="small ${signCls(e.revenuePct)}">${fmtPct(e.revenuePct)}</div>`, sort: (e) => e.revenuePct },
        { k: "days", l: "Days compared", n: 1, f: (e) => `${e.before.days} / ${e.after.days}`, noSort: 1 },
        { k: "elasticity", l: "Elasticity", n: 1, f: (e) => e.elasticity === null ? "—" : `<span title="% change in units ÷ % change in price">${fmtN(e.elasticity, 2)}</span>` },
        { k: "verdict", l: "Result", f: (e) => `<span class="badge ${/up/.test(e.verdict) && /revenue up/.test(e.verdict) ? "good" : /revenue down/.test(e.verdict) ? "bad" : ""}">${esc(e.verdict)}</span>`, noSort: 1 },
      ], it.events.slice().reverse(), { tall: false, empty: "No price changes in this period at this threshold. Try a lower “Min change” or a longer period." });
    });
  });
  const rng = rangeCtl($("#rng"), params.get("p") || "90", load);
  await picker($("#pk"), { selected: ids, placeholder: "Type a SKU or ASIN…", onChange: (s) => { ids = s; load(); } });
  ["#win", "#th", "#comb"].forEach((s) => $(s).onchange = load);
  load();
};

// ---------------- daily grid ----------------
PAGES.grid = async (el, params) => {
  el.innerHTML = header("Daily grid", "Day-by-day view, like the 2-month sheet", `<button id="csv">Export CSV</button>`) + `
    <div class="card"><div class="filters">
      <div class="f" style="flex:1;min-width:280px">Products<div id="pk"></div></div>
      <div class="row" id="rng"></div>
      <label class="f">Show<select id="met"><option value="units">Units</option><option value="revenue">Sales $</option><option value="price">Avg price</option></select></label>
      <label class="f">Group by<select id="grp"><option value="asin">ASIN</option><option value="sku">SKU</option></select></label>
      <label class="f">Rows<select id="lim"><option>50</option><option selected>100</option><option>300</option><option value="5000">All</option></select></label>
      <label class="f">Color by<select id="scale"><option value="row" selected>Each product's own best day</option><option value="table">Whole table</option></select></label>
    </div>
    <div class="row small muted" style="margin-top:10px">Low <span class="heat-legend"></span> Best day · price view: <span class="badge" style="background:#fde68a;color:#1c2330">price up</span> <span class="badge" style="background:#bfdbfe;color:#1c2330">price down</span></div></div>
    <div class="card flush" id="out"></div>`;
  let ids = (params.get("ids") || "").split(",").filter(Boolean), data = null;
  const load = debounce(async () => {
    const [from, to] = rng.get();
    $("#out").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    data = await GET("/grid" + qs({ from, to, ids: ids.join(","), metric: $("#met").value, group: $("#grp").value }));
    const met = $("#met").value, lim = Number($("#lim").value);
    const items = data.items.slice(0, lim);
    const scope = $("#scale").value; // "row" = each product against its own best day
    let tableMax = 0; items.forEach((it) => Object.values(it.cells).forEach((v) => { if (v > tableMax) tableMax = v; }));
    items.forEach((it) => { it.rowMax = Math.max(0, ...Object.values(it.cells).map((v) => v || 0)); });
    const cell = (it, d, i) => {
      const v = it.cells[d];
      if (v === undefined || v === null) return `<td class="cell-heat faint">${met === "price" ? "" : "0"}</td>`;
      if (met === "price") {
        const next = data.days.slice(i + 1).find((x) => it.cells[x] !== undefined && it.cells[x] !== null);
        const pv = next ? it.cells[next] : null;
        const ch = pv !== null && Math.abs(v - pv) / pv > 0.02;
        const up = ch && v > pv;
        return `<td class="cell-heat ${ch ? "pchg" : ""}" style="${ch ? `background:${up ? "#fde68a" : "#bfdbfe"};color:#1c2330` : ""}" title="${ch ? `Changed from ${fmt$(pv)}` : ""}">${fmt$(v)}</td>`;
      }
      const max = scope === "row" ? it.rowMax : tableMax;
      const t = max ? v / max : 0;
      const [bg, fg] = heat(t);
      return `<td class="cell-heat" style="background:${bg};color:${fg}" title="${Math.round(t * 100)}% of ${scope === "row" ? "this product's best day" : "the table's best day"}">${met === "revenue" ? fmt$0(v) : fmtN(v)}</td>`;
    };
    $("#out").innerHTML = `<div class="tbl-wrap tall"><table class="t"><thead><tr><th class="sticky-col">Product</th><th class="n">${met === "price" ? "" : "Sum"}</th>
      ${data.days.map((d) => `<th class="n">${dayShort(d)}<div class="faint" style="font-weight:500">${wd(d)}</div></th>`).join("")}</tr></thead>
      <tbody>${items.map((it) => `<tr><td class="sticky-col prod">${prodCell({ sku: it.key, title: it.title, image: it.image })}</td><td class="n"><b>${met === "price" ? "" : met === "revenue" ? fmt$0(it.total) : fmtN(it.total)}</b></td>${data.days.map((d, i) => cell(it, d, i)).join("")}</tr>`).join("")}</tbody>
      ${met !== "price" ? `<tfoot><tr><td class="sticky-col">Total</td><td class="n">${met === "revenue" ? fmt$0(items.reduce((s, x) => s + x.total, 0)) : fmtN(items.reduce((s, x) => s + x.total, 0))}</td>${data.days.map((d) => { const v = items.reduce((s, x) => s + (x.cells[d] || 0), 0); return `<td class="n">${met === "revenue" ? fmt$0(v) : fmtN(v)}</td>`; }).join("")}</tr></tfoot>` : ""}
      </table></div>${data.items.length > lim ? `<div class="small muted" style="padding:8px 12px">Showing top ${lim} of ${data.items.length}.</div>` : ""}
      ${met === "price" ? `<div class="small muted" style="padding:8px 12px">Outlined cells = price moved more than 2% from the day before.</div>` : ""}`;
  });
  const rng = rangeCtl($("#rng"), "60", load);
  await picker($("#pk"), { selected: ids, onChange: (s) => { ids = s; load(); } });
  ["#met", "#grp", "#lim", "#scale"].forEach((s) => $(s).onchange = load);
  $("#csv").onclick = () => data && downloadCsv("daily-grid.csv", ["Product", "Title", "Sum", ...data.days], data.items.map((it) => [it.key, it.title, it.total, ...data.days.map((d) => it.cells[d] ?? 0)]));
  load();
};

// ---------------- compare periods ----------------
PAGES.compare = async (el) => {
  const y = addDays(todayLA(), -1);
  el.innerHTML = header("Compare periods", "Range 1 (most recent) against Range 2", `<button id="csv">Export CSV</button>`) + `
    <div class="card"><div class="filters">
      <label class="f">Range 1 from<input type="date" id="a1" value="${addDays(y, -27)}"></label><label class="f">to<input type="date" id="a2" value="${y}"></label>
      <label class="f">Range 2 from<input type="date" id="b1" value="${addDays(y, -55)}"></label><label class="f">to<input type="date" id="b2" value="${addDays(y, -28)}"></label>
      <label class="f">Quick<select id="qk"><option value="">—</option><option value="7">Last 7 vs prior 7</option><option value="14">Last 14 vs prior 14</option><option value="28" selected>Last 28 vs prior 28</option><option value="30">Last 30 vs prior 30</option><option value="yoy">Last 30 vs same 30 last year</option></select></label>
      <div class="f" style="flex:1;min-width:260px">Products<div id="pk"></div></div>
      <label class="f">Group by<select id="grp"><option value="asin">ASIN</option><option value="sku">SKU</option></select></label>
    </div></div>
    <div class="grid g4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card flush" id="out"></div>`;
  let ids = [], data = null;
  const load = debounce(async () => {
    $("#out").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    data = await GET("/compare" + qs({ r1from: $("#a1").value, r1to: $("#a2").value, r2from: $("#b1").value, r2to: $("#b2").value, ids: ids.join(","), group: $("#grp").value }));
    const t1 = data.r1, t2 = data.r2;
    const k = (l, a, b, f) => `<div class="kpi"><div class="l">${l}</div><div class="v">${f(a)}</div><div class="s">vs ${f(b)} · <span class="${signCls(a - b)}">${b ? fmtPct((a - b) / Math.abs(b) * 100) : "—"}</span></div></div>`;
    $("#kpis").innerHTML = k("Sales", t1.revenue, t2.revenue, fmt$0) + k("Units", t1.units, t2.units, fmtN) + k("Sales per day", t1.avgPerDay, t2.avgPerDay, fmt$0)
      + (t1.profit !== null && t2.profit !== null ? k("Est. profit", t1.profit, t2.profit, fmt$0) : `<div class="kpi"><div class="l">Est. profit</div><div class="v">—</div><div class="s">Add product costs in Settings</div></div>`);
    table($("#out"), [
      { k: "key", l: "Product", f: (r) => prodCell({ sku: r.key, asin: r.asin, title: r.title, image: r.image }), cls: "prod" },
      { k: "u1", l: "Units R1", n: 1, f: (r) => fmtN(r.r1.units), sort: (r) => r.r1.units },
      { k: "s1", l: "Sales R1", n: 1, f: (r) => fmt$0(r.r1.revenue), sort: (r) => r.r1.revenue },
      { k: "p1", l: "Profit R1", n: 1, f: (r) => fmt$0(r.r1.profit), sort: (r) => r.r1.profit },
      { k: "u2", l: "Units R2", n: 1, f: (r) => fmtN(r.r2.units), sort: (r) => r.r2.units },
      { k: "s2", l: "Sales R2", n: 1, f: (r) => fmt$0(r.r2.revenue), sort: (r) => r.r2.revenue },
      { k: "p2", l: "Profit R2", n: 1, f: (r) => fmt$0(r.r2.profit), sort: (r) => r.r2.profit },
      { k: "unitChange", l: "Unit change", n: 1, f: (r) => `<span class="${signCls(r.unitChange)}">${r.unitChange > 0 ? "+" : ""}${fmtN(r.unitChange)}</span>` },
      { k: "unitPct", l: "%", n: 1, f: (r) => `<span class="${signCls(r.unitPct)}">${fmtPct(r.unitPct)}</span>` },
      { k: "revenueChange", l: "$ change", n: 1, f: (r) => `<span class="${signCls(r.revenueChange)}">${fmt$0(r.revenueChange)}</span>` },
      { k: "profitChange", l: "Profit change", n: 1, f: (r) => `<span class="${signCls(r.profitChange)}">${fmt$0(r.profitChange)}</span>` },
      { k: "p", l: "Avg price R1 / R2", n: 1, f: (r) => `${fmt$(r.r1.avgPrice)} / ${fmt$(r.r2.avgPrice)}`, sort: (r) => r.r1.avgPrice && r.r2.avgPrice ? r.r1.avgPrice / r.r2.avgPrice : null },
      { k: "daysAvailable", l: "Days stock", n: 1, f: (r) => fmtN(r.daysAvailable) },
      { k: "daysIncReserve", l: "Inc. reserve", n: 1, f: (r) => fmtN(r.daysIncReserve) },
    ], data.rows, { sort: "s1" });
  });
  const applyQuick = () => {
    const v = $("#qk").value; if (!v) return;
    if (v === "yoy") { $("#a1").value = addDays(y, -29); $("#a2").value = y; $("#b1").value = addDays(y, -29 - 364); $("#b2").value = addDays(y, -364); }
    else { const n = Number(v); $("#a1").value = addDays(y, -(n - 1)); $("#a2").value = y; $("#b1").value = addDays(y, -(2 * n - 1)); $("#b2").value = addDays(y, -n); }
    load();
  };
  $("#qk").onchange = applyQuick;
  ["#a1", "#a2", "#b1", "#b2"].forEach((s) => $(s).onchange = () => { $("#qk").value = ""; load(); });
  $("#grp").onchange = load;
  await picker($("#pk"), { onChange: (s) => { ids = s; load(); } });
  $("#csv").onclick = () => data && downloadCsv("comparison.csv",
    ["Product", "Title", "Units R1", "Sales R1", "Profit R1", "Units R2", "Sales R2", "Profit R2", "Unit change", "Unit %", "$ change", "Profit change", "Days stock", "Inc reserve"],
    data.rows.map((r) => [r.key, r.title, r.r1.units, r.r1.revenue, r.r1.profit, r.r2.units, r.r2.revenue, r.r2.profit, r.unitChange, r.unitPct, r.revenueChange, r.profitChange, r.daysAvailable, r.daysIncReserve]));
  load();
};

// ---------------- inventory ----------------
PAGES.inventory = async (el, params) => {
  const d = await GET("/inventory");
  const s = d.settings;
  let f = params.get("f") || "all", term = "", brand = "", sortBy = f === "low" ? "toShip" : "l30";
  const send = new Map(); // sku -> qty to send
  el.innerHTML = header("FBA inventory status", `Live from Amazon · updated ${ago(d.syncedAt)}`,
    `<button id="set">Settings / rules</button><button id="csv">Export CSV</button>`) + `
    <div class="card"><div class="row between">
      <div class="seg" id="tabs">${[["all", "All inventory"], ["low", "Needs shipping"], ["oos", "Out of stock"], ["inactive", "Inactive"], ["discontinued", "Discontinued"], ["direct", "Direct to FBA"], ["errors", "Errors"]].map(([k, l]) => `<button data-f="${k}" class="${k === f ? "on" : ""}">${l} <span class="faint" data-c="${k}"></span></button>`).join("")}</div>
      <div class="row" id="filters"><select id="brand"><option value="">All brands</option><option value="1">Mr Miracle</option><option value="0">Other</option></select>
        <label class="row small muted" style="gap:6px">Sort by<select id="sort">
          <option value="toShip">Qty to ship (most first)</option><option value="daysShipped">Days of stock (fewest first)</option>
          <option value="l30">Sold last 30 days</option><option value="fulfillable">Sellable units</option><option value="total">Total in FBA</option><option value="sku">SKU A–Z</option></select></label>
        <input id="q" placeholder="Search SKU, ASIN, title" style="width:200px"></div>
    </div>
    <div class="row small" style="margin-top:12px;gap:14px;flex-wrap:wrap">
      <span><span class="pill bad">≤ ${s.minDays} days</span> below minimum — ship now</span>
      <span><span class="pill warn">≤ ${s.maxAlert} days</span> getting low</span>
      <span><span class="pill good">&gt; ${s.maxAlert} days</span> healthy</span>
      <span class="muted"><b>Direct to FBA</b> = your "Direct to FBA" list from the sheet (products you ship straight to Amazon) · <b>Discontinued</b> = no longer restocked (hidden from All, no qty to ship)</span>
    </div></div>
    <div class="card hidden" id="sendbar" style="position:sticky;top:8px;z-index:20;border-color:var(--brand-2)"><div class="row between">
      <div><b id="sendcount">0 products</b> <span class="muted" id="sendunits"></span></div>
      <div class="row"><button id="sendclear">Clear</button><button class="primary" id="sendgo">Add to send list →</button></div></div></div>
    <div id="body"></div>`;
  $("#sort").value = sortBy;
  const today0 = todayLA();
  const match = (r, k) => k === "all" ? !r.discontinued : k === "low" ? r.state === "low" && r.toShip > 0 && !r.discontinued : k === "oos" ? r.state === "oos" && !r.discontinued : k === "inactive" ? r.state === "inactive" : k === "discontinued" ? r.discontinued : k === "direct" ? r.directFba && !r.discontinued : true;
  const counts = () => $$("[data-c]").forEach((x) => { if (x.dataset.c !== "errors") x.textContent = d.rows.filter((r) => match(r, x.dataset.c)).length; });
  counts();
  const pill = (v) => v === null ? `<span class="faint">—</span>` : `<span class="pill ${v <= s.minDays ? "bad" : v <= s.maxAlert ? "warn" : "good"}">${fmtN(v)}</span>`;
  const save = async (sku, patch) => { try { await api("PATCH", "/products", { sku, ...patch }); toast("Saved"); } catch (e) { toast(e.message, true); } };
  const STATE = { ok: ["In stock", "good"], low: ["Ship soon", "bad"], oos: ["Out of stock", "bad"], inactive: ["Inactive", "warn"], discontinued: ["Discontinued", ""] };
  const updSend = () => {
    const units = [...send.values()].reduce((a, b) => a + b, 0);
    $("#sendbar").classList.toggle("hidden", !send.size);
    $("#sendcount").textContent = `${send.size} product${send.size === 1 ? "" : "s"} to send`;
    $("#sendunits").textContent = `· ${fmtN(units)} units`;
  };
  $("#sendclear").onclick = () => { send.clear(); updSend(); draw(); };
  $("#sendgo").onclick = () => addToSendList([...send].filter(([, qty]) => qty > 0).map(([sku, qty]) => ({ sku, qty })), () => send.clear());

  const drawErrors = async () => {
    $("#filters").classList.add("hidden");
    const list = await GET("/inv-errors");
    $("#body").innerHTML = `<div class="card"><h2>Inventory errors</h2>
      <p class="small muted" style="margin-top:-6px">Units Amazon shows that you can't count on (miscounts, damaged, lost in receiving…). They're subtracted from "Days of stock including shipped" until the end date, then stop counting automatically.</p>
      ${canEdit() ? `<div class="filters"><div class="f" style="flex:1;min-width:260px">Product<div id="epk"></div></div>
        <label class="f">Units<input type="number" id="eq" class="w-num" min="1"></label>
        <label class="f">Counts until<input type="date" id="ee" value="${addDays(today0, 14)}"></label>
        <label class="f" style="flex:1;min-width:180px">Note<input id="en" placeholder="e.g. 10 units lost at receiving, case open"></label>
        <button class="primary" id="eadd">Add error</button></div>` : ""}</div>
      <div class="card flush" id="et"></div>`;
    let esku = null;
    if (canEdit()) {
      await picker($("#epk"), { single: true, placeholder: "Search SKU, ASIN or title…", onChange: (x) => esku = x[0] || null });
      $("#eadd").onclick = async () => {
        try { await api("POST", "/inv-errors", { sku: esku, qty: $("#eq").value, endDay: $("#ee").value, note: $("#en").value }); toast("Added"); drawErrors(); }
        catch (e) { toast(e.message, true); }
      };
    }
    table($("#et"), [
      { k: "sku", l: "Product", f: (r) => prodCell(r), cls: "prod" },
      { k: "qty", l: "Units", n: 1, f: (r) => `<b>${fmtN(r.qty)}</b>` },
      { k: "note", l: "Note", f: (r) => `<span class="small">${esc(r.note || "")}</span>` },
      { k: "start_day", l: "From", f: (r) => dayFmt(r.start_day) },
      { k: "end_day", l: "Until", f: (r) => canEdit() ? `<input type="date" data-end="${r.id}" value="${r.end_day}">` : dayFmt(r.end_day) },
      { k: "active", l: "Status", f: (r) => r.end_day >= today0 ? `<span class="badge warn">counting</span>` : `<span class="badge">ended</span>`, sort: (r) => r.end_day >= today0 ? 1 : 0 },
      { k: "created_by", l: "Added by", f: (r) => `<span class="small">${esc(r.created_by || "")}</span>` },
      { k: "x", l: "", noSort: 1, f: (r) => canEdit() ? `<button class="sm danger" data-del="${r.id}">Remove</button>` : "" },
    ], list, {
      sort: "active", tall: false, empty: "No errors recorded.", after: (t) => {
        $$("[data-end]", t).forEach((i) => i.onchange = async () => { await api("PATCH", "/inv-errors/" + i.dataset.end, { endDay: i.value }); toast("Saved"); });
        $$("[data-del]", t).forEach((b) => b.onclick = async () => { await api("DELETE", "/inv-errors/" + b.dataset.del); drawErrors(); });
      },
    });
  };

  const draw = () => {
    if (f === "errors") return drawErrors();
    $("#filters").classList.remove("hidden");
    let rows = d.rows.filter((r) => match(r, f));
    if (brand) rows = rows.filter((r) => String(r.mrm) === brand);
    if (term) rows = rows.filter((r) => (r.sku + r.asin + r.title + r.fnsku).toLowerCase().includes(term));
    $("#body").innerHTML = `<div class="card flush" id="tbl"></div>`;
    table($("#tbl"), [
      { k: "send", l: canShip() ? `<span title="Tick to add to a send list">Send</span>` : "", noSort: 1, f: (r) => canShip() && !r.discontinued ? `<label class="chk"><input type="checkbox" data-send="${esc(r.sku)}" ${send.has(r.sku) ? "checked" : ""}></label> <input class="w-num" style="width:64px" type="number" min="0" data-sq="${esc(r.sku)}" value="${send.get(r.sku) ?? (r.toShip || "")}" placeholder="qty">` : "" },
      { k: "sku", l: "Product", f: (r) => prodCell(r), cls: "prod", sort: (r) => r.sku.toLowerCase() },
      { k: "state", l: "Status", f: (r) => { const [l, c] = STATE[r.discontinued ? "discontinued" : r.state] || STATE.ok; return `<span class="badge ${c}">${l}</span>`; } },
      { k: "toShip", l: "Qty to ship", n: 1, f: (r) => r.toShip ? `<span class="pill info"><b>${fmtN(r.toShip)}</b></span>` : `<span class="faint">–</span>` },
      { k: "daysShipped", l: "Days inc. shipped", n: 1, f: (r) => pill(r.daysShipped) },
      { k: "daysSellable", l: "Days sellable", n: 1, f: (r) => pill(r.daysSellable) },
      { k: "daysReserve", l: "Days inc. reserve", n: 1, f: (r) => pill(r.daysReserve) },
      { k: "total", l: "Total in FBA", n: 1, f: (r) => `<b>${fmtN(r.total)}</b>` },
      { k: "fulfillable", l: "Sellable", n: 1, f: (r) => `<span class="good">${fmtN(r.fulfillable)}</span>` },
      { k: "reserved", l: "Reserved", n: 1, f: (r) => fmtN(r.reserved) },
      { k: "shipped", l: "Shipped", n: 1, f: (r) => r.shipped ? `<span class="info">${fmtN(r.shipped)}</span>` : "0" },
      { k: "receiving", l: "Receiving", n: 1, f: (r) => r.receiving ? `<span class="info">${fmtN(r.receiving)}</span>` : "0" },
      { k: "shipmentCreated", l: "Shipment created", n: 1, f: (r) => fmtN(r.shipmentCreated) },
      { k: "fcTransfer", l: "FC transfer", n: 1, f: (r) => fmtN(r.fcTransfer) },
      { k: "unfulfillable", l: "Unfulfillable", n: 1, f: (r) => r.unfulfillable ? `<span class="bad">${fmtN(r.unfulfillable)}</span>` : "0" },
      { k: "errors", l: "Errors", n: 1, f: (r) => r.errors ? `<a class="bad" href="#/inventory?f=errors">−${fmtN(r.errors)}</a>` : `<span class="faint">0</span>` },
      { k: "l7", l: "Sold 7d", n: 1, f: (r) => fmtN(r.l7) },
      { k: "l14", l: "14d", n: 1, f: (r) => fmtN(r.l14) },
      { k: "l30", l: "30d", n: 1, f: (r) => fmtN(r.l30) },
      { k: "avg30", l: "Avg 30d", n: 1, f: (r) => fmtN(r.avg30) },
      { k: "buyBox", l: "Buy Box", f: (r) => r.buyBox ? `<span class="badge ${r.buyBox === "won" ? "good" : "bad"}">${r.buyBox}</span>` : `<span class="faint">—</span>` },
      { k: "unitProfit", l: "Profit/unit", n: 1, f: (r) => `<span class="${signCls(r.unitProfit)}">${fmt$(r.unitProfit)}</span>` },
      { k: "lowInvFee", l: "Low-inv fee", f: (r) => /^y/i.test(r.lowInvFee) ? `<span class="badge warn">Yes</span>` : `<span class="faint">${esc(r.lowInvFee || "—")}</span>` },
      { k: "fnsku", l: "FNSKU", f: (r) => `<span class="mono">${esc(r.fnsku || "")}</span>` },
      { k: "directFba", l: `<span title="Your 'Direct to FBA' list">Direct to FBA</span>`, f: (r) => canEdit() ? `<input type="checkbox" data-dir="${esc(r.sku)}" ${r.directFba ? "checked" : ""} title="On my Direct-to-FBA list">` : r.directFba ? "✓" : "", sort: (r) => r.directFba ? 1 : 0 },
      { k: "discontinued", l: `<span title="No longer restocked">Discontinued</span>`, f: (r) => canEdit() ? `<input type="checkbox" data-disc="${esc(r.sku)}" ${r.discontinued ? "checked" : ""} title="Discontinued">` : r.discontinued ? "✓" : "", sort: (r) => r.discontinued ? 1 : 0 },
    ], rows, {
      sort: sortBy, dir: ["daysShipped", "sku"].includes(sortBy) ? 1 : -1, empty: "No products here.",
      after: (tEl) => {
        $$("tbody tr[data-i]", tEl).forEach((tr) => {
          const r = rows[Number(tr.dataset.i)];
          if (r) tr.classList.add("st-" + (r.discontinued ? "discontinued" : r.state));
        });
        $$("[data-send]", tEl).forEach((c) => c.onchange = () => {
          const qi = $(`[data-sq="${CSS.escape(c.dataset.send)}"]`, tEl);
          const qty = Math.round(Number(qi.value) || 0);
          if (c.checked) { if (!qty) { toast("Enter a quantity first.", true); c.checked = false; return; } send.set(c.dataset.send, qty); }
          else send.delete(c.dataset.send);
          updSend();
        });
        $$("[data-sq]", tEl).forEach((i) => i.oninput = () => {
          const qty = Math.round(Number(i.value) || 0);
          const c = $(`[data-send="${CSS.escape(i.dataset.sq)}"]`, tEl);
          if (qty > 0) { send.set(i.dataset.sq, qty); c.checked = true; } else { send.delete(i.dataset.sq); c.checked = false; }
          updSend();
        });
        $$("[data-dir]", tEl).forEach((i) => i.onchange = () => { d.rows.find((x) => x.sku === i.dataset.dir).directFba = i.checked; save(i.dataset.dir, { directFba: i.checked }); counts(); });
        $$("[data-disc]", tEl).forEach((i) => i.onchange = () => { d.rows.find((x) => x.sku === i.dataset.disc).discontinued = i.checked; save(i.dataset.disc, { discontinued: i.checked }); counts(); });
      },
    });
    if (canShip() && f === "low") {
      const b = document.createElement("div");
      b.className = "row"; b.style.margin = "0 0 10px";
      b.innerHTML = `<button id="selall">Select all ${rows.length} with their qty to ship</button>`;
      $("#body").prepend(b);
      $("#selall").onclick = () => { rows.forEach((r) => { if (r.toShip > 0) send.set(r.sku, r.toShip); }); updSend(); draw(); };
    }
  };
  $$("#tabs button").forEach((b) => b.onclick = () => { f = b.dataset.f; $$("#tabs button").forEach((x) => x.classList.toggle("on", x === b)); if (f === "low") { sortBy = "toShip"; $("#sort").value = sortBy; } draw(); });
  $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); }, 150);
  $("#brand").onchange = () => { brand = $("#brand").value; draw(); };
  $("#sort").onchange = () => { sortBy = $("#sort").value; draw(); };
  $("#csv").onclick = () => downloadCsv("fba-inventory.csv",
    ["ASIN", "SKU", "Status", "Qty to ship", "Days inc shipped", "Days sellable", "Days inc reserve", "Total", "Sellable", "Reserved", "Shipped", "Receiving", "Shipment created", "FC transfer", "Unfulfillable", "Errors", "Sold 7d", "Sold 14d", "Sold 30d", "Avg 30d", "Buy Box", "Profit/unit", "Low inv fee", "Title", "FNSKU", "Direct to FBA", "Discontinued"],
    d.rows.filter((r) => match(r, f)).map((r) => [r.asin, r.sku, r.state, r.toShip, r.daysShipped, r.daysSellable, r.daysReserve, r.total, r.fulfillable, r.reserved, r.shipped, r.receiving, r.shipmentCreated, r.fcTransfer, r.unfulfillable, r.errors, r.l7, r.l14, r.l30, r.avg30, r.buyBox, r.unitProfit, r.lowInvFee, r.title, r.fnsku, r.directFba ? "yes" : "", r.discontinued ? "yes" : ""]));
  $("#set").onclick = () => {
    const m = modal(`<h2>Inventory rules</h2><div class="form-grid">
      <label class="f">Minimum days<input type="number" id="s-min" value="${s.minDays}"></label>
      <label class="f">Maximum alert (days)<input type="number" id="s-alert" value="${s.maxAlert}"></label>
      <label class="f">Maximum days (fill to)<input type="number" id="s-max" value="${s.maxDays}"></label>
      <label class="f">Days of inventory to send<input type="number" id="s-send" value="${s.daysToSend}"></label>
      <label class="f">Days ahead to forecast<input type="number" id="s-fc" value="${s.forecastDays}"></label>
      <label class="chk"><input type="checkbox" id="s-inc" ${s.includeShipmentCreated ? "checked" : ""}> Include “shipment created”</label></div>
      <p class="small muted">Qty to ship: if days-including-shipped is above the alert → nothing; above minimum → avg/day × days to send; otherwise → avg/day × (maximum days − days-including-shipped).</p>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="s-save" ${canEdit() ? "" : "disabled"}>Save</button></div>`);
    $("#s-save", m.el).onclick = async () => {
      await api("PUT", "/inventory/settings", { minDays: $("#s-min", m.el).value, maxAlert: $("#s-alert", m.el).value, maxDays: $("#s-max", m.el).value, daysToSend: $("#s-send", m.el).value, forecastDays: $("#s-fc", m.el).value, includeShipmentCreated: $("#s-inc", m.el).checked });
      m.close(); toast("Saved"); route();
    };
  };
  draw();
};

// ---------------- repricer ----------------
const STRATS = { match_bb: "Match the Buy Box", beat_bb: "Beat the Buy Box", beat_lowest_fba: "Beat the lowest FBA offer", beat_lowest: "Beat the lowest offer" };
PAGES.repricer = async (el) => {
  const d = await GET("/repricer");
  const st = d.settings;
  let tab = "skus", term = "", only = "";
  el.innerHTML = header("Repricer", "Non–Mr Miracle products · checks every 15 minutes and reprices to win the Buy Box within your min/max",
    canEdit() ? `<button id="run">Run now</button>` : "") + `
    <div class="card"><div class="row between">
      <div class="row">
        <label class="chk"><input type="checkbox" id="en" ${st.enabled ? "checked" : ""} ${canEdit() ? "" : "disabled"}> <b>Repricer on</b></label>
        <label class="chk"><input type="checkbox" id="dry" ${st.dryRun ? "checked" : ""} ${canEdit() ? "" : "disabled"}> Test mode (log only, don't change prices)</label>
      </div>
      <div class="small muted">Last run ${ago(d.lastRun?.last_run)} ${d.lastRun?.info ? "· " + esc(d.lastRun.info) : ""}</div>
    </div>
    ${!st.enabled ? `<div class="banner warn" style="margin:12px 0 0"><div class="txt">The repricer is off. Set rules and min/max prices, check the log in test mode, then turn it on.</div></div>` : st.dryRun ? `<div class="banner info" style="margin:12px 0 0"><div class="txt">Test mode: the repricer logs what it would do but doesn't change any prices.</div></div>` : ""}</div>
    <div class="tabs"><button data-t="skus" class="on">Products (${d.skus.length})</button><button data-t="rules">Rules (${d.rules.length})</button><button data-t="log">Activity log</button></div>
    <div id="body"></div>`;
  const saveSettings = async () => { await api("PUT", "/repricer/settings", { enabled: $("#en").checked, dryRun: $("#dry").checked }); toast("Repricer settings saved"); route(); };
  if (canEdit()) { $("#en").onchange = saveSettings; $("#dry").onchange = saveSettings; $("#run").onclick = async () => { await api("POST", "/repricer/run"); toast("Repricer started — results appear in the log in a minute or two."); }; }
  $$(".tabs button").forEach((b) => b.onclick = () => { tab = b.dataset.t; $$(".tabs button").forEach((x) => x.classList.toggle("on", x === b)); draw(); });
  const ruleName = (id) => d.rules.find((r) => r.id === id)?.name || "";
  const draw = () => {
    const body = $("#body");
    if (tab === "skus") {
      body.innerHTML = `<div class="card"><div class="row between">
        <div class="row"><input id="q" placeholder="Search" value="${esc(term)}" style="width:200px">
          <select id="only"><option value="">All</option><option value="on" ${only === "on" ? "selected" : ""}>Repricing on</option><option value="off" ${only === "off" ? "selected" : ""}>Not repricing</option><option value="lost" ${only === "lost" ? "selected" : ""}>Buy Box lost</option><option value="stock" ${only === "stock" ? "selected" : ""}>In stock</option></select></div>
        ${canEdit() ? `<div class="row"><span class="small muted" id="selc">0 selected</span><button id="bulk">Bulk edit selected</button><button class="primary" id="save">Save changes</button></div>` : ""}
        </div></div><div class="card flush" id="t"></div>`;
      let rows = d.skus;
      if (term) rows = rows.filter((r) => (r.sku + r.asin + r.title).toLowerCase().includes(term));
      if (only === "on") rows = rows.filter((r) => r.enabled); if (only === "off") rows = rows.filter((r) => !r.enabled);
      if (only === "lost") rows = rows.filter((r) => r.offers_at && !r.we_have_bb); if (only === "stock") rows = rows.filter((r) => r.fulfillable > 0);
      const ruleOpts = (sel) => `<option value="">— rule —</option>` + d.rules.map((r) => `<option value="${r.id}" ${r.id === sel ? "selected" : ""}>${esc(r.name)}</option>`).join("");
      table($("#t"), [
        { k: "sel", l: canEdit() ? `<input type="checkbox" id="all">` : "", noSort: 1, f: (r) => canEdit() ? `<input type="checkbox" data-sel="${esc(r.sku)}">` : "" },
        { k: "sku", l: "Product", f: prodCell, cls: "prod" },
        { k: "fulfillable", l: "Stock", n: 1, f: (r) => fmtN(r.fulfillable) },
        { k: "units30", l: "Sold 30d", n: 1, f: (r) => fmtN(r.units30) },
        { k: "price", l: "Our price", n: 1, f: (r) => fmt$(r.our_price ?? r.price) },
        { k: "bb_price", l: "Buy Box", n: 1, f: (r) => r.offers_at ? `${fmt$(r.bb_price)} <span class="badge ${r.we_have_bb ? "good" : "bad"}">${r.we_have_bb ? "ours" : "lost"}</span>` : `<span class="faint">not checked</span>` },
        { k: "lowest_fba", l: "Lowest FBA", n: 1, f: (r) => fmt$(r.lowest_fba) },
        { k: "sellers", l: "Sellers", n: 1, f: (r) => fmtN(r.sellers) },
        { k: "rule_id", l: "Rule", f: (r) => canEdit() ? `<select data-rule="${esc(r.sku)}">${ruleOpts(r.rule_id)}</select>` : esc(ruleName(r.rule_id)) },
        { k: "min_price", l: "Min", n: 1, f: (r) => canEdit() ? `<input class="w-num" type="number" step="0.01" data-min="${esc(r.sku)}" value="${r.min_price ?? ""}">` : fmt$(r.min_price) },
        { k: "max_price", l: "Max", n: 1, f: (r) => canEdit() ? `<input class="w-num" type="number" step="0.01" data-max="${esc(r.sku)}" value="${r.max_price ?? ""}">` : fmt$(r.max_price) },
        { k: "enabled", l: "On", f: (r) => canEdit() ? `<input type="checkbox" data-en="${esc(r.sku)}" ${r.enabled ? "checked" : ""}>` : r.enabled ? "✓" : "" },
        { k: "last_action", l: "Last action", f: (r) => `<div class="small" style="max-width:280px">${esc(r.last_action || "")}</div><div class="small faint">${r.last_run ? ago(r.last_run) : ""}</div>` },
      ], rows, {
        sort: "units30", after: (tEl) => {
          const upd = () => $("#selc") && ($("#selc").textContent = $$("[data-sel]:checked").length + " selected");
          $$("[data-sel]", tEl).forEach((c) => c.onchange = upd);
          const all = $("#all", tEl); if (all) all.onchange = () => { $$("[data-sel]", tEl).forEach((c) => c.checked = all.checked); upd(); };
          const mark = (sku, k, v) => { const r = d.skus.find((x) => x.sku === sku); r[k] = v; r._dirty = true; };
          $$("[data-rule]", tEl).forEach((x) => x.onchange = () => mark(x.dataset.rule, "rule_id", x.value ? Number(x.value) : null));
          $$("[data-min]", tEl).forEach((x) => x.onchange = () => mark(x.dataset.min, "min_price", x.value === "" ? null : Number(x.value)));
          $$("[data-max]", tEl).forEach((x) => x.onchange = () => mark(x.dataset.max, "max_price", x.value === "" ? null : Number(x.value)));
          $$("[data-en]", tEl).forEach((x) => x.onchange = () => mark(x.dataset.en, "enabled", x.checked ? 1 : 0));
        },
      });
      $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); setTimeout(() => { const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }); }, 300);
      $("#only").onchange = () => { only = $("#only").value; draw(); };
      if (!canEdit()) return;
      $("#save").onclick = async () => {
        const items = d.skus.filter((r) => r._dirty).map((r) => ({ sku: r.sku, ruleId: r.rule_id, min: r.min_price, max: r.max_price, enabled: !!r.enabled }));
        if (!items.length) return toast("No changes to save.");
        try { await api("PUT", "/repricer/skus", { items }); d.skus.forEach((r) => delete r._dirty); toast(`Saved ${items.length} products`); }
        catch (e) { toast(e.message, true); }
      };
      $("#bulk").onclick = () => {
        const sel = $$("[data-sel]:checked").map((c) => c.dataset.sel);
        if (!sel.length) return toast("Select products first (checkboxes on the left).", true);
        const m = modal(`<h2>Bulk edit ${sel.length} products</h2><div class="form-grid">
          <label class="f">Rule<select id="b-rule"><option value="keep">Keep current</option>${d.rules.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join("")}</select></label>
          <label class="f">Min price<select id="b-mint"><option value="keep">Keep</option><option value="$">Set to $</option><option value="%">% of current price</option></select></label>
          <label class="f">&nbsp;<input type="number" step="0.01" id="b-minv" placeholder="e.g. 85"></label>
          <label class="f">Max price<select id="b-maxt"><option value="keep">Keep</option><option value="$">Set to $</option><option value="%">% of current price</option></select></label>
          <label class="f">&nbsp;<input type="number" step="0.01" id="b-maxv" placeholder="e.g. 130"></label>
          <label class="f">Repricing<select id="b-en"><option value="keep">Keep</option><option value="1">Turn on</option><option value="0">Turn off</option></select></label></div>
          <div class="foot"><button data-close>Cancel</button><button class="primary" id="b-ok">Apply</button></div>`);
        $("#b-ok", m.el).onclick = async () => {
          const items = sel.map((sku) => {
            const r = d.skus.find((x) => x.sku === sku), cur = r.our_price ?? r.price;
            const v = (t, val, keep) => t === "keep" ? keep : t === "$" ? Number(val) : cur ? Math.round(cur * Number(val)) / 100 : keep;
            const it = { sku, ruleId: $("#b-rule", m.el).value === "keep" ? r.rule_id : Number($("#b-rule", m.el).value),
              min: v($("#b-mint", m.el).value, $("#b-minv", m.el).value, r.min_price), max: v($("#b-maxt", m.el).value, $("#b-maxv", m.el).value, r.max_price),
              enabled: $("#b-en", m.el).value === "keep" ? !!r.enabled : $("#b-en", m.el).value === "1" };
            return it;
          });
          try { await api("PUT", "/repricer/skus", { items }); m.close(); toast(`Updated ${items.length} products`); route(); }
          catch (e) { toast(e.message, true); }
        };
      };
    } else if (tab === "rules") {
      body.innerHTML = `<div class="card"><div class="row between"><div class="muted small">Rules decide the target price. Every product still stays between its own min and max.</div>${canEdit() ? `<button class="primary" id="newr">New rule</button>` : ""}</div></div><div class="card flush" id="t"></div>`;
      table($("#t"), [
        { k: "name", l: "Rule", f: (r) => `<b>${esc(r.name)}</b>` },
        { k: "strategy", l: "Target", f: (r) => `${STRATS[r.strategy]}${r.amount ? ` by ${r.amountType === "$" ? "$" + r.amount : r.amount + "%"}` : ""}` },
        { k: "f", l: "Ignore", f: (r) => [r.ignoreFbm && "FBM sellers", r.ignoreAmazon && "Amazon", r.minFeedbackPct && `<${r.minFeedbackPct}% feedback`, r.minFeedbackCount && `<${r.minFeedbackCount} ratings`].filter(Boolean).join(", ") || "—", noSort: 1 },
        { k: "w", l: "When we own the Buy Box", f: (r) => r.whenWinning === "raise" ? "Raise toward next competitor" : "Hold price", noSort: 1 },
        { k: "c", l: "No competition", f: (r) => r.noCompetition === "max" ? "Go to max" : "Hold", noSort: 1 },
        { k: "m", l: "Below min", f: (r) => r.belowMin === "min" ? "Sit at min" : "Hold price", noSort: 1 },
        { k: "used", l: "Products", n: 1, f: (r) => fmtN(d.skus.filter((s) => s.rule_id === r.id).length), noSort: 1 },
        { k: "e", l: "", noSort: 1, f: (r) => canEdit() ? `<button class="sm" data-edit="${r.id}">Edit</button> <button class="sm danger" data-del="${r.id}">Delete</button>` : "" },
      ], d.rules, { tall: false });
      if (!canEdit()) return;
      $("#newr").onclick = () => ruleEditor({});
      $$("[data-edit]").forEach((b) => b.onclick = () => ruleEditor(d.rules.find((r) => r.id === Number(b.dataset.edit))));
      $$("[data-del]").forEach((b) => b.onclick = async () => {
        if (!await confirmBox("Delete rule?", "Products using it will stop repricing until you pick another rule.", "Delete")) return;
        await api("DELETE", "/repricer/rules/" + b.dataset.del); route();
      });
    } else {
      body.innerHTML = `<div class="card flush" id="t"></div>`;
      table($("#t"), [
        { k: "ts", l: "When", f: (r) => dt(r.ts) },
        { k: "sku", l: "SKU", f: (r) => `<b class="mono">${esc(r.sku)}</b><div class="small">${esc(r.asin)}</div>` },
        { k: "old_price", l: "Price", n: 1, f: (r) => `${fmt$(r.old_price)} → <b>${fmt$(r.new_price)}</b>` },
        { k: "bb_price", l: "Buy Box", n: 1, f: (r) => `${fmt$(r.bb_price)} ${r.we_had_bb ? '<span class="badge good">ours</span>' : ""}` },
        { k: "reason", l: "Why", f: (r) => `<span class="small">${esc(r.reason)}</span>` },
        { k: "status", l: "Status", f: (r) => `<span class="badge ${r.status === "applied" ? "good" : r.status === "error" ? "bad" : r.status === "dry-run" ? "info" : ""}">${esc(r.status)}</span>` },
      ], d.log, { sort: "ts", empty: "No repricing activity yet." });
    }
  };
  const ruleEditor = (r) => {
    const m = modal(`<h2>${r.id ? "Edit rule" : "New rule"}</h2><div class="form-grid">
      <label class="f" style="grid-column:1/-1">Name<input id="r-name" value="${esc(r.name || "")}" placeholder="e.g. Beat FBA by 5 cents"></label>
      <label class="f">Target<select id="r-strat">${Object.entries(STRATS).map(([k, l]) => `<option value="${k}" ${r.strategy === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="f">By<input type="number" step="0.01" id="r-amt" value="${r.amount ?? 0.01}"></label>
      <label class="f">Unit<select id="r-unit"><option value="$" ${r.amountType !== "%" ? "selected" : ""}>$</option><option value="%" ${r.amountType === "%" ? "selected" : ""}>%</option></select></label>
      <label class="f">When we own the Buy Box<select id="r-win"><option value="raise">Raise toward next competitor</option><option value="hold" ${r.whenWinning === "hold" ? "selected" : ""}>Hold price</option></select></label>
      <label class="f">If nobody else is selling<select id="r-nc"><option value="max">Go to max price</option><option value="hold" ${r.noCompetition === "hold" ? "selected" : ""}>Hold price</option></select></label>
      <label class="f">If target is below min<select id="r-bm"><option value="min">Sit at min price</option><option value="hold" ${r.belowMin === "hold" ? "selected" : ""}>Hold current price</option></select></label>
      <label class="f">Ignore sellers under % positive<input type="number" id="r-fbp" value="${r.minFeedbackPct || 0}"></label>
      <label class="f">Ignore sellers with fewer ratings than<input type="number" id="r-fbc" value="${r.minFeedbackCount || 0}"></label>
      <label class="chk"><input type="checkbox" id="r-fbm" ${r.ignoreFbm !== false ? "checked" : ""}> Ignore FBM (merchant-fulfilled) sellers</label>
      <label class="chk"><input type="checkbox" id="r-amz" ${r.ignoreAmazon ? "checked" : ""}> Ignore Amazon itself</label></div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="r-save">Save rule</button></div>`);
    $("#r-save", m.el).onclick = async () => {
      try {
        await api("POST", "/repricer/rules", { id: r.id, name: $("#r-name", m.el).value, strategy: $("#r-strat", m.el).value, amount: $("#r-amt", m.el).value, amountType: $("#r-unit", m.el).value,
          whenWinning: $("#r-win", m.el).value, noCompetition: $("#r-nc", m.el).value, belowMin: $("#r-bm", m.el).value, minFeedbackPct: $("#r-fbp", m.el).value,
          minFeedbackCount: $("#r-fbc", m.el).value, ignoreFbm: $("#r-fbm", m.el).checked, ignoreAmazon: $("#r-amz", m.el).checked });
        m.close(); toast("Rule saved"); route();
      } catch (e) { toast(e.message, true); }
    };
  };
  draw();
};

// ---------------- Mr Miracle pricing (manual / bulk) ----------------
PAGES.pricing = async (el, params) => {
  let scope = params.get("scope") || "mrm";
  el.innerHTML = header("Mr Miracle pricing", "Change prices by hand — one product or many at once. No repricing rules apply here.") + `
    <div class="card"><div class="row between">
      <div class="row"><div class="seg" id="scope">${[["mrm", "Mr Miracle"], ["non_mrm", "Other products"], ["all", "All"]].map(([k, l]) => `<button data-s="${k}" class="${k === scope ? "on" : ""}">${l}</button>`).join("")}</div>
        <input id="q" placeholder="Search" style="width:200px"></div>
      ${canEdit() ? `<div class="row"><button id="bulk">Bulk change selected</button><button id="paste">Paste SKU,price list</button><button id="clear">Clear</button><button class="primary" id="push">Review & push</button></div>` : ""}
    </div><div class="small muted" style="margin-top:8px">Type a new price in the “New price” column, or select rows and use bulk change. Nothing changes on Amazon until you review and push.</div></div>
    <div class="card flush" id="t"></div>
    <div class="card flush"><div class="card-h"><h2>Recent price pushes</h2><button class="sm" id="rq">Refresh</button></div><div id="queue"></div></div>`;
  let rows = await GET("/pricing?scope=" + scope), term = "";
  const pending = new Map();
  const profit = (r, p) => {
    if (!p || r.cogs === null || r.cogs === undefined) return null;
    const ref = r.fee_price && r.referral_fee !== null ? r.referral_fee / r.fee_price : 0.15;
    return p - p * ref - (r.fulfil_fee || 0) - r.cogs;
  };
  const draw = () => {
    let data = rows;
    if (term) data = data.filter((r) => (r.sku + r.asin + r.title).toLowerCase().includes(term));
    table($("#t"), [
      { k: "sel", l: canEdit() ? `<input type="checkbox" id="all">` : "", noSort: 1, f: (r) => canEdit() ? `<input type="checkbox" data-sel="${esc(r.sku)}">` : "" },
      { k: "sku", l: "Product", f: prodCell, cls: "prod" },
      { k: "fulfillable", l: "Stock", n: 1, f: (r) => fmtN(r.fulfillable) },
      { k: "units7", l: "Sold 7d", n: 1, f: (r) => fmtN(r.units7) },
      { k: "units30", l: "Sold 30d", n: 1, f: (r) => fmtN(r.units30) },
      { k: "bb_price", l: "Buy Box", n: 1, f: (r) => r.bb_price ? `${fmt$(r.bb_price)} ${r.we_have_bb ? '<span class="badge good">ours</span>' : '<span class="badge bad">lost</span>'}` : `<span class="faint">—</span>` },
      { k: "price", l: "Current price", n: 1, f: (r) => `<b>${fmt$(r.price)}</b>` },
      { k: "profit", l: "Profit/unit now", n: 1, f: (r) => fmt$(profit(r, r.price)), sort: (r) => profit(r, r.price) },
      { k: "new", l: "New price", n: 1, noSort: 1, f: (r) => canEdit() ? `<input class="w-num" type="number" step="0.01" data-p="${esc(r.sku)}" value="${pending.get(r.sku) ?? ""}" placeholder="—">` : "" },
      { k: "chg", l: "Change", n: 1, noSort: 1, f: (r) => { const p = pending.get(r.sku); return p && r.price ? `<span class="${signCls(p - r.price)}" data-chg="${esc(r.sku)}">${fmtPct((p / r.price - 1) * 100)}</span>` : `<span data-chg="${esc(r.sku)}"></span>`; } },
      { k: "np", l: "Profit/unit new", n: 1, noSort: 1, f: (r) => `<span data-np="${esc(r.sku)}">${pending.get(r.sku) ? fmt$(profit(r, pending.get(r.sku))) : ""}</span>` },
      { k: "last_change", l: "Last change", f: (r) => `<span class="small">${r.last_change ? ago(r.last_change) : "—"}</span>${r.queue_status === "pending" ? ' <span class="badge info">pending</span>' : r.queue_status === "error" ? ' <span class="badge bad">error</span>' : ""}` },
      { k: "a", l: "", noSort: 1, f: (r) => `<a class="small" href="#/price?ids=${encodeURIComponent(r.asin)}">History</a>` },
    ], data, {
      sort: "units30", after: (tEl) => {
        const all = $("#all", tEl); if (all) all.onchange = () => $$("[data-sel]", tEl).forEach((c) => c.checked = all.checked);
        $$("[data-p]", tEl).forEach((i) => i.oninput = () => {
          const r = rows.find((x) => x.sku === i.dataset.p), v = Number(i.value);
          if (i.value === "" || !(v > 0)) pending.delete(r.sku); else pending.set(r.sku, Math.round(v * 100) / 100);
          const p = pending.get(r.sku);
          $(`[data-chg="${CSS.escape(r.sku)}"]`, tEl).outerHTML = p && r.price ? `<span class="${signCls(p - r.price)}" data-chg="${esc(r.sku)}">${fmtPct((p / r.price - 1) * 100)}</span>` : `<span data-chg="${esc(r.sku)}"></span>`;
          $(`[data-np="${CSS.escape(r.sku)}"]`, tEl).textContent = p ? fmt$(profit(r, p)) : "";
        });
      },
    });
  };
  const loadQueue = async () => {
    const q = await GET("/price-queue");
    table($("#queue"), [
      { k: "created_at", l: "When", f: (r) => dt(r.created_at) },
      { k: "sku", l: "SKU", f: (r) => `<b class="mono">${esc(r.sku)}</b>` },
      { k: "price", l: "Price", n: 1, f: (r) => `${r.old_price ? fmt$(r.old_price) + " → " : ""}<b>${fmt$(r.price)}</b>` },
      { k: "source", l: "Source", f: (r) => `${esc(r.source)} <span class="faint small">${esc(r.user || "")}</span>` },
      { k: "status", l: "Status", f: (r) => `<span class="badge ${r.status === "done" ? "good" : r.status === "error" ? "bad" : r.status === "pending" ? "info" : ""}">${r.status === "done" ? "applied" : esc(r.status)}</span> <span class="small bad">${esc(r.error || "")}</span>` },
    ], q, { sort: "created_at", tall: false, limit: 50, empty: "No price changes pushed yet." });
  };
  $$("#scope button").forEach((b) => b.onclick = async () => { scope = b.dataset.s; $$("#scope button").forEach((x) => x.classList.toggle("on", x === b)); rows = await GET("/pricing?scope=" + scope); draw(); });
  $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); }, 200);
  $("#rq").onclick = loadQueue;
  if (canEdit()) {
    $("#clear").onclick = () => { pending.clear(); draw(); };
    $("#bulk").onclick = () => {
      const sel = $$("[data-sel]:checked").map((c) => c.dataset.sel);
      if (!sel.length) return toast("Select products first.", true);
      const m = modal(`<h2>Change ${sel.length} prices</h2><div class="form-grid">
        <label class="f">How<select id="bk-t"><option value="set">Set to $</option><option value="add">Raise / lower by $</option><option value="pct">Raise / lower by %</option><option value="bb">Match Buy Box</option></select></label>
        <label class="f">Amount<input type="number" step="0.01" id="bk-v" placeholder="e.g. 19.99, -0.50 or 5"></label>
        <label class="f">Round to<select id="bk-r"><option value="">Cents</option><option value=".99">.99</option><option value=".49">.49 / .99</option></select></label></div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="bk-ok">Apply to list</button></div>`);
      $("#bk-ok", m.el).onclick = () => {
        const t = $("#bk-t", m.el).value, v = Number($("#bk-v", m.el).value), rnd = $("#bk-r", m.el).value;
        for (const sku of sel) {
          const r = rows.find((x) => x.sku === sku); if (!r || !r.price) continue;
          let p = t === "set" ? v : t === "add" ? r.price + v : t === "pct" ? r.price * (1 + v / 100) : r.bb_price;
          if (!(p > 0)) continue;
          if (rnd === ".99") p = Math.floor(p) + 0.99;
          else if (rnd === ".49") p = (p - Math.floor(p)) < 0.5 ? Math.floor(p) + 0.49 : Math.floor(p) + 0.99;
          pending.set(sku, Math.round(p * 100) / 100);
        }
        m.close(); draw();
      };
    };
    $("#paste").onclick = () => {
      const m = modal(`<h2>Paste prices</h2><p class="small muted">One per line: <span class="mono">SKU, price</span> (or ASIN, price — applies to all its SKUs). You can paste straight from a spreadsheet.</p>
        <textarea id="ps" rows="10" placeholder="MrM Plates Paper 9in 200pk, 18.99"></textarea>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ps-ok">Add to list</button></div>`);
      $("#ps-ok", m.el).onclick = async () => {
        const all = await GET("/pricing?scope=all");
        let n = 0, miss = [];
        for (const line of $("#ps", m.el).value.split(/\n/)) {
          const parts = line.split(/[\t,]/).map((s) => s.trim()).filter(Boolean);
          if (parts.length < 2) continue;
          const price = Number(parts[parts.length - 1].replace(/[$]/g, "")), id = parts.slice(0, -1).join(",");
          if (!(price > 0)) continue;
          const hits = all.filter((r) => r.sku === id || r.asin === id.toUpperCase());
          if (!hits.length) { miss.push(id); continue; }
          hits.forEach((h) => { pending.set(h.sku, Math.round(price * 100) / 100); if (!rows.find((x) => x.sku === h.sku)) rows.push(h); n++; });
        }
        m.close(); draw();
        toast(`Added ${n} prices${miss.length ? ` · not found: ${miss.slice(0, 5).join(", ")}${miss.length > 5 ? "…" : ""}` : ""}`, !!miss.length);
      };
    };
    $("#push").onclick = async () => {
      if (!pending.size) return toast("Enter at least one new price first.", true);
      const items = [...pending.entries()].map(([sku, price]) => ({ sku, price, r: rows.find((x) => x.sku === sku) }));
      const big = items.filter((i) => i.r?.price && Math.abs(i.price / i.r.price - 1) > 0.2);
      const html = `<p>${items.length} price change${items.length === 1 ? "" : "s"} will be sent to Amazon. They go live within about 15 minutes.</p>
        ${big.length ? `<div class="banner warn"><div class="txt">${big.length} change${big.length === 1 ? " is" : "s are"} more than 20% — please double check.</div></div>` : ""}
        <div class="tbl-wrap" style="max-height:340px"><table class="t"><thead><tr><th>SKU</th><th class="n">Now</th><th class="n">New</th><th class="n">Change</th></tr></thead><tbody>
        ${items.map((i) => `<tr><td class="mono">${esc(i.sku)}</td><td class="n">${fmt$(i.r?.price)}</td><td class="n"><b>${fmt$(i.price)}</b></td><td class="n ${signCls(i.price - (i.r?.price || 0))}">${i.r?.price ? fmtPct((i.price / i.r.price - 1) * 100) : ""}</td></tr>`).join("")}</tbody></table></div>`;
      if (!await confirmBox("Push price changes to Amazon?", html, `Push ${items.length} change${items.length === 1 ? "" : "s"}`)) return;
      try { await api("POST", "/prices", { items: items.map(({ sku, price }) => ({ sku, price })) }); pending.clear(); toast("Queued — watch “Recent price pushes” below."); draw(); loadQueue(); }
      catch (e) { toast(e.message, true); }
    };
  }
  draw(); loadQueue();
};

// ---------------- fees ----------------
const LIL_BADGE = { applied: "Only the low-inventory fee", removed: "Low-inventory fee removed", likely: "Likely low-inventory fee", also: "+ low-inventory fee" };
const CAT = { dimensions: ["Dimensions changed", "warn"], low_inventory: ["Low-inventory fee", "bad"], rate: ["Fee rate change", "info"], price_band: ["Price band", ""] };
PAGES.fees = async (el) => {
  const to0 = todayLA();
  let from = addDays(to0, -6), to = to0, cat = "";
  el.innerHTML = header("FBA fee changes", "Daily check of fulfillment fees, dimensions and low-inventory-level fees", `<button id="em">Email report settings</button>${canEdit() ? `<button id="rc">Re-check now</button>` : ""}`) + `<div id="body"><div class="loading"><span class="spinner"></span></div></div>`;
  const load = async () => {
    const d = await GET("/fees" + qs({ from, to }));
    const counts = Object.fromEntries(Object.keys(CAT).map((k) => [k, d.changes.filter((c) => c.category === k).length]));
    const list = cat ? d.changes.filter((c) => c.category === cat) : d.changes;
    $("#body").innerHTML = `${d.snapshotCount < 2 ? `<div class="banner info"><div class="txt">Fee tracking started ${d.lastSnapshot ? dayFmt(d.lastSnapshot) : "today"}. Amazon's fee report is saved once a day, and changes appear from the second day on.</div></div>` : ""}
      <div class="card"><div class="filters"><div class="row" id="rng"></div>
        <div class="seg" id="cats"><button data-c="" class="${!cat ? "on" : ""}">All (${d.changes.length})</button>${Object.entries(CAT).map(([k, [l]]) => `<button data-c="${k}" class="${cat === k ? "on" : ""}">${l} (${counts[k]})</button>`).join("")}</div></div></div>
      <div class="grid g2">
        <div class="card"><div class="card-h"><h2>Changes per day — last 30 days</h2></div><div class="chart-box sm"><canvas id="c"></canvas></div></div>
        <div class="card"><div class="card-h"><h2>Paying the low-inventory-level fee now</h2><span class="badge warn">${d.lowInv.length} SKUs</span></div>
          <div class="tbl-wrap" style="max-height:200px"><table class="t"><thead><tr><th>SKU</th><th class="n">Hist. days of supply</th><th class="n">Min level</th><th>Health</th></tr></thead><tbody>
          ${d.lowInv.map((r) => `<tr><td><b class="mono">${esc(r.sku)}</b> <span class="small faint">${esc(r.asin)}</span></td><td class="n">${fmtN(r.hist_dos)}</td><td class="n">${fmtN(r.min_level)}</td><td class="small">${esc(r.health)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">None this week 🎉</td></tr>`}</tbody></table></div></div>
      </div>
      ${(() => { const a = d.changes.filter((c) => c.lil === "applied" || c.lil === "removed"), l = d.changes.filter((c) => c.lil === "likely"); return a.length || l.length ? `<div class="banner warn"><div class="txt"><b>Low-inventory-level fee:</b> ${a.length} change${a.length === 1 ? " is" : "s are"} <b>only</b> because Amazon started or stopped charging the low-inventory-level fee${l.length ? `, and ${l.length} more ${l.length === 1 ? "is" : "are"} most likely that fee's amount moving` : ""} — not size, weight or rate changes. Keeping these items in stock removes the fee.
        <div class="small" style="margin-top:4px">${[...a, ...l].filter((c) => Math.abs((c.new_fee ?? 0) - (c.old_fee ?? 0)) > 0.004).map((c) => { const v = (c.new_fee ?? 0) - (c.old_fee ?? 0); return `<b class="mono">${esc(c.asin || c.sku)}</b> <span class="${signCls(v, true)}">${v > 0 ? "+" : ""}${fmt$(v)}</span>`; }).join(" · ")}</div></div></div>` : ""; })()}
      <div class="card flush"><div class="card-h"><h2>Fee changes ${dayFmt(from)} – ${dayFmt(to)}</h2><button class="sm" id="csv">Export CSV</button></div><div id="t"></div></div>`;
    const r = rangeCtl($("#rng"), "custom", (f, t) => { from = f; to = t; load(); });
    r.set(from, to);
    $$("#cats button").forEach((b) => b.onclick = () => { cat = b.dataset.c; load(); });
    const days = [...new Set(d.daily.map((x) => x.day))];
    const C = COLORS();
    chart($("#c"), { type: "bar", data: { labels: days.map(dayShort), datasets: Object.keys(CAT).map((k, i) => ({ label: CAT[k][0], data: days.map((dd) => d.daily.find((x) => x.day === dd && x.category === k)?.n || 0), backgroundColor: C[i] })) },
      options: { maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, ticks: { precision: 0 } } }, plugins: { legend: { position: "bottom" } } } });
    table($("#t"), [
      { k: "day", l: "Date", f: (c) => dayFmt(c.day) },
      { k: "sku", l: "Product", f: (c) => prodCell(c), cls: "prod" },
      { k: "category", l: "Type", f: (c) => `<span class="badge ${CAT[c.category]?.[1] || ""}">${CAT[c.category]?.[0] || c.category}</span>${LIL_BADGE[c.lil] ? `<div style="margin-top:4px"><span class="badge warn" title="${esc(c.note)}">${LIL_BADGE[c.lil]}</span></div>` : ""}` },
      { k: "dims", l: "Old → new dimensions", noSort: 1, f: (c) => c.category === "dimensions" ? `<div class="small faint">${esc(c.old_dims)}</div><div class="small"><b>${esc(c.new_dims)}</b></div>${c.old_tier !== c.new_tier ? `<div class="small warn">${esc(c.old_tier)} → ${esc(c.new_tier)}</div>` : ""}` : `<span class="small">${esc(c.note)}</span>` },
      { k: "fee", l: "Fulfillment fee", n: 1, f: (c) => c.category === "low_inventory" && c.old_fee === c.new_fee ? "—" : `${fmt$(c.old_fee)} → <b>${fmt$(c.new_fee)}</b>`, sort: (c) => c.new_fee },
      { k: "delta", l: "Change/unit", n: 1, f: (c) => { const v = (c.new_fee ?? 0) - (c.old_fee ?? 0); return c.category === "low_inventory" && !v ? "" : `<b class="${signCls(v, true)}">${v > 0 ? "+" : ""}${fmt$(v)}</b>`; }, sort: (c) => (c.new_fee ?? 0) - (c.old_fee ?? 0) },
      { k: "units30", l: "Units 30d", n: 1, f: (c) => fmtN(c.units30) },
      { k: "monthly", l: "Monthly impact", n: 1, f: (c) => c.category === "low_inventory" && c.old_fee === c.new_fee ? "" : (() => { const v = ((c.new_fee ?? 0) - (c.old_fee ?? 0)) * (c.units30 || 0); return `<span class="${signCls(v, true)}">${fmt$0(v)}</span>`; })(), sort: (c) => ((c.new_fee ?? 0) - (c.old_fee ?? 0)) * (c.units30 || 0) },
      { k: "price", l: "Price", n: 1, f: (c) => c.old_price !== c.new_price ? `${fmt$(c.old_price)} → ${fmt$(c.new_price)}` : fmt$(c.new_price) },
      { k: "h", l: "", noSort: 1, f: (c) => `<button class="sm" data-h="${esc(c.sku)}">History</button>` },
    ], list, {
      sort: "monthly", empty: "No fee changes in this period.", after: (tEl) => $$("[data-h]", tEl).forEach((b) => b.onclick = () => feeHistory(b.dataset.h)),
    });
    $("#csv").onclick = () => downloadCsv("fee-changes.csv", ["Date", "SKU", "ASIN", "Type", "Low-inventory fee", "Old dims", "New dims", "Old tier", "New tier", "Old fee", "New fee", "Units 30d", "Note"],
      list.map((c) => [c.day, c.sku, c.asin, c.category, LIL_BADGE[c.lil] || "", c.old_dims, c.new_dims, c.old_tier, c.new_tier, c.old_fee, c.new_fee, c.units30, c.note]));
    $("#em").onclick = () => feeEmailSettings(d.email);
  };
  const feeHistory = async (sku) => {
    const h = await GET("/fees/history?sku=" + encodeURIComponent(sku));
    modal(`<h2>Fee history — ${esc(sku)}</h2><div class="tbl-wrap" style="max-height:60vh"><table class="t"><thead><tr><th>Day</th><th class="n">Price</th><th class="n">Fulfillment fee</th><th class="n">Referral</th><th>Dimensions</th><th>Tier</th><th>Low-inv fee</th></tr></thead><tbody>
      ${h.map((r) => `<tr><td>${dayFmt(r.day)}</td><td class="n">${fmt$(r.price)}</td><td class="n"><b>${fmt$(r.fulfil_fee)}</b></td><td class="n">${fmt$(r.referral_fee)}</td><td class="small">${r.longest} × ${r.median} × ${r.shortest} ${esc(r.dim_unit)}, ${r.weight} ${esc(r.weight_unit)}</td><td class="small">${esc(r.size_tier)}</td><td class="small">${esc(r.low_inv || "")}</td></tr>`).join("")}</tbody></table></div>
      <div class="foot"><button data-close>Close</button></div>`, true);
  };
  const feeEmailSettings = (e) => {
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const m = modal(`<h2>Daily fee report email</h2><div class="stack">
      <label class="chk"><input type="checkbox" id="e-on" ${e.enabled ? "checked" : ""}> Send the fee report by email</label>
      <div><div class="small muted" style="margin-bottom:6px">Days to send</div><div class="row">${days.map((dd, i) => `<label class="chk"><input type="checkbox" data-d="${i}" ${e.days.includes(i) ? "checked" : ""}> ${dd}</label>`).join("")}</div></div>
      <div class="form-grid">
        <label class="f">Send at (your time zone)<select id="e-h">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${e.hour === h ? "selected" : ""}>${(h % 12 || 12) + (h < 12 ? " am" : " pm")}</option>`).join("")}</select></label>
        <label class="f">Products<select id="e-p"><option value="all">All products</option><option value="mrm" ${e.products === "mrm" ? "selected" : ""}>Mr Miracle only</option><option value="non_mrm" ${e.products === "non_mrm" ? "selected" : ""}>Non–Mr Miracle only</option></select></label>
        <label class="f">Only fee changes of at least $<input type="number" step="0.01" id="e-min" value="${e.minDelta || 0}"></label></div>
      <div><div class="small muted" style="margin-bottom:6px">Include</div><div class="row">${Object.entries(CAT).map(([k, [l]]) => `<label class="chk"><input type="checkbox" data-cat="${k}" ${e.categories.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}
        <label class="chk"><input type="checkbox" id="e-li" ${e.includeLowInvList ? "checked" : ""}> List of SKUs paying the low-inventory fee</label></div></div>
      <label class="f">Send to (leave empty for the main alert email)<input id="e-to" value="${esc(e.recipients.join(", "))}" placeholder="you@example.com"></label></div>
      <div class="foot"><button id="e-prev">Preview</button><button id="e-send">Send now</button><button data-close>Cancel</button><button class="primary" id="e-save" ${canEdit() ? "" : "disabled"}>Save</button></div>`);
    const payload = () => ({ enabled: $("#e-on", m.el).checked, days: $$("[data-d]:checked", m.el).map((x) => Number(x.dataset.d)), hour: Number($("#e-h", m.el).value),
      categories: $$("[data-cat]:checked", m.el).map((x) => x.dataset.cat), products: $("#e-p", m.el).value, minDelta: $("#e-min", m.el).value,
      includeLowInvList: $("#e-li", m.el).checked, recipients: $("#e-to", m.el).value });
    $("#e-save", m.el).onclick = async () => { await api("PUT", "/fees/email", payload()); toast("Saved"); m.close(); };
    $("#e-prev", m.el).onclick = async () => { if (canEdit()) await api("PUT", "/fees/email", payload()); window.open("/api/fees/email/preview" + qs({ from, to }), "_blank"); };
    $("#e-send", m.el).onclick = async () => { try { if (canEdit()) await api("PUT", "/fees/email", payload()); const r = await api("POST", "/fees/email/send", { from, to }); toast(`Sent (${r.count} changes)`); } catch (err) { toast(err.message, true); } };
  };
  if (canEdit()) $("#rc").onclick = async () => { await api("POST", "/fees/recheck"); toast("Requested fresh fee reports from Amazon — takes a few minutes."); };
  load();
};

// ---------------- sellers ----------------
PAGES.sellers = async (el) => {
  let days = 14;
  el.innerHTML = header("Seller count", "Get an email when the number of sellers on a listing changes", canEdit() ? `<button id="set">Alert settings</button><button class="primary" id="add">Add ASINs</button>` : "") + `<div id="body"><div class="loading"><span class="spinner"></span></div></div>`;
  const load = async () => {
    const d = await GET("/sellers?days=" + days);
    $("#body").innerHTML = `<div class="grid g3" style="margin-bottom:16px">
        <div class="kpi"><div class="l">Listings watched</div><div class="v">${fmtN(d.tracked.length)}</div><div class="s">checked every ${d.settings.intervalMin} min</div></div>
        <div class="kpi"><div class="l">Changes in last ${days} days</div><div class="v">${fmtN(d.events.length)}</div><div class="s">${fmtN(d.events.filter((e) => e.new_count > e.old_count).length)} up · ${fmtN(d.events.filter((e) => e.new_count < e.old_count).length)} down</div></div>
        <div class="kpi"><div class="l">Email alerts</div><div class="v">${d.settings.enabled ? "On" : "Off"}</div><div class="s">${esc((d.settings.recipients || []).join(", ") || "main alert email")}</div></div></div>
      <div class="card flush"><div class="card-h"><h2>Recent changes</h2><select id="days">${[1, 3, 7, 14, 30, 60].map((n) => `<option value="${n}" ${n === days ? "selected" : ""}>Last ${n} day${n > 1 ? "s" : ""}</option>`).join("")}</select></div><div id="ev"></div></div>
      <div class="card flush"><div class="card-h"><h2>Watched listings</h2>${canEdit() ? `<button class="sm danger" id="rm">Stop watching selected</button>` : ""}</div><div id="tr"></div></div>`;
    $("#days").onchange = () => { days = Number($("#days").value); load(); };
    const sl = (id) => `<a class="mono small" target="_blank" rel="noopener" href="https://www.amazon.com/sp?seller=${esc(id)}">${esc(id)}</a>`;
    table($("#ev"), [
      { k: "ts", l: "When", f: (e) => dt(e.ts) },
      { k: "asin", l: "Listing", f: (e) => prodCell({ sku: e.asin, asin: e.asin, title: e.title }), cls: "prod" },
      { k: "chg", l: "Sellers", n: 1, f: (e) => `${e.old_count} → <b>${e.new_count}</b> <span class="${signCls(e.new_count - e.old_count, true)}">(${e.new_count > e.old_count ? "+" : ""}${e.new_count - e.old_count})</span>`, sort: (e) => e.new_count - e.old_count },
      { k: "added", l: "New sellers", f: (e) => JSON.parse(e.added || "[]").map(sl).join("<br>") || "—", noSort: 1 },
      { k: "removed", l: "Left", f: (e) => JSON.parse(e.removed || "[]").map(sl).join("<br>") || "—", noSort: 1 },
      { k: "emailed", l: "Email", f: (e) => e.emailed === 1 ? '<span class="badge good">sent</span>' : e.emailed === 0 ? '<span class="badge info">pending</span>' : e.emailed === 3 ? '<span class="badge bad">failed</span>' : '<span class="badge">off</span>' },
    ], d.events, { sort: "ts", tall: false, limit: 200, empty: "No seller count changes in this period." });
    table($("#tr"), [
      { k: "sel", l: canEdit() ? `<input type="checkbox" id="all">` : "", noSort: 1, f: (t) => canEdit() ? `<input type="checkbox" data-sel="${t.asin}">` : "" },
      { k: "asin", l: "Listing", f: (t) => prodCell({ sku: t.asin, asin: t.asin, title: t.title, image: t.image }), cls: "prod" },
      { k: "sellers", l: "Sellers now", n: 1, f: (t) => t.error ? `<span class="small bad">${esc(t.error)}</span>` : t.sellers === null || t.sellers === undefined ? '<span class="faint">checking…</span>' : `<b>${t.sellers}</b> <span class="small faint">${t.fba} FBA · ${t.fbm} FBM</span>` },
      { k: "bb", l: "Buy Box", f: (t) => t.bb_seller ? (t.we_have_bb ? '<span class="badge good">ours</span>' : sl(t.bb_seller)) + ` ${fmt$(t.bb_price)}` : "—", noSort: 1 },
      { k: "ts", l: "Checked", f: (t) => `<span class="small">${ago(t.ts)}</span>` },
      { k: "last_change", l: "Last change", f: (t) => `<span class="small">${t.last_change ? ago(t.last_change) : "—"}</span>` },
      { k: "x", l: "", noSort: 1, f: (t) => `<button class="sm" data-hist="${t.asin}">Details</button>` },
    ], d.tracked, {
      sort: "last_change", empty: "Not watching any listings yet — click “Add ASINs”.", after: (tEl) => {
        const all = $("#all", tEl); if (all) all.onchange = () => $$("[data-sel]", tEl).forEach((c) => c.checked = all.checked);
        $$("[data-hist]", tEl).forEach((b) => b.onclick = () => detail(b.dataset.hist));
      },
    });
    if (canEdit()) {
      $("#rm").onclick = async () => {
        const asins = $$("[data-sel]:checked").map((c) => c.dataset.sel);
        if (!asins.length) return toast("Select listings first.", true);
        await api("POST", "/sellers/untrack", { asins }); load();
      };
      $("#set").onclick = () => {
        const s = d.settings;
        const m = modal(`<h2>Seller count alerts</h2><div class="stack">
          <label class="chk"><input type="checkbox" id="s-on" ${s.enabled ? "checked" : ""}> Email me when the seller count changes</label>
          <label class="f">Check every<select id="s-int">${[15, 30, 60, 120, 240].map((n) => `<option value="${n}" ${s.intervalMin === n ? "selected" : ""}>${n} minutes</option>`).join("")}</select></label>
          <label class="f">Send to (leave empty for the main alert email)<input id="s-to" value="${esc((s.recipients || []).join(", "))}"></label></div>
          <div class="foot"><button data-close>Cancel</button><button class="primary" id="s-save">Save</button></div>`);
        $("#s-save", m.el).onclick = async () => { await api("PUT", "/sellers/settings", { enabled: $("#s-on", m.el).checked, intervalMin: $("#s-int", m.el).value, recipients: $("#s-to", m.el).value }); m.close(); toast("Saved"); load(); };
      };
    }
  };
  const detail = async (asin) => {
    const [h, o] = await Promise.all([GET("/sellers/history?asin=" + asin), GET("/sellers/offers?asin=" + asin)]);
    const m = modal(`<h2>${esc(asin)} — sellers over time</h2><div class="chart-box sm"><canvas id="sh"></canvas></div>
      <h3 style="margin-top:16px">Current offers</h3><div class="tbl-wrap" style="max-height:300px"><table class="t"><thead><tr><th>Seller</th><th class="n">Price</th><th>Type</th><th class="n">Feedback</th><th>Buy Box</th></tr></thead><tbody>
      ${(o?.offers || []).map((x) => `<tr><td><a class="mono" target="_blank" rel="noopener" href="https://www.amazon.com/sp?seller=${esc(x.sellerId)}">${esc(x.sellerId)}</a></td><td class="n">${fmt$(x.landed)}</td><td>${x.fba ? "FBA" : "FBM"}</td><td class="n">${x.feedbackPct ?? "—"}% (${fmtN(x.feedbackCount)})</td><td>${x.buyBox ? '<span class="badge good">Buy Box</span>' : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">Not checked yet</td></tr>`}
      </tbody></table></div><div class="foot"><button data-close>Close</button></div>`, true);
    const C = COLORS();
    chart($("#sh", m.el), { type: "line", data: { labels: h.map((x) => dt(x.ts)), datasets: [
      { label: "Sellers", data: h.map((x) => x.sellers), borderColor: C[0], stepped: true, pointRadius: 0, borderWidth: 2 },
      { label: "FBA offers", data: h.map((x) => x.fba), borderColor: C[2], stepped: true, pointRadius: 0, borderWidth: 1.5 },
      { label: "FBM offers", data: h.map((x) => x.fbm), borderColor: C[1], stepped: true, pointRadius: 0, borderWidth: 1.5 } ] },
      options: { maintainAspectRatio: false, scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { ticks: { precision: 0 }, beginAtZero: true } }, plugins: { legend: { position: "bottom" } } } });
  };
  if (canEdit()) $("#add").onclick = async () => {
    const m = modal(`<h2>Watch listings</h2><p class="small muted">Paste ASINs (any separator). Or pick from your products.</p>
      <textarea id="as" rows="6" placeholder="B07CYKKR9K, B00VXR85OM"></textarea><div style="margin-top:10px" id="pk"></div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="as-ok">Start watching</button></div>`);
    let picked = [];
    await picker($("#pk", m.el), { placeholder: "…or search your products", onChange: (s) => picked = s });
    $("#as-ok", m.el).onclick = async () => {
      const list = await products();
      const fromPick = picked.map((id) => list.find((p) => p.sku === id)?.asin || id);
      const r = await api("POST", "/sellers/track", { asins: $("#as", m.el).value + " " + fromPick.join(" ") });
      m.close(); toast(`Watching ${r.added} listings — first check runs within a minute.`); load();
    };
  };
  load();
};

// ---------------- shipping (FBA inbound, "plan then pack") ----------------
const SHIP_STEPS = [["plan", "1. Plan"], ["find", "2. Find warehouse"], ["boxes", "3. Boxes & labels"], ["freight", "4. Freight"], ["done", "5. Ready"]];
const STATUS_STEP = { draft: "plan", creating: "plan", targeting: "find", found: "find", boxes: "boxes", freight: "freight", confirmed: "done", cancelled: "done", deleted: "done" };
const STATUS_LABEL = { draft: ["Draft", ""], creating: ["Creating…", "info"], targeting: ["Looking for warehouse", "info"], found: ["Warehouse found!", "good"],
  boxes: ["Enter boxes", "warn"], freight: ["Book freight", "warn"], confirmed: ["Ready to ship", "good"], cancelled: ["Cancelled", "bad"], deleted: ["Deleted", "bad"] };
const canSpend = () => state.me && ["admin", "manager"].includes(state.me.role);
const PREP_CATS = ["NONE", "ADULT", "BABY", "FC_PROVIDED", "FRAGILE", "GRANULAR", "HANGER", "LIQUID", "PERFORATED", "SET", "SHARP", "SMALL", "TEXTILE"];
const PREP_TYPES = ["ITEM_NO_PREP", "ITEM_LABELING", "ITEM_POLYBAGGING", "ITEM_BUBBLEWRAP", "ITEM_TAPING", "ITEM_BLACK_SHRINKWRAP", "ITEM_BOXING", "ITEM_CAP_SEALING", "ITEM_DEBUNDLE", "ITEM_HANG_GARMENT", "ITEM_REMOVE_HANG_GARMENT", "ITEM_SETCREAT", "ITEM_SETSTK", "ITEM_SIOC", "ITEM_SUFFOSTK", "ITEM_BLANKSTK"];
// usual prep for a category (a starting point — Amazon has the final say)
const PREP_SUGGEST = { NONE: ["ITEM_NO_PREP"], FRAGILE: ["ITEM_BUBBLEWRAP"], LIQUID: ["ITEM_POLYBAGGING"], GRANULAR: ["ITEM_POLYBAGGING"], PERFORATED: ["ITEM_POLYBAGGING"], TEXTILE: ["ITEM_POLYBAGGING"], BABY: ["ITEM_POLYBAGGING"], SMALL: ["ITEM_POLYBAGGING"], SHARP: ["ITEM_BUBBLEWRAP"], ADULT: ["ITEM_BLACK_SHRINKWRAP"], SET: ["ITEM_SETCREAT"], HANGER: ["ITEM_HANG_GARMENT"], FC_PROVIDED: ["ITEM_NO_PREP"] };
const canShip = () => state.me && ["admin", "manager", "warehouse"].includes(state.me.role);
const optFee = (o) => (o.fees || []).reduce((s, f) => s + (f.value?.amount || 0), 0) - (o.discounts || []).reduce((s, f) => s + (f.value?.amount || 0), 0);

let barcodeLib = null;
/** Code 128 drawn the way 9Yard's labels are: set B, one switch to set C for the trailing digits only.
 *  (Some handheld scanners reject symbols that switch code sets back and forth mid-barcode.) Returns SVG. */
const C128 = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232".split(" ");
function code128Svg(text, X = 1 / 90, heightIn = 0.55, quiet = 10) {
  const t = String(text);
  if (!/^[\x20-\x7e]*$/.test(t)) throw new Error("Code 128: unsupported character");
  const run = (t.match(/\d+$/) || [""])[0];
  const cLen = run.length >= 4 ? run.length - (run.length % 2) : 0;   // trailing even-length digit run → set C
  const bPart = t.slice(0, t.length - cLen), cPart = t.slice(t.length - cLen);
  const vals = [104];
  for (const ch of bPart) vals.push(ch.charCodeAt(0) - 32);
  if (cPart) { vals.push(99); for (let i = 0; i < cPart.length; i += 2) vals.push(Number(cPart.slice(i, i + 2))); }
  let sum = vals[0]; for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103);
  const widths = vals.map((v) => C128[v]).join("") + "2331112";
  // Drawn like 9Yard's PDF: plain vector bars in points (1 module = X inch), uniform scale,
  // no stretching and no pixel-snapping hints, so the printer places every edge itself.
  const u = X * 72, H = +(heightIn * 72).toFixed(2), q = quiet * u;
  let x = q, d = "";
  for (let i = 0; i < widths.length; i++) { const w = Number(widths[i]) * u; if (i % 2 === 0) d += `M${+x.toFixed(3)} 0h${+w.toFixed(3)}v${H}h-${+w.toFixed(3)}z`; x += w; }
  const total = +(x + q).toFixed(3);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${H}" width="${total}pt" height="${H}pt" style="width:${total}pt;height:${H}pt;background:#fff"><path fill="#000" d="${d}"/></svg>`;
}
// FNSKU unit labels (like 9Yard's): 30 per page (Avery 5160, 2⅝ × 1 in) or one per thermal label.
// Each product starts on a new page; every label shows "FNSKU - NEW", n/N, the barcode and the title.
function unitLabelHtml({ items, fmt = "30" }) {
  const thermal = fmt === "thermal";
  const one = (it, n) => `<div class="ul"><div class="ut"><b>${esc(it.fnsku)} - ${esc(it.condition || "NEW")}</b><span>${n}/${it.qty}</span></div>
    <div class="ub">${code128Svg(it.fnsku, thermal ? 1 / 84 : 1 / 80, thermal ? 0.42 : 0.3, 8)}</div><div class="un">${esc((it.title || "").slice(0, 90))}</div></div>`;
  let body = "";
  for (const it of items) {
    const labels = Array.from({ length: it.qty }, (_, k) => one(it, k + 1));
    if (thermal) body += labels.join("");
    else for (let i = 0; i < labels.length; i += 30) body += `<div class="pg">${labels.slice(i, i + 30).join("")}</div>`;
  }
  const page = thermal
    ? `@page{size:2.25in 1.25in;margin:0}.ul{width:2.25in;height:1.25in;padding:.06in .1in;page-break-after:always}.ut{font-size:9px}.un{font-size:8px}`
    : `@page{size:8.5in 11in;margin:0}.pg{width:8.5in;height:11in;box-sizing:border-box;padding:.5in 0 0 .1875in;display:grid;grid-template-columns:repeat(3,2.625in);grid-auto-rows:1in;column-gap:.125in;page-break-after:always;overflow:hidden}
       .ul{width:2.625in;height:1in;padding:.08in .14in}.ut{font-size:8px}.un{font-size:7px}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Unit labels</title><style>${page}
    *{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font-family:Arial,Helvetica,sans-serif}
    .ul{box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column}
    .ut{display:flex;justify-content:space-between;padding:0 .12in 0 .3in;line-height:1.15}.ut span{font-weight:normal}
    .ub svg{display:block;margin:1px auto 0}.un{line-height:1.15;margin-top:2px;max-height:2.3em;overflow:hidden}
    @media screen{body{background:#eee}.pg,.ul{background:#fff;margin:12px auto;outline:1px dashed #bbb}.pg .ul{margin:0;outline:1px dotted #ddd}}</style></head><body>${body}</body></html>`;
}
const unitLabelsDialog = (lines) => {
  // lines: [{ sku, fnsku, title, qty }]
  const L = lines.map((l) => ({ ...l, n: Math.max(0, Math.round(l.qty || 0)) }));
  let fmtU = (() => { try { return localStorage.getItem("mm-unitfmt") || "30"; } catch { return "30"; } })();
  const m = modal(`<h2>Print unit labels</h2><p class="small muted">FNSKU labels for each unit. Each product starts on a new page.</p>
    <div class="tbl-wrap" style="max-height:50vh"><table class="t"><thead><tr><th>Product</th><th>FNSKU</th><th class="n">Labels</th></tr></thead><tbody>
    ${L.map((l, i) => `<tr><td class="small"><div style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l.title || l.sku)}</div><span class="faint mono">${esc(l.sku)}</span></td>
      <td class="mono small">${l.fnsku ? esc(l.fnsku) : `<span class="bad">no FNSKU</span>`}</td><td class="n"><input class="w-num" type="number" min="0" data-un="${i}" value="${l.n}" ${l.fnsku ? "" : "disabled"}></td></tr>`).join("")}
    </tbody></table></div>
    <div class="row" style="gap:12px;margin-top:10px;flex-wrap:wrap"><label class="f">Template<select id="un-f"><option value="30" ${fmtU === "30" ? "selected" : ""}>30 per page (Avery 5160, 2⅝ × 1 in)</option><option value="thermal" ${fmtU === "thermal" ? "selected" : ""}>Thermal 2¼ × 1¼ in</option></select></label><span class="small" id="un-sum"></span></div>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="un-ok">Print</button></div>`, true);
  const read = () => $$("[data-un]", m.el).forEach((i) => { L[+i.dataset.un].n = Math.max(0, Math.round(+i.value || 0)); });
  const sum = () => { read(); const ok = L.filter((l) => l.fnsku && l.n > 0); const tot = ok.reduce((a, l) => a + l.n, 0);
    $("#un-sum", m.el).innerHTML = `<b>${fmtN(tot)}</b> labels${$("#un-f", m.el).value === "30" ? ` · ${ok.reduce((a, l) => a + Math.ceil(l.n / 30), 0)} pages` : ""}`; };
  $$("[data-un]", m.el).forEach((i) => i.oninput = sum); $("#un-f", m.el).onchange = sum; sum();
  $("#un-ok", m.el).onclick = () => {
    read(); const items = L.filter((l) => l.fnsku && l.n > 0).map((l) => ({ fnsku: l.fnsku, title: l.title, qty: l.n }));
    if (!items.length) return toast("Nothing to print — enter how many labels.", true);
    const tot = items.reduce((a, l) => a + l.qty, 0);
    if (tot > 5000) return toast("That's over 5,000 labels — print fewer at a time.", true);
    fmtU = $("#un-f", m.el).value; try { localStorage.setItem("mm-unitfmt", fmtU); } catch {}
    const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups for this site to print labels.", true);
    m.close();
    w.document.open(); w.document.write(unitLabelHtml({ items, fmt: fmtU })); w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 400);
  };
};

// FBA pallet labels (like Amazon's): shipment ID as Code 128 + an upright PDF417, "Pallet #: n/N", several copies per pallet
function palletLabelHtml(bw, { s, planName, from, to, pallets, perPallet = 4, six, sheet = {} }) {
  const cid = s.confirmationId;
  let p417 = "";
  try {
    let sv = bw.toSVG({ bcid: "pdf417", text: cid, columns: 2, rowmult: 3, paddingwidth: 1, paddingheight: 1, rotate: "R", scale: 1 });
    const vb = (sv.match(/viewBox="([^"]+)"/) || [])[1]?.split(/\s+/).map(Number) || [0, 0, 30, 100];
    const H = 1.6, x = H / vb[3], wIn = (vb[2] * x).toFixed(3);
    sv = sv.replace(/<svg ([^>]*?)width="[^"]*"\s*height="[^"]*"/, "<svg $1").replace("<svg ", `<svg width="${wIn}in" height="${H}in" style="width:${wIn}in;height:${H}in" preserveAspectRatio="xMidYMid meet" `);
    p417 = sv;
  } catch (e) { p417 = `<p style="color:red">Barcode error: ${esc(e.message || e)}</p>`; }
  const c128 = code128Svg(cid, 1 / 90, six ? 0.95 : 1.1, 10);
  const addr = (a, big) => `${big ? `<b class="big">${esc(a.name || "")}</b>` : esc(a.name || "")}<br>${esc(a.addressLine1 || "")}${a.addressLine2 ? " " + esc(a.addressLine2) : ""}<br>${esc(a.city || "")}${a.city ? "," : ""} ${esc(a.stateOrProvinceCode || "")} ${esc(a.postalCode || "")}<br>${esc(a.countryCode || "US")}`;
  const one = (n) => `<div class="lab"><div class="c tt">PLEASE LEAVE THIS LABEL UNCOVERED</div>
    <div class="ph"><span class="fba">FBA</span><span class="pn">Pallet #: ${n}/${pallets}</span></div>
    <div class="two"><div>SHIP FROM:<br>${addr(from)}</div><div>SHIP TO:<br>${addr({ ...to, name: s.warehouse || to.name }, true)}</div></div>
    <div class="bar">${esc(s.name || planName || "")}</div>
    <div class="pb"><div class="c">${c128}<div class="cid">${esc(cid)}</div></div><div>${p417}</div></div></div>`;
  const labels = [];
  for (let n = 1; n <= pallets; n++) for (let k = 0; k < perPallet; k++) labels.push(n);
  const W = six ? sheet.w : 4, H = six ? sheet.h : 6;
  const page = six
    ? `@page{size:8.5in 11in;margin:0}.sheet{display:grid;grid-template-columns:repeat(2,${W}in);grid-auto-rows:${H}in;column-gap:${sheet.gapX}in;row-gap:${sheet.gapY}in;padding:${sheet.top}in 0 0 ${sheet.left}in;page-break-after:always;box-sizing:border-box;width:8.5in;height:11in;overflow:hidden}.lab{width:${W}in;height:${H}in}`
    : "@page{size:4in 6in;margin:0}.lab{width:4in;height:6in;page-break-after:always;justify-content:center}";
  let body = "";
  if (six) { const cells = [...Array(Math.max(0, (sheet.start || 1) - 1)).fill(null), ...labels]; for (let i = 0; i < cells.length; i += 6) body += `<div class="sheet">${cells.slice(i, i + 6).map((n) => n ? one(n) : `<div class="lab blank"></div>`).join("")}</div>`; }
  else body = labels.map(one).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Pallet labels ${esc(cid)}</title><style>${page}
    *{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font-family:Arial,Helvetica,sans-serif}
    .lab{box-sizing:border-box;padding:0.14in 0.16in;overflow:hidden;display:flex;flex-direction:column}.blank{visibility:hidden}
    .c{text-align:center}.tt{font-size:10px;font-weight:bold;margin-bottom:2px}
    .ph{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #000;line-height:1.1}.ph .fba{font-size:18px;font-weight:bold}.ph .pn{font-size:18px}
    .two{display:grid;grid-template-columns:1fr 1.2fr;gap:8px;font-size:9.5px;line-height:1.2;margin:3px 0}.two .big{font-size:14px}
    .bar{background:#000;color:#fff;font-weight:bold;font-size:8.5px;padding:1px 4px;white-space:nowrap;overflow:hidden}
    .pb{display:flex;justify-content:space-between;align-items:flex-start;margin-top:8px;gap:8px}.pb svg{display:block;margin:0 auto}
    .cid{font-size:11px;margin-top:3px;border-bottom:1px solid #000;padding-bottom:6px;min-width:2.4in}
    @media screen{body{background:#eee}.sheet,.lab{background:#fff;margin:12px auto;outline:1px dashed #bbb}.sheet .lab{margin:0;outline:1px dotted #ccc}}</style></head><body>${body}</body></html>`;
}

// Box label document (FBA carton labels) — used by the shipment page and Warehouse scanning
function boxLabelHtml(bw, { s, planName, from, to, labels, six, sheet = {} }) {
  // barcodes at a fixed bar width (no stretching): every bar/module is exactly X inches, like 9Yard's labels
  const svgX = (opts, X, maxW, fixedH) => {
    try {
      let sv = bw.toSVG({ ...opts, scale: 1 });
      const vb = (sv.match(/viewBox="([^"]+)"/) || [])[1]?.split(/\s+/).map(Number) || [0, 0, 100, 30];
      let x = X; if (vb[2] * x > maxW) x = maxW / vb[2];
      const wIn = (vb[2] * x).toFixed(3), hIn = (fixedH ?? vb[3] * x).toFixed(3);
      sv = sv.replace(/<svg ([^>]*?)width="[^"]*"\s*height="[^"]*"/, "<svg $1").replace("<svg ", `<svg width="${wIn}in" height="${hIn}in" style="width:${wIn}in;height:${hIn}in" shape-rendering="crispEdges" preserveAspectRatio="${fixedH ? "none" : "xMidYMid meet"}" `);
      return sv;
    } catch (e) { return `<p style="color:red">Barcode error: ${esc(e.message || e)}</p>`; }
  };
  const W = six ? sheet.w : 4, H = six ? sheet.h : 6;
  // compact layout for the smaller 6-up label
  const k = six ? Math.min(1, H / 5.2) : 1;
  const page = six
    ? `@page{size:8.5in 11in;margin:0}.sheet{display:grid;grid-template-columns:repeat(2,${W}in);grid-auto-rows:${H}in;column-gap:${sheet.gapX}in;row-gap:${sheet.gapY}in;padding:${sheet.top}in 0 0 ${sheet.left}in;page-break-after:always;box-sizing:border-box;width:8.5in;height:11in;overflow:hidden}.lab{width:${W}in;height:${H}in}`
    : "@page{size:4in 6in;margin:0}.lab{width:4in;height:6in;page-break-after:always}";
  const pdfH = (six ? Math.max(0.6, H * 0.24) : 1.15).toFixed(2), c128H = (six ? Math.max(0.35, H * 0.12) : 0.7).toFixed(2), bcW = (W - 0.5).toFixed(2);
  return (`<!doctype html><html><head><meta charset="utf-8"><title>Box labels ${esc(s.confirmationId)}</title>
    <style>${page}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:${Math.round(100 * k)}%}.lab{box-sizing:border-box;padding:${six ? 0.1 : 0.15}in;overflow:hidden;display:flex;flex-direction:column}.blank{visibility:hidden}
    .c{text-align:center}.tiny{font:9px 'Courier New',monospace}.bar{background:#000;color:#fff;font-weight:bold;padding:2px 6px;display:flex;justify-content:space-between;font-size:13px}
    .two{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:10.5px;margin:4px 0;border-top:2px solid #000;padding-top:3px}.two b.big{font-size:20px}
    .hd{display:flex;justify-content:space-between;align-items:center;border-top:2px solid #000;margin-top:2px}.hd .fba{font:bold 18px 'Courier New',monospace}
    .ct{font:bold 10px 'Courier New',monospace;border-top:2px solid #000;padding-top:3px;margin-top:auto;text-align:right}svg{display:block;margin:0 auto}
    ${six ? ".two{font-size:9px;margin:2px 0}.two b.big{font-size:15px}.bar{font-size:11px;padding:1px 5px}.hd .fba{font-size:14px}.ct{font-size:8.5px}" : ""}
    @media screen{body{background:#eee}.sheet,.lab{background:#fff;margin:12px auto;outline:1px dashed #bbb}.sheet .lab{margin:0;outline:1px dotted #ccc}}</style>
    </head><body>
    ${(() => {
      const one = (l) => `<div class="lab">
      <div class="c">${svgX({ bcid: "pdf417", text: l.twoD, columns: 4, rowmult: 3, paddingwidth: 2, paddingheight: 2 }, 0.019, Number(bcW))}</div><div class="tiny c">${esc(l.twoD.length > 70 ? l.twoD.slice(0, 70) + "…" : l.twoD)}</div>
      <div class="c" style="font-size:9px;font-weight:bold;letter-spacing:.5px">PLEASE LEAVE THIS LABEL UNCOVERED</div>
      <div class="hd"><span class="fba">FBA</span><span class="bar" style="flex:1;margin-left:10px;min-height:1.15em"></span></div>
      <div class="two"><div>SHIP FROM:<br><b>${esc(from.name || "")}</b><br>${esc(from.addressLine1 || "")}${from.addressLine2 ? " " + esc(from.addressLine2) : ""}<br>${esc(from.city || "")} ${esc(from.stateOrProvinceCode || "")} ${esc(from.postalCode || "")} ${esc(from.countryCode || "")}</div>
        <div>SHIP TO:<br><b class="big">${esc(s.warehouse || to.name || "")}</b><br>${esc(to.addressLine1 || "")}${to.addressLine2 ? " " + esc(to.addressLine2) : ""}<br>${esc(to.city || "")} ${esc(to.stateOrProvinceCode || "")} ${esc(to.postalCode || "")}</div></div>
      <div class="bar"><span>${esc(s.name || planName)}</span></div>
      <div class="c" style="font:bold 10px 'Courier New',monospace;margin-top:4px">Purchase Order / Shipment ID</div>
      <div class="c">${code128Svg(l.boxId, 1 / 90, 0.55, 10)}</div><div class="c" style="font:bold ${six ? 11 : 13}px Arial">${esc(l.boxId)}</div>
      <div class="ct">${esc(l.contents)}${l.mixed.length ? `<br>${l.mixed.map(esc).join(" · ")}` : ""}</div></div>`;
      if (!six) return labels.map(one).join("");
      const cells = [...Array(sheet.start - 1).fill(null), ...labels];
      let out = "";
      for (let i = 0; i < cells.length; i += 6) out += `<div class="sheet">${cells.slice(i, i + 6).map((l) => l ? one(l) : `<div class="lab blank"></div>`).join("")}</div>`;
      return out;
    })()}
    </body></html>`);
}

function loadBarcodes() {
  if (window.bwipjs) return Promise.resolve(window.bwipjs);
  if (!barcodeLib) barcodeLib = new Promise((res, rej) => {
    const sc = document.createElement("script");
    sc.src = "/bwip-js-min.js";
    sc.onload = () => (window.bwipjs ? res(window.bwipjs) : rej(new Error("barcode library missing")));
    sc.onerror = () => { barcodeLib = null; rej(new Error("barcode library failed to load")); };
    document.head.appendChild(sc);
  });
  return barcodeLib;
}

async function shipStep(id, action, args = {}) {
  const m = modal(`<div class="row" style="gap:12px"><span class="spinner"></span><div><b>Working with Amazon…</b><div class="small muted">This can take a minute or two. Please keep this page open.</div></div></div>`);
  try { return await api("POST", `/ship/plans/${id}/step`, { action, ...args }); }
  finally { m.close(); }
}

function pasteBox(onDone, title = "New shipment", button = "Create shipment") {
  const m = modal(`<h2>${title}</h2>
    <p class="small muted">Paste one product per line: <span class="mono">SKU [tab] quantity</span> — straight from a spreadsheet works. ASIN or FNSKU instead of SKU is fine too.</p>
    <textarea id="pt" rows="10" class="mono" placeholder="MrM 12OZ Foam Cups 100 PK w Lids&#9;180"></textarea>
    <div id="pv" style="margin-top:10px"></div>
    <div class="foot"><button data-close>Cancel</button><button id="pchk">Check</button><button class="primary" id="pok" disabled>${button}</button></div>`, true);
  let parsed = null;
  const check = async () => {
    parsed = await api("POST", "/ship/parse", { text: $("#pt", m.el).value });
    const units = parsed.items.reduce((s, x) => s + x.qty, 0);
    $("#pv", m.el).innerHTML = `${parsed.bad.length ? `<div class="banner bad"><div class="txt"><b>${parsed.bad.length} line(s) need fixing:</b><br>${parsed.bad.map((b) => `<span class="mono">${esc(b.line)}</span> — ${esc(b.reason)}`).join("<br>")}</div></div>` : ""}
      ${parsed.items.length ? `<div class="small"><b class="good">✓ ${parsed.items.length} products · ${fmtN(units)} units</b></div><div class="tbl-wrap" style="max-height:260px"><table class="t"><thead><tr><th>SKU</th><th>ASIN</th><th>FNSKU</th><th class="n">Qty</th><th class="n">Sellable in FBA</th></tr></thead><tbody>
      ${parsed.items.map((x) => `<tr><td class="mono">${esc(x.sku)}</td><td>${esc(x.asin || "")}</td><td class="mono">${esc(x.fnsku || "")}</td><td class="n"><b>${fmtN(x.qty)}</b></td><td class="n">${fmtN(x.fulfillable)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
    $("#pok", m.el).disabled = !parsed.items.length || parsed.bad.length > 0;
  };
  $("#pchk", m.el).onclick = () => check().catch((e) => toast(e.message, true));
  $("#pt", m.el).addEventListener("input", debounce(() => check().catch(() => {}), 600));
  $("#pok", m.el).onclick = async () => { try { await onDone(parsed.items); m.close(); } catch (e) { toast(e.message, true); } };
}

const SHIP_TABS = [["all", "All"], ["drafts", "Drafts"], ["working", "Working"], ["transit", "In transit"], ["receiving", "Receiving"], ["closed", "Closed"], ["cancelled", "Cancelled"], ["deleted", "Deleted"]];
const tabOf = (r) => r.status === "DELETED" ? "deleted" : r.kind === "plan" ? (r.status === "CANCELLED" ? "cancelled" : "drafts")
  : ["WORKING", "READY_TO_SHIP"].includes(r.status) ? "working" : ["SHIPPED", "IN_TRANSIT", "DELIVERED", "CHECKED_IN"].includes(r.status) ? "transit"
  : r.status === "RECEIVING" ? "receiving" : r.status === "CLOSED" ? "closed" : r.status === "CANCELLED" ? "cancelled" : "working";
const ST_BADGE = { WORKING: "info", READY_TO_SHIP: "info", SHIPPED: "info", IN_TRANSIT: "info", DELIVERED: "info", CHECKED_IN: "info", RECEIVING: "warn", CLOSED: "good", CANCELLED: "bad", DELETED: "bad", ERROR: "bad", DRAFT: "" };
const stLabel = (r) => r.kind === "plan" ? (STATUS_LABEL[r.planStatus]?.[0] || "Draft") : r.status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

PAGES.shipping = async (el, params) => {
  if (params.get("id")) return shipPlanPage(el, Number(params.get("id")));
  if (params.get("fba")) return fbaShipmentPage(el, params.get("fba"));
  el.innerHTML = header("Shipments", "Every FBA shipment on the account, plus drafts made in the MrM System", `<span class="small muted" id="synced"></span>${canShip() ? `<button class="primary" id="plan">Plan shipment</button>` : ""}`) + `<div id="body"><div class="loading"><span class="spinner"></span></div></div>`;
  let data = await GET("/ship/list");
  let tab = params.get("tab") || "all", term = "", openRows = new Set(), sel = new Set(), limit = 150;
  const f = { dest: "", from: "", to: "", by: "", note: "", src: "" };
  const fcs = () => [...new Set(data.rows.map((r) => r.destination).filter(Boolean))].sort();
  const users = () => [...new Set(data.rows.map((r) => r.submittedBy).filter(Boolean))].sort();
  const filtered = () => data.rows.filter((r) => (tab === "all" ? tabOf(r) !== "deleted" : tabOf(r) === tab)
    && (!term || (r.id + " " + r.name + " " + r.destination + " " + (r.note || "") + " " + r.items.map((x) => `${x.sku} ${x.asin || ""} ${x.fnsku || ""}`).join(" ")).toLowerCase().includes(term))
    && (!f.dest || r.destination === f.dest) && (!f.from || (r.created || "") >= f.from) && (!f.to || (r.created || "") <= f.to)
    && (!f.by || r.submittedBy === f.by) && (!f.note || (f.note === "with" ? !!r.note : !r.note))
    && (!f.src || (f.src === "here" ? !!r.planId : !r.planId)));
  const draw = () => {
    $("#synced").textContent = data.syncedAt ? `Synced with Amazon ${ago(data.syncedAt)}` : "Loading shipments from Amazon…";
    const rows = filtered();
    const counts = Object.fromEntries(SHIP_TABS.map(([k]) => [k, data.rows.filter((r) => k === "all" ? tabOf(r) !== "deleted" : tabOf(r) === k).length]));
    $("#body").innerHTML = `<div class="card" style="padding:0 16px"><div class="tabs" style="margin:0">${SHIP_TABS.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? "on" : ""}">${l} <span class="faint">${counts[k]}</span></button>`).join("")}</div></div>
      <div class="card"><div class="row between">
        <div class="row">
          <div class="dd-wrap"><button id="act">Select action ▾</button><div class="dd-menu hidden" id="actmenu">
            ${canShip() ? `<button data-a="draft">Create draft shipment</button>` : ""}
            ${canShip() ? `<button data-a="import">Import shipment from Amazon (by ID)</button>` : ""}
            ${canEdit() ? `<button data-a="sku">Import a SKU from Amazon</button>` : ""}
            ${canShip() ? `<button data-a="cost" ${sel.size ? "" : "disabled"}>Update shipping cost (${sel.size} selected)</button>` : ""}
            <button data-a="exp">Export shipments (spreadsheet)</button>
            <button data-a="expd">Export shipment details (SKU lines)</button>
            ${canShip() ? `<button data-a="sync">Sync with Amazon now</button>` : ""}
          </div></div>
          <input id="q" placeholder="Search shipment ID, name, SKU, ASIN, FNSKU" style="width:300px" value="${esc(term)}">
          <button id="ftog">Filters${Object.values(f).some(Boolean) ? " •" : ""}</button>
        </div>
        <span class="small muted">${rows.length} shipment${rows.length === 1 ? "" : "s"}${sel.size ? ` · ${sel.size} selected` : ""}</span></div>
        <div class="filters ${Object.values(f).some(Boolean) || $("#fbox")?.dataset.open === "1" ? "" : "hidden"}" id="fbox" data-open="${Object.values(f).some(Boolean) ? 1 : 0}" style="margin-top:12px">
          <label class="f">Destination<select data-f="dest"><option value="">All</option>${fcs().map((x) => `<option ${f.dest === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label class="f">Created from<input type="date" data-f="from" value="${f.from}"></label><label class="f">to<input type="date" data-f="to" value="${f.to}"></label>
          <label class="f">Submitted by<select data-f="by"><option value="">Anyone</option>${users().map((x) => `<option ${f.by === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label class="f">Made in<select data-f="src"><option value="">Anywhere</option><option value="here" ${f.src === "here" ? "selected" : ""}>MrM System</option><option value="amazon" ${f.src === "amazon" ? "selected" : ""}>Elsewhere (imported from Amazon)</option></select></label>
          <label class="f">Note<select data-f="note"><option value="">Any</option><option value="with" ${f.note === "with" ? "selected" : ""}>With a note</option><option value="without" ${f.note === "without" ? "selected" : ""}>Without</option></select></label>
          <button id="fclear">Clear filters</button></div></div>
      <div class="card flush"><div class="tbl-wrap tall"><table class="t ship-t"><thead><tr>
        <th><input type="checkbox" id="selall"></th><th></th><th>Shipment</th><th class="n">SKUs</th><th class="n">Qty</th><th>Destination</th><th>Status</th>
        <th class="n">Received</th><th>User note</th><th>Submitted by</th><th class="n">Boxes</th><th>Qty boxed</th><th class="n">Ship cost</th><th></th></tr></thead><tbody>
        ${rows.slice(0, limit).map((r) => {
          const pct = r.units ? Math.round(r.received / r.units * 1000) / 10 : 0;
          const link = r.planId ? `#/shipping?id=${r.planId}` : `#/shipping?fba=${encodeURIComponent(r.id)}`;
          return `<tr class="${openRows.has(r.id) ? "open" : ""} ${r.planId ? "made-here" : ""}"><td><input type="checkbox" data-s="${esc(r.id)}" ${sel.has(r.id) ? "checked" : ""}></td>
            <td><button class="sm" data-x="${esc(r.id)}" title="Show SKUs">${openRows.has(r.id) ? "▾" : "▸"}</button></td>
            <td><a href="${link}"><b class="mono">${esc(r.kind === "plan" ? (r.name || r.id) : r.id)}</b></a>${r.planId ? ` <span class="badge brand" title="Created in the Mr Miracle FBA System">MrM System</span>` : ""}${r.ignore ? ` <span class="badge" title="Left out of inventory numbers${r.ignore.note ? ": " + esc(r.ignore.note) : ""}">Ignored${r.ignore.until >= "9999" ? "" : " until " + esc(r.ignore.until)}</span>` : ""}${r.deducted ? ` <span class="badge good" title="Deducted ${fmtN(r.deducted.units)} units (${fmtC(r.deducted.value)}) from ${esc(r.deducted.warehouse || "")}">Deducted</span>` : ""}<div class="small faint" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.kind === "plan" ? "Draft · " + (r.created || "") : r.name)}</div></td>
            <td class="n">${fmtN(r.skus)}</td><td class="n">${fmtN(r.units)}</td>
            <td class="small">${r.from ? `<span class="faint">${esc(r.from.split(",")[0])} »</span> ` : ""}<b>${esc(r.destination || "—")}</b></td>
            <td><span class="badge ${ST_BADGE[r.status] || ""}">${esc(stLabel(r))}</span></td>
            <td class="n">${r.kind === "plan" ? "—" : `${pct}%`}</td>
            <td class="small" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.note || "")}">${esc(r.note || "")}</td>
            <td class="small">${esc(r.submittedBy || "")}</td>
            <td class="n">${r.boxes == null ? "—" : fmtN(r.boxes)}</td>
            <td>${r.boxed == null ? `<span class="faint small">—</span>` : `<div class="small">${fmtN(r.boxed)} / ${fmtN(r.units)}</div><div class="progress" style="height:5px;width:90px"><div style="width:${r.units ? Math.min(100, r.boxed / r.units * 100) : 0}%;background:${r.boxed >= r.units ? "var(--good)" : "var(--brand-2)"}"></div></div>`}</td>
            <td class="n">${r.shippingCost == null ? "—" : fmt$(r.shippingCost)}</td>
            <td><a class="btn sm" href="${link}">Details</a></td></tr>
            ${openRows.has(r.id) ? `<tr class="sub"><td></td><td colspan="13"><table class="t" style="background:var(--panel-2)"><thead><tr><th>SKU</th><th>ASIN</th><th>FNSKU</th><th>Product</th><th class="n">Shipped</th><th class="n">Received</th></tr></thead><tbody>
              ${r.items.map((x) => `<tr><td class="mono small">${esc(x.sku)}</td><td class="small">${esc(x.asin || "")}</td><td class="mono small">${esc(x.fnsku || "")}</td><td class="small" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.title || "")}</td><td class="n">${fmtN(x.shipped)}</td><td class="n">${fmtN(x.received)}</td></tr>`).join("") || `<tr><td colspan="6" class="faint">SKU lines are still loading from Amazon.</td></tr>`}
              </tbody></table></td></tr>` : ""}`;
        }).join("") || `<tr><td colspan="14" class="empty">${data.rows.length ? "No shipments match." : "Loading your shipments from Amazon — this runs in the background and takes a few minutes the first time."}</td></tr>`}
        </tbody></table></div>${rows.length > limit ? `<div class="row" style="padding:10px"><button id="more">Show more (${rows.length - limit} left)</button></div>` : ""}</div>`;

    $$("[data-tab]").forEach((b) => b.onclick = () => { tab = b.dataset.tab; sel.clear(); draw(); });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250);
    $("#ftog").onclick = () => { $("#fbox").classList.toggle("hidden"); $("#fbox").dataset.open = $("#fbox").classList.contains("hidden") ? "0" : "1"; };
    $$("[data-f]").forEach((i) => i.onchange = () => { f[i.dataset.f] = i.value; draw(); });
    $("#fclear").onclick = () => { Object.keys(f).forEach((k) => f[k] = ""); draw(); };
    $$("[data-x]").forEach((b) => b.onclick = () => { const k = b.dataset.x; openRows.has(k) ? openRows.delete(k) : openRows.add(k); draw(); });
    $$("[data-s]").forEach((c) => c.onchange = () => { c.checked ? sel.add(c.dataset.s) : sel.delete(c.dataset.s); draw(); });
    $("#selall").onchange = () => { if ($("#selall").checked) rows.slice(0, limit).forEach((r) => sel.add(r.id)); else sel.clear(); draw(); };
    if ($("#more")) $("#more").onclick = () => { limit += 300; draw(); };
    $("#act").onclick = (e) => { e.stopPropagation(); $("#actmenu").classList.toggle("hidden"); };
    document.addEventListener("click", () => $("#actmenu")?.classList.add("hidden"), { once: true });
    $$("#actmenu [data-a]").forEach((b) => b.onclick = () => action(b.dataset.a, rows));
  };
  const reload = async () => { data = await GET("/ship/list"); draw(); };
  const newDraft = () => pasteBox(async (items) => {
    const r = await api("POST", "/ship/plans", { name: `Shipment ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`, items });
    location.hash = "#/shipping?id=" + r.id;
  });
  const action = async (a, rows) => {
    $("#actmenu").classList.add("hidden");
    if (a === "draft") return newDraft();
    if (a === "import") {
      const m = modal(`<h2>Import shipment from Amazon</h2><p class="small muted">Enter one or more FBA shipment IDs (any separator). They're added to this list with their SKU lines and kept in sync.</p>
        <textarea id="ids" rows="3" placeholder="FBA19YKN00Q3"></textarea><div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Import</button></div>`);
      $("#ok", m.el).onclick = async () => {
        const ids = $("#ids", m.el).value.toUpperCase().split(/[^A-Z0-9]+/).filter((x) => /^FBA/.test(x));
        if (!ids.length) return toast("Enter a shipment ID starting with FBA.", true);
        let ok = 0; const errs = [];
        for (const id of ids) { try { await api("POST", "/ship/import", { shipmentId: id }); ok++; } catch (e) { errs.push(`${id}: ${e.message}`); } }
        m.close(); toast(`Imported ${ok} shipment${ok === 1 ? "" : "s"}${errs.length ? " · " + errs.join(" · ") : ""}`, !!errs.length); reload();
      };
      return;
    }
    if (a === "sku") {
      const m = modal(`<h2>Import a SKU from Amazon</h2><p class="small muted">Adds a product that isn't in the system yet (or refreshes it) straight from your Amazon listing.</p>
        <input id="sku" style="width:100%" placeholder="Exact seller SKU"><div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Import</button></div>`);
      $("#ok", m.el).onclick = async () => {
        try { const r = await api("POST", "/products/import-sku", { sku: $("#sku", m.el).value }); m.close(); productsCache = null; toast(`Imported ${r.product.sku} (${r.product.asin || "no ASIN"})`); }
        catch (e) { toast(e.message, true); }
      };
      return;
    }
    if (a === "cost") {
      const m = modal(`<h2>Shipping cost for ${sel.size} shipment${sel.size === 1 ? "" : "s"}</h2><label class="f">Cost per shipment ($) — leave empty to clear<input id="c" type="number" step="0.01"></label>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Save</button></div>`);
      $("#ok", m.el).onclick = async () => { await api("POST", "/ship/costs", { ids: [...sel], cost: $("#c", m.el).value }); m.close(); toast("Saved"); reload(); };
      return;
    }
    if (a === "exp") {
      return downloadCsv(`shipments-${todayLA()}.csv`, ["Shipment ID", "Name", "Status", "Created", "Ship from", "Destination", "SKUs", "Units", "Received", "Received %", "Boxes", "Qty boxed", "Shipping cost", "Value", "Submitted by", "Note", "Box content source"],
        rows.map((r) => [r.kind === "plan" ? r.name : r.id, r.name, stLabel(r), r.created, r.from, r.destination, r.skus, r.units, r.received, r.units ? Math.round(r.received / r.units * 1000) / 10 : "", r.boxes ?? "", r.boxed ?? "", r.shippingCost ?? "", r.value ? Math.round(r.value * 100) / 100 : "", r.submittedBy, r.note, r.boxSource || ""]));
    }
    if (a === "expd") {
      const out = [];
      for (const r of rows) for (const x of r.items) out.push([r.kind === "plan" ? r.name : r.id, r.name, stLabel(r), r.created, r.destination, x.sku, x.asin || "", x.fnsku || "", x.title || "", x.shipped, x.received, x.price ?? "", x.price ? Math.round(x.price * x.shipped * 100) / 100 : ""]);
      return downloadCsv(`shipment-details-${todayLA()}.csv`, ["Shipment ID", "Name", "Status", "Created", "Destination", "SKU", "ASIN", "FNSKU", "Product", "Qty shipped", "Qty received", "Price", "Value"], out);
    }
    if (a === "sync") { await api("POST", "/ship/sync", {}); toast("Syncing with Amazon — refresh in a minute."); }
  };
  if ($("#plan")) $("#plan").onclick = newDraft;
  draw();
};

async function fbaShipmentPage(el, sid) {
  let r;
  try { r = await GET(`/ship/fba/${encodeURIComponent(sid)}`); }
  catch (e) { el.innerHTML = header(esc(sid)) + `<div class="banner bad"><div class="txt">${esc(e.message)}</div></div><a class="btn" href="#/shipping">← All shipments</a>`; return; }
  const pct = r.units ? Math.round(r.received / r.units * 1000) / 10 : 0;
  el.innerHTML = header(esc(r.id), `${esc(r.name)} · <span class="badge ${ST_BADGE[r.status] || ""}">${esc(stLabel(r))}</span>`,
    `<a class="btn" href="#/shipping">← All shipments</a>${canShip() ? `<button id="note">Note</button><button id="cost">Shipping cost</button><button id="ign">${r.ignore ? "Ignored in inventory…" : "Ignore in inventory…"}</button>` : ""}<button id="ul">FNSKU labels (Letter)</button>`) + `
    ${r.ignore ? `<div class="banner info"><div class="txt"><b>Ignored in inventory ${r.ignore.until >= "9999" ? "until turned off" : `until ${esc(r.ignore.until)}`}</b> — its units aren't counted as reserved, in transit or inbound on the product pages and Inventory status${r.ignore.note ? ` · ${esc(r.ignore.note)}` : ""}${r.ignore.by ? ` <span class="faint">(${esc(r.ignore.by)})</span>` : ""}</div></div>` : ""}
    <div class="card sumbar"><div class="sumgrid">
      <div><div class="sm-k">Shipment ID</div><div class="sm-v mono">${esc(r.id)}</div><div class="sm-k">Shipment name</div><div class="sm-v">${esc(r.name)}</div><div class="sm-k">Shipping cost</div><div class="sm-v">${r.shippingCost == null ? "—" : fmt$(r.shippingCost)}</div></div>
      <div><div class="sm-k">Ship from</div><div class="sm-v">${esc(r.from || "—")}</div><div class="sm-k">Deduct from</div><div class="sm-v" id="deduct-slot"><span class="faint small">…</span></div></div>
      <div><div class="sm-k">Ship to</div><div class="sm-v"><b>${esc(r.destination || "—")}</b></div><div class="sm-k">Created</div><div class="sm-v">${esc(r.created || "—")}</div></div>
      <div class="sm-tbl"><div class="sm-k" style="grid-column:1/-1">Shipment content</div><span>SKUs</span><b>${fmtN(r.skus)}</b><span>Units</span><b>${fmtN(r.units)}</b><span>Received</span><b>${fmtN(r.received)} (${pct}%)</b><span>Total value</span><b>${fmt$(r.value)}</b></div>
      <div class="sm-tbl"><span>Label prep</span><b>${esc((r.labelPrep || "").replace(/_/g, " ").toLowerCase())}</b><span>Box content</span><b>${esc((r.boxSource || "").toLowerCase())}</b><span>Submitted by</span><b>${esc(r.submittedBy || "—")}</b><span>Note</span><b>${esc(r.note || "")}</b></div>
    </div></div>
    <div class="card flush"><div class="card-h"><h2>SKUs</h2></div><div id="t"></div></div>`;
  table($("#t"), [
    { k: "sku", l: "Product", f: (x) => prodCell({ sku: x.sku, asin: x.asin, title: x.title }), cls: "prod" },
    { k: "fnsku", l: "FNSKU", f: (x) => `<span class="mono">${esc(x.fnsku || "")}</span>` },
    { k: "shipped", l: "Shipped", n: 1, f: (x) => fmtN(x.shipped) },
    { k: "received", l: "Received", n: 1, f: (x) => `<span class="${x.received >= x.shipped ? "good" : x.received ? "warn" : ""}">${fmtN(x.received)}</span>` },
    { k: "diff", l: "Difference", n: 1, f: (x) => x.received - x.shipped ? `<span class="bad">${fmtN(x.received - x.shipped)}</span>` : "0", sort: (x) => x.received - x.shipped },
    { k: "lab", l: "", noSort: 1, f: (x) => `<button class="sm" data-lab="${esc(x.sku)}" data-q="${x.shipped}">FNSKU labels</button>` },
  ], r.items, { sort: "shipped", tall: false, after: (t) => $$("[data-lab]", t).forEach((b) => b.onclick = () => window.open(`/api/labels/units?sku=${encodeURIComponent(b.dataset.lab)}&qty=${b.dataset.q}&type=letter`, "_blank")) });
  $("#ul").onclick = () => r.items.forEach((x, i) => setTimeout(() => window.open(`/api/labels/units?sku=${encodeURIComponent(x.sku)}&qty=${x.shipped}&type=letter`, "_blank"), i * 400));
  const edit = (k, label, cur, isNum) => {
    const m = modal(`<h2>${label}</h2>${isNum ? `<input id="v" type="number" step="0.01" style="width:100%" value="${cur ?? ""}">` : `<textarea id="v" rows="4">${esc(cur || "")}</textarea>`}<div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Save</button></div>`);
    $("#ok", m.el).onclick = async () => { await api("PUT", `/ship/fba/${encodeURIComponent(sid)}`, { [k]: $("#v", m.el).value }); m.close(); fbaShipmentPage(el, sid); };
  };
  if ($("#note")) $("#note").onclick = () => edit("note", "Note", r.note);
  if ($("#cost")) $("#cost").onclick = () => edit("shippingCost", "Shipping cost ($)", r.shippingCost, true);
  if ($("#ign")) $("#ign").onclick = () => {
    const ig = r.ignore, forever = ig && ig.until >= "9999";
    const m = modal(`<h2>Ignore in inventory</h2>
      <p class="small muted">Use this for stock that never passes through your warehouse — for example going straight from the vendor to Amazon and already counted on its purchase order. While ignored, this shipment's units are left out of <b>In shipments</b> and <b>In transit to FBA</b> on the product pages, and out of the inbound numbers on <b>Inventory status</b>.</p>
      <div class="stack">
        <label class="opt-card"><input type="radio" name="iu" value="date" ${!forever ? "checked" : ""}><div><b>Until a date</b><div class="row" style="margin-top:6px"><input type="date" id="iu-d" value="${esc(ig && !forever ? ig.until : "")}"></div></div></label>
        <label class="opt-card"><input type="radio" name="iu" value="forever" ${forever ? "checked" : ""}><div><b>Until I turn it off</b></div></label>
      </div>
      <label class="f" style="margin-top:10px">Note (optional)<input id="iu-n" value="${esc(ig?.note || "")}" placeholder="e.g. same as PO 1954 — vendor ships direct"></label>
      <div class="foot">${ig ? `<button class="danger" id="iu-off">Stop ignoring</button>` : ""}<button data-close>Cancel</button><button class="primary" id="iu-ok">Ignore</button></div>`);
    $("#iu-d", m.el).onfocus = () => { $('[name=iu][value=date]', m.el).checked = true; };
    const put = async (v) => { try { await api("PUT", `/ship/fba/${encodeURIComponent(sid)}`, v); m.close(); toast(v.ignoreUntil ? "Ignored in inventory" : "Counted in inventory again"); fbaShipmentPage(el, sid); } catch (e) { toast(e.message, true); } };
    $("#iu-ok", m.el).onclick = () => {
      const mode = $('[name=iu]:checked', m.el).value, d = $("#iu-d", m.el).value;
      if (mode === "date" && !d) return toast("Pick a date.", true);
      put({ ignoreUntil: mode === "forever" ? "forever" : d, ignoreNote: $("#iu-n", m.el).value });
    };
    if ($("#iu-off", m.el)) $("#iu-off", m.el).onclick = () => put({ ignoreUntil: "" });
  };
  deductSlot($("#deduct-slot"), { fbaId: r.id }, () => fbaShipmentPage(el, sid));
}

async function shipPlanPage(el, id) {
  let p = await GET(`/ship/plans/${id}`);
  const defaults = await GET("/ship/defaults").catch(() => ({}));
  const run = async (action, args, confirmTitle, confirmHtml, okLabel) => {
    if (confirmTitle && !await confirmBox(confirmTitle, confirmHtml, okLabel)) return;
    try { p = await shipStep(id, action, args); toast("Done"); }
    catch (e) { toast(e.message.split("\n")[0], true); p = await GET(`/ship/plans/${id}`); }
    render();
  };
  let pending = null, prepInfo = null;   // unsent product edits; prep details from Seller Central
  const addedInfo = new Map();
  const labelUrl = (sid, kind) => `/api/ship/plans/${id}/labels?shipmentId=${encodeURIComponent(sid)}&kind=${kind}`;
  const render = async () => {
    const cur = STATUS_STEP[p.status] || "plan";
    const curIdx = SHIP_STEPS.findIndex(([k]) => k === cur);
    const [sl, sc] = STATUS_LABEL[p.status] || [p.status, ""];
    const d = p.data || {};
    const units = p.items.reduce((s, i) => s + i.qty, 0);
    const fbaIds = (d.shipments || []).map((x) => x.confirmationId).filter(Boolean);
    const hasFbaId = fbaIds.length > 0;
    const editable = p.status === "draft" ? canShip() : canSpend() && ["creating", "targeting", "found"].includes(p.status) && !d.placementOptionId;
    if (!editable) pending = null;
    el.innerHTML = header(esc(fbaIds.length ? fbaIds.join(" + ") : p.name), `${fbaIds.length && p.name !== fbaIds.join(" + ") ? esc(p.name) + " · " : ""}<span class="badge ${sc}">${sl}</span> · ${p.items.length} products · ${fmtN(units)} units · target <b>${esc((d.target?.warehouses || [d.target?.warehouse || "HEA2"]).join(", "))}</b>${p.inbound_plan_id ? ` · <a target="_blank" rel="noopener" href="https://sellercentral.amazon.com/fba/sendtoamazon?wf=${encodeURIComponent(p.inbound_plan_id)}">Seller Central</a>` : ""}`,
      `<a class="btn" href="#/shipping">← All shipments</a><button id="pick">Pick list</button><button id="ul">FNSKU labels (Letter)</button>
       ${canSpend() && !["cancelled", "deleted"].includes(p.status) && p.inbound_plan_id ? `<button class="danger" id="cancel">${hasFbaId ? "Cancel in Amazon" : "Delete"}</button>` : ""}
       ${canSpend() && (p.status === "draft" || p.status === "cancelled") ? `<button class="danger" id="del">Delete</button>` : ""}`) + `
      <div id="sumbar"></div>
      <div class="steps">${SHIP_STEPS.map(([k, l], i) => `<span class="st ${p.status === "cancelled" ? "" : i < curIdx || p.status === "confirmed" ? "done" : i === curIdx ? "cur" : ""}">${l}</span>`).join("")}</div>
      ${d.sourceFix?.error ? `<div class="banner bad"><div class="txt" style="white-space:pre-wrap"><b>The ship-from address couldn't be switched back to ${esc(p.address?.city || "your address")}.</b> These shipments were found by searching from ${esc(d.probeAddress?.city || "another city")}. Fix the ship-from in Seller Central before booking a carrier.\n${esc(d.sourceFix.error)}</div></div>` : ""}
      ${p.last_error ? `<div class="banner bad"><div class="txt" style="white-space:pre-wrap"><b>Amazon reported a problem:</b>\n${esc(p.last_error)}</div></div>` : ""}
      <div id="stepbox"></div>
      <div class="card flush"><div class="card-h"><h2>Products</h2>${editable ? `<div class="row"><button id="addp" class="primary">+ Add product</button><button id="paste">Paste lines</button></div>` : ""}</div>
        ${pending ? `<div class="banner warn" style="margin:0 14px 10px"><div class="txt"><b>Products changed — not sent to Amazon yet.</b> Amazon can't edit a plan's products, so saving cancels the current plan in Seller Central (no charge — no warehouse confirmed yet) and sends it again with this list. The warehouse search starts over.</div>
          <div class="row"><button id="pdis">Discard</button><button class="primary" id="psave">Save &amp; resend to Amazon</button></div></div>` : ""}
        <div id="items"></div></div>`;
    drawSummary();
    if (pending && prepInfo && pending.some((x) => !prepInfo[x.sku]) && !prepInfo._loading) { // new products: fetch their prep too
      prepInfo._loading = 1; GET(`/ship/plans/${id}/prep?skus=${encodeURIComponent(pending.map((x) => x.sku).join(","))}`).then((r) => { prepInfo = { ...prepInfo, ...r, _loading: 0 }; if ($("#items")) render(); }).catch(() => {});
    }
    if (prepInfo === null && p.items.length) { prepInfo = {}; GET(`/ship/plans/${id}/prep`).then((r) => { prepInfo = r || {}; if ($("#items")) render(); }).catch(() => { prepInfo = { _err: 1 }; }); }
    const shownItems = pending || p.items;
    table($("#items"), [
      { k: "sku", l: "Product", f: (i) => prodCell({ ...i, asin: i.asin || i.cur_asin }), cls: "prod" },
      { k: "fnsku", l: "FNSKU", f: (i) => `<span class="mono">${esc(i.fnsku || i.cur_fnsku || "")}</span>` },
      { k: "fulfillable", l: "Sellable in FBA", n: 1, f: (i) => fmtN(i.fulfillable) },
      { k: "box", l: "Usual box", f: (i) => i.units_per_box ? `<span class="small">${i.units_per_box}/box · ${i.length}×${i.width}×${i.height} in · ${i.weight} lb</span>` : `<span class="faint small">—</span>` },
      { k: "prep", l: "Prep (Seller Central)", noSort: 1, f: (i) => { const x = prepInfo?.[i.sku]; if (!x) return `<span class="faint small">${prepInfo?._err ? "—" : "…"}</span>`;
        return `<span class="small">${esc(x.prepCategory ? x.prepCategory.replace(/_/g, " ").toLowerCase() : "not set")}${(x.prepTypes || []).length ? ` · ${esc(x.prepTypes.map((t) => t.replace(/^ITEM_/, "").replace(/_/g, " ").toLowerCase()).join(", "))}` : ""}</span>
          <div class="small faint">label: ${esc(x.labelOwner.toLowerCase())} · prep: ${esc(x.prepOwner.toLowerCase())}</div>${canSpend() ? `<button class="sm" data-prep="${esc(i.sku)}">Edit prep</button>` : ""}`; } },
      { k: "qty", l: "Qty", n: 1, f: (i) => editable ? `<input class="w-num" type="number" min="0" data-q="${esc(i.sku)}" value="${i.qty}">` : `<b>${fmtN(i.qty)}</b>` },
      { k: "lab", l: "FNSKU labels", noSort: 1, f: (i) => `<button class="sm" data-lab="${esc(i.sku)}">Print ${fmtN(i.qty)}</button>` },
      { k: "x", l: "", noSort: 1, f: (i) => editable ? `<button class="sm danger" data-rm="${esc(i.sku)}">Remove</button>` : "" },
    ], shownItems, {
      sort: "sku", dir: 1, tall: false, after: (t) => {
        $$("[data-prep]", t).forEach((b) => b.onclick = () => editPrep(b.dataset.prep));
        $$("[data-lab]", t).forEach((b) => b.onclick = () => window.open(`/api/ship/plans/${id}/unit-labels?sku=${encodeURIComponent(b.dataset.lab)}&type=letter`, "_blank"));
        $$("[data-q]", t).forEach((i) => i.onchange = () => saveItems(shownItems.map((x) => ({ sku: x.sku, qty: x.sku === i.dataset.q ? Number(i.value) : x.qty }))));
        $$("[data-rm]", t).forEach((b) => b.onclick = () => saveItems(shownItems.filter((x) => x.sku !== b.dataset.rm).map((x) => ({ sku: x.sku, qty: x.qty }))));
      },
    });
    // draft: saved straight away. In Amazon already (no FBA ID yet): collected here, then "Save & resend"
    const saveItems = async (items) => {
      items = items.filter((x) => x.qty > 0);
      if (p.status !== "draft") {
        const info = new Map([...addedInfo.values(), ...p.items, ...(pending || [])].map((x) => [x.sku, x]));
        pending = items.map((x) => ({ ...(info.get(x.sku) || { sku: x.sku }), sku: x.sku, qty: x.qty }));
        return render();
      }
      try { p = await api("PUT", `/ship/plans/${id}/items`, { items }); if (items.some((x) => prepInfo && !prepInfo[x.sku])) prepInfo = null; render(); } catch (e) { toast(e.message, true); }
    };
    const addLines = (add) => {
      const m = new Map(shownItems.map((x) => [x.sku, x.qty]));
      for (const a of add) m.set(a.sku, (m.get(a.sku) || 0) + a.qty);
      return saveItems([...m].map(([sku, qty]) => ({ sku, qty })));
    };
    if ($("#paste")) $("#paste").onclick = () => pasteBox(async (add) => {
      for (const a of add) addedInfo.set(a.sku, a);
      await addLines(add);
    }, "Add products", "Add to shipment");
    if ($("#addp")) $("#addp").onclick = () => {
      const m = modal(`<h2>Add a product</h2><div class="form-grid">
        <label class="f" style="grid-column:1/-1">SKU or ASIN<input id="ap-id" placeholder="MrM 12OZ Foam Cups 100 PK w Lids or B0CXW4Z463"></label>
        <label class="f">Quantity (units)<input id="ap-q" type="number" min="1"></label></div><div id="ap-r" class="small" style="margin-top:6px"></div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ap-ok">Add</button></div>`);
      $("#ap-id", m.el).focus();
      $("#ap-ok", m.el).onclick = async () => {
        const term = $("#ap-id", m.el).value.trim(), q = Math.round(Number($("#ap-q", m.el).value));
        if (!term || !(q > 0)) return toast("Enter a SKU or ASIN and a quantity.", true);
        try {
          const r = await api("POST", "/ship/parse", { text: `${term}\t${q}` });
          if (!r.items.length) { $("#ap-r", m.el).innerHTML = `<span class="bad">${esc(r.bad[0]?.reason || "Not found.")}</span>`; return; }
          for (const a of r.items) addedInfo.set(a.sku, a);
          m.close(); await addLines(r.items.map((x) => ({ sku: x.sku, qty: x.qty })));
          toast(`Added ${r.items.map((x) => x.sku).join(", ")}`);
        } catch (e) { toast(e.message, true); }
      };
    };
    if ($("#pdis")) $("#pdis").onclick = () => { pending = null; render(); };
    if ($("#psave")) $("#psave").onclick = async () => {
      if (!await confirmBox("Send the new product list to Amazon?", `<p><b>${pending.length}</b> products · <b>${fmtN(pending.reduce((a, x) => a + x.qty, 0))}</b> units.</p><p>The current plan is cancelled in Seller Central (no charge) and a new one is created with this list, from the same ship-from address. Then the warehouse search starts again.</p>`, "Save & resend")) return;
      const b = $("#psave"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Sending to Amazon…`;
      try { p = await shipStep(id, "edit_items", { items: pending.map((x) => ({ sku: x.sku, qty: x.qty })) }); pending = null; prepInfo = null; toast("Sent to Amazon with the new products"); }
      catch (e) { toast(e.message.split("\n")[0], true); p = await GET(`/ship/plans/${id}`); if (p.status === "draft") pending = null; }
      render();
    };
    const editPrep = (sku) => {
      const x = prepInfo?.[sku] || {}, cur = x.allPrepTypes || x.prepTypes || [];
      const m = modal(`<h2>Prep — ${esc(sku)}</h2><p class="small muted">Saved in Seller Central for this SKU, so every new shipment uses it. Amazon checks that the prep types fit the category and says if they don't.${p.inbound_plan_id && !hasFbaId ? " This shipment's plan in Amazon keeps the old prep until its products are sent again." : ""}</p>
        <div class="form-grid"><label class="f" style="grid-column:1/-1">Prep category<select id="pc">${PREP_CATS.map((c) => `<option value="${c}" ${c === (x.prepCategory || "NONE") ? "selected" : ""}>${c.replace(/_/g, " ").toLowerCase()}</option>`).join("")}</select></label></div>
        <div class="small" style="margin:10px 0 4px"><b>Prep types</b></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">${PREP_TYPES.map((t) => `<label class="chk small"><input type="checkbox" value="${t}" ${cur.includes(t) || (!cur.filter((c) => c !== "ITEM_LABELING").length && t === "ITEM_NO_PREP") ? "checked" : ""}> ${t.replace(/^ITEM_/, "").replace(/_/g, " ").toLowerCase()}</label>`).join("")}</div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="pk">Save to Seller Central</button></div>`);
      $("#pc", m.el).onchange = () => { const sug = PREP_SUGGEST[$("#pc", m.el).value]; if (sug) $$("input[type=checkbox]", m.el).forEach((c) => c.checked = sug.includes(c.value) || (c.value === "ITEM_LABELING" && c.checked)); };
      $("#pk", m.el).onclick = async () => {
        const types = $$("input[type=checkbox]:checked", m.el).map((c) => c.value);
        const b = $("#pk", m.el); b.disabled = true; b.textContent = "Saving in Seller Central…";
        try { prepInfo = await api("POST", `/ship/plans/${id}/prep`, { items: [{ sku, prepCategory: $("#pc", m.el).value, prepTypes: types }] }); m.close(); toast("Prep saved in Seller Central"); render(); }
        catch (e) { b.disabled = false; b.textContent = "Save to Seller Central"; toast(e.message.split("\n")[0], true); }
      };
    };
    $("#ul").onclick = () => window.open(`/api/ship/plans/${id}/unit-labels?type=letter`, "_blank");
    $("#pick").onclick = () => {
      const w = window.open("", "_blank");
      w.document.write(`<!doctype html><title>Pick list – ${esc(p.name)}</title><style>body{font:13px Arial;margin:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px;text-align:left}td.n{text-align:right;font-weight:bold;font-size:15px}.b{width:24px}</style>
        <h2>${esc(p.name)}</h2><p>${p.items.length} products · ${fmtN(units)} units · printed ${new Date().toLocaleString()}</p>
        <table><tr><th class="b">✓</th><th>SKU</th><th>ASIN</th><th>FNSKU</th><th>Product</th><th>Usual box</th><th>Qty</th></tr>
        ${p.items.map((i) => `<tr><td></td><td>${esc(i.sku)}</td><td>${esc(i.asin || "")}</td><td>${esc(i.fnsku || "")}</td><td>${esc(i.title || "")}</td><td>${i.units_per_box ? `${i.units_per_box}/box` : ""}</td><td class="n">${i.qty}</td></tr>`).join("")}
        </table><script>window.print()<\/script>`);
      w.document.close();
    };
    if ($("#cancel")) $("#cancel").onclick = () => hasFbaId
      ? run("cancel", {}, "Cancel this shipment in Amazon?", "The inbound plan and its shipments are cancelled in Seller Central. This can't be undone.", "Cancel shipment")
      : run("cancel", {}, "Delete this shipment?", "Amazon hasn't given it an FBA shipment ID yet, so its plan in Seller Central is cancelled (no charge) and the shipment is marked <b>Deleted</b>. It's hidden from All — you can still find it under the Deleted tab.", "Delete shipment");
    if ($("#del")) $("#del").onclick = async () => {
      if (!await confirmBox("Delete this shipment?", "It's removed from this system.", "Delete")) return;
      await api("DELETE", `/ship/plans/${id}`); location.hash = "#/shipping";
    };
    const box = $("#stepbox");
    if (p.status === "draft" || p.status === "creating") drawPlan(box, d);
    else if (p.status === "targeting" || p.status === "found") drawFind(box, d);
    else if (p.status === "boxes") drawBoxes(box, d);
    else if (p.status === "freight") drawFreight(box, d);
    else drawDone(box, d);
  };

  // ---- summary bar (collapsible, like 9Yard) ----
  const drawSummary = () => {
    const d = p.data || {};
    let open = (() => { try { return localStorage.getItem("mm-shipsum") !== "0"; } catch { return true; } })();
    const info = Object.fromEntries(p.items.map((i) => [i.sku, i]));
    const lbs = (i) => i.unit_weight == null ? null : /ounce|oz/i.test(i.weight_unit || "") ? i.unit_weight / 16 : /kilo|kg/i.test(i.weight_unit || "") ? i.unit_weight * 2.20462 : i.unit_weight;
    const cuin = (i) => i.u_long && i.u_med && i.u_short ? i.u_long * i.u_med * i.u_short * (/cent|cm/i.test(i.dim_unit || "") ? 0.0610237 : 1) : null;
    const prepBy = (() => { const o = Object.values(d.itemOwners || {}).map((x) => x.prepOwner); if (!o.length) return "—"; const u = [...new Set(o)]; return u.length > 1 ? "Mixed" : ({ SELLER: "Seller", NONE: "None", AMAZON: "Amazon" }[u[0]] || u[0]); })();
    const shipments = (d.shipments || []).length ? d.shipments : [null];
    const addr = (a) => a ? [esc(a.name || ""), esc([a.addressLine1, a.addressLine2].filter(Boolean).join(" ")), esc([a.city, a.stateOrProvinceCode, a.postalCode].filter(Boolean).join(", ")), esc(a.countryCode || "")].filter(Boolean).join("<br>") : "—";
    const kv = (k, v, edit) => `<div class="sm-k">${k}${edit ? ` <a href="javascript:void 0" class="sm-edit" data-edit="${edit}">EDIT</a>` : ""}</div><div class="sm-v">${v}</div>`;
    const block = (sh) => {
      const items = sh ? (sh.items || []).map((x) => ({ ...info[x.msku], sku: x.msku, qty: x.quantity })) : p.items.map((i) => ({ ...i }));
      const units = items.reduce((a, x) => a + (x.qty || 0), 0);
      const known = (f) => items.every((x) => f(x) != null);
      const skuW = items.reduce((a, x) => a + (lbs(x) || 0) * x.qty, 0);
      const cuft = items.reduce((a, x) => a + (cuin(x) || 0) * x.qty, 0) / 1728;
      const value = items.reduce((a, x) => a + (x.price || 0) * x.qty, 0);
      const boxes = sh ? (d.boxList?.[sh.shipmentId] || []) : [];
      const boxW = boxes.reduce((a, b) => a + (Number(b.weight) || 0), 0);
      const chosen = sh ? (sh.transportOptions || []).find((o) => o.transportationOptionId === sh.selected) : null;
      const shipPrice = d.shippingPrice ?? chosen?.cost ?? null;
      const fee = d.placementFee ?? null;
      return `<div class="sumgrid">
        <div>${kv("Shipment name", esc(sh?.name || p.name), "name")}${kv("Shipment ID", esc(sh?.confirmationId || "—"))}${kv("Amazon reference ID", esc(sh?.amazonReferenceId || "—"))}${kv("Shipping price", fmt$(shipPrice ?? 0), "price")}</div>
        <div>${kv("Ship from", addr(p.address))}${kv("Deduct from", `<div class="deduct-slot"><span class="faint small">…</span></div>`)}</div>
        <div>${kv("Ship to", sh ? `<b>${esc(sh.warehouse || "")}</b><br>${addr(sh.destAddress)}` : `<span class="faint">Not assigned yet — Amazon picks the warehouse in step 2</span>`)}</div>
        <div class="sm-tbl">
          <div class="sm-k" style="grid-column:1/-1">Shipment content</div>
          <span>SKUs</span><b>${fmtN(items.length)}</b><span>Units</span><b>${fmtN(units)}</b>
          <span>Boxes</span><b>${fmtN(boxes.length)}</b>
          <span>SKU weight (lbs)</span><b>${known(lbs) ? fmtN(skuW, 2) : skuW ? fmtN(skuW, 2) + "*" : "—"}</b>
          <span>Box weight (lbs)</span><b>${fmtN(boxW, 2)}</b>
          <span>Received qty</span><b>${sh?.receivedTotal != null ? fmtN(sh.receivedTotal) : "0"}</b>
          <span>Cu ft / CBM</span><b>${cuft ? `${fmtN(cuft, 2)} / ${fmtN(cuft * 0.0283168, 2)}` : "—"}</b>
          <span>Total value</span><b>${fmt$(value)}</b>
          <span>Placement fee</span><b>${fee != null ? fmt$(fee) : "—"}</b>
        </div>
        <div class="sm-tbl">
          <span>Storage type</span><b>Standard</b>
          <span>Created on</span><b>${p.created_at ? new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</b>
          <span>Created by</span><b>${esc(p.created_by || "—")}</b>
          <span>Prep by</span><b>${prepBy}</b>
          <span>Box content source</span><b>${boxes.some((b) => b.printed) ? "2D barcode" : "Interactive"}</b>
          <span>Note</span><b>${d.note ? esc(d.note) : ""} <a href="javascript:void 0" class="sm-edit" data-edit="note">EDIT</a></b>
          <span>Attachments</span><b class="faint">No files yet (coming soon)</b>
          <span>Ignore until</span><b><input type="date" disabled title="Coming soon" style="padding:2px 4px"></b>
        </div></div>`;
    };
    $("#sumbar").innerHTML = `<div class="sumbar card ${open ? "" : "closed"}">
      <div class="row between"><b class="small muted" style="letter-spacing:.04em;text-transform:uppercase">Shipment summary${shipments.length > 1 ? ` · ${shipments.length} shipments` : ""}</b>
        <button class="sm" id="sumtog">${open ? "Hide summary ▲" : "Show summary ▼"}</button></div>
      ${open ? shipments.map((sh, i) => `${i ? '<hr class="sep">' : ""}${block(sh)}`).join("") : ""}</div>`;
    $("#sumtog").onclick = () => { try { localStorage.setItem("mm-shipsum", open ? "0" : "1"); } catch {} drawSummary(); };
    if (p.items.length) deductSlot($("#sumbar .deduct-slot"), { planId: id }, () => render());
    $$("#sumbar [data-edit]").forEach((a) => a.onclick = async () => {
      if (!canShip()) return toast("View only.", true);
      const k = a.dataset.edit;
      const cur = k === "name" ? p.name : k === "note" ? (d.note || "") : (d.shippingPrice ?? "");
      const m = modal(`<h2>${k === "name" ? "Shipment name" : k === "note" ? "Note" : "Shipping price ($)"}</h2>
        ${k === "note" ? `<textarea id="sv" rows="5">${esc(cur)}</textarea>` : `<input id="sv" style="width:100%" ${k === "price" ? 'type="number" step="0.01"' : ""} value="${esc(cur)}">`}
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="sok">Save</button></div>`);
      $("#sok", m.el).onclick = async () => {
        const v = $("#sv", m.el).value;
        try {
          await api("PUT", `/ship/plans/${id}`, k === "name" ? { name: v } : k === "note" ? { note: v } : { shippingPrice: v });
          p = await GET(`/ship/plans/${id}`); m.close(); render();
        } catch (e) { toast(e.message, true); }
      };
    });
  };

  // ---- 1. plan ----
  const drawPlan = async (box, d) => {
    if (!canSpend()) { box.innerHTML = `<div class="card small muted">A manager or admin sends this to Amazon.</div>`; return; }
    const a = { countryCode: "US", ...(p.address || defaults.address || {}) };
    const t = { ...(defaults.target || {}), ...(d.target || {}) };
    let wanted = [...(t.warehouses || ["HEA2"])];
    const known = defaults.warehouses || [];
    const recent = defaults.recentAddresses || [];
    let prepDefault = d.prepDefault || defaults.prepDefault || "NONE";
    const overrides = { ...(d.ownerOverrides || {}) };
    const F = [["name", "Name / contact"], ["companyName", "Company"], ["addressLine1", "Street"], ["addressLine2", "Street line 2"], ["city", "City"],
      ["stateOrProvinceCode", "State / province"], ["postalCode", "ZIP / postal code"], ["countryCode", "Country (2 letters)"], ["phoneNumber", "Phone"], ["email", "Email"]];
    const addrLabel = (x) => [x.addressLine1, x.city, x.stateOrProvinceCode, x.postalCode, x.countryCode].filter(Boolean).join(", ");
    box.innerHTML = `<div class="card"><h2>Warehouses you'll accept</h2>
        <div class="row" id="whsel" style="gap:6px"></div>
        <div class="row" style="margin-top:10px;gap:6px"><span class="small muted">Your warehouses (shipments in the last year):</span><span id="whknown" class="row" style="gap:6px"></span></div>
        <div class="filters" style="margin-top:10px">
          <label class="f">Add another code<input id="whadd" placeholder="e.g. ABE8" style="width:120px;text-transform:uppercase"></label><button id="whaddb">Add</button>
          <label class="f">Accept<select id="tm"><option value="all" ${t.match !== "partial" ? "selected" : ""}>Everything to these warehouses</option><option value="partial" ${t.match === "partial" ? "selected" : ""}>At least part to these warehouses</option></select></label>
          <label class="f">Search again every<select id="th">${[1, 2, 3, 4, 6, 8, 12, 24].map((h) => `<option value="${h}" ${Number(t.everyHours || 2) === h ? "selected" : ""}>${h} hour${h > 1 ? "s" : ""}</option>`).join("")}</select></label>
          <label class="f">Max placement fee ($, optional)<input id="tf" type="number" step="0.01" value="${t.maxFee ?? ""}" style="width:120px"></label></div></div>
      <div class="card"><div class="card-h"><h2>Ship from</h2>${recent.length ? `<label class="row small muted" style="gap:6px">Use a recent address<select id="recent"><option value="">—</option>${recent.map((x, i) => `<option value="${i}">${esc(addrLabel(x))}</option>`).join("")}</select></label>` : ""}</div>
        <div class="form-grid">${F.map(([k, l]) => `<label class="f">${l}<input data-a="${k}" value="${esc(a[k] || "")}"></label>`).join("")}</div>
        <p class="small muted" style="margin-bottom:0">Every field can be changed. Amazon checks the address when the plan is created; if it's rejected, its exact message shows at the top of this page.</p></div>
      <div class="card"><div class="card-h"><h2>Prep & labels</h2>
        <label class="row small" style="gap:6px">When Amazon lets you choose:<select id="pd"><option value="NONE" ${prepDefault === "NONE" ? "selected" : ""}>No prep required</option><option value="SELLER" ${prepDefault === "SELLER" ? "selected" : ""}>Seller does prep</option></select></label></div>
        <p class="small muted" style="margin-top:-4px">Amazon sets a fixed rule for many products (shown with a lock) — those are applied automatically so the plan isn't rejected. You can change the others.</p>
        <div id="preptbl"><div class="loading"><span class="spinner"></span> Asking Amazon for each product's prep rules…</div></div></div>
      <div class="card row between"><span class="small muted">Creates the "Send to Amazon" plan and starts looking for <b id="whsum"></b>. Nothing is charged at this step.</span>
        <button class="primary" id="create">${p.inbound_plan_id ? "Continue in Amazon →" : "Create in Amazon & find warehouse →"}</button></div>`;
    const drawWh = () => {
      $("#whsel").innerHTML = wanted.length ? wanted.map((w) => `<span class="chip" style="font-size:13px">${esc(w)}<button type="button" data-rmw="${esc(w)}" title="Remove">×</button></span>`).join("") : `<span class="small bad">Pick at least one warehouse</span>`;
      $("#whknown").innerHTML = known.map((k) => `<button class="sm ${wanted.includes(k.code) ? "primary" : ""}" data-tgw="${esc(k.code)}">${esc(k.code)} <span class="faint">${k.shipments}</span></button>`).join("") || `<span class="small faint">loading…</span>`;
      $("#whsum").textContent = wanted.join(", ") || "—";
      $$("[data-rmw]").forEach((b) => b.onclick = () => { wanted = wanted.filter((x) => x !== b.dataset.rmw); drawWh(); });
      $$("[data-tgw]").forEach((b) => b.onclick = () => { const c = b.dataset.tgw; wanted = wanted.includes(c) ? wanted.filter((x) => x !== c) : [...wanted, c]; drawWh(); });
    };
    drawWh();
    $("#whaddb").onclick = () => { const c = $("#whadd").value.trim().toUpperCase(); if (c && !wanted.includes(c)) wanted.push(c); $("#whadd").value = ""; drawWh(); };
    if ($("#recent")) $("#recent").onchange = () => {
      const x = recent[Number($("#recent").value)]; if (!x) return;
      $$("[data-a]").forEach((i) => { i.value = x[i.dataset.a] || ""; });
    };
    const OWN = { SELLER: "Seller", NONE: "None", AMAZON: "Amazon" };
    const loadPrep = async () => {
      $("#preptbl").innerHTML = `<div class="loading"><span class="spinner"></span> Asking Amazon for each product's prep rules…</div>`;
      let o;
      try { o = await GET(`/ship/plans/${id}/prep?default=${prepDefault}`); }
      catch (e) { $("#preptbl").innerHTML = `<div class="banner warn"><div class="txt">Couldn't load prep rules: ${esc(e.message)}</div></div>`; return; }
      for (const [sku, ov] of Object.entries(overrides)) if (o[sku]) { if (!o[sku].prepFixed && ov.prepOwner) o[sku].prepOwner = ov.prepOwner; if (!o[sku].labelFixed && ov.labelOwner) o[sku].labelOwner = ov.labelOwner; }
      const sel = (sku, kind, v, fixed) => fixed ? `<span title="Fixed by Amazon">🔒 ${OWN[v] || v}</span>`
        : `<select data-own="${esc(sku)}" data-kind="${kind}">${["NONE", "SELLER", "AMAZON"].map((x) => `<option value="${x}" ${x === v ? "selected" : ""}>${OWN[x]}</option>`).join("")}</select>`;
      $("#preptbl").innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Product</th><th>Prep needed</th><th>Prep by</th><th>Labels by</th><th></th></tr></thead><tbody>
        ${p.items.map((i) => { const x = o[i.sku] || {}; return `<tr><td class="mono small">${esc(i.sku)}</td><td class="small">${x.prepTypes?.length ? x.prepTypes.map((t) => esc(t.replace(/^ITEM_/, "").replace(/_/g, " ").toLowerCase())).join(", ") : '<span class="faint">none</span>'}</td>
          <td>${sel(i.sku, "prepOwner", x.prepOwner, x.prepFixed)}</td><td>${sel(i.sku, "labelOwner", x.labelOwner, x.labelFixed)}</td>
          <td class="small faint">${x.mustMatch ? "prep & label must be the same" : ""}${x.known === false ? "Amazon has no rule on file" : ""}</td></tr>`; }).join("")}</tbody></table></div>`;
      $$("[data-own]").forEach((s) => s.onchange = () => { overrides[s.dataset.own] = { ...(overrides[s.dataset.own] || {}), [s.dataset.kind]: s.value }; });
    };
    $("#pd").onchange = () => { prepDefault = $("#pd").value; loadPrep(); };
    loadPrep();
    $("#create").onclick = () => {
      if (!wanted.length) return toast("Pick at least one warehouse.", true);
      const address = Object.fromEntries($$("[data-a]").map((i) => [i.dataset.a, i.value.trim()]));
      address.countryCode = (address.countryCode || "US").toUpperCase();
      const target = { warehouses: wanted, match: $("#tm").value, everyHours: Number($("#th").value), maxFee: $("#tf").value === "" ? null : Number($("#tf").value) };
      run("create", { address, target, prepDefault, owners: overrides });
    };
  };

  // ---- 2. find warehouse ----
  const splitOpen = new Set(); // warehouse options whose products-per-warehouse are shown
  const splitTable = (o, t) => {
    const dests = o.destinations || [];
    if (!dests.some((x) => x.items)) return `<p class="small muted" style="margin:8px 0 0">Amazon didn't list the products for this option.</p>`;
    const want = new Set((t.warehouses || [t.warehouse]).map((w) => String(w || "").toUpperCase()));
    const skus = [...new Set([...p.items.map((i) => i.sku), ...dests.flatMap((x) => (x.items || []).map((i) => i.msku))])];
    const qty = (x, sku) => (x.items || []).filter((i) => i.msku === sku).reduce((a, i) => a + (i.quantity || 0), 0);
    const info = Object.fromEntries(p.items.map((i) => [i.sku, i]));
    const rows = skus.map((sku) => ({ sku, per: dests.map((x) => qty(x, sku)) })).filter((r) => r.per.some((n) => n));
    // products split across warehouses or sent somewhere you don't want come first
    rows.sort((a, b) => (b.per.filter((n) => n).length - a.per.filter((n) => n).length) || a.sku.localeCompare(b.sku));
    return `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>Product</th>${dests.map((x) => `<th class="n"><span class="badge ${want.has(String(x.warehouse).toUpperCase()) ? "good" : "warn"}">${esc(x.warehouse || "?")}</span></th>`).join("")}<th class="n">Total</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${prodCell({ sku: r.sku, title: info[r.sku]?.title, image: info[r.sku]?.image, asin: info[r.sku]?.asin || info[r.sku]?.cur_asin })}</td>${r.per.map((n, k) => `<td class="n">${n ? `<b class="${want.has(String(dests[k].warehouse).toUpperCase()) ? "" : "warn"}">${fmtN(n)}</b>` : `<span class="faint">—</span>`}</td>`).join("")}<td class="n">${fmtN(r.per.reduce((a, n) => a + n, 0))}</td></tr>`).join("")}
      <tr><td><b>Total</b></td>${dests.map((x) => `<td class="n"><b>${fmtN((x.items || []).reduce((a, i) => a + (i.quantity || 0), 0))}</b></td>`).join("")}<td class="n"><b>${fmtN(dests.reduce((a, x) => a + (x.items || []).reduce((c, i) => c + (i.quantity || 0), 0), 0))}</b></td></tr>
      </tbody></table></div>`;
  };
  let scanTimer = null;
  const scanCard = (d, found) => {
    const sc = d.scan || {}, a = sc.auto || {}, locs = p.scanLocations || [], q = sc.queue || [];
    const runs = (sc.runs || []).slice().reverse();
    const locName = (l) => `${l.city}, ${l.state} ${l.zip}`;
    const opt = (l, i) => `<option value="${esc(l.zip)}">Option-${i + 1} · ${esc(locName(l))}${l.found ? ` · gave ${esc(l.found)} ${dt(l.lastFound)}` : ""}</option>`;
    const busy = !!sc.running || q.length > 0;
    return `<div class="card"><div class="row between"><div><h2 style="margin:0">Scan locations</h2>
        <div class="small muted">Amazon picks warehouses from the ship-from address, so each try asks Amazon as if shipping from another city (your street stays the same). Test plans that don't match are cancelled right away — no charge.</div></div>
        ${canSpend() ? `<button id="sc-auto">⏱ Automatic: ${a.on ? `every ${a.everyHours || 2}h until ${a.until ? new Date(a.until).toLocaleDateString("en-US") : "?"}` : "off"}</button>` : ""}</div>
      ${!found && canSpend() && p.status === "targeting" ? `<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
        <select id="sc-loc" style="max-width:420px">${locs.map(opt).join("")}</select>
        <button class="primary" id="sc-run">Run</button><button id="sc-all">Try all (${locs.length})</button><button id="sc-cust">Other location…</button>
        ${q.length ? `<button class="danger" id="sc-stop">Stop (${q.length} waiting)</button>` : ""}</div>` : ""}
      ${busy && !found ? `<div class="small" style="margin-top:8px"><span class="spinner"></span> ${sc.running ? `Trying <b>${esc(locName(sc.running))}</b> now` : "Starting"}${q.length ? ` · ${q.length} more to try, about one a minute` : ""}</div>` : ""}
      ${!busy && !found && a.on && sc.nextAuto ? `<div class="small muted" style="margin-top:8px">Next automatic round ${dt(sc.nextAuto)}${sc.round ? ` · ${sc.round} round${sc.round > 1 ? "s" : ""} so far` : ""}</div>` : ""}
      ${runs.length ? `<details style="margin-top:10px" ${runs.length && !found ? "open" : ""}><summary class="small">Tried ${runs.length} location${runs.length > 1 ? "s" : ""}${runs.filter((r) => r.match).length ? ` · ${runs.filter((r) => r.match).length} matched` : ""}</summary>
        <div class="tbl-wrap" style="max-height:260px"><table class="t"><thead><tr><th>When</th><th>From</th><th>Amazon offered</th><th></th></tr></thead><tbody>
        ${runs.map((r) => `<tr><td class="small">${dt(r.at)}</td><td>${esc(locName(r))}</td><td class="small">${r.error ? `<span class="bad">${esc(r.error.split("\n")[0])}</span>` : esc(r.offered || "—")}</td><td>${r.match ? `<span class="badge good">match</span>` : ""}</td></tr>`).join("")}
        </tbody></table></div></details>` : ""}</div>`;
  };
  const drawFind = (box, d) => {
    const t = d.target || {};
    const opts = (d.placementOptions || []).slice().sort((a, b) => (b.matchesTarget ? 1 : 0) - (a.matchesTarget ? 1 : 0) || optFee(a) - optFee(b));
    const found = p.status === "found";
    box.innerHTML = `<div class="card" style="border-color:${found ? "var(--good)" : "var(--line)"}"><div class="row between">
        <div>${found ? `<h2 class="good" style="margin:0">✓ A warehouse you want is available</h2>` : `<h2 style="margin:0">Looking for ${esc((t.warehouses || [t.warehouse]).join(", "))}${d.paused ? " (paused)" : ""}</h2>`}
          <div class="small muted">${t.match === "partial" ? "Accepting options with part of the shipment there" : "Waiting for everything to go there"}${t.maxFee != null ? ` · fee up to ${fmt$(t.maxFee)}` : ""} · checked ${fmtN(d.checks || 0)} time${d.checks === 1 ? "" : "s"}, last ${ago(d.lastCheck)}</div>
          ${d.probeAddress ? `<div class="small" style="margin-top:4px">Found by searching from <b>${esc(d.probeAddress.city)}, ${esc(d.probeAddress.stateOrProvinceCode)} ${esc(d.probeAddress.postalCode)}</b> — when you confirm, the ship-from is switched back to your address (${esc(p.address?.city || "")}, ${esc(p.address?.stateOrProvinceCode || "")}).</div>` : ""}</div>
        ${canSpend() ? `<div class="row"><button id="chk">Check now</button><button id="edt">Change target</button>${!found ? `<button id="pause">${d.paused ? "Resume" : "Pause"}</button>` : ""}<button id="reopen" title="Go back to draft to add or remove products, then send it to Amazon again">Edit products</button></div>` : ""}</div>
      ${(d.history || []).length ? `<div class="small faint" style="margin-top:8px">Recent offers: ${(d.history || []).slice(-6).reverse().map((h) => `${dt(h.at)} → ${esc(h.offered || "?")}${h.match ? " ✓" : ""}`).join(" · ")}</div>` : ""}</div>
      ${scanCard(d, found)}
      <div class="card"><h2>Warehouse options from Amazon</h2>
      ${opts.map((o) => `<div class="card" style="padding:12px;margin:8px 0;${o.matchesTarget ? "border-color:var(--good);box-shadow:inset 4px 0 0 var(--good)" : ""}"><div class="row between">
          <div><b>${(o.shipmentIds || []).length} shipment${(o.shipmentIds || []).length === 1 ? "" : "s"}</b> ${o.matchesTarget ? `<span class="badge good">matches your warehouses</span>` : ""}
            <div class="small" style="margin-top:4px">${(o.destinations || []).map((x) => `<span class="badge ${(t.warehouses || [t.warehouse]).includes(String(x.warehouse).toUpperCase()) ? "good" : ""}">${esc(x.warehouse || "?")}</span> ${esc(x.city || "")} ${esc(x.state || "")}${x.units ? ` — ${fmtN(x.units)} units` : ""}`).join(" &nbsp; ")}</div>
            ${o.expiration ? `<div class="small faint">offer expires ${dt(Date.parse(o.expiration))}</div>` : ""}
            <a href="javascript:void 0" class="small" data-split="${esc(o.placementOptionId)}">${splitOpen.has(o.placementOptionId) ? "▾ Hide products" : "▸ Show products per warehouse"}</a></div>
          <div class="row"><b class="${optFee(o) > 0 ? "warn" : "good"}">Placement fee ${fmt$(optFee(o))}</b>${canSpend() ? `<button class="${o.matchesTarget ? "primary" : ""}" data-conf="${esc(o.placementOptionId)}">Confirm this</button>` : ""}</div></div>
          ${splitOpen.has(o.placementOptionId) ? `<div class="split-box" data-splitbox="${esc(o.placementOptionId)}">${splitTable(o, t)}</div>` : ""}</div>`).join("") || `<p class="muted">No options yet — press Check now.</p>`}</div>`;
    $$("[data-split]", box).forEach((a) => a.onclick = async () => {
      const oid = a.dataset.split, o = opts.find((x) => x.placementOptionId === oid);
      if (splitOpen.has(oid)) { splitOpen.delete(oid); return drawFind(box, d); }
      splitOpen.add(oid);
      const missing = (o.destinations || []).filter((x) => !x.items && x.shipmentId);
      if (missing.length) {
        a.textContent = "Getting products from Amazon…";
        try { for (const x of missing) x.items = (await GET(`/ship/plans/${id}/dest-items?shipmentId=${encodeURIComponent(x.shipmentId)}`)).items; }
        catch (e) { toast(e.message, true); }
      }
      drawFind(box, d);
    });
    clearTimeout(scanTimer);
    const sc = d.scan || {};
    if (!found && ((sc.queue || []).length || sc.running)) scanTimer = setTimeout(async () => {
      if (!box.isConnected || document.querySelector(".modal-bg") || (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName))) return drawFind(box, d);
      try { p = await GET(`/ship/plans/${id}`); } catch { /* try again next time */ }
      if (p.status === "targeting" || p.status === "found") { if (p.status !== "targeting") render(); else drawFind(box, p.data); } else render();
    }, 15000);
    if (!canSpend()) return;
    const locVal = () => $("#sc-loc").value;
    if ($("#sc-run")) $("#sc-run").onclick = async () => {
      const b = $("#sc-run"); b.disabled = true; b.innerHTML = `<span class="spinner"></span> Trying ${esc($("#sc-loc").selectedOptions[0].textContent.split(" · ")[0])}… (about a minute)`;
      await run("scan", { zips: [locVal()] });
    };
    if ($("#sc-all")) $("#sc-all").onclick = () => run("scan", { all: true }, "Try all locations?",
      `<p>Tries all <b>${(p.scanLocations || []).length}</b> locations, about one a minute, until Amazon offers ${esc((t.warehouses || []).join(", "))}. Each try makes a test plan in Amazon and cancels it straight away if it doesn't match (no charge).</p><p>The search stops on the first match and you get an email.</p>`, "Try all");
    if ($("#sc-stop")) $("#sc-stop").onclick = () => run("scan_stop", {});
    if ($("#sc-cust")) $("#sc-cust").onclick = () => {
      const m = modal(`<h2>Try another location</h2><p class="small muted">Searches as if shipping from this city. Your street, name and phone stay the same.</p><div class="form-grid">
        <label class="f">City<input id="cc"></label><label class="f">State<input id="cs" maxlength="2" placeholder="CA"></label><label class="f">ZIP<input id="cz" maxlength="5"></label></div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Try it</button></div>`);
      $("#ok", m.el).onclick = () => { m.close(); run("scan", { custom: { city: $("#cc", m.el).value, state: $("#cs", m.el).value, zip: $("#cz", m.el).value } }); };
    };
    if ($("#sc-auto")) $("#sc-auto").onclick = () => {
      const a = sc.auto || {};
      const daysLeft = a.until ? Math.max(1, Math.round((a.until - Date.now()) / 86400000)) : 3;
      const m = modal(`<h2>Automatic search</h2><p class="small muted">Tries every location again on a schedule until Amazon offers your warehouse, then stops and emails you. Same as 9Yard's Schedule Auto Plan.</p><div class="form-grid">
        <label class="f">Search<select id="ao"><option value="1" ${a.on ? "selected" : ""}>On</option><option value="0" ${a.on ? "" : "selected"}>Off</option></select></label>
        <label class="f">Run every<select id="ah">${[1, 2, 3, 4, 6, 8, 12, 24].map((h) => `<option value="${h}" ${Number(a.everyHours || 2) === h ? "selected" : ""}>${h} hour${h > 1 ? "s" : ""}</option>`).join("")}</select></label>
        <label class="f">For the next<select id="ad">${[1, 2, 3, 5, 7, 14].map((x) => `<option value="${x}" ${daysLeft === x ? "selected" : ""}>${x} day${x > 1 ? "s" : ""}</option>`).join("")}</select></label>
        <label class="f" style="grid-column:1/-1">Also email (optional)<input id="ae" value="${esc(a.email || "")}" placeholder="name@example.com"></label></div>
        <p class="small muted">Found-warehouse emails always go to the alert addresses in Admin → Settings.</p>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Save</button></div>`);
      $("#ok", m.el).onclick = () => { m.close(); run("scan_auto", { auto: { on: $("#ao", m.el).value === "1", everyHours: Number($("#ah", m.el).value), days: Number($("#ad", m.el).value), email: $("#ae", m.el).value } }); };
    };
    $("#reopen").onclick = () => run("reopen", {}, "Go back to draft to edit the products?",
      `<p>Amazon doesn't allow products to be changed on a plan it has already created. This <b>cancels the current plan in Amazon</b> — no charge, because no warehouse has been confirmed — and puts this shipment back to <b>Draft</b>, keeping its products, address and target warehouse.</p><p>You can then add or remove products and press <b>Create in Amazon &amp; find warehouse</b> again; the warehouse search starts over.</p>`, "Cancel plan & edit products");
    $("#chk").onclick = () => run("check");
    if ($("#pause")) $("#pause").onclick = () => run("target", { paused: !d.paused });
    $("#edt").onclick = () => {
      const m = modal(`<h2>Target warehouse</h2><div class="form-grid">
        <label class="f" style="grid-column:1/-1">Warehouse codes (comma separated)<input id="tw" value="${esc((t.warehouses || [t.warehouse]).join(", "))}"></label>
        <label class="f">Accept<select id="tm"><option value="all">Everything to this warehouse</option><option value="partial" ${t.match === "partial" ? "selected" : ""}>At least part</option></select></label>
        <label class="f">Search again every (hours)<input id="th" type="number" min="1" value="${t.everyHours}"></label>
        <label class="f">Max placement fee ($)<input id="tf" type="number" step="0.01" value="${t.maxFee ?? ""}"></label></div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Save</button></div>`);
      $("#ok", m.el).onclick = () => { m.close(); run("target", { target: { warehouses: $("#tw", m.el).value.toUpperCase().split(/[\s,]+/).filter(Boolean), match: $("#tm", m.el).value, everyHours: Number($("#th", m.el).value) || 2, maxFee: $("#tf", m.el).value === "" ? null : Number($("#tf", m.el).value) } }); };
    };
    $$("[data-conf]").forEach((b) => b.onclick = () => {
      const o = opts.find((x) => x.placementOptionId === b.dataset.conf);
      run("placement_confirm", { placementOptionId: o.placementOptionId }, "Confirm warehouses?",
        `<p>Ship to: <b>${(o.destinations || []).map((x) => esc(x.warehouse)).join(", ")}</b></p><p>Amazon charges a placement fee of <b>${fmt$(optFee(o))}</b>. This creates the FBA shipment${(o.shipmentIds || []).length > 1 ? "s" : ""} and can't be changed afterwards.</p>`, `Confirm — ${fmt$(optFee(o))}`);
    });
  };

  // ---- 3. boxes: products on the left, numbered boxes on the right, 2D labels printed here ----
  const itemInfo = Object.fromEntries(p.items.map((i) => [i.sku, i]));
  const drawBoxes = async (box, d) => {
    let shipments = d.shipments || [];
    // shipments confirmed before this version lack the label data: fetch it once
    if (shipments.some((s) => !s.confirmationId || !s.destAddress)) {
      box.innerHTML = `<div class="card loading"><span class="spinner"></span> Getting shipment details from Amazon…</div>`;
      try { p = await api("POST", `/ship/plans/${id}/step`, { action: "refresh" }); d = p.data; shipments = d.shipments || []; } catch (e) { toast(e.message, true); }
    }
    const boxList = d.boxList || {};
    d.boxList = boxList; // shared with the summary bar
    const boxCfg = await GET("/ship/scan/config").catch(() => null); // box templates (Settings → Box templates)
    let bxq = "";                     // box search (ASIN / SKU / FNSKU / box #)
    let piq = "", pif = "all";        // products search + filter (all / unboxed / boxed)
    for (const s of shipments) boxList[s.shipmentId] = boxList[s.shipmentId] || [];
    let cur = 0;                      // shipment tab
    const sel = new Set();            // selected box indexes (current shipment)
    let fmt = (() => { try { const f = localStorage.getItem("mm-labelfmt"); return f === "4x6" ? "4x6" : "6up"; } catch { return "6up"; } })();
    // 6-per-page sheet geometry (inches); defaults: 4" wide × 3.75" tall labels, 2 across × 3 down
    const SHEET0 = { w: 4, h: 3.333, top: 0.5, left: 0.156, gapX: 0.188, gapY: 0, start: 1 }; // Avery 94215 / 5164
    let sheet = (() => { try { return { ...SHEET0, ...JSON.parse(localStorage.getItem("mm-sheet-v2") || "{}"), start: 1 }; } catch { return { ...SHEET0 }; } })();
    const asinOf = (s, msku) => (s.items || []).find((x) => x.msku === msku)?.asin || itemInfo[msku]?.asin || itemInfo[msku]?.cur_asin || msku;
    const fnskuOf = (s, msku) => (s.items || []).find((x) => x.msku === msku)?.fnsku || itemInfo[msku]?.fnsku || itemInfo[msku]?.cur_fnsku || "";
    const boxedOf = (s, msku) => boxList[s.shipmentId].reduce((a, b) => a + (b.items.find((x) => x.msku === msku)?.qty || 0), 0);
    // saving: each save carries the box-list version it started from; if another screen saved in between, the
    // server refuses and this screen reloads the latest boxes (so an older copy can never wipe newer boxes)
    let saveT = null;
    const pushBoxes = async () => {
      try { const r = await api("PUT", `/ship/plans/${id}`, { boxList, boxRev: d.boxRev || 0 }); if (r && r.boxRev !== undefined) d.boxRev = r.boxRev; return true; }
      catch (e) {
        if (/another screen|another device/i.test(e.message)) { await pullBoxes(true); toast("These boxes were changed on another screen. The latest boxes are shown now — please redo your last change.", true); }
        else toast("Not saved: " + e.message, true);
        return false;
      }
    };
    const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { saveT = null; pushBoxes(); }, 600); };
    const saveNow = () => { clearTimeout(saveT); saveT = null; return pushBoxes(); };
    // fetch the latest boxes (after a refused save, and every 20 s / when the tab comes back, if another screen changed them)
    const pullBoxes = async (force) => {
      if (saveT && !force) return false;
      const fresh = await GET(`/ship/plans/${id}`).catch(() => null);
      if (!fresh) return false;
      if (!force && (fresh.data.boxRev || 0) === (d.boxRev || 0)) return false;
      const fb = fresh.data.boxList || {};
      for (const sh of shipments) { const L = boxList[sh.shipmentId]; L.length = 0; L.push(...(fb[sh.shipmentId] || [])); }
      d.boxRev = fresh.data.boxRev || 0; sel.clear(); draw(); drawSummary();
      return true;
    };
    const busyHere = () => document.querySelector(".modal-bg") || (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName));
    const syncTimer = setInterval(async () => {
      if (!box.isConnected) { clearInterval(syncTimer); document.removeEventListener("visibilitychange", onVis); return; }
      if (document.hidden || saveT || busyHere()) return;
      if (await pullBoxes(false)) toast("Boxes updated from another screen.");
    }, 20000);
    const onVis = () => { if (!document.hidden && box.isConnected && !saveT && !busyHere()) pullBoxes(false).then((ch) => ch && toast("Boxes updated from another screen.")); };
    document.addEventListener("visibilitychange", onVis);
    const changed = () => { save(); draw(); drawSummary(); };
    const lastDims = () => { const L = boxList[shipments[cur].shipmentId]; const b = [...L].reverse().find((x) => x.length); return b ? { length: b.length, width: b.width, height: b.height, weight: b.weight } : {}; };

    const draw = () => {
      const s = shipments[cur];
      if (!s) { box.innerHTML = `<div class="card">No shipments.</div>`; return; }
      const L = boxList[s.shipmentId];
      const total = (s.items || []).reduce((a, x) => a + x.quantity, 0), boxedAll = (s.items || []).reduce((a, x) => a + boxedOf(s, x.msku), 0);
      const allBoxed = shipments.every((sh) => (sh.items || []).every((x) => boxedOf(sh, x.msku) === x.quantity));
      const emptyBox = shipments.some((sh) => boxList[sh.shipmentId].some((b) => !b.items.length));
      const missingDims = shipments.some((sh) => boxList[sh.shipmentId].some((b) => !(b.length > 0 && b.width > 0 && b.height > 0 && b.weight > 0)));
      box.innerHTML = `
        ${shipments.length > 1 ? `<div class="tabs">${shipments.map((sh, i) => `<button data-tab="${i}" class="${i === cur ? "on" : ""}">${esc(sh.warehouse || sh.shipmentId)} · ${esc(sh.confirmationId || "")}</button>`).join("")}</div>` : ""}
        <div class="card" style="padding:12px 16px"><div class="row between">
          <div><b>${esc(s.confirmationId || s.shipmentId)}</b> → <b>${esc(s.warehouse || "")}</b> <span class="small muted">${esc(s.city || "")} ${esc(s.state || "")}</span></div>
          <div class="row" style="flex:1;max-width:480px;gap:10px"><div class="progress" style="flex:1"><div style="width:${total ? boxedAll / total * 100 : 0}%;background:${boxedAll === total ? "var(--good)" : "var(--brand-2)"}"></div></div>
            <span class="small"><b>${fmtN(boxedAll)}</b> / ${fmtN(total)} units boxed · <b>${L.length}</b> boxes</span>
            <button class="sm" id="palbtn" title="Print pallet labels (4 per pallet)">🏷 Pallet labels</button></div></div></div>
        <div class="boxing">
          <div class="card flush"><div class="card-h" style="padding:12px 14px 0"><h2>Products (${(s.items || []).length})</h2>
            <div class="row"><button class="sm" id="caseall" title="Fill boxes using each product's usual units per box">Box all with case qty</button><button class="sm" id="boxrest">Box all remaining</button></div></div>
            <div class="bx-search"><input id="piq" type="search" placeholder="Search: title, SKU, ASIN, FNSKU" value="${esc(piq)}">
              <select id="pif" class="sm" title="Show"><option value="all" ${pif === "all" ? "selected" : ""}>All products</option><option value="unboxed" ${pif === "unboxed" ? "selected" : ""}>Unboxed</option><option value="boxed" ${pif === "boxed" ? "selected" : ""}>Boxed</option></select>
              <span class="small muted" id="piq-n"></span></div>
            <div class="bx-items">${(s.items || []).map((it) => {
              const info = itemInfo[it.msku] || {}, boxed = boxedOf(s, it.msku), left = it.quantity - boxed;
              return `<div class="bx-item" data-st="${left > 0 ? "unboxed" : "boxed"}" data-hay="${esc([it.msku, asinOf(s, it.msku), fnskuOf(s, it.msku), info.title || ""].join(" ").toLowerCase())}"><div class="prod-cell">${thumb(info.image, 44)}<div class="meta"><div class="ttl" style="max-width:260px;color:var(--text)">${esc(info.title || it.msku)}</div>
                <div class="small">${copyChip(it.msku, "", "SKU")} ${copyChip(asinOf(s, it.msku) !== it.msku ? asinOf(s, it.msku) : "", "mono", "ASIN")} ${copyChip(fnskuOf(s, it.msku), "mono", "FNSKU")}${info.units_per_box ? ` <span class="badge info">${info.units_per_box}/box</span>` : ""}</div></div></div>
                <div class="row" style="gap:6px;margin-top:6px"><b class="${left === 0 ? "good" : left < 0 ? "bad" : ""}">${fmtN(boxed)} / ${fmtN(it.quantity)}</b>
                  ${left > 0 ? `<button class="sm primary" data-addbox="${esc(it.msku)}">+ Boxes</button>` : left < 0 ? `<span class="small bad">${-left} too many</span>` : `<span class="small good">✓ boxed</span>`}
                  <button class="sm" data-fn="${esc(it.msku)}" title="FNSKU unit labels">🏷 ${fmtN(it.quantity)}</button>
                  ${(() => { const nb = L.filter((b) => b.items.some((x) => x.msku === it.msku)).length; return nb ? `<button class="sm" data-plbl="${esc(it.msku)}" title="Print the box labels of all ${nb} boxes with this product">🖨 Box labels (${nb})</button>` : ""; })()}</div></div>`;
            }).join("")}</div></div>
          <div class="card flush"><div class="card-h" style="padding:12px 14px 0"><h2>Boxes (${L.length})</h2>
            <div class="row" style="gap:6px"><label class="chk small"><input type="checkbox" id="selall" ${L.length && sel.size === L.length ? "checked" : ""}> All</label>
              <button class="sm" id="newbox">+ Empty box</button><button class="sm" id="bulk" ${sel.size ? "" : "disabled"}>Bulk edit (${sel.size})</button>
              <button class="sm" id="psel" ${sel.size ? "" : "disabled"}>Print selected</button><button class="sm primary" id="pall" ${L.length ? "" : "disabled"}>Print all</button>
              <select id="fmt" class="sm" title="Label layout"><option value="6up" ${fmt === "6up" ? "selected" : ""}>6 per page (${sheet.w}×${sheet.h} in)</option><option value="4x6" ${fmt === "4x6" ? "selected" : ""}>4×6 thermal</option></select><button class="sm" id="sheetset" title="Label sheet size & position">⚙</button>
              <button class="sm" id="emptysel" ${sel.size ? "" : "disabled"}>Empty</button><button class="sm danger" id="delsel" ${sel.size ? "" : "disabled"}>Delete</button></div></div>
            <div class="bx-search"><input id="bxq" type="search" placeholder="Search boxes: ASIN, SKU, FNSKU or box #" value="${esc(bxq)}"><span class="small muted" id="bxq-n"></span></div>
            <div class="bx-boxes">${L.map((b, i) => `<div class="bx-box ${sel.has(i) ? "sel" : ""}" data-hay="${esc([`box ${i + 1}`, `#${i + 1}`, ...b.items.flatMap((x) => [x.msku, asinOf(s, x.msku), fnskuOf(s, x.msku), itemInfo[x.msku]?.title || ""])].join(" ").toLowerCase())}">
                <label class="chk"><input type="checkbox" data-sel="${i}" ${sel.has(i) ? "checked" : ""}></label>
                <div style="min-width:0;flex:1"><div class="row" style="gap:6px"><b>Box ${i + 1}</b>${b.reprint ? `<span class="badge warn" title="Number or contents changed since printing">reprint</span>` : b.printed ? `<span class="badge good" title="Printed ${b.printed}×">printed</span>` : ""}${!b.items.length ? `<span class="badge bad">empty</span>` : ""}
                  <span class="small">${b.items.map((x) => `<span class="badge" title="${esc(x.msku)} · FNSKU ${esc(fnskuOf(s, x.msku))}">${esc(asinOf(s, x.msku))} × <b>${x.qty}</b></span>`).join(" ") || '<span class="faint">no contents — add from a product</span>'}</span></div>
                  <div class="row small" style="gap:4px;margin-top:6px">Weight <input class="w-num bxn" data-b="${i}" data-k="weight" value="${b.weight ?? ""}" placeholder="lb">
                    &nbsp;Dims <input class="w-num bxn" data-b="${i}" data-k="length" value="${b.length ?? ""}" placeholder="L">×<input class="w-num bxn" data-b="${i}" data-k="width" value="${b.width ?? ""}" placeholder="W">×<input class="w-num bxn" data-b="${i}" data-k="height" value="${b.height ?? ""}" placeholder="H"> in</div></div>
                <div class="row" style="gap:4px"><button class="sm" data-edit="${i}">Contents</button><button class="sm" data-print="${i}">Print</button><button class="sm" data-empty="${i}" title="Remove the contents but keep box ${i + 1} (no renumbering)">Empty</button><button class="sm danger" data-del="${i}" title="Delete box — boxes after it are renumbered">×</button></div></div>`).join("") || `<div class="empty">No boxes yet — use <b>+ Boxes</b> next to a product.</div>`}</div></div>
        </div>
        <div class="card row between" style="position:sticky;bottom:8px;z-index:5">
          <span class="small muted">${allBoxed ? (emptyBox ? "Some boxes are empty — fill them or delete them before submitting." : missingDims ? "Enter weight and dimensions for every box, then submit." : "All units boxed. Submit when the boxes are packed and labeled.") : "Box every unit (all shipments) before submitting."} Box numbers on the labels match what's submitted to Amazon.</span>
          <button class="primary" id="submit" ${allBoxed && !missingDims && !emptyBox ? "" : "disabled"}>Submit box content to Amazon →</button></div>`;

      // ---- events ----
      $$("[data-tab]").forEach((b) => b.onclick = () => { cur = Number(b.dataset.tab); sel.clear(); draw(); });
      $("#palbtn").onclick = () => palletDialog(s);
      $$("[data-addbox]").forEach((b) => b.onclick = () => addBoxesDialog(s, b.dataset.addbox));
      $$("[data-fn]").forEach((b) => b.onclick = () => window.open(`/api/ship/plans/${id}/unit-labels?sku=${encodeURIComponent(b.dataset.fn)}&type=letter`, "_blank"));
      $("#caseall").onclick = () => {
        let n = 0;
        for (const it of s.items || []) {
          const upb = itemInfo[it.msku]?.units_per_box; let left = it.quantity - boxedOf(s, it.msku);
          if (!upb || left <= 0) continue;
          while (left >= upb) { L.push({ items: [{ msku: it.msku, qty: upb }], ...specDims(it.msku) }); left -= upb; n++; }
          if (left > 0) { L.push({ items: [{ msku: it.msku, qty: left }], ...specDims(it.msku) }); n++; }
        }
        toast(n ? `Created ${n} boxes` : "No usual case quantities on file yet — they're remembered after your first submit. Use + Boxes."); changed();
      };
      $("#boxrest").onclick = () => { for (const it of s.items || []) { const left = it.quantity - boxedOf(s, it.msku); if (left > 0) L.push({ items: [{ msku: it.msku, qty: left }], ...specDims(it.msku) }); } changed(); };
      $("#newbox").onclick = () => { L.push({ items: [], ...lastDims() }); editContents(s, L.length - 1); };
      $("#selall").onchange = () => { sel.clear(); if ($("#selall").checked) L.forEach((_, i) => sel.add(i)); draw(); };
      $$("[data-sel]").forEach((c) => c.onchange = () => { const i = Number(c.dataset.sel); c.checked ? sel.add(i) : sel.delete(i); draw(); });
      $$(".bxn").forEach((inp) => inp.onchange = () => { const v = inp.value === "" ? null : Number(inp.value); L[inp.dataset.b][inp.dataset.k] = v; save(); });
      $$("[data-edit]").forEach((b) => b.onclick = () => editContents(s, Number(b.dataset.edit)));
      $$("[data-print]").forEach((b) => b.onclick = () => printLabels(s, [Number(b.dataset.print)]));
      $$("[data-plbl]").forEach((b) => b.onclick = () => printLabels(s, L.map((x, i) => (x.items.some((y) => y.msku === b.dataset.plbl) ? i : -1)).filter((i) => i >= 0)));
      const filterBoxes = () => {
        const terms = bxq.toLowerCase().split(/\s+/).filter(Boolean); let n = 0;
        $$(".bx-box[data-hay]").forEach((r) => { const ok = terms.every((t) => r.dataset.hay.includes(t)); r.style.display = ok ? "" : "none"; if (ok) n++; });
        $("#bxq-n").textContent = terms.length ? `${n} of ${L.length} boxes` : "";
      };
      $("#bxq").oninput = () => { bxq = $("#bxq").value; filterBoxes(); };
      filterBoxes();
      const filterItems = () => {
        const terms = piq.toLowerCase().split(/\s+/).filter(Boolean); let n = 0; const all = $$(".bx-item[data-hay]");
        all.forEach((r) => { const ok = terms.every((t) => r.dataset.hay.includes(t)) && (pif === "all" || r.dataset.st === pif); r.style.display = ok ? "" : "none"; if (ok) n++; });
        $("#piq-n").textContent = n < all.length ? `${n} of ${all.length}` : "";
        const em = $(".bx-items .empty-f");
        if (em) em.style.display = !n && all.length ? "" : "none";
        else if (!n && all.length) $(".bx-items").insertAdjacentHTML("beforeend", `<div class="empty empty-f">No products match.</div>`);
      };
      $("#piq").oninput = () => { piq = $("#piq").value; filterItems(); };
      $("#pif").onchange = () => { pif = $("#pif").value; filterItems(); };
      filterItems();
      $$("[data-empty]").forEach((b) => b.onclick = () => emptyBoxes(s, [Number(b.dataset.empty)]));
      $$("[data-del]").forEach((b) => b.onclick = () => deleteBoxes(s, [Number(b.dataset.del)]));
      $("#psel").onclick = () => printLabels(s, [...sel].sort((a, b) => a - b));
      $("#pall").onclick = () => printLabels(s, L.map((_, i) => i));
      $("#fmt").onchange = () => { fmt = $("#fmt").value; try { localStorage.setItem("mm-labelfmt", fmt); } catch {} };
      $("#sheetset").onclick = sheetSettings;
      $("#emptysel").onclick = () => emptyBoxes(s, [...sel]);
      $("#delsel").onclick = () => deleteBoxes(s, [...sel]);
      $("#bulk").onclick = () => {
        const m = modal(`<h2>Edit ${sel.size} boxes</h2><p class="small muted">Leave a field empty to keep each box's current value.</p><div class="form-grid">
          ${[["weight", "Weight (lb)"], ["length", "Length (in)"], ["width", "Width (in)"], ["height", "Height (in)"]].map(([k, l]) => `<label class="f">${l}<input type="number" step="0.1" data-bk="${k}"></label>`).join("")}</div>
          <div class="foot"><button data-close>Cancel</button><button class="primary" id="bok">Apply</button></div>`);
        $("#bok", m.el).onclick = () => { $$("[data-bk]", m.el).forEach((i) => { if (i.value !== "") for (const ix of sel) L[ix][i.dataset.bk] = Number(i.value); }); m.close(); changed(); };
      };
      $("#submit").onclick = () => {
        const boxes = Object.fromEntries(shipments.map((sh) => [sh.shipmentId, boxList[sh.shipmentId].map((b) => ({ count: 1, length: b.length, width: b.width, height: b.height, weight: b.weight, items: b.items }))]));
        run("boxes_submit", { boxes }, "Submit box content?", `<p>${shipments.map((sh) => `<b>${esc(sh.warehouse)}</b>: ${boxList[sh.shipmentId].length} boxes`).join("<br>")}</p><p>Make sure the printed labels are on the boxes in the same numbers.</p>`, "Submit to Amazon");
      };
    };

    const specDims = (msku) => { const i = itemInfo[msku] || {}; const ld = lastDims(); return i.length ? { length: i.length, width: i.width, height: i.height, weight: i.weight } : ld; };

    const addBoxesDialog = (s, msku) => {
      const it = s.items.find((x) => x.msku === msku), left = it.quantity - boxedOf(s, msku), sp = specDims(msku);
      const upb0 = itemInfo[msku]?.units_per_box || left;
      const tpls = [...(boxCfg?.sizes || []), { name: "Custom", ...(boxCfg?.custom || { length: 5, width: 5, height: 5 }) }];
      const m = modal(`<div class="row between" style="align-items:flex-start;gap:10px"><h2>Add boxes — ${esc(msku)}</h2>
          <div class="row tpl-row" style="gap:6px">${tpls.map((z, i) => `<button class="sm" data-tpl="${i}" title="${z.length} × ${z.width} × ${z.height} in">${esc(z.name)}</button>`).join("")}</div></div>
        <p class="small muted">${fmtN(left)} units left to box.</p><div class="form-grid">
        <label class="f">Units per box<input type="number" min="1" id="ab-u" value="${Math.min(upb0, left)}"></label>
        <label class="f">Number of boxes<input type="number" min="1" id="ab-n" value="${Math.max(1, Math.floor(left / Math.min(upb0, left)))}"></label>
        <label class="f">Weight per box (lb)<input type="number" step="0.1" id="ab-w" value="${sp.weight ?? ""}"></label>
        <label class="f">Length (in)<input type="number" step="0.1" id="ab-l" value="${sp.length ?? ""}"></label>
        <label class="f">Width (in)<input type="number" step="0.1" id="ab-wd" value="${sp.width ?? ""}"></label>
        <label class="f">Height (in)<input type="number" step="0.1" id="ab-h" value="${sp.height ?? ""}"></label></div>
        <p class="small" id="ab-sum"></p>
        <div class="foot"><button data-close>Cancel</button><button id="ab-ok">Add boxes</button><button class="primary" id="ab-pr" title="Add the boxes and open just their labels to print">Add boxes &amp; print</button></div>`);
      // boxes actually made: full boxes, and if the units run out, a short last box (like 9Yard)
      const plan = (u, n) => {
        if (u * n <= left) return { qtys: Array(n).fill(u), short: 0 };
        const full = Math.floor(left / u), rest = left - full * u;
        return { qtys: [...Array(full).fill(u), ...(rest ? [rest] : [])], short: rest, full };
      };
      const sum = () => {
        const u = Math.round(+$("#ab-u", m.el).value), n = Math.round(+$("#ab-n", m.el).value);
        if (!(u > 0 && n > 0)) { $("#ab-sum", m.el).innerHTML = ""; return; }
        const P = plan(u, n);
        $("#ab-sum", m.el).innerHTML = u * n <= left
          ? `${n} box${n === 1 ? "" : "es"} × ${u} = <b>${fmtN(u * n)}</b> units · ${fmtN(left - u * n)} left after`
          : `<span class="bad">Only ${fmtN(left)} units left.</span> That makes <b>${P.qtys.length}</b> box${P.qtys.length === 1 ? "" : "es"}: ${P.full} × ${u}${P.short ? ` + <b>last box with only ${fmtN(P.short)}</b>` : ""}.`;
      };
      $("#ab-u", m.el).oninput = sum; $("#ab-n", m.el).oninput = sum; sum();
      $$("[data-tpl]", m.el).forEach((b) => b.onclick = () => {
        const z = tpls[+b.dataset.tpl];
        $("#ab-l", m.el).value = z.length; $("#ab-wd", m.el).value = z.width; $("#ab-h", m.el).value = z.height;
        if (z.weight) $("#ab-w", m.el).value = z.weight;
        $$("[data-tpl]", m.el).forEach((x) => x.classList.toggle("primary", x === b));
      });
      const add = (andPrint) => {
        const u = Math.round(+$("#ab-u", m.el).value), n = Math.round(+$("#ab-n", m.el).value);
        if (!(u > 0 && n > 0)) return toast("Enter units per box and number of boxes.", true);
        const dims = { weight: num($("#ab-w", m.el).value), length: num($("#ab-l", m.el).value), width: num($("#ab-wd", m.el).value), height: num($("#ab-h", m.el).value) };
        const make = (qtys) => {
          if (!qtys.length) return toast("No boxes to create.", true);
          const L = boxList[s.shipmentId], first = L.length;
          for (const q of qtys) L.push({ items: [{ msku, qty: q }], ...dims });
          m.close(); changed();
          // opens the labels of just these boxes — only once they are saved
          if (andPrint) { const w = window.open("", "_blank"); saveNow().then((ok) => { if (ok) printLabels(s, qtys.map((_, k) => first + k), w); else if (w) w.close(); }); }
        };
        const P = plan(u, n);
        if (u * n <= left) return make(P.qtys);
        // more than is left: warn and let the user decide about the short last box
        const fullQ = P.qtys.slice(0, P.full);
        const w = modal(`<h2>Not enough units for ${n} full boxes</h2>
          <p>Only <b>${fmtN(left)}</b> units are left to box. ${P.full} box${P.full === 1 ? "" : "es"} of ${u}${P.short ? `, and the <b>last box will only have ${fmtN(P.short)}</b>` : ""}.</p>
          <div class="foot"><button data-close>Cancel</button>
            ${P.short && P.full ? `<button id="pb-full">Only the ${P.full} full box${P.full === 1 ? "" : "es"}</button>` : ""}
            <button class="primary" id="pb-all">Create ${P.qtys.length} box${P.qtys.length === 1 ? "" : "es"}${P.short ? ` (last with ${fmtN(P.short)})` : ""}${andPrint ? " & print" : ""}</button></div>`);
        $("#pb-all", w.el).onclick = () => { w.close(); make(P.qtys); };
        if ($("#pb-full", w.el)) $("#pb-full", w.el).onclick = () => { w.close(); make(fullQ); };
      };
      $("#ab-ok", m.el).onclick = () => add(false);
      $("#ab-pr", m.el).onclick = () => add(true);
    };
    const num = (v) => (v === "" || v === null ? null : Number(v));

    const editContents = (s, bi) => {
      const b = boxList[s.shipmentId][bi];
      const m = modal(`<h2>Box ${bi + 1} — contents</h2><div class="tbl-wrap"><table class="t"><thead><tr><th>Product</th><th>FNSKU</th><th class="n">Left to box</th><th class="n">In this box</th></tr></thead><tbody>
        ${(s.items || []).map((it) => { const inBox = b.items.find((x) => x.msku === it.msku)?.qty || 0; const left = it.quantity - boxedOf(s, it.msku) + inBox;
          return `<tr><td class="small">${esc(it.msku)}</td><td class="mono small">${esc(fnskuOf(s, it.msku))}</td><td class="n">${fmtN(left)}</td><td class="n"><input class="w-num" type="number" min="0" max="${left}" data-c="${esc(it.msku)}" value="${inBox || ""}"></td></tr>`; }).join("")}
        </tbody></table></div><div class="foot"><button data-close>Cancel</button><button class="primary" id="ec-ok">Save</button></div>`, true);
      $("#ec-ok", m.el).onclick = () => {
        const before = JSON.stringify(b.items);
        b.items = $$("[data-c]", m.el).map((i) => ({ msku: i.dataset.c, qty: Math.round(Number(i.value) || 0) })).filter((x) => x.qty > 0);
        if (b.printed && JSON.stringify(b.items) !== before) b.reprint = true;
        m.close(); changed();
      };
    };

    const emptyBoxes = async (s, idxs) => {
      const L = boxList[s.shipmentId];
      if (!idxs.length) return;
      if (!await confirmBox(`Empty ${idxs.length === 1 ? "box " + (idxs[0] + 1) : idxs.length + " boxes"}?`,
        `<p>The contents go back to "left to box". The box number${idxs.length === 1 ? "" : "s"} stay${idxs.length === 1 ? "s" : ""} the same, so no other labels change — refill with <b>Contents</b> and reprint just ${idxs.length === 1 ? "this one" : "these"}.</p>`, "Empty")) return;
      for (const i of idxs) { L[i].items = []; if (L[i].printed) L[i].reprint = true; }
      sel.clear(); changed();
    };
    const deleteBoxes = async (s, idxs) => {
      const L = boxList[s.shipmentId];
      if (!idxs.length) return;
      idxs = [...idxs].sort((a, b) => a - b);
      const first = idxs[0], lastAfter = L.length - 1;
      const shifted = L.slice(first + 1).filter((_, k) => !idxs.includes(first + 1 + k));
      const printedShifted = shifted.filter((b) => b.printed).length;
      const html = shifted.length
        ? `<div class="banner warn"><div class="txt"><b>Renumbering warning.</b> Deleting ${idxs.length === 1 ? `box ${first + 1}` : `boxes ${idxs.map((i) => i + 1).join(", ")}`} moves every box after it up: box ${first + 2} becomes box ${first + 1}, and so on through box ${lastAfter + 1}.
            ${printedShifted ? `<b>${printedShifted} already-printed label${printedShifted === 1 ? "" : "s"} would be wrong</b> and must be reprinted.` : ""}</div></div>
           <p>To avoid reprinting, use <b>Empty</b> instead — it keeps the box number and you can refill it.</p>`
        : `<p>This is the last box, so no other box numbers change.</p>`;
      const choice = await new Promise((res) => {
        const m = modal(`<h2>Delete ${idxs.length === 1 ? "box " + (first + 1) : idxs.length + " boxes"}?</h2>${html}
          <div class="foot"><button data-close>Cancel</button>${shifted.length ? `<button id="d-empty">Empty instead</button>` : ""}<button class="primary danger" id="d-del">Delete${shifted.length ? " & renumber" : ""}</button></div>`);
        $("#d-del", m.el).onclick = () => { m.close(); res("delete"); };
        if ($("#d-empty", m.el)) $("#d-empty", m.el).onclick = () => { m.close(); res("empty"); };
        $$("[data-close]", m.el).forEach((b) => b.addEventListener("click", () => res(null)));
      });
      if (choice === "empty") { for (const i of idxs) { L[i].items = []; if (L[i].printed) L[i].reprint = true; } }
      else if (choice === "delete") {
        const keep = L.filter((_, i) => !idxs.includes(i));
        keep.forEach((b, i) => { if (i >= first && b.printed) b.reprint = true; });
        L.length = 0; L.push(...keep);
      } else return;
      sel.clear(); changed();
    };
    const sheetSettings = () => {
      const F = [["w", "Label width (in)"], ["h", "Label height (in)"], ["top", "Top margin (in)"], ["left", "Left margin (in)"], ["gapX", "Gap between columns (in)"], ["gapY", "Gap between rows (in)"], ["start", "Start at label # (1–6, to reuse a part-used sheet)"]];
      const m = modal(`<h2>6-per-page label sheet</h2><p class="small muted">2 labels across × 3 down on US Letter. Match these to your label sheets. A Letter page is 8.5 × 11 in, so 3 rows × height + gaps + top margin must fit in 11 in${sheet.h * 3 + sheet.gapY * 2 + sheet.top > 11 ? ` — <b class="bad">your current settings need ${(sheet.h * 3 + sheet.gapY * 2 + sheet.top).toFixed(2)} in</b>` : ""}.</p>
        <div class="form-grid">${F.map(([k, l]) => `<label class="f">${l}<input type="number" step="0.01" data-sh="${k}" value="${sheet[k]}"></label>`).join("")}</div>
        <div class="foot"><button id="sh-reset">Reset to Avery 94215</button><button data-close>Cancel</button><button class="primary" id="sh-ok">Save</button></div>`);
      $("#sh-reset", m.el).onclick = () => { $$("[data-sh]", m.el).forEach((i) => { i.value = SHEET0[i.dataset.sh]; }); };
      $("#sh-ok", m.el).onclick = () => {
        $$("[data-sh]", m.el).forEach((i) => { sheet[i.dataset.sh] = Number(i.value) || 0; });
        sheet.start = Math.min(6, Math.max(1, Math.round(sheet.start || 1)));
        try { const { start, ...keep } = sheet; localStorage.setItem("mm-sheet-v2", JSON.stringify(keep)); } catch {}
        m.close(); draw();
      };
    };

    const palletDialog = (s) => {
      if (!s.confirmationId) return toast("This shipment has no Amazon shipment ID yet — press Refresh.", true);
      const key = `mm-pallets-${s.shipmentId}`;
      let n0 = ""; try { n0 = localStorage.getItem(key) || ""; } catch {}
      n0 = n0 || s.freight?.pallets || "";
      const m = modal(`<h2>Pallet labels — ${esc(s.confirmationId)}</h2>
        <p class="small muted">Prints ${"<b>4 labels per pallet</b>"} (one for each side), numbered Pallet 1/N, 2/N…</p>
        <div class="form-grid"><label class="f">How many pallets?<input type="number" min="1" max="60" id="pl-n" value="${esc(n0)}" placeholder="e.g. 3"></label>
          <label class="f">Labels per pallet<input type="number" min="1" max="8" id="pl-k" value="4"></label>
          <label class="f">Template<select id="pl-f"><option value="6up" ${fmt === "6up" ? "selected" : ""}>6 per page (${sheet.w}×${sheet.h} in)</option><option value="4x6" ${fmt === "4x6" ? "selected" : ""}>4×6 thermal</option></select></label></div>
        <p class="small" id="pl-sum"></p>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="pl-ok">Print pallet labels</button></div>`);
      const sum = () => { const n = Math.round(+$("#pl-n", m.el).value || 0), k = Math.round(+$("#pl-k", m.el).value || 0), six = $("#pl-f", m.el).value === "6up"; $("#pl-sum", m.el).innerHTML = n > 0 && k > 0 ? `${n} pallet${n === 1 ? "" : "s"} × ${k} = <b>${n * k}</b> labels${six ? ` · ${Math.ceil((n * k + sheet.start - 1) / 6)} sheet${Math.ceil((n * k + sheet.start - 1) / 6) === 1 ? "" : "s"}` : ""}` : ""; };
      ["#pl-n", "#pl-k", "#pl-f"].forEach((q) => { $(q, m.el).oninput = sum; $(q, m.el).onchange = sum; }); sum();
      setTimeout(() => $("#pl-n", m.el).focus(), 50);
      $("#pl-ok", m.el).onclick = async () => {
        const n = Math.round(+$("#pl-n", m.el).value || 0), k = Math.round(+$("#pl-k", m.el).value || 0), six = $("#pl-f", m.el).value === "6up";
        if (!(n > 0 && n <= 60)) return toast("Enter how many pallets (1–60).", true);
        if (!(k > 0 && k <= 8)) return toast("Labels per pallet: 1–8.", true);
        try { localStorage.setItem(key, String(n)); } catch {}
        const w = window.open("", "_blank");
        if (!w) return toast("Allow pop-ups for this site to print labels.", true);
        m.close();
        w.document.write("<p style='font:14px Arial;padding:20px'>Preparing labels…</p>");
        let bw; try { bw = await loadBarcodes(); } catch { w.close(); return toast("Couldn't load the barcode generator — check your connection.", true); }
        w.document.open();
        w.document.write(palletLabelHtml(bw, { s, planName: p.name, from: p.address || {}, to: s.destAddress || {}, pallets: n, perPallet: k, six, sheet }));
        w.document.close();
        setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 400);
        if (six) { sheet.start = 1; }
      };
    };

    const printLabels = async (s, idxs, preW) => {
      const L = boxList[s.shipmentId];
      if (!idxs.length) { if (preW) preW.close(); return; }
      // never print from an out-of-date screen: save what's pending, or check nobody else changed the boxes
      if (!preW) {
        if (saveT) { if (!(await saveNow())) return; }
        else if (await pullBoxes(false)) return toast("The boxes were changed on another screen — the latest boxes are shown now. Check them and print again.", true);
      }
      if (!s.confirmationId) { if (preW) preW.close(); return toast("This shipment has no Amazon shipment ID yet — press Refresh.", true); }
      const empty = idxs.filter((i) => !L[i].items.length);
      if (empty.length) { if (preW) preW.close(); return toast(`Box ${empty.map((i) => i + 1).join(", ")} is empty.`, true); }
      const from = p.address || {}, to = s.destAddress || {};
      const labels = idxs.map((i) => {
        const b = L[i], n = i + 1;
        const twoD = `AMZN,PO:${s.confirmationId},` + b.items.map((x) => `FNSKU:${fnskuOf(s, x.msku)},QTY:${x.qty}`).join(",");
        const contents = b.items.length === 1
          ? `${(itemInfo[b.items[0].msku]?.title || b.items[0].msku).slice(0, 60)} - [${fnskuOf(s, b.items[0].msku)}] - ${b.items[0].qty}`
          : `Mixed SKUs (${b.items.length}) - ${b.items.reduce((a, x) => a + x.qty, 0)} units`;
        return { n, of: L.length, twoD, boxId: `${s.confirmationId}U${String(n).padStart(6, "0")}`, contents, mixed: b.items.length > 1 ? b.items.map((x) => `${asinOf(s, x.msku)} [${fnskuOf(s, x.msku)}] × ${x.qty}`) : [] };
      });
      const w = preW || window.open("", "_blank");
      if (!w) return toast("Allow pop-ups for this site to print labels.", true);
      w.document.write("<p style='font:14px Arial;padding:20px'>Preparing labels…</p>");
      let bw;
      try { bw = await loadBarcodes(); } catch (e) { w.close(); return toast("Couldn't load the barcode generator — check your connection.", true); }
      w.document.open();
      w.document.write(boxLabelHtml(bw, { s, planName: p.name, from, to, labels, six: fmt !== "4x6", sheet }));
      w.document.close();
      setTimeout(() => { try { w.focus(); w.print(); } catch { /* user can print manually */ } }, 400);
      for (const i of idxs) { L[i].printed = (L[i].printed || 0) + 1; L[i].reprint = false; }
      sheet.start = 1;
      save(); draw();
    };
    draw();
  };

  const labelButtons = (s, freight) => `<span class="small muted">Labels:</span>
    <button class="sm" data-lb="${esc(s.shipmentId)}" data-kind="box2">Box labels (2/page)</button>
    <button class="sm" data-lb="${esc(s.shipmentId)}" data-kind="box6">Box labels (6/page)</button>
    ${freight ? `<button class="sm" data-lb="${esc(s.shipmentId)}" data-kind="pallet">Pallet labels</button>` : ""}`;
  const bindLabels = () => $$("[data-lb]").forEach((b) => b.onclick = () => window.open(labelUrl(b.dataset.lb, b.dataset.kind), "_blank"));

  // ---- 4. freight ----
  const drawFreight = (box, d) => {
    const sh = d.shipments || [];
    const c = d.contact || defaults.contact || {};
    const mode = d.freightMode || "freight";
    const have = sh.some((s) => (s.transportOptions || []).length);
    box.innerHTML = `<div class="card"><div class="card-h"><h2>Freight</h2><div class="row">${sh.map((s) => labelButtons(s, false)).join("")}</div></div>
      <div class="filters">
        <label class="f">Ship by<select id="fm"><option value="freight" ${mode === "freight" ? "selected" : ""}>Amazon Freight — pallets (LTL / FTL)</option><option value="parcel" ${mode === "parcel" ? "selected" : ""}>Small parcel — boxes</option></select></label>
        <label class="f">Freight ready date<input type="date" id="rd" value="${d.readyDate || addDays(todayLA(), 1)}"></label>
        <label class="f">Contact name<input id="cn" value="${esc(c.name || "")}"></label>
        <label class="f">Contact phone<input id="cp" value="${esc(c.phoneNumber || "")}"></label>
        <label class="f">Contact email<input id="ce" value="${esc(c.email || "")}"></label></div>
      ${sh.map((s, si) => { const f = s.freight || {}; return `<div class="card" style="padding:12px;margin-top:12px"><b>→ ${esc(s.warehouse || s.shipmentId)}</b> <span class="small muted">${esc(s.city || "")} ${esc(s.state || "")} · ${fmtN(s.boxCount || 0)} boxes</span>
        <div class="filters pal ${mode === "freight" ? "" : "hidden"}" style="margin-top:8px">
          <label class="f"># pallets<input class="w-num" type="number" min="1" data-f="${si}" data-k="pallets" value="${f.pallets || ""}"></label>
          <label class="f">Length in<input class="w-num" type="number" data-f="${si}" data-k="length" value="${f.length || 48}"></label>
          <label class="f">Width in<input class="w-num" type="number" data-f="${si}" data-k="width" value="${f.width || 40}"></label>
          <label class="f">Height in<input class="w-num" type="number" data-f="${si}" data-k="height" value="${f.height || ""}"></label>
          <label class="f">Weight per pallet lb<input class="w-num" type="number" data-f="${si}" data-k="weight" value="${f.weight || ""}"></label>
          <label class="f">Declared value $<input class="w-num" type="number" data-f="${si}" data-k="declaredValue" value="${f.declaredValue || ""}"></label>
          <label class="chk" style="padding-bottom:8px"><input type="checkbox" data-f="${si}" data-k="stackable" ${f.stackable === false ? "" : "checked"}> Stackable</label></div>
        ${(s.transportOptions || []).map((o, i) => `<label class="chk" style="display:flex;margin:6px 0"><input type="radio" name="t-${esc(s.shipmentId)}" value="${esc(o.transportationOptionId)}" ${i === 0 ? "checked" : ""}>
          <b>${o.solution === "AMAZON_PARTNERED_CARRIER" ? "Amazon Freight / partnered" : "Your own carrier"}</b> · ${esc(o.carrier || "")} · ${esc((o.mode || "").replace("FREIGHT_", "").replace("GROUND_SMALL_PARCEL", "small parcel"))} · <b>${o.cost !== null ? fmt$(o.cost) : "no quote"}</b></label>`).join("")}</div>`; }).join("")}
      <div class="row" style="margin-top:12px">${canSpend() ? `<button ${have ? "" : 'class="primary"'} id="fq">${have ? "Re-quote" : "Get quote →"}</button>${have ? `<button class="primary" id="fc">Confirm freight →</button>` : ""}` : `<span class="small muted">A manager or admin books the freight.</span>`}</div></div>`;
    bindLabels();
    $("#fm").onchange = () => $$(".pal").forEach((x) => x.classList.toggle("hidden", $("#fm").value !== "freight"));
    if (!canSpend()) return;
    const collect = () => {
      const freight = {};
      sh.forEach((s, si) => {
        const f = {};
        $$(`[data-f="${si}"]`).forEach((i) => { f[i.dataset.k] = i.type === "checkbox" ? i.checked : i.value; });
        freight[s.shipmentId] = f;
      });
      return { mode: $("#fm").value, readyDate: $("#rd").value, contact: { name: $("#cn").value.trim(), phoneNumber: $("#cp").value.trim(), email: $("#ce").value.trim() }, freight };
    };
    $("#fq").onclick = () => run("freight_quote", collect());
    if ($("#fc")) $("#fc").onclick = () => {
      const selections = {}; let total = 0;
      for (const s of sh) {
        const v = $(`input[name="t-${CSS.escape(s.shipmentId)}"]:checked`)?.value;
        selections[s.shipmentId] = v;
        total += (s.transportOptions || []).find((o) => o.transportationOptionId === v)?.cost || 0;
      }
      run("freight_confirm", { selections }, "Book freight?", `<p>Freight charges of <b>${fmt$(total)}</b> are billed to your seller account. After this the shipment is final.</p>`, `Book — ${fmt$(total)}`);
    };
  };

  // ---- 5. done ----
  const drawDone = (box, d) => {
    const sh = d.shipments || [];
    box.innerHTML = `<div class="card"><div class="card-h"><h2>${p.status === "cancelled" ? "Cancelled" : p.status === "deleted" ? "Deleted" : "Ready to ship"}</h2>${p.inbound_plan_id && canShip() ? `<button id="rf">Refresh from Amazon</button>` : ""}</div>
      ${sh.map((s) => `<div class="card" style="padding:12px"><div class="row between"><div><b>${esc(s.confirmationId || s.shipmentId)}</b> → <b>${esc(s.warehouse || "")}</b> <span class="small muted">${esc(s.city || "")} ${esc(s.state || "")} · ${fmtN(s.boxCount || 0)} boxes ${s.freight?.pallets ? `· ${s.freight.pallets} pallets` : ""} ${s.status ? "· " + esc(s.status) : ""}</span></div>
        ${p.status === "confirmed" ? `<div class="row">${labelButtons(s, d.freightMode === "freight")}</div>` : ""}</div></div>`).join("") || `<p class="muted">No shipments.</p>`}
      ${d.placementFee !== undefined ? `<p class="small muted">Placement fee ${fmt$(d.placementFee)}</p>` : ""}</div>`;
    bindLabels();
    if ($("#rf")) $("#rf").onclick = () => run("refresh");
  };
  await render();
}

// ---------------- images ----------------
PAGES.images = async (el, params) => {
  el.innerHTML = header("Image updates", "Pick a product, swap images, push to Amazon") + `
    <div class="card"><div class="filters"><div class="f" style="flex:1">Product<div id="pk"></div></div></div></div>
    <div id="body"><div class="empty">Pick a product to see its current images.</div></div>
    <div class="card flush"><div class="card-h"><h2>Recent image pushes</h2></div><div id="jobs"></div></div>`;
  const SL = ["MAIN", "PT01", "PT02", "PT03", "PT04", "PT05", "PT06", "PT07", "PT08", "SWCH"];
  const label = (s) => s === "MAIN" ? "Main image" : s === "SWCH" ? "Swatch" : "Image " + (Number(s.slice(2)) + 1);
  const loadJobs = async () => {
    const j = await GET("/images/jobs");
    table($("#jobs"), [
      { k: "created_at", l: "When", f: (r) => dt(r.created_at) },
      { k: "sku", l: "SKU", f: (r) => `<b class="mono">${esc(r.sku)}</b><div class="small">${esc(r.asin)}</div>` },
      { k: "slots", l: "Changes", f: (r) => Object.entries(JSON.parse(r.slots)).map(([k, v]) => `${label(k)}: ${v === null ? "remove" : "replace"}`).join("<br>"), noSort: 1 },
      { k: "user", l: "By", f: (r) => esc(r.user) },
      { k: "status", l: "Status", f: (r) => `<span class="badge ${r.status === "accepted" ? "good" : r.status === "error" ? "bad" : "info"}">${esc(r.status)}</span><div class="small" style="max-width:380px;white-space:pre-wrap">${esc(r.result || "")}</div>` },
    ], j, { sort: "created_at", tall: false, limit: 50, empty: "No image updates yet." });
  };
  const show = async (sku) => {
    $("#body").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    let d;
    try { d = await GET("/images/" + encodeURIComponent(sku)); } catch (e) { $("#body").innerHTML = `<div class="banner bad"><div class="txt">${esc(e.message)}</div></div>`; return; }
    const changes = {};
    const draw = () => {
      $("#body").innerHTML = `<div class="card"><div class="card-h"><div>${prodCell(d.product)}</div>
        ${canEdit() ? `<div class="row"><button id="reset">Reset</button><button class="primary" id="push">Push ${Object.keys(changes).length || ""} change${Object.keys(changes).length === 1 ? "" : "s"} to Amazon</button></div>` : ""}</div>
        <div class="img-grid">${SL.map((s) => {
          const cur = d.images[s], ch = changes[s];
          const src = ch === undefined ? cur?.link : ch;
          return `<div class="img-slot ${ch !== undefined ? (ch === null ? "del changed" : "changed") : ""}">
            <div class="row between"><b class="small">${label(s)}</b><span class="faint small mono">${s}</span></div>
            <div class="pic">${src ? `<img src="${esc(src)}" alt="">` : cur?.link && ch === null ? `<img src="${esc(cur.link)}" alt="">` : `<span class="faint small">empty</span>`}</div>
            <div class="small faint">${cur ? `${cur.width}×${cur.height}` : "no image"}${ch === null ? " · <b class='bad'>will be removed</b>" : ch ? " · <b class='warn'>new</b>" : ""}</div>
            ${canEdit() ? `<div class="row"><label class="btn sm" style="cursor:pointer">Upload<input type="file" accept="image/jpeg,image/png,image/tiff,image/gif" data-up="${s}" hidden></label>
              <button class="sm" data-url="${s}">URL</button>${s !== "MAIN" && cur ? `<button class="sm danger" data-del="${s}">Remove</button>` : ""}
              ${ch !== undefined ? `<button class="sm" data-undo="${s}">Undo</button>` : ""}</div>` : ""}
          </div>`;
        }).join("")}</div>
        <p class="small muted" style="margin-top:12px">Amazon wants the main image on a pure white background, at least 1000 px on the longest side (for zoom). Images normally show on the listing within 15 minutes to a few hours.</p></div>`;
      if (!canEdit()) return;
      $$("[data-up]").forEach((i) => i.onchange = async () => {
        const f = i.files[0]; if (!f) return;
        const fd = new FormData(); fd.append("file", f);
        try { toast("Uploading…"); const r = await api("POST", "/images/upload", fd); changes[i.dataset.up] = r.url; draw(); } catch (e) { toast(e.message, true); }
      });
      $$("[data-url]").forEach((b) => b.onclick = () => { const u = prompt("Image URL (https://…)"); if (u) { changes[b.dataset.url] = u.trim(); draw(); } });
      $$("[data-del]").forEach((b) => b.onclick = () => { changes[b.dataset.del] = null; draw(); });
      $$("[data-undo]").forEach((b) => b.onclick = () => { delete changes[b.dataset.undo]; draw(); });
      $("#reset").onclick = () => { Object.keys(changes).forEach((k) => delete changes[k]); draw(); };
      $("#push").onclick = async () => {
        if (!Object.keys(changes).length) return toast("Make a change first.", true);
        const html = `<p>These image changes will be sent to Amazon for <b class="mono">${esc(sku)}</b> (${esc(d.product.asin)}):</p><ul>${Object.entries(changes).map(([k, v]) => `<li>${label(k)}: ${v === null ? "<b class='bad'>remove</b>" : "replace"}</li>`).join("")}</ul>`;
        if (!await confirmBox("Push image changes?", html, "Push to Amazon")) return;
        try { await api("POST", "/images/push", { sku, slots: changes }); toast("Sent — Amazon's response appears below in a few seconds."); setTimeout(loadJobs, 4000); loadJobs(); }
        catch (e) { toast(e.message, true); }
      };
    };
    draw();
  };
  await picker($("#pk"), { single: true, placeholder: "Search SKU, ASIN or title…", onChange: (s) => s[0] && show(s[0]) });
  if (params.get("sku")) show(params.get("sku"));
  loadJobs();
};

// ---------------- settings & sync ----------------
// Admin → Settings → Box templates: the box sizes offered in "Add boxes" and in Warehouse scanning
async function boxTplSettings(el) {
  let c = await GET("/ship/scan/config");
  const draw = () => {
    el.innerHTML = `<div class="card" style="max-width:760px"><h2>Box templates</h2>
      <p class="small muted">The box sizes shown as quick buttons in <b>Add boxes</b> (Shipping) and as the box choices in Warehouse scanning. Inches; Amazon allows up to 25 in a side. Weight is optional and pre-fills the box weight.</p>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Name</th><th class="n">Length</th><th class="n">Width</th><th class="n">Height</th><th class="n">Weight (lb)</th><th></th></tr></thead><tbody>
      ${c.sizes.map((z, i) => `<tr><td><input data-z="${i}" data-k="name" value="${esc(z.name)}" style="width:140px"></td>${["length", "width", "height", "weight"].map((k) => `<td class="n"><input class="w-num" type="number" step="0.1" data-z="${i}" data-k="${k}" value="${z[k] ?? ""}"></td>`).join("")}<td><button class="sm" data-zdel="${i}" title="Remove">×</button></td></tr>`).join("")}
      </tbody></table></div>
      <div class="row" style="margin-top:8px"><button class="sm" id="bt-add">+ Add template</button></div>
      <hr class="sep"><div class="small"><b>Custom</b> starts as <input class="w-num" type="number" id="bt-cl" value="${c.custom.length}"> × <input class="w-num" type="number" id="bt-cw" value="${c.custom.width}"> × <input class="w-num" type="number" id="bt-ch" value="${c.custom.height}"> in</div>
      <div class="row" style="margin-top:14px"><button class="primary" id="bt-save">Save</button></div></div>`;
    const read = () => $$("[data-z]", el).forEach((i) => { const z = c.sizes[+i.dataset.z]; z[i.dataset.k] = i.dataset.k === "name" ? i.value : (i.value === "" ? null : Number(i.value)); });
    $$("[data-zdel]", el).forEach((b) => b.onclick = () => { read(); c.sizes.splice(+b.dataset.zdel, 1); draw(); });
    $("#bt-add", el).onclick = () => { read(); c.sizes.push({ name: "", length: "", width: "", height: "" }); draw(); };
    $("#bt-save", el).onclick = async () => {
      read();
      try { c = await api("PUT", "/ship/scan/config", { sizes: c.sizes.filter((z) => z.name), custom: { length: $("#bt-cl", el).value, width: $("#bt-cw", el).value, height: $("#bt-ch", el).value } }); toast("Box templates saved."); draw(); }
      catch (e) { toast(e.message, true); }
    };
  };
  draw();
}

// Admin → Settings → Warehouse scanning: turn the tablet packing mode on/off and set its box sizes
async function scanSettings(el) {
  let c = await GET("/ship/scan/config");
  const draw = () => {
    el.innerHTML = `<div class="grid g2"><div class="card"><h2>Warehouse scanning</h2>
      <p class="small muted">A full-screen tablet mode (FBA → Warehouse scanning) where the warehouse packs FBA boxes by scanning each item. Pick a shipment, pick a box size, scan, “Close box” → the box is added to the shipment and its label prints. When it's off, it isn't shown to anyone.</p>
      <label class="row" style="gap:10px;margin:12px 0"><input type="checkbox" id="ss-on" ${c.enabled ? "checked" : ""}><b>Turn on Warehouse scanning</b></label>
      <div class="stack">
        <label class="row" style="gap:8px"><input type="checkbox" id="ss-w" ${c.askWeight ? "checked" : ""}>Ask for the box weight when a box is closed (Amazon needs a weight)</label>
        <label class="row" style="gap:8px"><input type="checkbox" id="ss-p" ${c.autoPrint ? "checked" : ""}>Print the box label as soon as the box is closed</label>
        <label class="row" style="gap:8px"><input type="checkbox" id="ss-l" ${c.learnCodes ? "checked" : ""}>Unknown barcode → packer picks the item and the barcode is remembered</label>
        <label class="row" style="gap:8px"><input type="checkbox" id="ss-o" ${c.overScan ? "checked" : ""}>Allow packing more units than the shipment has (normally blocked)</label>
      </div>
      <div class="form-grid" style="margin-top:12px">
        <label class="f">Label<select id="ss-fmt"><option value="4x6" ${c.labelFormat !== "6up" ? "selected" : ""}>4×6 thermal</option><option value="6up" ${c.labelFormat === "6up" ? "selected" : ""}>6 per page (Avery 94215)</option></select></label>
        <label class="f">Default box weight (lb, optional)<input type="number" step="0.1" id="ss-dw" value="${c.defaultWeight ?? ""}"></label>
      </div><p class="small muted" style="margin-top:10px">Box sizes: Settings → <b>Box templates</b>.</p></div>
      <div class="card"><h2>Tablet & thermal printer set-up</h2><ul class="small" style="margin:0;padding-left:18px;line-height:1.7">
        <li>Sign the tablet in with a <b>warehouse</b> account and open FBA → Warehouse scanning. Tap ⛶ for full screen.</li>
        <li>A USB / Bluetooth barcode scanner works as a keyboard: set it to send <b>Enter</b> after each scan (most do by default).</li>
        <li>Set the thermal printer's paper to <b>4 × 6 in</b>, margins none, scale 100%.</li>
        <li>Browsers always show the print dialog. To print with no dialog on a Windows tablet / Chromebook, start Chrome with <span class="mono">--kiosk-printing</span> and the thermal printer as the default printer.</li>
      </ul></div></div>
      <div class="row" style="margin-top:12px"><button class="primary" id="ss-save">Save</button></div>`;
    $("#ss-save", el).onclick = async () => {
      const body = { enabled: $("#ss-on", el).checked, askWeight: $("#ss-w", el).checked, autoPrint: $("#ss-p", el).checked, learnCodes: $("#ss-l", el).checked, overScan: $("#ss-o", el).checked,
        labelFormat: $("#ss-fmt", el).value, defaultWeight: $("#ss-dw", el).value };
      try { c = await api("PUT", "/ship/scan/config", body); state.me.features = { ...(state.me.features || {}), scan: c.enabled }; drawNav(); toast(c.enabled ? "Saved — Warehouse scanning is on (FBA menu)." : "Saved — Warehouse scanning is off."); draw(); }
      catch (e) { toast(e.message, true); }
    };
  };
  draw();
}

PAGES.settings = async (el) => {
  const d = await GET("/system");
  const sec = d.secrets;
  const JOBS = [["listings", "Product list", "every 12 h"], ["orders_recent", "Recent orders (sales)", "every hour"], ["orders_refresh", "Order corrections (last 3 weeks)", "daily"],
    ["inventory", "FBA inventory", "every hour"], ["catalog", "Images & brands", "every 6 h"], ["fees", "Fee + inventory-planning reports", "daily"],
    ["reprice", "Repricer", "every 15 min"], ["sellers", "Seller count check", "every 30 min"]];
  const st = (k) => sec[k] === "worker-secret" ? '<span class="badge good">set (Worker secret)</span>' : sec[k] ? '<span class="badge good">set</span>' : '<span class="badge">not set</span>';
  el.innerHTML = header("Settings & sync") + `
    <div class="tabs"><button data-t="conn" class="on">Connections</button><button data-t="sync">Data sync</button><button data-t="prod">Products & costs</button><button data-t="logs">Logs</button>${d.isAdmin ? `<button data-t="boxes">Box templates</button><button data-t="scan">Warehouse scanning</button><button data-t="audit">Audit trail</button>` : ""}</div>
    <div data-p="conn">
      <div class="grid g2">
      <div class="card"><h2>Amazon</h2>
        <p class="row"><span class="dot ${d.connected ? "good" : "bad"}"></span><b>${d.connected ? "Connected" : "Not connected"}</b> <span class="muted small">via your commerce-mcp Worker</span></p>
        <p class="small muted">This system reaches Amazon through the <span class="mono">commerce-mcp</span> Worker you already run, the same way your review requester does. Paste that Worker's MCP secret: it's the last part of your Commerce connector URL (<span class="mono">…/mcp/<b>THIS-PART</b></span>), or the same value you gave the review requester as <span class="mono">COMMERCE_MCP_SECRET</span>.</p>
        ${d.isAdmin ? `<label class="f">commerce-mcp secret ${st("COMMERCE_MCP_SECRET")}<input type="password" id="k-mcp" placeholder="${sec.COMMERCE_MCP_SECRET ? "•••••••• (leave blank to keep)" : "paste secret"}" autocomplete="off"></label>
        <div class="row" style="margin-top:10px"><button class="primary" id="save-mcp">Save</button><button id="test-amz">Test connection</button></div>` : `<p class="small muted">Only admins can change connections.</p>`}
      </div>
      <div class="card"><h2>Email</h2>
        <p class="row"><span class="dot ${d.email ? "good" : "bad"}"></span><b>${d.email === "gmail" ? "Gmail" : d.email === "resend" ? "Resend" : "Not set up"}</b></p>
        <p class="small muted"><b>Easiest: Gmail.</b> Turn on 2-Step Verification in your Google Account, then create an <b>App password</b> (Google Account → Security → App passwords) and paste it here. Alerts are sent from and to your Gmail.</p>
        ${d.isAdmin ? `<div class="form-grid"><label class="f">Gmail address ${st("GMAIL_USER")}<input id="k-gu" placeholder="you@gmail.com" autocomplete="off"></label>
          <label class="f">Gmail app password ${st("GMAIL_APP_PASSWORD")}<input type="password" id="k-gp" placeholder="16 letters" autocomplete="off"></label></div>
          <details style="margin-top:10px"><summary class="small">Or use Resend instead</summary><label class="f" style="margin-top:8px">Resend API key ${st("RESEND_API_KEY")}<input type="password" id="k-rs" autocomplete="off"></label></details>
          <hr class="sep">
          <div class="form-grid"><label class="f">Alert email(s)<input id="k-to" value="${esc(d.alertEmails.join(", "))}" placeholder="defaults to the Gmail address"></label>
          <label class="f">Your time zone (for email times)<select id="k-tz">${["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Asia/Jerusalem"].map((z) => `<option ${z === d.timezone ? "selected" : ""}>${z}</option>`).join("")}</select></label></div>
          <div class="row" style="margin-top:10px"><button class="primary" id="save-em">Save</button><button id="test-em">Send test email</button></div>` : ""}
      </div>
      <div class="card" id="ads-card"><h2>Amazon Ads</h2><div class="small muted">Loading…</div></div></div>
    </div>
    <div data-p="sync" class="hidden">
      ${d.storage ? `<div class="card"><h2>Cloudflare storage today</h2><div class="progress"><div style="width:${Math.min(100, d.storage.writesToday / d.storage.budget * 100)}%"></div></div>
        <p class="small muted">${fmtN(d.storage.writesToday)} of ${fmtN(d.storage.budget)} database writes used today (resets midnight UTC). The history import pauses at 50% and other syncs at 85% so the dashboard keeps working.</p></div>` : ""}
      ${d.backfill ? `<div class="card"><h2>Sales history</h2><div class="progress"><div style="width:${Math.min(100, d.backfill.daysLoaded / d.backfill.total * 100)}%"></div></div>
        <p class="small muted">${d.backfill.done ? "Complete" : `Loading: ${fmtN(d.backfill.daysLoaded)} of ${d.backfill.total} days`} · oldest day loaded: ${dayFmt(d.backfill.oldest)} · ${fmtN(d.counts.salesRows)} SKU-days</p></div>` : ""}
      <div class="card flush"><div class="card-h"><h2>Scheduled jobs</h2>${canEdit() ? `<button class="sm" data-sync="all">Run everything now</button>` : ""}</div>
        <div class="tbl-wrap"><table class="t"><thead><tr><th>Job</th><th>Schedule</th><th>Last run</th><th>Last success</th><th>Info</th><th></th></tr></thead><tbody>
        ${JOBS.map(([k, l, s]) => { const j = d.jobs[k] || {}; const ok = j.last_ok && j.last_ok === j.last_run; return `<tr><td><span class="dot ${!j.last_run ? "" : ok ? "good" : "bad"}"></span> <b>${l}</b></td><td class="small">${s}</td><td class="small">${ago(j.last_run)}</td><td class="small">${ago(j.last_ok)}</td><td class="small" style="max-width:340px">${esc(j.info || "")}</td><td>${canEdit() ? `<button class="sm" data-sync="${k}">Run now</button>` : ""}</td></tr>`; }).join("")}
        </tbody></table></div></div>
      <div class="card flush"><div class="card-h"><h2>Amazon reports</h2></div><div class="tbl-wrap" style="max-height:400px"><table class="t"><thead><tr><th>Requested</th><th>Report</th><th>Status</th><th class="n">Rows</th><th>Details</th></tr></thead><tbody>
        ${d.reports.map((r) => `<tr><td class="small">${dt(r.created_at)}</td><td class="small"><b>${esc(r.kind)}</b> <span class="faint">${esc(r.params && r.params !== "{}" ? r.params : "")}</span></td><td><span class="badge ${r.status === "done" ? "good" : r.status === "error" ? "bad" : r.status === "empty" ? "" : "info"}">${esc(r.status)}</span></td><td class="n">${fmtN(r.rows)}</td><td class="small bad">${esc(r.error || "")}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No reports yet</td></tr>`}
        </tbody></table></div></div>
    </div>
    <div data-p="prod" class="hidden">
      <div class="card"><div class="row between"><div><h2>Mr Miracle products & unit costs</h2><p class="small muted" style="margin:0">Anything with “Mr Miracle” in the brand or title is Mr Miracle by default. Override per product here. Unit cost (COGS) drives the profit numbers.</p></div>
        ${canEdit() ? `<button id="cogs">Import costs (CSV)</button>` : ""}</div>
        <div class="row" style="margin-top:12px"><input id="pq" placeholder="Search" style="width:240px"><select id="pf"><option value="">All</option><option value="1">Mr Miracle</option><option value="0">Not Mr Miracle</option><option value="nocost">Missing cost</option></select></div></div>
      <div class="card flush" id="ptbl"></div>
    </div>
    <div data-p="logs" class="hidden">
      <div class="card flush"><div class="card-h"><h2>Emails sent</h2></div><div class="tbl-wrap" style="max-height:300px"><table class="t"><thead><tr><th>When</th><th>Type</th><th>Subject</th><th>Status</th></tr></thead><tbody>
        ${d.emails.map((e) => `<tr><td class="small">${dt(e.ts)}</td><td class="small">${esc(e.kind)}</td><td class="small">${esc(e.subject)}</td><td><span class="badge ${e.status === "sent" ? "good" : "bad"}">${esc(e.status)}</span> <span class="small bad">${esc(e.error || "")}</span></td></tr>`).join("") || `<tr><td colspan="4" class="empty">No emails yet</td></tr>`}</tbody></table></div></div>
      <div class="card flush"><div class="card-h"><h2>System log</h2></div><div class="tbl-wrap" style="max-height:400px"><table class="t"><thead><tr><th>When</th><th>Area</th><th>Message</th></tr></thead><tbody>
        ${d.logs.map((l) => `<tr><td class="small nowrap">${dt(l.ts)}</td><td class="small">${esc(l.area)}</td><td class="small mono" style="white-space:pre-wrap">${esc(l.msg)}</td></tr>`).join("") || `<tr><td colspan="3" class="empty">Nothing logged</td></tr>`}</tbody></table></div></div>
    </div>
    <div data-p="audit" class="hidden"><div class="card flush" id="aud"></div></div>
    <div data-p="scan" class="hidden" id="scan-set"></div>
    <div data-p="boxes" class="hidden" id="box-set"></div>`;
  $$(".tabs button").forEach((b) => b.onclick = async () => {
    $$(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $$("[data-p]").forEach((p) => p.classList.toggle("hidden", p.dataset.p !== b.dataset.t));
    if (b.dataset.t === "prod") drawProducts();
    if (b.dataset.t === "scan") scanSettings($("#scan-set"));
    if (b.dataset.t === "boxes") boxTplSettings($("#box-set"));
    if (b.dataset.t === "audit") {
      const a = await GET("/audit");
      table($("#aud"), [{ k: "ts", l: "When", f: (r) => dt(r.ts) }, { k: "user", l: "User" }, { k: "action", l: "Action" }, { k: "detail", l: "Detail", f: (r) => `<span class="small mono">${esc(r.detail)}</span>` }], a, { sort: "ts" });
    }
  });
  $$("[data-sync]").forEach((b) => b.onclick = async () => { await api("POST", "/system/sync", { task: b.dataset.sync }); toast("Started — refresh in a minute to see results."); });
  if (d.isAdmin) {
    adsCard($("#ads-card"), d);
    $("#save-mcp").onclick = async () => { const v = $("#k-mcp").value.trim(); if (!v) return toast("Paste the secret first.", true); await api("PUT", "/system/connections", { COMMERCE_MCP_SECRET: v }); toast("Saved — testing…"); setTimeout(() => $("#test-amz").click(), 300); };
    $("#test-amz").onclick = async () => { try { const r = await api("POST", "/system/test-amazon"); toast(`Amazon connected ✓ (${(r.marketplaces || []).join(", ")})`); route(); } catch (e) { toast(e.message, true); } };
    $("#save-em").onclick = async () => {
      const b = { alertEmails: $("#k-to").value, timezone: $("#k-tz").value };
      if ($("#k-gu").value.trim()) b.GMAIL_USER = $("#k-gu").value.trim();
      if ($("#k-gp").value.trim()) b.GMAIL_APP_PASSWORD = $("#k-gp").value.replace(/\s+/g, "");
      if ($("#k-rs").value.trim()) b.RESEND_API_KEY = $("#k-rs").value.trim();
      await api("PUT", "/system/connections", b); toast("Saved"); route();
    };
    $("#test-em").onclick = async () => { try { const r = await api("POST", "/system/test-email"); toast("Test email sent to " + r.to.join(", ")); } catch (e) { toast(e.message, true); } };
  }
  let plist = null, pterm = "", pf = "";
  const drawProducts = async () => {
    plist = plist || await products(true);
    let rows = plist;
    if (pterm) rows = rows.filter((p) => (p.sku + p.asin + p.title + p.brand).toLowerCase().includes(pterm));
    if (pf === "1" || pf === "0") rows = rows.filter((p) => String(p.mrm) === pf);
    if (pf === "nocost") rows = rows.filter((p) => p.cogs === null);
    table($("#ptbl"), [
      { k: "sku", l: "Product", f: prodCell, cls: "prod" },
      { k: "brand", l: "Brand", f: (p) => esc(p.brand || "") },
      { k: "status", l: "Status", f: (p) => `<span class="small">${esc(p.status || "")} ${esc(p.fulfillment || "")}</span>` },
      { k: "units30", l: "Sold 30d", n: 1, f: (p) => fmtN(p.units30) },
      { k: "price", l: "Price", n: 1, f: (p) => fmt$(p.price) },
      { k: "mrm", l: "Mr Miracle?", f: (p) => canEdit() ? `<select data-m="${esc(p.sku)}"><option value="" ${p.is_mrm === null ? "selected" : ""}>Auto (${p.mrm_auto ? "yes" : "no"})</option><option value="1" ${p.is_mrm === 1 ? "selected" : ""}>Yes</option><option value="0" ${p.is_mrm === 0 ? "selected" : ""}>No</option></select>` : p.mrm ? "Yes" : "No" },
      { k: "cogs", l: "Unit cost", n: 1, f: (p) => canEdit() ? `<input class="w-num" type="number" step="0.01" data-c="${esc(p.sku)}" value="${p.cogs ?? ""}">` : fmt$(p.cogs) },
    ], rows, {
      sort: "units30", after: (tEl) => {
        $$("[data-m]", tEl).forEach((s) => s.onchange = async () => { await api("PATCH", "/products", { sku: s.dataset.m, mrm: s.value === "" ? null : Number(s.value) }); productsCache = null; toast("Saved"); });
        $$("[data-c]", tEl).forEach((s) => s.onchange = async () => { await api("PATCH", "/products", { sku: s.dataset.c, cogs: s.value === "" ? null : Number(s.value) }); toast("Saved"); });
      },
    });
  };
  $("#pq").oninput = debounce(() => { pterm = $("#pq").value.toLowerCase(); drawProducts(); }, 200);
  $("#pf").onchange = () => { pf = $("#pf").value; drawProducts(); };
  if ($("#cogs")) $("#cogs").onclick = () => {
    const m = modal(`<h2>Import unit costs</h2><p class="small muted">Paste two columns: <span class="mono">SKU (or ASIN), unit cost</span>. Straight from a spreadsheet works.</p>
      <textarea id="cv" rows="12"></textarea><div class="foot"><button data-close>Cancel</button><button class="primary" id="cv-ok">Import</button></div>`);
    $("#cv-ok", m.el).onclick = async () => { const r = await api("POST", "/products/cogs", { csv: $("#cv", m.el).value }); m.close(); toast(`Updated ${r.updated} SKUs`); plist = null; drawProducts(); };
  };
};

// ---------------- users ----------------
PAGES.users = async (el) => {
  if (state.me.role !== "admin") { el.innerHTML = header("Users") + `<div class="banner warn"><div class="txt">Admins only.</div></div>`; return; }
  const u = await GET("/users");
  el.innerHTML = header("Users", "Who can sign in, and what they can do", `<button class="primary" id="add">Add user</button>`) + `
    <div class="card small muted"><b>Admin</b>: everything, including users and connections. <b>Manager</b>: everything except users/connections (can change prices, rules, images). <b>Warehouse</b>: Inventory and Shipping only — build shipments, enter boxes, print labels (can't confirm anything that costs money). <b>Viewer</b>: read-only dashboards.</div>
    <div class="card flush" id="t"></div>`;
  table($("#t"), [
    { k: "name", l: "Name", f: (r) => `<b>${esc(r.name || "")}</b><div class="small muted">${esc(r.email)}</div>` },
    { k: "role", l: "Role", f: (r) => `<select data-role="${r.id}">${["admin", "manager", "warehouse", "viewer"].map((x) => `<option ${x === r.role ? "selected" : ""}>${x}</option>`).join("")}</select>` },
    { k: "sections", l: "Sections they can use", noSort: 1, f: (r) => r.role === "admin" ? `<span class="small muted">All (admin)</span>`
      : `<button class="sm" data-sec="${r.id}">${r.sections ? r.sections.map((k) => SECTION_LABELS[k] || k).join(", ") : "All sections"}</button>` },
    { k: "active", l: "Active", f: (r) => `<input type="checkbox" data-act="${r.id}" ${r.active ? "checked" : ""}>` },
    { k: "last_login", l: "Last sign-in", f: (r) => ago(r.last_login) },
    { k: "x", l: "", noSort: 1, f: (r) => `<button class="sm" data-pw="${r.id}">Reset password</button> ${r.id !== state.me.id ? `<button class="sm danger" data-del="${r.id}">Delete</button>` : ""}` },
  ], u, { tall: false });
  const patch = async (id, b) => { try { await api("PATCH", "/users/" + id, b); toast("Saved"); } catch (e) { toast(e.message, true); route(); } };
  $$("[data-role]").forEach((s) => s.onchange = () => patch(s.dataset.role, { role: s.value }));
  $$("[data-act]").forEach((s) => s.onchange = () => patch(s.dataset.act, { active: s.checked }));
  $$("[data-sec]").forEach((b) => b.onclick = () => {
    const usr = u.find((x) => x.id === Number(b.dataset.sec));
    const groups = NAV_GROUPS.filter((g) => g.key !== "overview");
    const on = new Set(usr.sections || groups.map((g) => g.key));
    const m = modal(`<h2>Sections for ${esc(usr.name || usr.email)}</h2><p class="small muted">They only see and can use the ticked sections (the Business overview shows just those too). Their role still applies inside each section${usr.role === "warehouse" ? " — warehouse accounts only get the warehouse pages of FBA, Inventory and Purchasing" : ""}.</p>
      <div class="sec-grid">${groups.map((g) => `<label class="opt-card"><input type="checkbox" value="${g.key}" ${on.has(g.key) ? "checked" : ""}><div><b>${g.label}</b><div class="small muted">${g.items.map((i) => i[1]).join(" · ")}</div></div></label>`).join("")}</div>
      <div class="foot"><button id="s-all" style="margin-right:auto">Tick all</button><button data-close>Cancel</button><button class="primary" id="s-ok">Save</button></div>`, true);
    $("#s-all", m.el).onclick = () => $$("input[type=checkbox]", m.el).forEach((c) => c.checked = true);
    $("#s-ok", m.el).onclick = async () => {
      const list = $$("input[type=checkbox]:checked", m.el).map((c) => c.value);
      if (!list.length) return toast("Tick at least one section.", true);
      await patch(usr.id, { sections: list.length === groups.length ? null : list }); m.close(); route();
    };
  });
  $$("[data-pw]").forEach((b) => b.onclick = () => { const p = prompt("New password (8+ characters)"); if (p) patch(b.dataset.pw, { password: p }); });
  $$("[data-del]").forEach((b) => b.onclick = async () => { if (await confirmBox("Delete user?", "They will be signed out and can't sign in again.", "Delete")) { await api("DELETE", "/users/" + b.dataset.del); route(); } });
  $("#add").onclick = () => {
    const m = modal(`<h2>Add user</h2><div class="form-grid">
      <label class="f">Name<input id="u-n"></label><label class="f">Email<input id="u-e" type="email"></label>
      <label class="f">Role<select id="u-r"><option>viewer</option><option>warehouse</option><option selected>manager</option><option>admin</option></select></label>
      <label class="f">Temporary password<input id="u-p" value="${Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8)}"></label></div>
      <p class="small muted">Share the email and temporary password with them. They can change it after signing in.</p>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="u-ok">Create</button></div>`);
    $("#u-ok", m.el).onclick = async () => {
      try { await api("POST", "/users", { name: $("#u-n", m.el).value, email: $("#u-e", m.el).value, role: $("#u-r", m.el).value, password: $("#u-p", m.el).value }); m.close(); toast("User created"); route(); }
      catch (e) { toast(e.message, true); }
    };
  };
};


// ======================================================================
// INVENTORY & PURCHASING
// ======================================================================
const kpi = (l, v, s = "") => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
const fmtC = (n) => n === null || n === undefined || n === "" || !isFinite(n) ? "—" : (n < 0 ? "-$" : "$") + Math.abs(Number(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) < 1 && n !== 0 ? 4 : 2 });

const invProducts = async () => (await GET("/inv/products")).products;
/** Datalist-backed product name input; returns a function that resolves the id. */
function productInput(list, value = "", id = "pp") {
  return { html: `<input id="${id}" list="${id}-dl" value="${esc(value)}" placeholder="Type a product name" style="width:100%"><datalist id="${id}-dl">${list.map((p) => `<option value="${esc(p.name)}">${esc(p.title || "")}</option>`).join("")}</datalist>`,
    get: (root) => { const v = $(`#${id}`, root).value.trim(); return list.find((p) => p.name === v)?.id || null; } };
}

// ---------------- products ----------------
PAGES["inv-products"] = async (el, params) => {
  if (params.get("id")) return invProductPage(el, Number(params.get("id")));
  let d = await GET("/inv/products"), term = "", f = "active";
  const draw = () => {
    const P = d.products;
    let rows = P.filter((p) => f === "inactive" ? !p.active : p.active);
    if (f === "stock") rows = rows.filter((p) => p.onHand);
    if (f === "nomap") rows = rows.filter((p) => !p.skus.length);
    if (f === "novendor") rows = rows.filter((p) => !p.vendor);
    if (term) rows = rows.filter((p) => (p.name + " " + (p.title || "") + " " + (p.upc || "") + " " + p.skus.join(" ") + " " + (p.asins || []).join(" ")).toLowerCase().includes(term));
    const act = P.filter((p) => p.active);
    el.innerHTML = header("Products", "Physical items you stock — every SKU is mapped to these", (canShip() ? `<button id="stk">Upload stock</button>` : "") + (canEdit() ? `<button id="up">Upload CSV</button><button id="dl">Download CSV</button><button class="primary" id="new">New product</button>` : `<button id="dl">Download CSV</button>`)) + `
      <div class="grid" style="margin-bottom:16px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">${kpi("Products", fmtN(act.length), `${fmtN(act.filter((p) => !p.skus.length).length)} not mapped to any SKU`)}
        ${kpi("Units in warehouse", fmtN(act.reduce((a, p) => a + p.onHand, 0)), `${fmtN(act.reduce((a, p) => a + p.reserved, 0))} in shipments · ${fmtN(act.reduce((a, p) => a + p.free, 0))} available · ${fmtC(act.reduce((a, p) => a + p.value, 0))}`)}
        ${kpi("Inbound to warehouse", fmtN(act.reduce((a, p) => a + p.inbound, 0)), `on open POs · ${fmtC(act.reduce((a, p) => a + p.inbound * (p.avg_cost || 0), 0))}`)}
        ${kpi("In transit to FBA", fmtN(act.reduce((a, p) => a + p.transit, 0)), `deducted, not received yet · ${fmtC(act.reduce((a, p) => a + p.transit * (p.avg_cost || 0), 0))}`)}
        ${kpi("In FBA", fmtN(act.reduce((a, p) => a + p.fba, 0)), `at Amazon · ${fmtC(act.reduce((a, p) => a + p.fba * (p.avg_cost || 0), 0))}`)}</div>
      <div class="card"><div class="row between"><div class="seg" id="seg">${[["active", "Active"], ["stock", "In stock"], ["nomap", "No SKU mapped"], ["novendor", "No vendor"], ["inactive", "Inactive"]].map(([k, l]) => `<button data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <input id="q" placeholder="Search name, title, UPC, SKU or ASIN" style="width:280px" value="${esc(term)}"></div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "name", l: "Product", f: (p) => `<a href="#/inv-products?id=${p.id}">${prodCell({ sku: p.name, title: p.title, image: p.image })}</a>`, cls: "prod", sort: (p) => p.name.toLowerCase() },
      { k: "skus", l: "SKUs", n: 1, f: (p) => p.skus.length ? fmtN(p.skus.length) : `<span class="badge warn">0</span>`, sort: (p) => p.skus.length },
      { k: "onHand", l: "Warehouse", n: 1, f: (p) => `<b>${fmtN(p.onHand)}</b>` },
      { k: "reserved", l: "In shipments", n: 1, f: (p) => p.reserved ? `<span class="warn" title="In the warehouse, reserved for shipments with an FBA ID (not deducted yet)">${fmtN(p.reserved)}</span>` : "0" },
      { k: "free", l: "Available", n: 1, f: (p) => `<b class="${p.free < 0 ? "bad" : p.free > 0 ? "good" : ""}">${fmtN(p.free)}</b>` },
      { k: "inbound", l: "Inbound", n: 1, f: (p) => p.inbound ? `<span class="info" title="On open purchase orders, coming to the warehouse">${fmtN(p.inbound)}</span>` : "0" },
      { k: "transit", l: "To FBA", n: 1, f: (p) => p.transit ? `<span class="info" title="Deducted from the warehouse, not received at Amazon yet">${fmtN(p.transit)}</span>` : "0" },
      { k: "fba", l: "In FBA", n: 1, f: (p) => fmtN(p.fba) },
      { k: "total", l: "Total", n: 1, f: (p) => `<b>${fmtN(p.total)}</b>` },
      { k: "avg_cost", l: "Avg cost", n: 1, f: (p) => fmtC(p.avg_cost) },
      { k: "value", l: "Value", n: 1, f: (p) => fmtC(p.value) },
      { k: "perDay", l: "Sold/day", n: 1, f: (p) => fmtN(p.perDay, 1) },
      { k: "suggested", l: "Restock", n: 1, f: (p) => p.suggested > 0 ? `<span class="pill info">${fmtN(p.suggested)}</span>` : p.suggested < 0 ? `<span class="faint">${fmtN(p.suggested)}</span>` : "0" },
      { k: "vendor", l: "Vendor", f: (p) => p.vendor ? `<span class="small">${esc(p.vendor.name)} · ${fmtC(p.vendor.price)}</span>` : `<span class="faint small">—</span>`, sort: (p) => p.vendor?.name || "" },
    ], rows, { sort: "total" });
    $$("#seg button").forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250);
    $("#dl").onclick = () => downloadCsv(`products-${todayLA()}.csv`,
      ["ItemId", "ImageUrl", "Title", "Product ID", "Upc", "AveragePrice", "VendorCost", "WarehouseStock", "InShipments", "InboundStock", "InTransitToFba", "FbaQty", "TotalStock", "StockValue", "SuggestedQuantity", "SKU's", "SkusMapped", "Vendor"],
      P.map((p) => [p.id, p.image || "", p.title || "", p.name, p.upc || "", p.avg_cost, p.vendor?.price ?? "", p.onHand, p.reserved, p.inbound, p.transit, p.fba, p.total, p.value, p.suggested, p.skus.length, p.skus.join(" ,"), p.vendor?.name || ""]));
    if ($("#up")) $("#up").onclick = () => uploadCsv("products", "Products", async () => { d = await GET("/inv/products"); draw(); });
    if ($("#stk")) $("#stk").onclick = () => stockUploadDialog(async () => { d = await GET("/inv/products"); draw(); });
    if ($("#new")) $("#new").onclick = () => editProduct({}, async (id) => { location.hash = "#/inv-products?id=" + id; });
  };
  draw();
};

function editProduct(p, done) {
  const m = modal(`<h2>${p.id ? "Edit product" : "New product"}</h2><div class="form-grid">
    <label class="f">Name (short, unique)<input id="e-n" value="${esc(p.name || "")}"></label>
    <label class="f" style="grid-column:span 2">Title<input id="e-t" value="${esc(p.title || "")}"></label>
    <label class="f">UPC<input id="e-u" value="${esc(p.upc || "")}"></label>
    <label class="f">Average cost ($)<input id="e-c" type="number" step="0.0001" value="${p.avg_cost ?? ""}"></label>
    <label class="f" style="grid-column:span 2">Image URL<input id="e-i" value="${esc(p.image || "")}"></label>
    <label class="f" style="grid-column:1/-1">Notes<input id="e-no" value="${esc(p.notes || "")}"></label>
    ${p.id ? `<label class="chk"><input type="checkbox" id="e-a" ${p.active !== 0 ? "checked" : ""}> Active</label>` : ""}</div>
    <p class="small muted">Average cost updates itself as purchase orders are received; set it here only to correct it.</p>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="e-ok">Save</button></div>`);
  $("#e-ok", m.el).onclick = async () => {
    try {
      const r = await api("POST", "/inv/products", { id: p.id, name: $("#e-n", m.el).value, title: $("#e-t", m.el).value, upc: $("#e-u", m.el).value, avgCost: $("#e-c", m.el).value,
        image: $("#e-i", m.el).value, notes: $("#e-no", m.el).value, active: $("#e-a", m.el) ? $("#e-a", m.el).checked : true });
      m.close(); toast("Saved"); done && done(r.id);
    } catch (e) { toast(e.message, true); }
  };
}

// FIFO cost card (product page): warehouse layers per product, then each SKU's own FBA layers from its shipments.
function drawCostCard(box, c) {
  const L = c.ledger || {};
  const lt = (rows, cols) => rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr>${cols.map((x) => `<th class="${x[2] ? "n" : ""}">${x[0]}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r) => `<tr>${cols.map((x) => `<td class="${x[2] ? "n" : ""}">${x[1](r)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="small muted" style="margin:4px 0">None.</p>`;
  const ref = (r) => /^FBA/.test(r.ref) ? `<a href="#/shipping?fba=${esc(r.ref)}">${esc(r.ref)}</a>` : /^PO \d+/.test(r.ref) ? `<a href="#/purch-pos?id=${r.ref.slice(3)}">${esc(r.ref)}</a>` : esc(r.ref);
  box.innerHTML = `<div class="row between"><h2 style="margin:0">Cost of goods (FIFO)</h2><a class="small" href="#/fifo">FIFO costs page →</a></div>
    <p class="small muted" style="margin:4px 0 10px">${c.ledgerStart
      ? `Two stages: purchase orders → <b>warehouse</b> (oldest out first), then each shipment carries its cost to <b>that SKU at Amazon</b>. A SKU's cost changes only when its own older FBA units have sold. From ${dayFmt(c.ledgerStart)} (Amazon's inventory ledger)${L.backfilling ? ` — still loading Amazon's ledger (up to ${dayFmt(L.to)})` : ""}.`
      : `Amazon's inventory ledger is still loading${L.next ? ` (next: ${dayFmt(L.next)})` : ""} — until then this uses one pool per product.`}</p>
    <h3 style="margin:10px 0 4px">At Amazon, per SKU</h3>
    ${c.skus.length ? c.skus.map((k) => `<div style="border-top:1px solid var(--line-2);padding:8px 0">
      <div class="row between"><div><b class="mono">${esc(k.sku)}</b> <span class="small faint">${esc(k.asin || "")} · ${fmtN(k.per)} per unit${k.fulfillment === "FBM" ? " · merchant-fulfilled (warehouse cost)" : ""}</span></div>
        <div>Cost now <b>${fmtC(k.costToday)}</b>${k.lost90.units ? ` <span class="badge warn" title="last 90 days">${fmtN(k.lost90.units)} lost/damaged · ${fmt$(k.lost90.value)}</span>` : ""}</div></div>
      ${lt(k.layers, [["Layer (oldest first)", ref], ["Arrived", (r) => dayFmt(r.day)], ["Units left", (r) => fmtN(r.qty), 1], ["Cost each", (r) => fmtC(r.cost), 1]])}
      ${k.soldOut.length ? `<details class="small"><summary class="faint" style="cursor:pointer">Recently sold out (${k.soldOut.length})</summary>${lt(k.soldOut, [["Layer", ref], ["Arrived", (r) => dayFmt(r.day)], ["Units", (r) => fmtN(r.qty), 1], ["Cost each", (r) => fmtC(r.cost), 1], ["Sold out", (r) => dayFmt(r.out)]])}</details>` : ""}
    </div>`).join("") : `<p class="small muted">No SKUs mapped to this product.</p>`}
    <h3 style="margin:14px 0 4px">In the warehouse <span class="small faint">next unit out: ${fmtC(c.costToday)}</span></h3>
    ${lt(c.warehouse, [["Layer (oldest first)", ref], ["Date", (r) => dayFmt(r.day)], ["Units left", (r) => fmtN(r.qty), 1], ["Cost each", (r) => fmtC(r.cost), 1]])}
    ${c.trimmed ? `<p class="small muted">${fmtN(c.trimmed)} older units were taken out of the warehouse queue so it matches the stock you really have (lost, written off or used by SKUs that aren't mapped).</p>` : ""}
    ${c.uncovered ? `<p class="small warn">${fmtN(c.uncovered)} units left with no purchase to cover them — priced at the nearest purchase. Check this product's POs.</p>` : ""}`;
}

// Forecast breakdown at the bottom of a product page: same numbers as Purchasing → Forecasting, step by step.
function drawForecastDetail(box, p, f) {
  const R = f.rates, T = f.totals, S = f.stock, ss = f.seasonal;
  const step = (nr, title, body) => `<div class="fc-step"><div class="fc-n">${nr}</div><div style="flex:1;min-width:0"><b>${title}</b><div class="small" style="margin-top:4px">${body}</div></div></div>`;
  const totalU30 = T.sold30 || 0;
  const skuTable = `<div class="tbl-wrap" style="margin-top:8px"><table class="t"><thead><tr><th>SKU</th><th>Status</th><th class="n">Units per SKU</th><th class="n">SKUs sold 7d</th><th class="n">14d</th><th class="n">30d</th><th class="n">Product units 30d</th><th class="n">Share</th></tr></thead><tbody>
    ${f.bySku.map((x) => `<tr><td><span class="mono small">${esc(x.sku)}</span><div class="small faint">${esc(x.asin || "")} ${esc((x.title || "").slice(0, 60))}</div></td><td class="small">${esc(x.status || "—")}</td>
      <td class="n">${fmtN(x.perSku)}</td><td class="n">${fmtN(x.sold7)}</td><td class="n">${fmtN(x.sold14)}</td><td class="n">${fmtN(x.sold30)}</td><td class="n"><b>${fmtN(x.units30)}</b></td>
      <td class="n">${totalU30 ? Math.round(x.units30 / totalU30 * 100) + "%" : "—"}</td></tr>`).join("") || `<tr><td colspan="8" class="empty">No SKUs mapped to this product — it has no sales to forecast from.</td></tr>`}
    </tbody><tfoot><tr><td colspan="3">Total (product units)</td><td class="n">${fmtN(T.sold7)}</td><td class="n">${fmtN(T.sold14)}</td><td class="n">${fmtN(T.sold30)}</td><td class="n">${fmtN(T.sold30)}</td><td></td></tr></tfoot></table></div>
    <div class="small faint" style="margin-top:4px">SKU sales × units per SKU = product units (a 2-pack SKU counts 2 units per sale). Days are yesterday and back.</div>`;
  const v = f.vendor;
  const hasSeason = ss.factor !== null;
  const diff = hasSeason ? ss.factor - 1 : 0;
  box.innerHTML = `<div class="row between"><h2 style="margin:0">How the forecast is worked out</h2><a class="small" href="#/purch-forecast">Forecasting page →</a></div>
    <p class="small muted" style="margin:4px 0 12px">The same numbers the Forecasting page uses for <b>${esc(p.name)}</b>, step by step.</p>
    ${step(1, "Sales from the mapped SKUs", skuTable)}
    ${step(2, `Sales speed: <span class="good">${fmtN(R.perDay, 2)} units a day</span>`, `
      Last 7 days <b>${fmtN(T.sold7)}</b> (${fmtN(R.r7, 1)}/day) · last 14 days <b>${fmtN(T.sold14)}</b> (${fmtN(R.r14, 1)}/day) · last 30 days <b>${fmtN(T.sold30)}</b> (${fmtN(R.r30, 1)}/day).<br>
      Recent weeks weigh more: (7 days × 4 + 14 days × 2 + 30 days) ÷ 3 = (${fmtN(T.sold7)}×4 + ${fmtN(T.sold14)}×2 + ${fmtN(T.sold30)}) ÷ 3 = <b>${fmtN(R.weighted30)}</b> a month.<br>
      The forecast takes the <b>higher</b> of that and the plain 30-day total (${fmtN(T.sold30)}), so a slow last week never lowers it below the month:
      <b>${fmtN(Math.max(T.sold30, R.weighted30))}</b> ÷ 30 = <b>${fmtN(R.perDay, 2)}/day</b> <span class="faint">(${R.used === "30" ? "30-day total used" : "weighted figure used — sales are speeding up"})</span>.`)}
    ${step(3, `Days to cover: <b>${f.cover}</b>`, v ? `Vendor <b>${esc(v.name || "")}</b>: lead time ${fmtN(v.leadDays)} days + purchase every ${fmtN(v.purchaseDays)} days. (Primary vendor item, else the cheapest active one.)` : `No vendor item on this product, so the default of 30 days is used. Add a vendor item with lead + purchase days to change it.`)}
    ${step(4, `Needed for those days: <b>${fmtN(f.need)}</b> units`, `${fmtN(R.perDay, 2)}/day × ${f.cover} days.`)}
    ${step(5, `Already have or coming: <b>${fmtN(S.total)}</b> units`, `Warehouse ${fmtN(S.onHand)} + inbound to warehouse (open POs) ${fmtN(S.inbound)} + in transit to FBA ${fmtN(S.transit)} + in FBA ${fmtN(S.fba)}.`)}
    ${step(6, `Suggested order: <b class="${f.suggested > 0 ? "warn" : "good"}">${f.suggested > 0 ? fmtN(f.suggested) + " units" : "nothing — enough stock"}</b>`,
      `${fmtN(f.need)} − ${fmtN(S.total)} = ${fmtN(f.raw)}${f.rounded ? `, rounded up to full cases of ${fmtN(v?.caseQty)} = <b>${fmtN(f.suggested)}</b>` : ""}.${f.suggested > 0 && R.perDay ? ` Current stock lasts about <b>${fmtN(S.total / R.perDay, 0)} days</b>.` : ""}`)}
    <h3 style="margin:18px 0 6px">Seasonal check</h3>
    ${ss.years.length ? `<div class="small">How the same weeks went in earlier years: the 30 days before this date, then the next ${f.cover} days (the order's cover).</div>
      <div class="tbl-wrap" style="margin-top:6px"><table class="t"><thead><tr><th>Year</th><th>30 days before</th><th class="n">Per day</th><th>Next ${f.cover} days</th><th class="n">Per day</th><th class="n">Change</th></tr></thead><tbody>
      ${ss.years.map((x) => `<tr><td>${x.yearsAgo === 1 ? "Last year" : "2 years ago"}</td><td class="small">${x.beforeFrom} → ${x.beforeTo}: <b>${fmtN(x.before)}</b></td><td class="n">${fmtN(x.beforePerDay, 1)}</td>
        <td class="small">${x.aheadFrom} → ${x.aheadTo}: <b>${fmtN(x.ahead)}</b></td><td class="n">${fmtN(x.aheadPerDay, 1)}</td>
        <td class="n">${x.factor === null ? `<span class="faint">too few sales</span>` : `<b class="${x.factor > 1.1 ? "warn" : x.factor < 0.9 ? "good" : ""}">${x.factor > 1 ? "+" : ""}${Math.round((x.factor - 1) * 100)}%</b>`}</td></tr>`).join("")}</tbody></table></div>
      ${hasSeason ? `<div class="banner ${Math.abs(diff) >= 0.15 ? "warn" : ""}" style="margin-top:10px"><div class="txt">${Math.abs(diff) < 0.1
          ? `No real seasonal swing for the coming ${f.cover} days (${diff >= 0 ? "+" : ""}${Math.round(diff * 100)}%). The forecast is fine as it is.`
          : `In earlier years sales <b>${diff > 0 ? "rose" : "fell"} ${Math.abs(Math.round(diff * 100))}%</b> over the coming ${f.cover} days. With that applied: ${fmtN(R.perDay, 2)} × ${fmtN(ss.factor, 2)} = <b>${fmtN(ss.perDay, 2)}/day</b>, suggested order <b>${ss.suggested > 0 ? fmtN(ss.suggested) + " units" : "nothing"}</b> instead of ${f.suggested > 0 ? fmtN(f.suggested) : "nothing"}. The Forecasting page doesn't apply this yet.`}</div></div>` : `<p class="small muted">Too few sales in the same weeks of earlier years to judge a seasonal pattern.</p>`}`
      : `<p class="small muted">No sales history from a year ago yet${f.historyFrom ? ` (history starts ${f.historyFrom})` : ""}, so there's nothing to compare.</p>`}
    ${f.monthly.length ? `<h3 style="margin:18px 0 6px">Units sold per month</h3><div style="height:220px"><canvas id="fc-ch"></canvas></div>` : ""}`;
  if (f.monthly.length && $("#fc-ch", box)) {
    // one line per calendar year, Jan..Dec, so seasons line up
    const yrs = [...new Set(f.monthly.map((x) => x.m.slice(0, 4)))];
    const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const col = COLORS();
    chart($("#fc-ch", box), { type: "bar", data: { labels: M, datasets: yrs.map((yr, i) => ({ label: yr, backgroundColor: col[(yrs.length - 1 - i) % col.length],
      data: M.map((_, k) => f.monthly.find((x) => x.m === `${yr}-${String(k + 1).padStart(2, "0")}`)?.u ?? null) })) },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { y: { beginAtZero: true } } } });
  }
}

async function invProductPage(el, id) {
  const d = await GET(`/inv/products/${id}`);
  const p = d.product;
  el.innerHTML = header(esc(p.name), esc(p.title || ""), `<a class="btn" href="#/inv-products">← Products</a>${canEdit() ? `<button id="edit">Edit</button>` : ""}${canShip() ? `<button id="adj">Adjust stock</button><button id="xfer">Transfer</button>` : ""}`) + `
    <div class="grid" style="margin-bottom:16px;grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">${kpi("Warehouse", fmtN(p.onHand), fmtC(p.value))}${kpi("In shipments", fmtN(p.reserved), p.reservedBy?.length ? `<a href="javascript:void 0" onclick="document.getElementById('resv').scrollIntoView({behavior:'smooth'})">${p.reservedBy.length} shipment${p.reservedBy.length === 1 ? "" : "s"} — see list ↓</a>` : "reserved, not deducted yet")}${kpi("Available", fmtN(p.free), fmtC(p.free * (p.avg_cost || 0)))}${kpi("Inbound to warehouse", fmtN(p.inbound), "on open POs")}
      ${kpi("In transit to FBA", fmtN(p.transit), p.transitBy?.length ? `<a href="javascript:void 0" onclick="document.getElementById('trn').scrollIntoView({behavior:'smooth'})">${p.transitBy.length} shipment${p.transitBy.length === 1 ? "" : "s"} — see list ↓</a>` : "deducted, not received yet")}
      ${kpi("In FBA", fmtN(p.fba), "at Amazon, via mapped SKUs")}${kpi("Avg cost", fmtC(p.avg_cost), `total value ${fmtC(p.totalValue)}`)}${kpi("Restock", fmtN(p.suggested), `${fmtN(p.perDay, 1)}/day · ${p.coverDays} days cover`)}</div>
    <div class="grid g2">
      <div class="card flush"><div class="card-h"><h2>Stock by warehouse</h2></div><div id="st"></div></div>
      <div class="card flush"><div class="card-h"><h2>Mapped SKUs</h2><a class="small" href="#/inv-skus">Edit on SKUs page →</a></div><div id="mp"></div></div></div>
    <div class="card flush"><div class="card-h"><h2>Vendors</h2>${canEdit() ? `<button class="sm" id="addvi">+ Vendor item</button>` : ""}</div><div id="vi"></div></div>
    ${p.reservedBy?.length ? `<div class="card flush" id="resv"><div class="card-h"><h2>In shipments (${fmtN(p.reserved)})</h2><span class="small muted">shipments with an FBA ID, not deducted yet — deduct a shipment to take these units out</span></div><div id="rs"></div></div>` : ""}
    ${p.transitBy?.length ? `<div class="card flush" id="trn"><div class="card-h"><h2>In transit to FBA (${fmtN(p.transit)})</h2><span class="small muted">deducted from the warehouse, not received at Amazon yet</span></div><div id="trt"></div></div>` : ""}
    ${d.shipments?.length ? `<div class="card flush"><div class="card-h"><h2>FBA shipments (${d.shipments.length})</h2><span class="small muted">every shipment with this product, newest first — scroll for more</span></div><div id="fsh"></div></div>` : ""}
    ${d.openPos.length ? `<div class="card flush"><div class="card-h"><h2>Open purchase orders (${d.openPos.length})</h2></div><div id="op"></div></div>` : ""}
    ${d.pastPos?.length ? `<div class="card flush"><div class="card-h"><h2>Past purchase orders (${d.pastPos.length})</h2><span class="small muted">newest first</span></div><div id="pp"></div></div>` : ""}
    <div class="card flush"><div class="card-h"><h2>Stock movements</h2></div><div id="mv"></div></div>
    <div class="card" id="cogx"><h2>Cost of goods (FIFO)</h2><div class="loading"><span class="spinner"></span> Working it out…</div></div>
    <div class="card" id="fcx"><h2>How the forecast is worked out</h2><div class="loading"><span class="spinner"></span> Working it out…</div></div>`;
  GET(`/fifo/product/${id}`).then((c) => { if ($("#cogx")) drawCostCard($("#cogx"), c); }).catch((e) => { if ($("#cogx")) $("#cogx").innerHTML = `<h2>Cost of goods (FIFO)</h2><p class="bad small">${esc(e.message)}</p>`; });
  GET(`/inv/products/${id}/forecast`).then((f) => { if ($("#fcx")) drawForecastDetail($("#fcx"), p, f); }).catch((e) => { if ($("#fcx")) $("#fcx").innerHTML = `<h2>How the forecast is worked out</h2><p class="bad small">${esc(e.message)}</p>`; });
  if (p.transitBy?.length) {
    table($("#trt"), [
      { k: "ref", l: "Shipment", f: (r) => `<a href="${r.link}"><b>${esc(r.shipments.map((x) => x.id).join(" + ") || r.ref)}</b></a><div class="small faint">deducted ${dt(r.at)}</div>` },
      { k: "status", l: "Amazon status", f: (r) => r.shipments.map((x) => `<span class="badge">${esc(x.status || "")}</span>`).join(" ") || "—" },
      { k: "deducted", l: "Deducted", n: 1, f: (r) => fmtN(r.deducted) },
      { k: "received", l: "Received at Amazon", n: 1, f: (r) => fmtN(r.received) },
      { k: "units", l: "In transit", n: 1, f: (r) => `<b>${fmtN(r.units)}</b>` },
      ...(canShip() ? [{ k: "x", l: "", noSort: 1, f: (r) => `<button class="sm" data-clr="${esc(r.ref)}" title="Stop counting this shipment as in transit (e.g. Amazon received more of one item and less of another)">Clear</button>` }] : []),
    ], p.transitBy, { tall: false });
    $$("[data-clr]").forEach((b) => b.onclick = async () => {
      const ref = b.dataset.clr;
      if (!(await confirmBox("Clear in transit?", `Stop counting what's left of ${ref.startsWith("PLAN-") ? "this shipment" : ref} as in transit to FBA, for every product on it. You can restore it from the shipment page.`, "Clear"))) return;
      try { await api("POST", "/ship/deduct/clear", ref.startsWith("PLAN-") ? { planId: Number(ref.slice(5)) } : { fbaId: ref }); toast("Cleared"); route(); } catch (e) { toast(e.message, true); }
    });
  }
  if (p.reservedBy?.length) table($("#rs"), [
    { k: "name", l: "Shipment", f: (r) => `<a href="${r.link}"><b>${esc(r.plan ? r.name : r.ref)}</b></a>${r.plan ? ` <span class="badge brand">MrM System</span>` : ""}<div class="small faint">${esc(r.plan ? `${r.ref}${r.created ? " · created " + new Date(r.created).toISOString().slice(0, 10) : ""}` : r.name)}</div>` },
    { k: "status", l: "Status", f: (r) => `<span class="badge">${esc(String(r.status || "").toUpperCase())}</span>` },
    { k: "lines", l: "SKUs", noSort: 1, f: (r) => r.lines.map((l) => `<div class="small"><span class="mono">${esc(l.sku)}</span> × ${fmtN(l.qty)}${l.per !== 1 ? ` <span class="faint">(${fmtN(l.per)} units each)</span>` : ""}</div>`).join("") },
    { k: "units", l: "Units", n: 1, f: (r) => `<b>${fmtN(r.units)}</b>` },
  ], p.reservedBy, { tall: false });
  table($("#st"), [{ k: "name", l: "Warehouse" }, { k: "qty", l: "Units", n: 1, f: (s) => `<b>${fmtN(s.qty)}</b>` }, { k: "v", l: "Value", n: 1, f: (s) => fmtC(s.qty * (p.avg_cost || 0)), noSort: 1 }], d.stock, { tall: false });
  table($("#mp"), [{ k: "sku", l: "SKU", f: (m) => `<span class="mono small">${esc(m.sku)}</span><div class="small faint">${esc(m.asin || "")}</div>` }, { k: "qty", l: "Units per SKU", n: 1, f: (m) => `<b>${fmtN(m.qty)}</b>` },
    { k: "fba", l: "FBA units", n: 1, f: (m) => fmtN(m.fba) }, { k: "status", l: "Status", f: (m) => `<span class="small">${esc(m.status || "")}</span>` }], d.mappings, { tall: false, empty: "Not mapped to any SKU yet." });
  table($("#vi"), [{ k: "vendor", l: "Vendor", f: (v) => `<b>${esc(v.vendor || "")}</b>${v.is_primary ? ' <span class="badge good">primary</span>' : ""}${!v.active ? ' <span class="badge">inactive</span>' : ""}` },
    { k: "vendor_item_name", l: "Vendor item" }, { k: "price", l: "Price", n: 1, f: (v) => fmtC(v.price) }, { k: "case_qty", l: "Case qty", n: 1, f: (v) => fmtN(v.case_qty) }, { k: "moq", l: "MOQ", n: 1, f: (v) => fmtN(v.moq) },
    { k: "lead", l: "Lead + purchase days", n: 1, f: (v) => `${fmtN(v.lead_days)} + ${fmtN(v.purchase_days)}`, noSort: 1 },
    { k: "e", l: "", noSort: 1, f: (v) => canEdit() ? `<button class="sm" data-vi="${v.id}">Edit</button>` : "" }], d.vendorItems, { tall: false, empty: "No vendor items yet.",
    after: (t) => $$("[data-vi]", t).forEach((b) => b.onclick = () => editVendorItem(d.vendorItems.find((x) => x.id === Number(b.dataset.vi)), () => invProductPage(el, id))) });
  const cs = (o, q) => o.case_qty > 0 ? `<b>${fmtN(q / o.case_qty, q % o.case_qty ? 1 : 0)}</b> <span class="faint small">cs</span>` : `${fmtN(q)} <span class="faint small">units</span>`;
  const poCols = (past) => [
    { k: "id", l: "PO", f: (o) => `<a href="#/purch-pos?id=${o.id}">PO ${o.id}</a>` }, { k: "vendor_name", l: "Vendor" },
    past ? { k: "created_at", l: "Ordered", f: (o) => `<span class="small">${o.created_at ? new Date(o.created_at).toLocaleDateString("en-US") : ""}</span>`, sort: (o) => o.created_at || 0 } : { k: "status", l: "Status", f: (o) => `<span class="badge ${PO_BADGE[o.status] || ""}">${esc(o.status)}</span>` },
    past ? { k: "received_at", l: "Received", f: (o) => `<span class="small">${o.received_at ? new Date(o.received_at).toLocaleDateString("en-US") : ""}</span>` } : { k: "expected_on", l: "Expected", f: (o) => `<span class="small">${esc(o.expected_on || "")}</span>` },
    { k: "qty", l: "Cases ordered", n: 1, f: (o) => cs(o, o.qty) }, { k: "received", l: "Cases received", n: 1, f: (o) => cs(o, o.received || 0) },
    { k: "case_qty", l: "Case size", n: 1, f: (o) => o.case_qty ? fmtN(o.case_qty) : "—" },
    { k: "case_price", l: "Case price", n: 1, f: (o) => o.case_qty ? `<b>${fmtC(o.case_qty * o.price)}</b>` : "—", sort: (o) => (o.case_qty || 0) * o.price },
    { k: "price", l: "Unit price", n: 1, f: (o) => `<span class="small faint">${fmtC(o.price)}</span>` }];
  if ($("#fsh")) table($("#fsh"), [
    { k: "id", l: "Shipment", f: (r) => `<a href="#/shipping?fba=${encodeURIComponent(r.id)}"><b>${esc(r.id)}</b></a>${r.plan ? ` <span class="badge brand">MrM System</span>` : ""}${r.ignored ? ` <span class="badge">Ignored</span>` : ""}<div class="small faint">${esc(r.planName || r.name || "")}</div>` },
    { k: "day", l: "Created", f: (r) => `<span class="small">${r.day ? new Date(r.day + "T12:00:00").toLocaleDateString("en-US") : ""}</span>` },
    { k: "status", l: "Amazon status", f: (r) => `<span class="badge ${r.status === "CLOSED" ? "good" : r.status === "CANCELLED" ? "bad" : ""}">${esc(r.status)}</span>` },
    { k: "units", l: "Units shipped", n: 1, f: (r) => `<b>${fmtN(r.units)}</b>` },
    { k: "received", l: "Received", n: 1, f: (r) => fmtN(r.received) },
    { k: "deducted", l: "Deducted", f: (r) => r.deducted ? `<span class="badge good">Deducted</span>` : `<span class="small faint">no</span>` },
  ], d.shipments, { sort: "day", tall: false, after: (t) => rowsScroll(t, 3) });
  if ($("#op")) table($("#op"), poCols(false), d.openPos, { tall: false, sort: "id" });
  if ($("#pp")) table($("#pp"), poCols(true), d.pastPos, { sort: "created_at", limit: 200 });
  table($("#mv"), moveCols(false), d.moves, { sort: "ts", empty: "No movements yet." });
  if ($("#edit")) $("#edit").onclick = () => editProduct(p, () => invProductPage(el, id));
  if ($("#addvi")) $("#addvi").onclick = () => editVendorItem({ product_id: id, product: p.name }, () => invProductPage(el, id));
  const whOpts = (sel) => d.stock.map((w) => `<option value="${w.id}" ${w.id === sel ? "selected" : ""}>${esc(w.name)} (${fmtN(w.qty)})</option>`).join("");
  if ($("#adj")) $("#adj").onclick = () => {
    const m = modal(`<h2>Adjust stock — ${esc(p.name)}</h2><div class="form-grid">
      <label class="f">Warehouse<select id="a-w">${whOpts(d.stock[0]?.id)}</select></label>
      <label class="f">How<select id="a-m"><option value="add">Add / remove units (+/−)</option><option value="set">Set the count to</option></select></label>
      <label class="f">Units<input id="a-q" type="number"></label>
      <label class="f">Unit cost for added units ($, optional)<input id="a-c" type="number" step="0.0001" placeholder="${p.avg_cost}"></label>
      <label class="f" style="grid-column:1/-1">Reason / note<input id="a-n" placeholder="e.g. stock count, damaged, found"></label></div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="a-ok">Save</button></div>`);
    $("#a-ok", m.el).onclick = async () => {
      try { await api("POST", "/inv/adjust", { productId: id, warehouseId: $("#a-w", m.el).value, mode: $("#a-m", m.el).value, qty: $("#a-q", m.el).value, unitCost: $("#a-c", m.el).value, note: $("#a-n", m.el).value }); m.close(); toast("Saved"); invProductPage(el, id); }
      catch (e) { toast(e.message, true); }
    };
  };
  if ($("#xfer")) $("#xfer").onclick = () => {
    const m = modal(`<h2>Transfer — ${esc(p.name)}</h2><div class="form-grid">
      <label class="f">From<select id="t-f">${whOpts(d.stock[0]?.id)}</select></label><label class="f">To<select id="t-t">${whOpts(d.stock[1]?.id)}</select></label>
      <label class="f">Units<input id="t-q" type="number" min="1"></label><label class="f">Note<input id="t-n"></label></div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="t-ok">Transfer</button></div>`);
    $("#t-ok", m.el).onclick = async () => {
      try { await api("POST", "/inv/transfer", { productId: id, from: $("#t-f", m.el).value, to: $("#t-t", m.el).value, qty: $("#t-q", m.el).value, note: $("#t-n", m.el).value }); m.close(); toast("Transferred"); invProductPage(el, id); }
      catch (e) { toast(e.message, true); }
    };
  };
}

const MOVE_LABEL = { receive: ["Received", "good"], unreceive: ["Un-received", "warn"], adjust: ["Adjustment", "info"], deduct: ["Shipment deduction", "bad"], undeduct: ["Deduction undone", "warn"], transfer: ["Transfer", ""] };
function moveCols(withProduct) {
  return [
    { k: "ts", l: "When", f: (m) => `<span class="small">${dt(m.ts)}</span>` },
    ...(withProduct ? [{ k: "product", l: "Product", f: (m) => `<a href="#/inv-products?id=${m.product_id}">${esc(m.product || "")}</a>` }] : []),
    { k: "type", l: "Type", f: (m) => { const [l, c] = MOVE_LABEL[m.type] || [m.type, ""]; return `<span class="badge ${c}">${l}</span>`; } },
    { k: "warehouse", l: "Warehouse", f: (m) => `<span class="small">${esc(m.warehouse || "")}</span>` },
    { k: "qty", l: "Units", n: 1, f: (m) => `<b class="${m.qty > 0 ? "good" : "bad"}">${m.qty > 0 ? "+" : ""}${fmtN(m.qty)}</b>` },
    { k: "unit_cost", l: "Unit cost", n: 1, f: (m) => fmtC(m.unit_cost) },
    { k: "value", l: "Value", n: 1, f: (m) => `<span class="${m.value > 0 ? "good" : "bad"}">${fmtC(m.value)}</span>` },
    { k: "ref", l: "Reference", f: (m) => { const r = m.ref || ""; const po = r.match(/^PO (\d+)$/), plan = r.match(/^PLAN-(\d+)$/); return po ? `<a href="#/purch-pos?id=${po[1]}">${esc(r)}</a>` : plan ? `<a href="#/shipping?id=${plan[1]}">${esc(r)}</a>` : /^FBA/.test(r) ? `<a href="#/shipping?fba=${esc(r)}">${esc(r)}</a>` : esc(r); } },
    { k: "note", l: "Note", f: (m) => `<span class="small">${esc(m.note || "")}</span>` },
    { k: "user", l: "By", f: (m) => `<span class="small">${esc(m.user || "")}</span>` },
  ];
}

// ---------------- SKUs & mappings ----------------
PAGES["inv-skus"] = async (el) => {
  let rows = await GET("/inv/skus"), prods = null, term = "", f = "active";
  // FNSKU unit labels for stock being packed that isn't on a send list yet (same labels as the lists)
  const printSkuLabels = () => {
    const withFn = rows.filter((r) => r.fnsku).sort((a, b) => (/active/i.test(b.status || "") ? 1 : 0) - (/active/i.test(a.status || "") ? 1 : 0) || a.sku.localeCompare(b.sku));
    let fmtU = (() => { try { return localStorage.getItem("mm-unitfmt") || "30"; } catch { return "30"; } })();
    const m = modal(`<h2>Print SKU labels</h2><p class="small muted">FNSKU labels for units being packed that aren't on a list yet. Pick the SKU or ASIN — start typing to search.</p>
      <div class="form-grid">
        <label class="f" style="grid-column:1/-1">SKU or ASIN<input id="sl-id" list="sl-opts" placeholder="Type a SKU, ASIN or product name" autocomplete="off"></label>
        <datalist id="sl-opts">${withFn.map((r) => `<option value="${esc(r.sku)}" label="${esc(`${r.asin || ""} · ${r.fnsku} · ${(r.title || "").slice(0, 70)}`)}"></option>${r.asin ? `<option value="${esc(r.asin)}" label="${esc(`${r.sku} · ${(r.title || "").slice(0, 70)}`)}"></option>` : ""}`).join("")}</datalist>
        <label class="f">Number of labels<input id="sl-q" type="number" min="1" value="30"></label>
        <label class="f">Template<select id="sl-f"><option value="30" ${fmtU === "30" ? "selected" : ""}>30 per page (Avery 5160, 2⅝ × 1 in)</option><option value="thermal" ${fmtU === "thermal" ? "selected" : ""}>Thermal (one label each)</option></select></label>
      </div>
      <div id="sl-pick" style="margin-top:10px"></div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="sl-ok" disabled>Print</button></div>`);
    let chosen = null;
    const find = () => {
      const v = $("#sl-id", m.el).value.trim().toLowerCase();
      const bySku = withFn.filter((r) => r.sku.toLowerCase() === v);
      const hits = bySku.length ? bySku : withFn.filter((r) => (r.asin || "").toLowerCase() === v || r.fnsku.toLowerCase() === v);
      chosen = hits.length === 1 ? hits[0] : null;
      $("#sl-pick", m.el).innerHTML = !v ? "" : hits.length > 1
        ? `<div class="small">That ASIN has ${hits.length} SKUs — pick one:</div>${hits.map((r) => `<label class="chk small" style="display:flex;margin-top:4px"><input type="radio" name="slr" value="${esc(r.sku)}"> <span class="mono">${esc(r.sku)}</span> · ${esc(r.fnsku)} · ${esc(r.status || "")}</label>`).join("")}`
        : chosen ? `<div class="row" style="gap:10px">${thumb(chosen.image, 40)}<div><b>${esc(chosen.title || chosen.sku)}</b><div class="small"><span class="mono">${esc(chosen.sku)}</span> · ${esc(chosen.asin || "")} · FNSKU <b class="mono">${esc(chosen.fnsku)}</b></div></div></div>`
        : `<div class="small bad">No SKU with an FNSKU matches "${esc(v)}".</div>`;
      $$("input[name=slr]", m.el).forEach((r) => r.onchange = () => { chosen = withFn.find((x) => x.sku === r.value); $("#sl-ok", m.el).disabled = !chosen; });
      $("#sl-ok", m.el).disabled = !chosen;
    };
    $("#sl-id", m.el).oninput = find; $("#sl-id", m.el).focus();
    $("#sl-ok", m.el).onclick = () => {
      const n = Math.round(Number($("#sl-q", m.el).value));
      if (!chosen || !(n > 0)) return toast("Pick a SKU and how many labels.", true);
      if (n > 5000) return toast("That's over 5,000 labels — print fewer at a time.", true);
      fmtU = $("#sl-f", m.el).value; try { localStorage.setItem("mm-unitfmt", fmtU); } catch {}
      const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups for this site to print labels.", true);
      m.close();
      w.document.open(); w.document.write(unitLabelHtml({ items: [{ fnsku: chosen.fnsku, title: chosen.title || chosen.sku, qty: n }], fmt: fmtU })); w.document.close();
      setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 400);
    };
  };
  const draw = () => {
    let list = rows;
    if (f === "active") list = list.filter((s) => /active/i.test(s.status || ""));
    if (f === "unmapped") list = list.filter((s) => !s.mapped.length);
    if (f === "kits") list = list.filter((s) => s.mapped.length > 1);
    if (f === "fba") list = list.filter((s) => s.fba > 0);
    if (f === "nobb") list = list.filter((s) => s.buyBox === "no");
    if (term) list = list.filter((s) => (s.sku + " " + (s.asin || "") + " " + (s.fnsku || "") + " " + (s.title || "") + " " + s.mapped.map((x) => x.name).join(" ")).toLowerCase().includes(term));
    const cnt = (fn) => rows.filter(fn).length;
    el.innerHTML = header("SKUs", "Your Amazon listings and the products each one is made of", `<button class="primary" id="skulbl">Print SKU Labels</button>${canEdit() ? `<button id="upm">Upload mappings</button>` : ""}<button id="dlm">Download mappings</button><button id="dls">Download SKUs</button>`) + `
      <div class="grid g4" style="margin-bottom:16px">${kpi("SKUs", fmtN(rows.length), `${fmtN(cnt((s) => /active/i.test(s.status || "")))} active`)}${kpi("Mapped", fmtN(cnt((s) => s.mapped.length)), `${fmtN(cnt((s) => s.mapped.length > 1))} kits`)}
        ${kpi("Not mapped", fmtN(cnt((s) => !s.mapped.length)), `${fmtN(cnt((s) => !s.mapped.length && s.fba > 0))} of them have FBA stock`)}${kpi("FBA units", fmtN(rows.reduce((a, s) => a + (s.fba || 0), 0)), "")}</div>
      <div class="card"><div class="row between"><div class="seg" id="seg">${[["active", "Active"], ["all", "All"], ["unmapped", "Not mapped"], ["kits", "Kits"], ["fba", "Has FBA stock"], ["nobb", "Lost Buy Box"]].map(([k, l]) => `<button data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <input id="q" placeholder="Search SKU, ASIN, FNSKU, title, product" style="width:280px" value="${esc(term)}"></div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "sku", l: "SKU", f: (s) => prodCell({ sku: s.sku, asin: s.asin, title: s.title, image: s.image, mrm: s.mrm }), cls: "prod" },
      { k: "status", l: "Status", f: (s) => `<span class="small">${esc(s.status || "")} ${esc(s.fulfillment || "")}</span>` },
      { k: "fba", l: "FBA", n: 1, f: (s) => fmtN(s.fba) },
      { k: "mapped", l: "Made of (products)", f: (s) => s.mapped.length ? s.mapped.map((x) => `<span class="badge"><b>${fmtN(x.qty)}</b> × ${esc(x.name)}</span>`).join(" ") + (s.mapped.length > 1 ? ' <span class="badge brand">kit</span>' : "") : `<span class="badge warn">not mapped</span>`, sort: (s) => s.mapped.length },
      { k: "mappedCost", l: "SKU cost", n: 1, f: (s) => fmtC(s.cogs ?? s.mappedCost), sort: (s) => s.cogs ?? s.mappedCost },
      { k: "price", l: "Price", n: 1, f: (s) => fmtC(s.price) },
      { k: "buyBox", l: "Buy Box", f: (s) => { const t = s.bb_at ? ` title="${esc(`${s.bb_seller ? "Buy Box seller " + s.bb_seller + " · " : ""}checked ${new Date(s.bb_at).toLocaleString()}`)}"` : "";
          return s.buyBox === "yes" ? `<span class="badge good"${t}>Yes</span>` : s.buyBox === "no" ? `<span class="badge bad"${t}>No</span>` : s.buyBox === "none" ? `<span class="badge"${t}>No Buy Box</span>` : `<span class="faint small">not checked</span>`; },
        sort: (s) => ({ yes: 3, no: 1, none: 2 }[s.buyBox] || 0) },
      { k: "bb_price", l: "BB price", n: 1, f: (s) => s.bb_at && !s.bb_error ? fmtC(s.bb_price) : "—" },
      { k: "e", l: "", noSort: 1, f: (s) => canEdit() ? `<button class="sm" data-map="${esc(s.sku)}">Map</button>` : "" },
    ], list, { sort: "fba", after: (t) => $$("[data-map]", t).forEach((b) => b.onclick = () => mapSku(rows.find((s) => s.sku === b.dataset.map))) });
    $$("#seg button").forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250);
    $("#dls").onclick = () => downloadCsv(`skus-${todayLA()}.csv`, ["Sku", "Asin", "FnSku", "Title", "Status", "FulfillmentType", "FbaStock", "Price", "SkuCost", "ProductsMapped", "BuyBox", "BuyBoxPrice", "BuyBoxSeller", "BuyBoxCheckedAt"],
      rows.map((s) => [s.sku, s.asin || "", s.fnsku || "", s.title || "", s.status || "", s.fulfillment || "", s.fba ?? "", s.price ?? "", s.cogs ?? s.mappedCost ?? "", s.mapped.map((x) => `${x.qty} x ${x.name}`).join(" + "),
        s.buyBox === "yes" ? "Yes" : s.buyBox === "no" ? "No" : s.buyBox === "none" ? "No Buy Box" : "Not checked", s.bb_at && !s.bb_error ? s.bb_price ?? "" : "", s.bb_at ? s.bb_seller || "" : "", s.bb_at ? new Date(s.bb_at).toISOString() : ""]));
    $("#dlm").onclick = async () => { const m = await GET("/inv/mappings"); downloadCsv(`mappings-${todayLA()}.csv`, ["Sku", "Qty", "Product", "Account"], m.map((x) => [x.sku, x.qty, x.product, "Mr Miracle"])); };
    $("#skulbl").onclick = printSkuLabels;
    if ($("#upm")) $("#upm").onclick = () => uploadCsv("mappings", "Mappings", async () => { rows = await GET("/inv/skus"); draw(); });
  };
  const mapSku = async (s) => {
    prods = prods || (await invProducts()).filter((p) => p.active);
    let lines = s.mapped.map((x) => ({ name: x.name, qty: x.qty }));
    if (!lines.length) lines = [{ name: "", qty: "" }];
    const m = modal(`<h2>Map ${esc(s.sku)}</h2><p class="small muted">${esc(s.title || "")}</p><p class="small">What's inside one unit of this SKU? Single item → 1 product × 1. A 50-pack → the product × 50. A kit → several lines.</p>
      <div id="ml"></div><button class="sm" id="madd">+ Add product</button>
      <datalist id="mdl">${prods.map((p) => `<option value="${esc(p.name)}">${esc(p.title || "")}</option>`).join("")}</datalist>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="mok">Save mapping</button></div>`);
    const drawL = () => {
      $("#ml", m.el).innerHTML = lines.map((l, i) => `<div class="row" style="margin-bottom:6px"><input type="number" min="0" step="any" class="w-num" data-q="${i}" value="${l.qty}" placeholder="qty"> ×
        <input list="mdl" data-n="${i}" value="${esc(l.name)}" placeholder="Product name" style="flex:1"><button class="sm danger" data-r="${i}">×</button></div>`).join("");
      $$("[data-q]", m.el).forEach((x) => x.oninput = () => lines[x.dataset.q].qty = x.value);
      $$("[data-n]", m.el).forEach((x) => x.oninput = () => lines[x.dataset.n].name = x.value);
      $$("[data-r]", m.el).forEach((x) => x.onclick = () => { lines.splice(Number(x.dataset.r), 1); drawL(); });
    };
    drawL();
    $("#madd", m.el).onclick = () => { lines.push({ name: "", qty: "" }); drawL(); };
    $("#mok", m.el).onclick = async () => {
      const out = [];
      for (const l of lines) {
        if (!l.name && !l.qty) continue;
        const p = prods.find((x) => x.name === l.name.trim());
        if (!p) return toast(`Unknown product "${l.name}" — pick from the list or create it under Products.`, true);
        if (!(Number(l.qty) > 0)) return toast("Every line needs a quantity.", true);
        out.push({ productId: p.id, qty: Number(l.qty) });
      }
      try { await api("PUT", "/inv/mappings", { sku: s.sku, lines: out }); m.close(); toast("Mapping saved"); rows = await GET("/inv/skus"); draw(); }
      catch (e) { toast(e.message, true); }
    };
  };
  draw();
};

// ---------------- vendors ----------------
PAGES["inv-vendors"] = async (el) => {
  let rows = await GET("/inv/vendors"), term = "";
  const draw = () => {
    const list = term ? rows.filter((v) => (v.name + " " + (v.email || "") + " " + (v.city || "")).toLowerCase().includes(term)) : rows;
    el.innerHTML = header("Vendors", "Suppliers, lead times and purchase days", canEdit() ? `<button id="up">Upload CSV</button><button id="dl">Download CSV</button><button class="primary" id="new">New vendor</button>` : `<button id="dl">Download CSV</button>`) + `
      <div class="card"><input id="q" placeholder="Search" style="width:260px" value="${esc(term)}"></div><div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "name", l: "Vendor", f: (v) => `<b>${esc(v.name)}</b>${!v.active ? ' <span class="badge">inactive</span>' : ""}<div class="small faint">${esc([v.city, v.state, v.country].filter(Boolean).join(", "))}</div>` },
      { k: "lead_days", l: "Lead days", n: 1, f: (v) => fmtN(v.lead_days) }, { k: "purchase_days", l: "Purchase days", n: 1, f: (v) => fmtN(v.purchase_days) },
      { k: "order_min", l: "Order minimum", n: 1, f: (v) => v.order_min ? fmtC(v.order_min) : "—" }, { k: "items", l: "Items", n: 1 }, { k: "pos", l: "POs", n: 1 },
      { k: "spend", l: "Spend (all POs)", n: 1, f: (v) => fmtC(v.spend) }, { k: "email", l: "Contact", f: (v) => `<span class="small">${esc([v.email, v.phone].filter(Boolean).join(" · "))}</span>` },
      { k: "e", l: "", noSort: 1, f: (v) => canEdit() ? `<button class="sm" data-e="${v.id}">Edit</button>` : "" },
    ], list, { sort: "spend", after: (t) => $$("[data-e]", t).forEach((b) => b.onclick = () => editVendor(rows.find((v) => v.id === Number(b.dataset.e)))) });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    $("#dl").onclick = () => downloadCsv(`vendors-${todayLA()}.csv`, ["VendorId", "VendorName", "Address1", "Address2", "City", "State", "Postal", "Country", "Phone", "Email", "LeadDays", "PurchaseDays", "SafetyStock", "OrderMinimumAmount", "Terms", "Currency", "DeleteFlag"],
      rows.map((v) => [v.ext_id || v.id, v.name, v.address1, v.address2, v.city, v.state, v.postal, v.country, v.phone, v.email, v.lead_days, v.purchase_days, v.safety_stock, v.order_min, v.terms, v.currency, v.active ? "False" : "True"].map((x) => x ?? "")));
    if ($("#up")) $("#up").onclick = () => uploadCsv("vendors", "Vendors", async () => { rows = await GET("/inv/vendors"); draw(); });
    if ($("#new")) $("#new").onclick = () => editVendor({});
  };
  const editVendor = (v) => {
    const F = [["name", "Name"], ["email", "Email"], ["phone", "Phone"], ["address1", "Address"], ["address2", "Address line 2"], ["city", "City"], ["state", "State"], ["postal", "ZIP / postal"], ["country", "Country"],
      ["lead_days", "Lead days"], ["purchase_days", "Purchase days (cover to buy)"], ["safety_stock", "Safety stock (days)"], ["order_min", "Order minimum ($)"], ["terms", "Payment terms"], ["currency", "Currency"]];
    const m = modal(`<h2>${v.id ? "Edit vendor" : "New vendor"}</h2><div class="form-grid">${F.map(([k, l]) => `<label class="f">${l}<input data-k="${k}" value="${esc(v[k] ?? "")}"></label>`).join("")}
      ${v.id ? `<label class="chk"><input type="checkbox" id="v-a" ${v.active !== 0 ? "checked" : ""}> Active</label>` : ""}</div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="v-ok">Save</button></div>`, true);
    $("#v-ok", m.el).onclick = async () => {
      const b = Object.fromEntries($$("[data-k]", m.el).map((i) => [i.dataset.k, i.value]));
      try { await api("POST", "/inv/vendors", { ...b, id: v.id, active: $("#v-a", m.el) ? $("#v-a", m.el).checked : true }); m.close(); toast("Saved"); rows = await GET("/inv/vendors"); draw(); }
      catch (e) { toast(e.message, true); }
    };
  };
  draw();
};

// ---------------- vendor items ----------------
async function editVendorItem(v, done) {
  const [prods, vendors] = await Promise.all([invProducts(), GET("/inv/vendors")]);
  const pin = productInput(prods.filter((p) => p.active), v.product || "", "vi-p");
  const m = modal(`<h2>${v.id ? "Edit vendor item" : "New vendor item"}</h2><div class="form-grid">
    <label class="f" style="grid-column:span 2">Product${pin.html}</label>
    <label class="f">Vendor<select id="vi-v">${vendors.filter((x) => x.active || x.id === v.vendor_id).map((x) => `<option value="${x.id}" ${x.id === v.vendor_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
    <label class="f">Vendor's item name / code<input id="vi-n" value="${esc(v.vendor_item_name || "")}"></label><label class="f">Model<input id="vi-m" value="${esc(v.model || "")}"></label>
    <label class="f">Price per unit ($)<input id="vi-pr" type="number" step="0.0001" value="${v.price ?? ""}"></label><label class="f">Case qty<input id="vi-c" type="number" value="${v.case_qty ?? ""}"></label>
    <label class="f">Minimum order qty<input id="vi-moq" type="number" value="${v.moq ?? ""}"></label>
    <label class="f">Round orders to case<select id="vi-r"><option value="up" ${/up|yes/i.test(v.rounding || "up") ? "selected" : ""}>Round up to full cases</option><option value="none" ${/none/i.test(v.rounding || "") ? "selected" : ""}>No rounding</option></select></label>
    <label class="f">UPC<input id="vi-u" value="${esc(v.upc || "")}"></label><label class="f" style="grid-column:span 2">Notes / link<input id="vi-no" value="${esc(v.notes || "")}"></label>
    <label class="chk"><input type="checkbox" id="vi-pp" ${v.is_primary ? "checked" : ""}> Primary vendor for this product</label>
    <label class="chk"><input type="checkbox" id="vi-o" ${v.out_of_stock ? "checked" : ""}> Out of stock at vendor</label>
    <label class="chk"><input type="checkbox" id="vi-a" ${v.active !== 0 ? "checked" : ""}> Active</label></div>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="vi-ok">Save</button></div>`, true);
  $("#vi-ok", m.el).onclick = async () => {
    const productId = pin.get(m.el);
    if (!productId) return toast("Pick a product from the list.", true);
    try {
      await api("POST", "/inv/vendor-items", { id: v.id, productId, vendorId: Number($("#vi-v", m.el).value), vendorItemName: $("#vi-n", m.el).value, model: $("#vi-m", m.el).value, price: $("#vi-pr", m.el).value,
        caseQty: $("#vi-c", m.el).value, moq: $("#vi-moq", m.el).value, rounding: $("#vi-r", m.el).value, upc: $("#vi-u", m.el).value, notes: $("#vi-no", m.el).value,
        isPrimary: $("#vi-pp", m.el).checked, outOfStock: $("#vi-o", m.el).checked, active: $("#vi-a", m.el).checked });
      m.close(); toast("Saved"); done && done();
    } catch (e) { toast(e.message, true); }
  };
}
PAGES["inv-vendor-items"] = async (el) => {
  let rows = await GET("/inv/vendor-items"), term = "", vf = "";
  const draw = () => {
    let list = rows.filter((v) => v.active);
    if (vf) list = list.filter((v) => v.vendor === vf);
    if (term) list = list.filter((v) => ((v.product || "") + " " + (v.vendor_item_name || "") + " " + (v.vendor || "") + " " + (v.model || "")).toLowerCase().includes(term));
    el.innerHTML = header("Vendor items", "What each vendor sells you — price, case qty, minimums", canEdit() ? `<button id="up">Upload CSV</button><button id="dl">Download CSV</button><button class="primary" id="new">New vendor item</button>` : `<button id="dl">Download CSV</button>`) + `
      <div class="card row"><input id="q" placeholder="Search product, vendor item, model" style="width:280px" value="${esc(term)}">
        <select id="vf"><option value="">All vendors</option>${[...new Set(rows.map((v) => v.vendor).filter(Boolean))].sort().map((x) => `<option ${x === vf ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "product", l: "Product", f: (v) => `<a href="#/inv-products?id=${v.product_id}">${prodCell({ sku: v.product, title: v.title, image: v.image })}</a>`, cls: "prod" },
      { k: "vendor", l: "Vendor", f: (v) => `<b>${esc(v.vendor || "")}</b>${v.is_primary ? ' <span class="badge good">primary</span>' : ""}${v.out_of_stock ? ' <span class="badge bad">out of stock</span>' : ""}` },
      { k: "vendor_item_name", l: "Vendor item", f: (v) => `<span class="small">${esc(v.vendor_item_name || "")}</span>${v.model ? `<div class="small faint">${esc(v.model)}</div>` : ""}` },
      { k: "price", l: "Price", n: 1, f: (v) => fmtC(v.price) }, { k: "avg_price", l: "Avg price", n: 1, f: (v) => fmtC(v.avg_price) },
      { k: "case_qty", l: "Case qty", n: 1, f: (v) => fmtN(v.case_qty) }, { k: "case_price", l: "Case price", n: 1, f: (v) => v.case_qty ? fmtC(v.case_qty * v.price) : "—", sort: (v) => (v.case_qty || 0) * v.price },
      { k: "moq", l: "MOQ", n: 1, f: (v) => fmtN(v.moq) }, { k: "rounding", l: "Rounding", f: (v) => `<span class="small">${esc(v.rounding || "")}</span>` },
      { k: "e", l: "", noSort: 1, f: (v) => canEdit() ? `<button class="sm" data-e="${v.id}">Edit</button>` : "" },
    ], list, { sort: "product", dir: 1, after: (t) => $$("[data-e]", t).forEach((b) => b.onclick = () => editVendorItem(rows.find((v) => v.id === Number(b.dataset.e)), async () => { rows = await GET("/inv/vendor-items"); draw(); })) });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    $("#vf").onchange = () => { vf = $("#vf").value; draw(); };
    $("#dl").onclick = () => downloadCsv(`vendor-items-${todayLA()}.csv`, ["ItemVendorId", "ProductName", "VendorItemName", "VendorName", "Title", "Model", "Price", "AvgPrice", "CaseQty", "MinimumOrderQty", "CaseRoundingSetting", "OutOfStock", "IsPrimary", "Upc", "Notes", "DeleteFlag"],
      rows.map((v) => [v.ext_id || v.id, v.product, v.vendor_item_name, v.vendor, v.title, v.model, v.price, v.avg_price, v.case_qty, v.moq, v.rounding, v.out_of_stock ? "True" : "False", v.is_primary ? "True" : "False", v.upc, v.notes, v.active ? "False" : "True"].map((x) => x ?? "")));
    if ($("#up")) $("#up").onclick = () => uploadCsv("vendor_items", "Vendor items", async () => { rows = await GET("/inv/vendor-items"); draw(); });
    if ($("#new")) $("#new").onclick = () => editVendorItem({}, async () => { rows = await GET("/inv/vendor-items"); draw(); });
  };
  draw();
};

// ---------------- stock moves & warehouses ----------------
PAGES["inv-moves"] = async (el) => {
  const y = todayLA();
  let from = addDays(y, -30), to = y, type = "";
  const load = async () => {
    const rows = await GET("/inv/moves" + qs({ from, to, type }));
    const sum = (fn) => rows.filter(fn).reduce((a, m) => a + m.value, 0);
    el.innerHTML = header("Stock movements", "Every unit in or out of your warehouses, with its dollar value", `<button id="dl">Download CSV</button>`) + `
      <div class="grid g4" style="margin-bottom:16px">${kpi("Received", fmtC(sum((m) => m.type === "receive")), "")}${kpi("Deducted to FBA", fmtC(-sum((m) => m.type === "deduct")), "")}
        ${kpi("Adjustments", fmtC(sum((m) => m.type === "adjust")), "")}${kpi("Movements", fmtN(rows.length), "")}</div>
      <div class="card filters"><label class="f">From<input type="date" id="f1" value="${from}"></label><label class="f">To<input type="date" id="f2" value="${to}"></label>
        <label class="f">Type<select id="ft"><option value="">All</option>${Object.entries(MOVE_LABEL).map(([k, [l]]) => `<option value="${k}" ${k === type ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), moveCols(true), rows, { sort: "ts", empty: "No movements in this period." });
    $("#f1").onchange = () => { from = $("#f1").value; load(); }; $("#f2").onchange = () => { to = $("#f2").value; load(); }; $("#ft").onchange = () => { type = $("#ft").value; load(); };
    $("#dl").onclick = () => downloadCsv(`stock-moves-${from}-${to}.csv`, ["Date", "Product", "Type", "Warehouse", "Units", "Unit cost", "Value", "Reference", "Note", "By"],
      rows.map((m) => [new Date(m.ts).toISOString(), m.product, m.type, m.warehouse, m.qty, m.unit_cost, m.value, m.ref || "", m.note || "", m.user || ""]));
  };
  load();
};
PAGES["inv-warehouses"] = async (el) => {
  const rows = await GET("/inv/warehouses");
  const rs = await GET("/inv/reserve-since");
  el.innerHTML = header("Warehouses", "Where your stock is", canEdit() ? `<button class="primary" id="new">New warehouse</button>` : "") + `<div class="card flush" id="t"></div>
    <div class="card"><div class="row between" style="flex-wrap:wrap;gap:10px"><div><b>FBA shipments reserve stock from</b>
      <div class="small muted">Every FBA shipment created on or after this date holds its units under "In shipments" until it is deducted — even after it ships. Older shipments only count while still in the warehouse. ${rs.custom ? "" : "Default: the day stock was first loaded."}</div></div>
      <div class="row">${canEdit() ? `<input type="date" id="rs-d" value="${esc(rs.date)}"><button id="rs-ok">Save</button>${rs.custom ? `<button id="rs-reset" class="sm">Use default</button>` : ""}` : `<b>${esc(rs.date)}</b>`}</div></div></div>`;
  const saveRs = async (date) => { try { await api("PUT", "/inv/reserve-since", { date }); toast("Saved"); PAGES["inv-warehouses"](el); } catch (e) { toast(e.message, true); } };
  if ($("#rs-ok")) $("#rs-ok").onclick = () => saveRs($("#rs-d").value);
  if ($("#rs-reset")) $("#rs-reset").onclick = () => saveRs("");
  table($("#t"), [
    { k: "name", l: "Warehouse", f: (w) => `<b>${esc(w.name)}</b>${w.is_default ? ' <span class="badge good">receives POs</span>' : ""}${w.is_deduct ? ' <span class="badge info">FBA deductions</span>' : ""}${!w.active ? ' <span class="badge">inactive</span>' : ""}<div class="small faint">${esc(w.address || "")}</div>` },
    { k: "units", l: "Units", n: 1, f: (w) => fmtN(w.units) }, { k: "value", l: "Value", n: 1, f: (w) => fmtC(w.value) },
    { k: "e", l: "", noSort: 1, f: (w) => canEdit() ? `<button class="sm" data-e="${w.id}">Edit</button>` : "" },
  ], rows, { tall: false, after: (t) => $$("[data-e]", t).forEach((b) => b.onclick = () => edit(rows.find((w) => w.id === Number(b.dataset.e)))) });
  const edit = (w) => {
    const m = modal(`<h2>${w.id ? "Edit warehouse" : "New warehouse"}</h2><div class="form-grid"><label class="f">Name<input id="w-n" value="${esc(w.name || "")}"></label><label class="f" style="grid-column:span 2">Address<input id="w-a" value="${esc(w.address || "")}"></label>
      <label class="chk"><input type="checkbox" id="w-d" ${w.is_default ? "checked" : ""}> Default for receiving POs</label><label class="chk"><input type="checkbox" id="w-x" ${w.is_deduct ? "checked" : ""}> Default for FBA shipment deductions</label>
      ${w.id ? `<label class="chk"><input type="checkbox" id="w-ac" ${w.active !== 0 ? "checked" : ""}> Active</label>` : ""}</div>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="w-ok">Save</button></div>`);
    $("#w-ok", m.el).onclick = async () => {
      try { await api("POST", "/inv/warehouses", { id: w.id, name: $("#w-n", m.el).value, address: $("#w-a", m.el).value, isDefault: $("#w-d", m.el).checked, isDeduct: $("#w-x", m.el).checked, active: $("#w-ac", m.el) ? $("#w-ac", m.el).checked : true }); m.close(); route(); }
      catch (e) { toast(e.message, true); }
    };
  };
  if ($("#new")) $("#new").onclick = () => edit({});
};

// ---------------- forecasting ----------------
PAGES["purch-forecast"] = async (el) => {
  let rows = await GET("/purch/forecast"), term = "", f = "buy", vf = "";
  const qty = new Map(), sel = new Set();
  const draw = () => {
    let list = rows;
    if (f === "buy") list = list.filter((p) => p.suggested > 0);
    if (f === "over") list = list.filter((p) => p.suggested < 0);
    if (vf) list = list.filter((p) => p.vendor?.name === vf);
    if (term) list = list.filter((p) => (p.name + " " + (p.title || "") + " " + (p.vendor?.name || "")).toLowerCase().includes(term));
    const q = (p) => qty.has(p.id) ? qty.get(p.id) : Math.max(0, p.suggested);
    const selCost = [...sel].reduce((a, id) => { const p = rows.find((x) => x.id === id); return a + (p ? q(p) * (p.vendor?.price || 0) : 0); }, 0);
    el.innerHTML = header("Forecasting", "What to buy: sales across all mapped SKUs × (vendor lead + purchase days), minus warehouse, inbound and FBA stock, rounded to the case",
      canEdit() ? `<button id="bysku">PO by SKU (paste)</button><button class="primary" id="po" ${sel.size ? "" : "disabled"}>Create purchase orders (${sel.size})</button>` : "") + `
      <div id="nob-slot"></div>
      <div class="card"><div class="row between"><div class="row"><div class="seg" id="seg">${[["buy", "Needs buying"], ["all", "All products"], ["over", "Overstocked"]].map(([k, l]) => `<button data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <select id="vf"><option value="">All vendors</option>${[...new Set(rows.map((p) => p.vendor?.name).filter(Boolean))].sort().map((x) => `<option ${x === vf ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
        <input id="q" placeholder="Search" style="width:200px" value="${esc(term)}"></div>
        <span class="small">${sel.size ? `<b>${sel.size}</b> selected · <b>${fmtC(selCost)}</b>` : ""}</span></div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "sel", l: `<input type="checkbox" id="all">`, noSort: 1, f: (p) => `<input type="checkbox" data-s="${p.id}" ${sel.has(p.id) ? "checked" : ""} ${p.vendor ? "" : "disabled title='No vendor item'"}>` },
      { k: "name", l: "Product", f: (p) => `<a href="#/inv-products?id=${p.id}">${prodCell({ sku: p.name, title: p.title, image: p.image })}</a>`, cls: "prod" },
      { k: "sold7", l: "Sold 7d", n: 1, f: (p) => fmtN(p.sold7) }, { k: "sold30", l: "Sold 30d", n: 1, f: (p) => fmtN(p.sold30) }, { k: "perDay", l: "Per day", n: 1, f: (p) => fmtN(p.perDay, 1) },
      { k: "coverDays", l: "Cover days", n: 1, f: (p) => `<span title="lead ${p.vendor?.leadDays ?? "?"} + purchase ${p.vendor?.purchaseDays ?? "?"}">${fmtN(p.coverDays)}</span>` },
      { k: "onHand", l: "Warehouse", n: 1, f: (p) => fmtN(p.onHand) }, { k: "inbound", l: "Inbound", n: 1, f: (p) => fmtN(p.inbound) }, { k: "fba", l: "FBA", n: 1, f: (p) => fmtN(p.fba) },
      { k: "daysLeft", l: "Days of stock", n: 1, f: (p) => p.perDay ? fmtN((p.onHand + p.inbound + (p.transit || 0) + p.fba) / p.perDay) : "—", sort: (p) => p.perDay ? (p.onHand + p.inbound + (p.transit || 0) + p.fba) / p.perDay : 1e9 },
      { k: "suggested", l: "Suggested", n: 1, f: (p) => p.suggested > 0 ? `<b class="info">${fmtN(p.suggested)}</b>` : `<span class="faint">${fmtN(p.suggested)}</span>` },
      { k: "buy", l: "Buy qty", n: 1, noSort: 1, f: (p) => `<input class="w-num" type="number" min="0" data-q="${p.id}" value="${q(p)}">` },
      { k: "vendor", l: "Vendor", f: (p) => p.vendor ? `<span class="small"><b>${esc(p.vendor.name)}</b> · ${fmtC(p.vendor.price)} · case ${fmtN(p.vendor.caseQty)}</span>` : `<span class="badge warn">no vendor</span>`, sort: (p) => p.vendor?.name || "" },
      { k: "cost", l: "Cost", n: 1, f: (p) => fmtC(q(p) * (p.vendor?.price || 0)), sort: (p) => q(p) * (p.vendor?.price || 0) },
    ], list, { sort: "suggested", after: (t) => {
      $$("[data-s]", t).forEach((c) => c.onchange = () => { c.checked ? sel.add(Number(c.dataset.s)) : sel.delete(Number(c.dataset.s)); draw(); });
      $$("[data-q]", t).forEach((i) => i.onchange = () => { qty.set(Number(i.dataset.q), Number(i.value)); sel.add(Number(i.dataset.q)); draw(); });
      const all = $("#all", t); if (all) all.onchange = () => { list.filter((p) => p.vendor).forEach((p) => all.checked ? sel.add(p.id) : sel.delete(p.id)); draw(); };
    } });
    $$("#seg button").forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
    $("#vf").onchange = () => { vf = $("#vf").value; draw(); };
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    if ($("#bysku")) $("#bysku").onclick = uploadPoBySku;
    needOrderBanner($("#nob-slot"));
    if ($("#po")) $("#po").onclick = async () => {
      const lines = [...sel].map((id) => { const p = rows.find((x) => x.id === id); return { productId: id, qty: q(p), vendorItemId: p.vendor?.itemId }; }).filter((l) => l.qty > 0);
      if (!lines.length) return toast("Enter quantities first.", true);
      const vendors = new Set(lines.map((l) => rows.find((p) => p.id === l.productId).vendor?.name));
      if (!await confirmBox("Create purchase orders?", `<p>${lines.length} products → <b>${vendors.size}</b> draft PO${vendors.size === 1 ? "" : "s"} (one per vendor): ${[...vendors].map(esc).join(", ")}.</p>`, "Create drafts")) return;
      try { const r = await api("POST", "/purch/from-forecast", { lines }); toast(`Created ${r.ids.length} draft PO${r.ids.length === 1 ? "" : "s"}`); location.hash = r.ids.length === 1 ? `#/purch-pos?id=${r.ids[0]}` : "#/purch-pos?tab=Draft"; }
      catch (e) { toast(e.message, true); }
    };
  };
  draw();
};

// ---------------- purchase orders ----------------
const PO_BADGE = { Draft: "", Working: "info", Inbound: "info", Receiving: "warn", Closed: "good", Deleted: "bad" };
PAGES["purch-pos"] = async (el, params) => {
  if (params.get("id")) return poPage(el, Number(params.get("id")));
  let d = await GET("/purch/pos"), tab = params.get("tab") || "open", term = "";
  const open = ["Draft", "Working", "Inbound", "Receiving"];
  const draw = () => {
    const P = d.pos;
    let list = tab === "open" ? P.filter((p) => open.includes(p.status)) : tab === "all" ? P.filter((p) => p.status !== "Deleted") : P.filter((p) => p.status === tab);
    if (term) list = list.filter((p) => (String(p.id) + " " + (p.vendor_name || "") + " " + (p.invoice_number || "") + " " + (p.notes || "")).toLowerCase().includes(term));
    const cnt = (s) => P.filter((p) => p.status === s).length;
    const openVal = P.filter((p) => open.includes(p.status)).reduce((a, p) => a + (p.subtotal || 0) - (p.received_value || 0), 0);
    el.innerHTML = header("Purchase orders", `${fmtN(P.length)} POs · ${fmtC(openVal)} still to receive on open POs`, canEdit() ? `<button id="inv">Upload invoice</button><button id="up">Upload POs</button><button id="upi">Upload PO items</button><button id="dl">Download CSV</button><button class="primary" id="new">New PO</button>` : `<button id="dl">Download CSV</button>`) + `
      <div id="nob-slot"></div>
      <div class="card" style="padding:0 16px"><div class="tabs" style="margin:0">${[["open", "Open", P.filter((p) => open.includes(p.status)).length], ...["Draft", "Working", "Inbound", "Receiving", "Closed"].map((s) => [s, s, cnt(s)]), ["all", "All", P.filter((p) => p.status !== "Deleted").length], ["Deleted", "Deleted", cnt("Deleted")]]
        .map(([k, l, c]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${l} <span class="faint">${c}</span></button>`).join("")}</div></div>
      <div class="card"><input id="q" placeholder="Search PO #, vendor, invoice, notes" style="width:300px" value="${esc(term)}"></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "id", l: "PO #", n: 1, f: (p) => `<a href="#/purch-pos?id=${p.id}"><b>${p.id}</b></a>` },
      { k: "vendor_name", l: "Vendor", f: (p) => `<b>${esc(p.vendor_name || "")}</b>` },
      { k: "status", l: "Status", f: (p) => `<span class="badge ${PO_BADGE[p.status] || ""}">${esc(p.status)}</span>` },
      { k: "total_items", l: "Items", n: 1, f: (p) => fmtN(p.total_items) },
      { k: "total_qty", l: "Qty", n: 1, f: (p) => fmtN(p.total_qty) },
      { k: "received_qty", l: "Received", n: 1, f: (p) => `${fmtN(p.received_qty)}${p.total_qty ? `<div class="progress" style="height:4px"><div style="width:${Math.min(100, p.received_qty / p.total_qty * 100)}%;background:${p.received_qty >= p.total_qty ? "var(--good)" : "var(--brand-2)"}"></div></div>` : ""}` },
      { k: "subtotal", l: "Subtotal", n: 1, f: (p) => fmtC(p.subtotal) },
      { k: "received_value", l: "Received value", n: 1, f: (p) => fmtC(p.received_value) },
      { k: "balance", l: "Balance", n: 1, f: (p) => fmtC((p.subtotal || 0) - (p.amount_paid || 0)), sort: (p) => (p.subtotal || 0) - (p.amount_paid || 0) },
      { k: "invoice_number", l: "Invoice", f: (p) => { const n = (() => { try { return JSON.parse(p.attachments || "[]").length; } catch { return 0; } })(); return `<span class="small">${esc(p.invoice_number || "")}</span>${n ? ` <span class="badge" title="${n} file${n === 1 ? "" : "s"} attached">📎 ${n}</span>` : ""}`; } },
      { k: "created_at", l: "Created", f: (p) => `<span class="small">${p.created_at ? new Date(p.created_at).toLocaleDateString("en-US") : ""}</span>` },
      { k: "expected_on", l: "Expected", f: (p) => `<span class="small">${esc(p.expected_on || "")}</span>` },
      { k: "warehouse_name", l: "Warehouse", f: (p) => `<span class="small">${esc(p.warehouse_name || "")}</span>` },
      { k: "submitted_by", l: "By", f: (p) => `<span class="small">${esc(p.submitted_by || "")}</span>` },
    ], list, { sort: "id", limit: 400 });
    $$("[data-t]").forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(); });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    $("#dl").onclick = () => downloadCsv(`purchase-orders-${todayLA()}.csv`, ["PurchaseOrderId", "Vendor", "TotalItems", "TotalQty", "TotalRecievedQty", "SubTotal", "OtherCost", "ShippingCost", "Discount", "Status", "InvoiceNumber", "InvoiceDate", "DateCreated", "TotalReceivedValue", "SubmittedBy", "WharehouseName", "ExpectedOn", "Notes", "Balance", "AmountPaid"],
      list.map((p) => [p.id, p.vendor_name, p.total_items, p.total_qty, p.received_qty, p.subtotal, p.other_cost, p.shipping_cost, p.discount, p.status, p.invoice_number, p.invoice_date, p.created_at ? new Date(p.created_at).toISOString() : "", p.received_value, p.submitted_by, p.warehouse_name, p.expected_on, p.notes, round2c((p.subtotal || 0) - (p.amount_paid || 0)), p.amount_paid].map((x) => x ?? "")));
    needOrderBanner($("#nob-slot"));
    if ($("#inv")) $("#inv").onclick = () => uploadInvoiceDialog(d.pos, null, async () => { d = await GET("/purch/pos"); draw(); });
    if ($("#up")) $("#up").onclick = () => uploadCsv("purchase_orders", "Purchase orders", async () => { d = await GET("/purch/pos"); draw(); });
    if ($("#upi")) $("#upi").onclick = () => uploadCsv("po_items", "PO items", async () => { d = await GET("/purch/pos"); draw(); });
    if ($("#new")) $("#new").onclick = async () => {
      const vendors = (await GET("/inv/vendors")).filter((v) => v.active);
      const m = modal(`<h2>New purchase order</h2><label class="f">Vendor<select id="nv">${vendors.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join("")}</select></label>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="nok">Create draft</button></div>`);
      $("#nok", m.el).onclick = async () => { try { const r = await api("POST", "/purch/pos", { vendorId: Number($("#nv", m.el).value) }); m.close(); location.hash = `#/purch-pos?id=${r.id}`; } catch (e) { toast(e.message, true); } };
    };
  };
  draw();
};
const round2c = (x) => Math.round(x * 100) / 100;

const poHistOpen = new Set(); // PO lines whose previous orders are shown
// Purchase order line columns. Which ones show is each user's own choice (Columns button, saved to their account).
function poColumns(po, editable) {
  const ed = editable(), open = !["Closed", "Deleted", "Draft"].includes(po.status);
  const num = (i, k, key, step) => ed ? `<input class="w-num" data-l="${k}" data-k="${key}" type="number"${step ? ` step="${step}"` : ""} value="${i[key] ?? (key === "discount" || key === "extra_cost" ? 0 : "")}">` : null;
  return [
    { k: "item", l: "Product / vendor item", fixed: 1, f: (i) => `${i.product ? `<a href="#/inv-products?id=${i.product_id}"><b>${esc(i.product)}</b></a>` : `<span class="badge warn">not linked</span>`}<div class="small po-vi">${esc(i.vendor_item_name || i.name || "")}</div>` },
    { k: "qty", l: "Qty", n: 1, f: (i, k) => num(i, k, "qty") ?? fmtN(i.qty) },
    { k: "case_qty", l: "Case qty", n: 1, f: (i, k) => num(i, k, "case_qty") ?? fmtN(i.case_qty) },
    { k: "cases", l: "Cases", n: 1, f: (i, k) => i.case_qty > 0 ? (ed ? `<input class="w-num" data-cases="${k}" type="number" min="0" step="any" value="${Math.round(i.qty / i.case_qty * 1000) / 1000}" title="Number of cases — sets the quantity">` : fmtN(i.qty / i.case_qty, i.qty % i.case_qty ? 1 : 0)) : "—" },
    { k: "price", l: "Price / unit", n: 1, f: (i, k) => num(i, k, "price", "0.0001") ?? fmtC(i.price) },
    { k: "case_cost", l: "Cost / case", n: 1, f: (i, k) => i.case_qty > 0 ? (ed ? `<input class="w-num" data-cc="${k}" type="number" step="0.01" value="${Math.round(i.case_qty * i.price * 10000) / 10000}" title="Cost per case — changes the unit price">` : `<b>${fmtC(i.case_qty * i.price)}</b>`) : "—" },
    { k: "discount", l: "Discount $", n: 1, f: (i, k) => num(i, k, "discount", "0.01") ?? fmtC(i.discount) },
    { k: "extra", l: "Extra $", n: 1, f: (i, k) => num(i, k, "extra_cost", "0.01") ?? fmtC(i.extra_cost) },
    { k: "total", l: "Line total", n: 1, f: (i) => `<b>${fmtC(i.qty * i.price - (i.discount || 0) + (i.extra_cost || 0))}</b>` },
    { k: "received", l: "Received", n: 1, f: (i) => `<span class="${i.received >= i.qty ? "good" : i.received ? "warn" : ""}">${fmtN(i.received)}</span>` },
    ...(canShip() ? [{ k: "receive", l: "Receive now", n: 1, f: (i) => i.received < i.qty && open ? `<input class="w-num" data-rcv="${i.id}" type="number" min="0" max="${i.qty - i.received}" placeholder="0">` : "" }] : []),
    { k: "hist", l: "Previous orders", f: (i, k) => !(i.history || []).length ? `<span class="faint small">none</span>`
      : `<button class="sm" data-hist="${k}">${poHistOpen.has(i.id ?? `n${k}`) ? "Hide" : `Show (${i.history.length})`}</button>${poHistOpen.has(i.id ?? `n${k}`) ? `<div class="po-hlist">${i.history.map((h) => {
        const cs = h.caseQty > 0 ? `${fmtN(h.qty / h.caseQty, h.qty % h.caseQty ? 1 : 0)} cs` : `${fmtN(h.qty)} u`;
        const when = h.at ? new Date(h.at).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" }) : `PO ${h.po}`;
        return `<div class="po-h"><a href="#/purch-pos?id=${h.po}" title="PO ${h.po}${h.status ? " · " + esc(h.status) : ""}">${when}</a> <span class="faint">${esc(h.vendor || "")}</span> · ${cs} @ <b>${h.caseQty > 0 ? fmtC(h.caseQty * h.price) + "/cs" : fmtC(h.price) + "/u"}</b></div>`;
      }).join("")}</div>` : ""}` },
    { k: "del", l: "", fixed: 1, f: (i, k) => ed && !i.received ? `<button class="sm danger" data-del="${k}">×</button>` : "" },
  ];
}

// "Columns" dropdown: tick the columns to show; saved per user under prefs[key] as the list of hidden column keys.
function columnPicker(btn, cols, key, redraw) {
  const prev = document.querySelector(".col-pick");
  if (prev) { prev.dispatchEvent(new Event("close")); if (prev.dataset.key === key) return; }
  const hidden = new Set(state.me.prefs?.[key] || []);
  const box = document.createElement("div");
  box.className = "col-pick"; box.dataset.key = key;
  box.innerHTML = `<div class="row between"><b>Columns</b><a href="javascript:void 0" class="small" data-reset>Reset</a></div>
    <input type="search" placeholder="Search" data-q>
    <div class="col-pick-list">${cols.map((c) => `<label class="chk" data-name="${esc(c.l.toLowerCase())}"><input type="checkbox" data-c="${c.k}" ${hidden.has(c.k) ? "" : "checked"}> ${esc(c.l)}</label>`).join("")}</div>`;
  document.body.appendChild(box);
  const r = btn.getBoundingClientRect();
  box.style.top = `${r.bottom + window.scrollY + 4}px`;
  box.style.left = `${Math.max(8, Math.min(r.right + window.scrollX - 240, window.scrollX + document.documentElement.clientWidth - 248))}px`;
  const save = async () => {
    state.me.prefs = { ...(state.me.prefs || {}), [key]: [...hidden] };
    redraw();
    try { await api("PUT", "/me/prefs", { [key]: [...hidden] }); } catch (e) { toast(e.message, true); }
  };
  box.querySelectorAll("[data-c]").forEach((x) => x.onchange = () => { if (x.checked) hidden.delete(x.dataset.c); else hidden.add(x.dataset.c); save(); });
  box.querySelector("[data-reset]").onclick = () => { hidden.clear(); box.querySelectorAll("[data-c]").forEach((x) => x.checked = true); save(); };
  box.querySelector("[data-q]").oninput = (e) => { const t = e.target.value.toLowerCase().trim(); box.querySelectorAll("[data-name]").forEach((l) => l.style.display = !t || l.dataset.name.includes(t) ? "" : "none"); };
  setTimeout(() => box.querySelector("[data-q]").focus(), 30);
  const close = () => { box.parentNode && box.parentNode.removeChild(box); document.removeEventListener("mousedown", away); window.removeEventListener("hashchange", close); };
  const away = (e) => { if (!box.contains(e.target) && !btn.contains(e.target)) close(); };
  box.addEventListener("close", close);
  document.addEventListener("mousedown", away);
  window.addEventListener("hashchange", close);
}

async function poPage(el, id) {
  let po = await GET(`/purch/pos/${id}`);
  const editable = () => canEdit() && !["Closed", "Deleted"].includes(po.status);
  const draw = () => {
    const lines = po.items;
    const left = lines.reduce((a, i) => a + Math.max(0, i.qty - (i.received || 0)), 0);
    const hidden = new Set(state.me.prefs?.poCols || []);
    const cols = poColumns(po, editable).filter((c) => c.fixed || !hidden.has(c.k));
    el.innerHTML = header(`PO ${po.id} · ${esc(po.vendor_name || "")}`, `<span class="badge ${PO_BADGE[po.status] || ""}">${esc(po.status)}</span> · created ${po.created_at ? new Date(po.created_at).toLocaleDateString("en-US") : ""} by ${esc(po.submitted_by || "")}${po.imported ? ' · <span class="faint">imported from 9Yard</span>' : ""}`,
      `<a class="btn" href="#/purch-pos">← Purchase orders</a><button id="print">Print / PDF</button><button id="csv">Export CSV</button>${canShip() && left > 0 && !["Closed", "Deleted", "Draft"].includes(po.status) && lines.length ? `<button class="primary" id="rall">Receive… (${fmtN(left)} to come)</button>` : ""}`) + `
      ${po.imported && !lines.length ? `<div class="banner info"><div class="txt">This PO came from 9Yard's PO list, which has totals but no line items. Add the lines below (or upload 9Yard's PO items export on the Purchase orders page) before receiving.</div></div>` : ""}
      <div class="card"><div class="form-grid">
        <label class="f">Status<select id="h-status" ${canEdit() ? "" : "disabled"}>${["Draft", "Working", "Inbound", "Receiving", "Closed", "Deleted"].map((s) => `<option ${s === po.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label class="f">Warehouse<select id="h-wh" ${editable() ? "" : "disabled"}>${po.warehouses.map((w) => `<option value="${w.id}" ${w.id === po.warehouse_id ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
        <label class="f">Expected on<input type="date" id="h-exp" value="${esc(po.expected_on || "")}" ${editable() ? "" : "disabled"}></label>
        <label class="f">Invoice #<input id="h-inv" value="${esc(po.invoice_number || "")}" ${canEdit() ? "" : "disabled"}></label>
        <label class="f">Invoice date<input type="date" id="h-invd" value="${esc(po.invoice_date || "")}" ${canEdit() ? "" : "disabled"}></label>
        <label class="f">Shipping cost ($)<input type="number" step="0.01" id="h-ship" value="${po.shipping_cost || 0}" ${editable() ? "" : "disabled"}></label>
        <label class="f">Other cost ($)<input type="number" step="0.01" id="h-oth" value="${po.other_cost || 0}" ${editable() ? "" : "disabled"}></label>
        <label class="f">Discount ($)<input type="number" step="0.01" id="h-disc" value="${po.discount || 0}" ${editable() ? "" : "disabled"}></label>
        <label class="f">Amount paid ($)<input type="number" step="0.01" id="h-paid" value="${po.amount_paid || 0}" ${canEdit() ? "" : "disabled"}></label>
        <label class="f" style="grid-column:1/-1">Notes<textarea id="h-notes" rows="2" ${canEdit() ? "" : "disabled"}>${esc(po.notes || "")}</textarea></label></div>
        <div class="row between" style="margin-top:10px"><div class="row small" style="gap:18px"><span>Items <b>${fmtC(po.items_cost)}</b></span><span>+ shipping ${fmtC(po.shipping_cost)} + other ${fmtC(po.other_cost)} − discount ${fmtC(po.discount)}</span>
          <span>= <b style="font-size:15px">${fmtC(po.subtotal)}</b></span><span>Paid ${fmtC(po.amount_paid)} · Balance <b>${fmtC((po.subtotal || 0) - (po.amount_paid || 0))}</b></span><span>Received value <b>${fmtC(po.received_value)}</b></span></div>
          ${canEdit() ? `<button class="primary" id="hsave">Save</button>` : ""}</div></div>
      <div class="card flush"><div class="card-h"><h2>Items (${lines.length})</h2><div class="row" style="gap:8px"><button class="sm" id="pocols" title="Choose the columns you see">▦ Columns</button>${editable() ? `<button class="sm" id="addl">+ Add item</button>` : ""}</div></div>
        <div class="tbl-wrap"><table class="t po-items"><thead><tr>${cols.map((c) => `<th class="${c.n ? "n" : ""}">${c.l}</th>`).join("")}</tr></thead><tbody>
        ${lines.map((i, k) => `<tr>${cols.map((c) => `<td class="${c.n ? "n" : ""}${c.k === "hist" ? " po-hist" : ""}">${c.f(i, k)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="empty">No items yet.</td></tr>`}
        </tbody></table></div>
        ${canShip() && lines.some((i) => i.received < i.qty) && !["Closed", "Deleted", "Draft"].includes(po.status) ? `<div class="row" style="padding:10px 14px;justify-content:flex-end"><button id="rsel">Receive entered quantities</button></div>` : ""}
        ${po.status === "Draft" && lines.length ? `<div class="small muted" style="padding:0 14px 12px">Set the status to Working or Inbound to start receiving.</div>` : ""}</div>
      <div class="card"><div class="card-h"><h2>Invoices &amp; documents (${po.attachments.length})</h2></div>
        <div class="att-grid">${po.attachments.map((a, i) => {
          const img = /^image\//.test(a.type || "") || /\.(png|jpe?g|gif|webp)$/i.test(a.name || "");
          const pdf = /pdf/.test(a.type || "") || /\.pdf$/i.test(a.name || "");
          return `<div class="att"><a href="${esc(a.url)}" target="_blank" rel="noopener" class="att-prev">${img && a.url ? `<img src="${esc(a.url)}" alt="">` : `<span class="att-ico">${pdf ? "PDF" : "FILE"}</span>`}</a>
            <div class="att-meta"><a href="${esc(a.url)}" target="_blank" rel="noopener" title="${esc(a.name)}">${esc(a.name)}</a>
            <div class="small faint">${a.kind === "other" ? "Document" : "Invoice"}${a.at ? ` · ${dt(a.at)}` : ""}${a.by ? ` · ${esc(a.by)}` : ""}</div></div>
            ${canEdit() && a.at ? `<button class="sm danger" data-det="${i}" title="Remove">×</button>` : ""}</div>`;
        }).join("")}
        ${canShip() ? `<div class="dropzone att-drop" id="att-z"><b>+ Upload invoice</b><div class="small muted">Drop a PDF or photo here, or click</div></div>` : ""}</div>
        ${canShip() ? `<div class="row small" style="margin-top:8px"><span class="muted">Uploading as</span><select id="att-k"><option value="invoice">Invoice</option><option value="other">Other document</option></select></div>` : ""}</div>`;
    const collect = () => ({
      status: $("#h-status").value, warehouseId: Number($("#h-wh").value), expectedOn: $("#h-exp").value, invoiceNumber: $("#h-inv").value, invoiceDate: $("#h-invd").value,
      shippingCost: $("#h-ship").value, otherCost: $("#h-oth").value, discount: $("#h-disc").value, amountPaid: $("#h-paid").value, notes: $("#h-notes").value,
      ...(editable() ? { items: po.items.map((i) => ({ id: i.id, productId: i.product_id, vendorItemId: i.vendor_item_id, name: i.name || i.vendor_item_name, qty: i.qty, caseQty: i.case_qty, price: i.price, discount: i.discount, extraCost: i.extra_cost })) } : {}),
    });
    const save = async (extra = {}) => {
      try {
        const r = await api("PUT", `/purch/pos/${id}`, { ...collect(), ...extra });
        po = { ...po, ...r };
        if (r.priceUpdates?.length) toast(`Saved · vendor price updated for future orders: ${r.priceUpdates.map((u) => `${u.name} ${fmtC(u.old)} → ${fmtC(u.price)}${u.caseQty ? ` (case ${u.caseQty})` : ""}`).join(", ")}`);
        else toast("Saved");
        const y = window.scrollY; draw(); window.scrollTo(0, y);
      } catch (e) { toast(e.message, true); }
    };
    if ($("#hsave")) $("#hsave").onclick = () => save();
    $("#pocols").onclick = (ev) => columnPicker(ev.currentTarget, poColumns(po, editable).filter((c) => !c.fixed), "poCols", () => { const y = window.scrollY; draw(); window.scrollTo(0, y); });
    $$("[data-cases]").forEach((inp) => inp.onchange = () => {
      const it = po.items[Number(inp.dataset.cases)];
      if (!(it.case_qty > 0) || inp.value === "") return;
      it.qty = Math.round(Number(inp.value) * it.case_qty);
      const y = window.scrollY; draw(); window.scrollTo(0, y); toast(`${inp.value} cases = ${fmtN(it.qty)} units — press Save to keep it`);
    });
    $$("[data-cc]").forEach((inp) => inp.onchange = () => {
      const it = po.items[Number(inp.dataset.cc)];
      if (!(it.case_qty > 0) || inp.value === "") return;
      it.price = Math.round(Number(inp.value) / it.case_qty * 1000000) / 1000000;
      const y = window.scrollY; draw(); window.scrollTo(0, y); toast("Unit price updated from the case cost — press Save to keep it");
    });
    $$("[data-l]").forEach((inp) => inp.onchange = () => { const it = po.items[Number(inp.dataset.l)]; it[inp.dataset.k] = inp.value === "" ? null : Number(inp.value); const y = window.scrollY; draw(); window.scrollTo(0, y); toast("Changed — press Save to keep it"); });
    $$("[data-del]").forEach((b) => b.onclick = () => { po.items.splice(Number(b.dataset.del), 1); save(); });
    $$("[data-hist]").forEach((b) => b.onclick = () => {
      const k = Number(b.dataset.hist), key = po.items[k].id ?? `n${k}`;
      if (poHistOpen.has(key)) poHistOpen.delete(key); else poHistOpen.add(key);
      const y = window.scrollY; draw(); window.scrollTo(0, y);
    });
    if ($("#addl")) $("#addl").onclick = () => {
      const m = modal(`<h2>Add item</h2>
        <div class="row" style="gap:8px"><input id="as" placeholder="Search product, vendor item or code" style="flex:1" autocomplete="off"><button id="anew">+ New vendor item</button></div>
        <label class="f" style="margin-top:8px">Vendor item <span class="faint small" id="acount"></span><select id="al" size="8" style="width:100%"></select></label>
        <div class="form-grid" style="margin-top:10px"><label class="f">Quantity (units)<input id="aq" type="number" min="1"></label><label class="f">or cases<input id="ac" type="number" min="1"></label>
          <label class="f">Unit price ($)<input id="ap" type="number" step="0.0001"></label><label class="f">Cost per case ($)<input id="apc" type="number" step="0.01"></label></div>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="aok">Add</button></div>`, true);
      const opts = (term) => {
        const t = term.toLowerCase().trim();
        const list = po.vendorItems.filter((v) => !t || `${v.product} ${v.vendor_item_name || ""}`.toLowerCase().includes(t));
        $("#al", m.el).innerHTML = list.map((v) => `<option value="${v.id}">${esc(v.product)} — ${esc(v.vendor_item_name || "")} · ${fmtC(v.price)}${v.case_qty ? ` · case ${v.case_qty}` : ""}</option>`).join("")
          || `<option disabled>${po.vendorItems.length ? "Nothing matches — try another word, or add a new vendor item" : "This vendor has no items yet — click + New vendor item"}</option>`;
        $("#acount", m.el).textContent = `${list.length} of ${po.vendorItems.length}`;
        if (list.length) { $("#al", m.el).value = String(list[0].id); pickItem(); }
      };
      const cur = () => po.vendorItems.find((x) => x.id === Number($("#al", m.el).value));
      const pickItem = () => { const v = cur(); if (!v) return; $("#ap", m.el).value = v.price ?? ""; $("#apc", m.el).value = v.case_qty ? Math.round(v.case_qty * v.price * 100) / 100 : ""; $("#apc", m.el).disabled = !v.case_qty; };
      $("#as", m.el).oninput = () => opts($("#as", m.el).value);
      $("#al", m.el).onchange = pickItem;
      $("#ac", m.el).oninput = () => { const v = cur(); if (v?.case_qty) $("#aq", m.el).value = Number($("#ac", m.el).value) * v.case_qty; };
      $("#apc", m.el).oninput = () => { const v = cur(); if (v?.case_qty && $("#apc", m.el).value !== "") $("#ap", m.el).value = Math.round(Number($("#apc", m.el).value) / v.case_qty * 1000000) / 1000000; };
      $("#ap", m.el).oninput = () => { const v = cur(); if (v?.case_qty && $("#ap", m.el).value !== "") $("#apc", m.el).value = Math.round(Number($("#ap", m.el).value) * v.case_qty * 100) / 100; };
      $("#anew", m.el).onclick = () => editVendorItem({ vendor_id: po.vendor_id }, async () => {
        const before = new Set(po.vendorItems.map((x) => x.id));
        const fresh = await GET(`/purch/pos/${id}`);
        po.vendorItems = fresh.vendorItems;
        const added = po.vendorItems.filter((x) => !before.has(x.id)).sort((a, b) => b.id - a.id)[0];
        $("#as", m.el).value = ""; opts("");
        if (added) { $("#al", m.el).value = String(added.id); pickItem(); toast(`Added ${added.product} for this vendor — enter the quantity`); }
        else toast("Saved — but it isn't for this PO's vendor, so it can't be added here.", true);
      });
      opts("");
      setTimeout(() => $("#as", m.el).focus(), 50);
      $("#aok", m.el).onclick = () => {
        const v = cur(); const q = Number($("#aq", m.el).value), price = $("#ap", m.el).value === "" ? v?.price : Number($("#ap", m.el).value);
        if (!v || !(q > 0)) return toast("Pick an item and a quantity.", true);
        po.items.push({ product_id: v.product_id, vendor_item_id: v.id, name: v.vendor_item_name, qty: q, case_qty: v.case_qty, price, discount: 0, extra_cost: 0, received: 0 });
        m.close(); save();
      };
    };
    const receive = async (body) => {
      try { po = { ...po, ...(await api("POST", `/purch/pos/${id}/receive`, { warehouseId: Number($("#h-wh").value), ...body })) }; toast("Received into stock"); draw(); }
      catch (e) { toast(e.message, true); }
    };
    if ($("#rall")) $("#rall").onclick = () => {
      const open = po.items.filter((i) => i.qty - (i.received || 0) > 0);
      const m = modal(`<h2>Receive into ${esc($("#h-wh").selectedOptions[0].textContent)}</h2>
        <p class="small muted">Each line starts at everything still to come. Change any amount (or set 0 to skip a line), or untick a line. Units go in at landed cost (price + share of shipping/other − discount); the PO closes when every line is fully received.</p>
        <div class="row" style="gap:8px;margin-bottom:8px"><button class="sm" id="rv-all">All lines in full</button><button class="sm" id="rv-none">Clear all</button></div>
        <div class="tbl-wrap" style="max-height:55vh"><table class="t"><thead><tr><th></th><th>Item</th><th class="n">Ordered</th><th class="n">Received</th><th class="n">Still to come</th><th class="n">Receive now</th><th class="n">Cases</th></tr></thead><tbody>
        ${open.map((i) => { const leftQ = i.qty - (i.received || 0); return `<tr><td><input type="checkbox" data-rvc="${i.id}" checked></td>
          <td><b>${esc(i.product || "")}</b><div class="small faint">${esc(i.vendor_item_name || i.name || "")}</div></td>
          <td class="n">${fmtN(i.qty)}</td><td class="n">${fmtN(i.received || 0)}</td><td class="n">${fmtN(leftQ)}</td>
          <td class="n"><input class="w-num" type="number" min="0" data-rvq="${i.id}" data-left="${leftQ}" value="${leftQ}"></td>
          <td class="n small faint" data-rvcs="${i.id}">${i.case_qty ? fmtN(leftQ / i.case_qty, leftQ % i.case_qty ? 1 : 0) : ""}</td></tr>`; }).join("")}</tbody></table></div>
        <p class="small" id="rv-sum"></p>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="rv-ok">Receive</button></div>`, true);
      const sum = () => {
        let u = 0, n = 0;
        for (const i of open) { const c = $(`[data-rvc="${i.id}"]`, m.el), q = Number($(`[data-rvq="${i.id}"]`, m.el).value) || 0; if (c.checked && q > 0) { u += q; n++; } const cs = $(`[data-rvcs="${i.id}"]`, m.el); if (i.case_qty) cs.textContent = fmtN(q / i.case_qty, q % i.case_qty ? 1 : 0); }
        $("#rv-sum", m.el).innerHTML = `Receiving <b>${fmtN(u)}</b> units on <b>${n}</b> line${n === 1 ? "" : "s"}`;
        $("#rv-ok", m.el).disabled = !u;
      };
      $$("[data-rvq], [data-rvc]", m.el).forEach((x) => x.oninput = x.onchange = sum);
      $("#rv-all", m.el).onclick = () => { $$("[data-rvq]", m.el).forEach((x) => x.value = x.dataset.left); $$("[data-rvc]", m.el).forEach((x) => x.checked = true); sum(); };
      $("#rv-none", m.el).onclick = () => { $$("[data-rvq]", m.el).forEach((x) => x.value = 0); sum(); };
      sum();
      $("#rv-ok", m.el).onclick = () => {
        const lines = open.map((i) => ({ itemId: i.id, qty: $(`[data-rvc="${i.id}"]`, m.el).checked ? Number($(`[data-rvq="${i.id}"]`, m.el).value) || 0 : 0 })).filter((x) => x.qty > 0);
        if (!lines.length) return toast("Nothing to receive.", true);
        const over = lines.filter((l) => { const it = open.find((i) => i.id === l.itemId); return l.qty > it.qty - (it.received || 0); });
        m.close(); receive({ lines, allowOver: over.length > 0 });
      };
    };
    if ($("#rsel")) $("#rsel").onclick = () => {
      const l = $$("[data-rcv]").map((i) => ({ itemId: Number(i.dataset.rcv), qty: Number(i.value) })).filter((x) => x.qty > 0);
      if (!l.length) return toast("Enter quantities in “Receive now”.", true);
      receive({ lines: l });
    };
    $("#print").onclick = async () => {
      const w = window.open("", "_blank");
      const logo = await fetch("/api/purch/logo").then((r) => r.ok ? r.blob() : null).then((bl) => bl && new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(bl); })).catch(() => null);
      const wh = po.warehouses.find((x) => x.id === po.warehouse_id);
      const d0 = (t) => t ? new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "";
      const lineTot = (i) => i.qty * i.price - (i.discount || 0) + (i.extra_cost || 0);
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>PO ${po.id} - ${esc(po.vendor_name || "")}</title><style>
        *{box-sizing:border-box} body{font:12.5px/1.45 Arial,Helvetica,sans-serif;color:#17202e;margin:28px 34px}
        .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #e3242b;padding-bottom:14px}
        .top img{height:96px;width:auto} h1{margin:0;font-size:26px;letter-spacing:.02em} .po-no{font-size:15px;color:#5d6879;margin-top:2px}
        .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:18px 0} .meta h4{margin:0 0 4px;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#8a94a5}
        table{border-collapse:collapse;width:100%} th{background:#17202e;color:#fff;font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:7px 8px;text-align:left}
        td{border-bottom:1px solid #e3e7ee;padding:7px 8px;vertical-align:top} .n{text-align:right;white-space:nowrap} tbody tr:nth-child(even) td{background:#f8f9fb}
        .tot{width:300px;margin-left:auto;margin-top:12px} .tot td{border:0;padding:4px 8px} .tot .g td{border-top:2px solid #17202e;font-size:15px;font-weight:700}
        .notes{margin-top:18px;padding:10px 12px;background:#f8f9fb;border-left:3px solid #e3242b} small{color:#5d6879}
        @media print{body{margin:14mm}}</style></head><body>
        <div class="top"><div><h1>PURCHASE ORDER</h1><div class="po-no">PO #${po.id} · ${esc(po.status)}</div></div>${logo ? `<img src="${logo}" alt="Mr. Miracle">` : ""}</div>
        <div class="meta"><div><h4>Vendor</h4><b>${esc(po.vendor_name || "")}</b></div>
          <div><h4>Ship to</h4><b>${esc(po.warehouse_name || wh?.name || "")}</b>${wh?.address ? `<br>${esc(wh.address)}` : ""}</div>
          <div><h4>Details</h4>Date: ${d0(po.created_at)}${po.expected_on ? `<br>Expected: ${esc(po.expected_on)}` : ""}${po.invoice_number ? `<br>Invoice: ${esc(po.invoice_number)}` : ""}</div></div>
        <table><thead><tr><th>#</th><th>Item</th><th class="n">Qty</th><th class="n">Case qty</th><th class="n">Cases</th><th class="n">Unit price</th><th class="n">Cost / case</th><th class="n">Total</th></tr></thead><tbody>
        ${po.items.map((i, k) => `<tr><td>${k + 1}</td><td><b>${esc(i.vendor_item_name || i.name || i.product || "")}</b>${i.product && i.product !== (i.vendor_item_name || i.name) ? `<br><small>${esc(i.product)}</small>` : ""}</td>
          <td class="n">${fmtN(i.qty)}</td><td class="n">${i.case_qty ? fmtN(i.case_qty) : ""}</td><td class="n">${i.case_qty ? fmtN(i.qty / i.case_qty, i.qty % i.case_qty ? 1 : 0) : ""}</td>
          <td class="n">${fmtC(i.price)}</td><td class="n">${i.case_qty ? fmtC(i.case_qty * i.price) : ""}</td><td class="n"><b>${fmtC(lineTot(i))}</b></td></tr>`).join("")}</tbody></table>
        <table class="tot"><tr><td>Items</td><td class="n">${fmtC(po.items_cost)}</td></tr>${po.shipping_cost ? `<tr><td>Shipping</td><td class="n">${fmtC(po.shipping_cost)}</td></tr>` : ""}${po.other_cost ? `<tr><td>Other</td><td class="n">${fmtC(po.other_cost)}</td></tr>` : ""}${po.discount ? `<tr><td>Discount</td><td class="n">−${fmtC(po.discount)}</td></tr>` : ""}
          <tr class="g"><td>Total</td><td class="n">${fmtC(po.subtotal)}</td></tr></table>
        ${po.notes ? `<div class="notes"><b>Notes:</b> ${esc(po.notes)}</div>` : ""}
        <script>const im=document.querySelector("img");const go=()=>setTimeout(()=>window.print(),200);!im||im.complete?go():(im.onload=go,im.onerror=go);<\/script></body></html>`);
      w.document.close();
    };
    $("#csv").onclick = () => downloadCsv(`PO-${po.id}.csv`, ["PurchaseOrderId", "ProductName", "VendorItemName", "Qty", "CaseQty", "Price", "CostPerCase", "Discount", "AdditionalCost", "Total", "Received"],
      po.items.map((i) => [po.id, i.product || "", i.vendor_item_name || i.name || "", i.qty, i.case_qty ?? "", i.price, i.case_qty ? round2c(i.case_qty * i.price) : "", i.discount || 0, i.extra_cost || 0, round2c(i.qty * i.price - (i.discount || 0) + (i.extra_cost || 0)), i.received]));
    if ($("#att-z")) dropzone($("#att-z"), "application/pdf,image/*", async (file) => {
      if (!file) return;
      const fd = new FormData(); fd.append("file", file); fd.append("kind", $("#att-k").value);
      $("#att-z").innerHTML = `<span class="spinner"></span> Uploading…`;
      try { po = { ...po, ...(await api("POST", `/purch/pos/${id}/attach`, fd)) }; toast("Uploaded"); } catch (e) { toast(e.message, true); }
      draw();
    });
    $$("[data-det]").forEach((b) => b.onclick = async () => {
      const a = po.attachments[Number(b.dataset.det)];
      if (!await confirmBox("Remove file?", `<p>${esc(a.name)} will be deleted from this PO.</p>`, "Remove")) return;
      try { po = { ...po, ...(await api("POST", `/purch/pos/${id}/detach`, { index: Number(b.dataset.det) })) }; toast("Removed"); draw(); } catch (e) { toast(e.message, true); }
    });
  };
  draw();
}

// ---------------- shipment deduction (used by shipment pages) ----------------
async function deductDialog(target, done) {
  let pv;
  try { pv = await api("POST", "/ship/deduct/preview", target); } catch (e) { return toast(e.message, true); }
  if (pv.record) {
    const r = pv.record;
    if (!await confirmBox("Already deducted", `<p>Deducted ${dt(r.at)} by ${esc(r.user)}: <b>${fmtN(r.units)}</b> units, <b>${fmtC(r.value)}</b>.</p><p>Undo puts the units back into the warehouse.</p>`, "Undo deduction")) return;
    try { await api("POST", "/ship/deduct/undo", target); toast("Deduction undone"); done && done(); } catch (e) { toast(e.message, true); }
    return;
  }
  const draw = (m) => {
    m.el.innerHTML = `<h2>Deduct from inventory</h2>
      <label class="f">Warehouse<select id="dw">${pv.warehouses.map((w) => `<option value="${w.id}" ${w.id === pv.warehouseId ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
      ${pv.unmapped.length ? `<div class="banner bad" style="margin-top:10px"><div class="txt"><b>Not mapped to products:</b> ${pv.unmapped.map(esc).join(", ")}<br>Map them on Inventory → SKUs first.</div></div>` : ""}
      ${pv.negative.length ? `<div class="banner warn" style="margin-top:10px"><div class="txt"><b>${pv.negative.length} product${pv.negative.length === 1 ? "" : "s"} would go below zero</b> in this warehouse.</div></div>` : ""}
      <div class="tbl-wrap" style="max-height:340px;margin-top:10px"><table class="t"><thead><tr><th>Product</th><th class="n">Deduct</th><th class="n">In warehouse</th><th class="n">After</th><th class="n">Value</th></tr></thead><tbody>
      ${pv.lines.map((l) => `<tr><td>${esc(l.product)}</td><td class="n"><b>${fmtN(l.qty)}</b></td><td class="n">${fmtN(l.have)}</td><td class="n ${l.after < 0 ? "bad" : ""}">${fmtN(l.after)}</td><td class="n">${fmtC(l.value)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td>Total</td><td class="n">${fmtN(pv.lines.reduce((a, l) => a + l.qty, 0))}</td><td></td><td></td><td class="n">${fmtC(pv.lines.reduce((a, l) => a + l.value, 0))}</td></tr></tfoot></table></div>
      ${pv.negative.length ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="dneg"> Deduct anyway (allow negative stock)</label>` : ""}
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="dok" ${pv.unmapped.length ? "disabled" : ""}>Deduct</button></div>`;
    $("#dw", m.el).onchange = async () => { pv = await api("POST", "/ship/deduct/preview", { ...target, warehouseId: Number($("#dw", m.el).value) }); draw(m); };
    $$("[data-close]", m.el).forEach((b) => b.onclick = () => m.close());
    $("#dok", m.el).onclick = async () => {
      try { await api("POST", "/ship/deduct", { ...target, warehouseId: Number($("#dw", m.el).value), allowNegative: !!$("#dneg", m.el)?.checked }); m.close(); toast("Deducted from inventory"); done && done(); }
      catch (e) { toast(e.message, true); }
    };
  };
  const m = modal("", true);
  draw(m);
}


/** Fills a "Deduct from" summary slot with the deduction state and a Deduct / Undo button. */
async function deductSlot(slot, target, refresh) {
  if (!slot) return;
  try {
    const pv = await api("POST", "/ship/deduct/preview", target);
    const r = pv.record;
    const wh = (id) => pv.warehouses.find((w) => w.id === id)?.name || "";
    const t = pv.transit;
    const tr = !t ? "" : t.clearedAt ? `<div class="small faint">In transit cleared ${dt(t.clearedAt)} · ${esc(t.clearedBy || "")}${canShip() ? ` · <a href="javascript:void 0" id="tr-undo">restore</a>` : ""}</div>`
      : t.units > 0 ? `<div class="small"><span class="info">${fmtN(t.units)} units in transit to FBA</span>${canShip() ? ` · <a href="javascript:void 0" id="tr-clr" title="Stop counting what's left as in transit (over / under received)">clear</a>` : ""}</div>`
      : `<div class="small good">All received at Amazon</div>`;
    slot.innerHTML = r ? `<span class="badge good">Deducted</span> ${esc(wh(r.warehouse_id))}<div class="small faint">${fmtN(r.units)} units · ${fmtC(r.value)} · ${dt(r.at)} · ${esc(r.user)}</div>${tr}${canShip() ? `<button class="sm" id="ded-btn" style="margin-top:4px">Undo</button>` : ""}`
      : `<span class="faint">${esc(wh(pv.warehouseId))} — not deducted yet</span>${pv.unmapped.length ? `<div class="small warn">${pv.unmapped.length} SKU${pv.unmapped.length === 1 ? "" : "s"} not mapped</div>` : ""}${canShip() ? `<div><button class="sm primary" id="ded-btn" style="margin-top:4px">Deduct from inventory</button></div>` : ""}`;
    const b = $("#ded-btn", slot); if (b) b.onclick = () => deductDialog(target, refresh);
    const clr = async (undo) => {
      if (!undo && !(await confirmBox("Clear in transit?", `Stop counting the ${fmtN(t.units)} units still in transit on this shipment (for example when Amazon received more of one item and less of another). You can restore it later.`, "Clear"))) return;
      try { await api("POST", "/ship/deduct/clear", { ...target, undo }); toast(undo ? "Restored" : "Cleared"); deductSlot(slot, target, refresh); } catch (e) { toast(e.message, true); }
    };
    if ($("#tr-clr", slot)) $("#tr-clr", slot).onclick = () => clr(false);
    if ($("#tr-undo", slot)) $("#tr-undo", slot).onclick = () => clr(true);
  } catch (e) { slot.innerHTML = `<span class="faint small">${esc(e.message)}</span>`; }
}

// ---------------- CSV templates & upload with Add / Update ----------------
const CSV_TEMPLATES = {
  products: ["Product ID", "Title", "Upc", "AveragePrice", "ImageUrl"],
  vendors: ["VendorName", "Email", "Phone", "Address1", "City", "State", "Postal", "Country", "LeadDays", "PurchaseDays", "OrderMinimumAmount", "Terms"],
  vendor_items: ["ProductName", "VendorName", "VendorItemName", "Model", "Price", "CaseQty", "MinimumOrderQty", "CaseRoundingSetting", "IsPrimary"],
  mappings: ["Sku", "Qty", "Product", "Account"],
  purchase_orders: ["PurchaseOrderId", "Vendor", "Status", "WharehouseName", "InvoiceNumber", "InvoiceDate", "DateCreated", "ExpectedOn", "OtherCost", "SubTotal", "Notes"],
  po_items: ["PurchaseOrderId", "ProductName", "VendorItemName", "Qty", "CaseQty", "Price", "Discount", "AdditionalCost", "Received"],
};
const downloadTemplate = (kind) => downloadCsv(`${kind}-template.csv`, CSV_TEMPLATES[kind], []);

/** Asks Add or Update, then a file; uploads it to /api/inv/import/<kind>. */
function uploadCsv(kind, label, done) {
  const m = modal(`<h2>Upload ${esc(label)}</h2>
    <div class="stack">
      <label class="opt-card"><input type="radio" name="um" value="add" checked><div><b>Add</b><div class="small muted">Only new rows are added. Anything already in the system is left exactly as it is.</div></div></label>
      <label class="opt-card"><input type="radio" name="um" value="update"><div><b>Update</b><div class="small muted">New rows are added and existing rows are overwritten with the file's values${kind === "mappings" ? " (each SKU in the file gets exactly the products listed in the file)" : kind === "po_items" ? " (each PO in the file gets exactly the lines in the file)" : ""}.</div></div></label>
    </div>
    ${CSV_TEMPLATES[kind] ? `<p class="small muted">Columns: ${CSV_TEMPLATES[kind].map(esc).join(", ")} · <a href="javascript:void 0" id="um-t">Download template</a></p>` : ""}
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="um-f">Choose file…</button></div>`);
  if ($("#um-t", m.el)) $("#um-t", m.el).onclick = () => downloadTemplate(kind);
  $("#um-f", m.el).onclick = () => {
    const mode = $("input[name=um]:checked", m.el).value;
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".csv,.txt,text/csv";
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      m.close();
      toast(`Uploading ${f.name}…`);
      try {
        const r = await api("POST", `/inv/import/${kind}`, { csv: await f.text(), mode });
        const msg = `${label} (${mode}): ${fmtN(r.added)} added · ${fmtN(r.updated)} updated · ${fmtN(r.skipped)} ${mode === "add" ? "already there / skipped" : "unchanged / skipped"}`;
        if (r.errors.length) modal(`<h2>${esc(label)} uploaded</h2><p>${esc(msg)}</p><div class="banner warn"><div class="txt">${r.errors.map(esc).join("<br>")}</div></div><div class="foot"><button data-close>OK</button></div>`);
        else toast(msg);
        done && done(r, mode);
      } catch (e) { toast(e.message, true); }
    };
    inp.click();
  };
}

PAGES["inv-import"] = async (el) => {
  const steps = [["products", "Products", "9Yard: Products.csv"], ["vendors", "Vendors", "9Yard: Vendors.csv"], ["vendor_items", "Vendor items", "9Yard: Vendor_Items.csv"],
    ["mappings", "SKU mappings", "9Yard: Mappings.csv (Walmart rows are skipped for now)"], ["purchase_orders", "Purchase orders", "9Yard: purchase-order-list-download.csv"],
    ["po_items", "Purchase order items (PO detail list)", "9Yard: po-detail-list.csv — the lines of every PO; drives FIFO cost of goods"]];
  const isAdmin = state.me.role === "admin";
  el.innerHTML = header("Uploads", "Bulk upload any list — choose Add (new rows only) or Update (overwrite existing rows) each time") + `
    <div class="card"><p class="small muted" style="margin-top:0">When loading everything for the first time, go top to bottom — each list needs the ones above it (vendor items need products and vendors, and so on). Stock quantities in files are ignored: stock comes from receiving and adjustments.</p>
    ${steps.map(([k, l, f], i) => `<div class="row between" style="padding:10px 0;border-bottom:1px solid var(--line-2)"><div><b>${i + 1}. ${l}</b><div class="small faint">${esc(f)}</div></div>
      <div class="row"><span class="small" id="r-${k}"></span><button class="sm" data-t="${k}">Template</button>${canEdit() ? `<button data-k="${k}" data-l="${esc(l)}">Upload</button>` : ""}</div></div>`).join("")}</div>
    <div class="card"><div class="row between"><div><b>Stock on hand</b><div class="small faint">Download a count sheet, fill in what's on the shelf, upload — sets (or adds to) warehouse stock with its value</div></div>
      <div class="row">${canShip() ? `<button class="primary" id="stk">Upload stock</button>` : ""}</div></div></div>
    <div class="card"><div class="card-h"><h2>Company logo</h2></div>
      <div class="row" style="gap:18px"><img src="/api/purch/logo?t=${Date.now()}" alt="Logo" style="height:90px;width:auto;background:#fff;border:1px solid var(--line);border-radius:8px;padding:6px">
      <div><p class="small muted" style="margin:0 0 8px">Printed on purchase orders. PNG, JPG or SVG up to 2 MB.</p>${isAdmin ? `<button id="lg">Upload logo</button> <button class="sm" id="lgr">Use default</button>` : `<span class="small faint">Only an admin can change it.</span>`}</div></div></div>`;
  $$("[data-t]").forEach((b) => b.onclick = () => downloadTemplate(b.dataset.t));
  if ($("#stk")) $("#stk").onclick = () => stockUploadDialog();
  $$("[data-k]").forEach((b) => b.onclick = () => uploadCsv(b.dataset.k, b.dataset.l, (r, mode) => { $(`#r-${b.dataset.k}`).innerHTML = `<span class="good">✓ ${mode}: ${fmtN(r.added)} added · ${fmtN(r.updated)} updated</span> <span class="faint">${fmtN(r.skipped)} skipped</span>`; }));
  if ($("#lg")) $("#lg").onclick = () => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
    inp.onchange = async () => { const fd = new FormData(); fd.append("file", inp.files[0]); try { await api("POST", "/purch/logo", fd); toast("Logo updated"); route(); } catch (e) { toast(e.message, true); } };
    inp.click();
  };
  if ($("#lgr")) $("#lgr").onclick = async () => { await api("POST", "/purch/logo", new FormData()); toast("Back to the default logo"); route(); };
};

// ---------------- purchase orders from a SKU list ----------------
let poSkuData = null;
function uploadPoBySku() {
  const m = modal(`<h2>PO by SKU</h2>
    <label class="f">One product per line — SKU or ASIN, then the quantity (units of that SKU)
      <textarea id="ps-t" rows="12" style="width:100%;font-family:ui-monospace,Menlo,Consolas,monospace" placeholder="MrM 4lb K Bag Pk 100 A  270&#10;B07D91971R  1500&#10;Dart 6JL case of 1000, 44"></textarea></label>
    <p class="small muted">Space, tab or comma before the quantity all work. Each SKU becomes its products through the mapping (a 50-pack × 10 = 500 singles, a kit = all its parts). A product name also works (single units). Next you pick the vendor for each item and send it to a new or existing draft PO.</p>
    <div id="ps-res"></div>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="ps-go">Next →</button></div>`, true);
  setTimeout(() => $("#ps-t", m.el).focus(), 50);
  $("#ps-go", m.el).onclick = async () => {
    const text = $("#ps-t", m.el).value;
    if (!text.trim()) return toast("Paste some lines first.", true);
    try {
      const r = await api("POST", "/purch/by-sku/preview", { text });
      poSkuData = { ...r, file: "Pasted list", unmapped: [...(r.unmapped || []), ...(r.badLines || []).map((b) => ({ sku: b.line, qty: "", known: false, reason: b.reason }))] };
      try { sessionStorage.setItem("mm-posku", JSON.stringify(poSkuData)); } catch {}
      m.close(); if (location.hash === "#/purch-by-sku") route(); else location.hash = "#/purch-by-sku";
    } catch (e) { $("#ps-res", m.el).innerHTML = `<div class="banner warn"><div class="txt">${esc(e.message)}</div></div>`; }
  };
}

PAGES["purch-by-sku"] = async (el) => {
  if (!poSkuData) { try { poSkuData = JSON.parse(sessionStorage.getItem("mm-posku") || "null"); } catch {} }
  if (!poSkuData) {
    el.innerHTML = header("Upload PO by SKU", "Turn a list of SKUs and quantities into purchase orders", `<a class="btn" href="#/purch-forecast">← Forecasting</a>`) +
      `<div class="card empty-state"><p>No file loaded yet.</p>${canEdit() ? `<button class="primary" id="up">Upload a SKU list</button>` : ""}</div>`;
    if ($("#up")) $("#up").onclick = uploadPoBySku;
    return;
  }
  const D = poSkuData;
  // per-line working state
  const L = D.lines.map((l) => {
    const opt = l.options.find((o) => o.id === l.vendorItemId) || null;
    return { ...l, include: true, round: opt && opt.case_qty > 1 && /up|yes/i.test(opt.rounding || "") ? "up" : "none", baseQty: l.qty, price: opt ? opt.price : null, target: "new" };
  });
  const optOf = (l) => l.options.find((o) => o.id === l.vendorItemId) || null;
  const qtyOf = (l) => { const o = optOf(l); let q = l.baseQty; if (l.round === "up" && o?.case_qty > 1) q = Math.ceil(q / o.case_qty) * o.case_qty; if (o?.moq && q > 0 && q < o.moq) q = o.moq; return q; };
  const draftsFor = (vendorId) => D.drafts.filter((d) => d.vendor_id === vendorId);
  const vendors = () => [...new Map(L.flatMap((l) => l.options.map((o) => [o.vendor_id, o.vendor]))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const draw = () => {
    const act = L.filter((l) => l.include);
    const groups = new Map();
    for (const l of act) {
      const o = optOf(l); if (!o) continue;
      const key = l.target === "new" ? `new-${o.vendor_id}` : `po-${l.target}`;
      if (!groups.has(key)) groups.set(key, { vendor: o.vendor, target: l.target, lines: 0, units: 0, cost: 0 });
      const g = groups.get(key); g.lines++; g.units += qtyOf(l); g.cost += qtyOf(l) * (Number(l.price) || 0);
    }
    const total = [...groups.values()].reduce((a, g) => a + g.cost, 0), noVendor = act.filter((l) => !optOf(l)).length;
    el.innerHTML = header("Upload PO by SKU", `${esc(D.file || "")} · ${fmtN(D.skuCount)} SKU rows → ${fmtN(L.length)} products`,
      `<a class="btn" href="#/purch-forecast">← Forecasting</a><button id="again">Paste another list</button><button id="exp">Export</button>`) + `
      <div class="grid g4" style="margin-bottom:16px">${kpi("Products", fmtN(act.length), `${fmtN(L.length - act.length)} removed`)}${kpi("Units", fmtN(act.reduce((a, l) => a + qtyOf(l), 0)), "after case rounding")}
        ${kpi("Estimated cost", fmtC(total), `${groups.size} purchase order${groups.size === 1 ? "" : "s"}`)}${kpi("Need a vendor", fmtN(noVendor), noVendor ? "pick one before creating" : "all set")}</div>
      ${D.unmapped.length ? `<div class="banner warn"><div class="txt"><b>${D.unmapped.length} SKU${D.unmapped.length === 1 ? " isn't" : "s aren't"} mapped to products</b> and ${D.unmapped.length === 1 ? "was" : "were"} left out: ${D.unmapped.map((u) => u.reason ? `<span class="mono">${esc(u.sku)}</span> <span class="faint">(${esc(u.reason)})</span>` : `<span class="mono">${esc(u.sku)}</span> × ${fmtN(u.qty)}${u.known ? "" : ' <span class="faint">(not an Amazon SKU)</span>'}`).join(", ")}. <a href="#/inv-skus">Map them on SKUs &amp; mappings</a> (or fix the line) and paste again.</div></div>` : ""}
      <div class="card"><div class="row between"><div class="row"><span class="small muted">Default vendor for every item it sells:</span>
        <select id="dv"><option value="">— choose —</option>${vendors().map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join("")}</select>
        <span class="small muted" style="margin-left:12px">Case rounding for all:</span><select id="dr"><option value="">—</option><option value="up">Round up to full cases</option><option value="none">Exact quantities</option></select></div>
        <span class="small faint">★ primary vendor · ↺ last bought from</span></div></div>
      <div class="card flush"><div class="tbl-wrap tall"><table class="t posku"><thead><tr><th></th><th>Product</th><th class="n">Need</th><th>Vendor item</th><th class="n">Case qty</th><th>Rounding</th><th class="n">Order qty</th><th class="n">Cases</th><th class="n">Unit price</th><th class="n">Cost / case</th><th class="n">Line total</th><th>Last purchased</th><th>Add to</th></tr></thead><tbody>
      ${L.map((l, i) => {
        const o = optOf(l), q = qtyOf(l);
        const drafts = o ? draftsFor(o.vendor_id) : [];
        const lastPrice = l.last ? l.last.price : null;
        const cheaper = o && lastPrice != null && Number(l.price) > lastPrice + 1e-6;
        return `<tr class="${l.include ? "" : "off"}">
          <td><button class="sm ${l.include ? "danger" : ""}" data-inc="${i}" title="${l.include ? "Remove from this order" : "Put back"}">${l.include ? "×" : "↩"}</button></td>
          <td>${prodCell({ sku: l.name, title: l.title, image: l.image })}<div class="small faint" title="${esc(l.from.map((f) => `${f.sku}: ${f.skuQty} × ${f.per}`).join("\n"))}">from ${l.from.map((f) => `${esc(f.sku)}${f.per !== 1 ? ` (×${fmtN(f.per)})` : ""}`).slice(0, 2).join(", ")}${l.from.length > 2 ? ` +${l.from.length - 2}` : ""}</div>
            <div class="small faint">Warehouse ${fmtN(l.onHand)} · available ${fmtN(l.available)} · inbound ${fmtN(l.inbound)} · FBA ${fmtN(l.fba)}</div></td>
          <td class="n"><b>${fmtN(l.baseQty)}</b></td>
          <td>${l.options.length ? `<select data-vi="${i}" style="max-width:260px">${l.options.map((x) => `<option value="${x.id}" ${x.id === l.vendorItemId ? "selected" : ""}>${x.is_primary ? "★ " : ""}${l.last?.vendor_item_id === x.id ? "↺ " : ""}${esc(x.vendor)} — ${fmtC(x.price)}${x.case_qty > 1 ? ` · case ${fmtN(x.case_qty)}` : ""}${x.out_of_stock ? " · OUT OF STOCK" : ""}</option>`).join("")}</select>
            ${o?.vendor_item_name && o.vendor_item_name !== l.name ? `<div class="small faint">${esc(o.vendor_item_name)}</div>` : ""}` : `<span class="badge warn">No vendor item</span> <a class="small" href="#/inv-products?id=${l.productId}">add one</a>`}</td>
          <td class="n">${o?.case_qty ? fmtN(o.case_qty) : "—"}</td>
          <td><select data-rd="${i}" ${o?.case_qty > 1 ? "" : "disabled"}><option value="up" ${l.round === "up" ? "selected" : ""}>Up to case</option><option value="none" ${l.round !== "up" ? "selected" : ""}>Exact</option></select></td>
          <td class="n"><input class="w-num" type="number" min="0" data-q="${i}" value="${q}"></td>
          <td class="n">${o?.case_qty > 1 ? fmtN(q / o.case_qty, q % o.case_qty ? 1 : 0) : "—"}</td>
          <td class="n"><input class="w-num" type="number" step="0.0001" min="0" data-p="${i}" value="${l.price ?? ""}" ${o ? "" : "disabled"}>${cheaper ? `<div class="small warn" title="Higher than the last purchase price">▲ vs last</div>` : ""}</td>
          <td class="n">${o?.case_qty > 1 ? fmtC(o.case_qty * (Number(l.price) || 0)) : "—"}</td>
          <td class="n"><b>${fmtC(q * (Number(l.price) || 0))}</b></td>
          <td class="small">${l.last ? `<b>${esc(l.last.vendor || "")}</b> · ${fmtC(l.last.price)}<div class="faint">${l.last.at ? new Date(l.last.at).toLocaleDateString("en-US") : ""} · <a href="#/purch-pos?id=${l.last.po}">PO ${l.last.po}</a> · ${fmtN(l.last.qty)} units</div>` : `<span class="faint">Never bought here</span>`}</td>
          <td>${o ? `<select data-tg="${i}"><option value="new">New draft</option>${drafts.map((d) => `<option value="${d.id}" ${String(l.target) === String(d.id) ? "selected" : ""}>Draft PO ${d.id} · ${fmtN(d.lines)} lines · ${fmtC(d.subtotal)}</option>`).join("")}</select>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div></div>
      <div class="card"><div class="card-h"><h2>What will be created</h2></div>
        ${groups.size ? `<table class="t"><thead><tr><th>Vendor</th><th>Goes to</th><th class="n">Lines</th><th class="n">Units</th><th class="n">Cost</th></tr></thead><tbody>
          ${[...groups.values()].map((g) => `<tr><td><b>${esc(g.vendor)}</b></td><td>${g.target === "new" ? '<span class="badge info">New draft PO</span>' : `<span class="badge">Add to draft PO ${g.target}</span>`}</td><td class="n">${g.lines}</td><td class="n">${fmtN(g.units)}</td><td class="n"><b>${fmtC(g.cost)}</b></td></tr>`).join("")}
          </tbody><tfoot><tr><td colspan="4">Total</td><td class="n">${fmtC(total)}</td></tr></tfoot></table>` : `<p class="small faint">Nothing selected.</p>`}
        <div class="row" style="justify-content:flex-end;margin-top:12px">${canEdit() ? `<button class="primary" id="go" ${groups.size && !noVendor ? "" : "disabled"}>Create purchase orders</button>` : ""}</div></div>`;
    $$("[data-inc]").forEach((b) => b.onclick = () => { const l = L[b.dataset.inc]; l.include = !l.include; draw(); });
    $$("[data-vi]").forEach((s) => s.onchange = () => { const l = L[s.dataset.vi]; l.vendorItemId = Number(s.value); const o = optOf(l); l.price = o.price; l.target = "new"; l.round = o.case_qty > 1 && /up|yes/i.test(o.rounding || "") ? "up" : l.round; draw(); });
    $$("[data-rd]").forEach((s) => s.onchange = () => { L[s.dataset.rd].round = s.value; draw(); });
    $$("[data-q]").forEach((s) => s.onchange = () => { const l = L[s.dataset.q]; l.baseQty = Math.max(0, Number(s.value) || 0); l.round = "none"; draw(); });
    $$("[data-p]").forEach((s) => s.onchange = () => { L[s.dataset.p].price = s.value === "" ? null : Number(s.value); draw(); });
    $$("[data-tg]").forEach((s) => s.onchange = () => { L[s.dataset.tg].target = s.value === "new" ? "new" : Number(s.value); draw(); });
    $("#dv").onchange = () => { const v = Number($("#dv").value); if (!v) return; let n = 0; for (const l of L) { const o = l.options.find((x) => x.vendor_id === v); if (o) { l.vendorItemId = o.id; l.price = o.price; l.target = "new"; n++; } } toast(`Vendor set on ${n} item${n === 1 ? "" : "s"}`); draw(); };
    $("#dr").onchange = () => { const v = $("#dr").value; if (!v) return; L.forEach((l) => l.round = v); draw(); };
    $("#again").onclick = uploadPoBySku;
    $("#exp").onclick = () => downloadCsv(`po-by-sku-${todayLA()}.csv`, ["Product", "Need", "Vendor", "Vendor item", "Case qty", "Order qty", "Unit price", "Cost per case", "Line total", "Last vendor", "Last price", "Last PO", "Add to"],
      L.filter((l) => l.include).map((l) => { const o = optOf(l), q = qtyOf(l); return [l.name, l.baseQty, o?.vendor || "", o?.vendor_item_name || "", o?.case_qty ?? "", q, l.price ?? "", o?.case_qty > 1 ? round2c(o.case_qty * (l.price || 0)) : "", round2c(q * (l.price || 0)), l.last?.vendor || "", l.last?.price ?? "", l.last?.po ?? "", l.target === "new" ? "New draft" : `PO ${l.target}`]; }));
    if ($("#go")) $("#go").onclick = async () => {
      const lines = L.filter((l) => l.include && optOf(l) && qtyOf(l) > 0).map((l) => ({ productId: l.productId, vendorItemId: l.vendorItemId, qty: qtyOf(l), price: l.price, target: l.target }));
      try {
        const r = await api("POST", "/purch/by-sku/create", { lines });
        poSkuData = null; try { sessionStorage.removeItem("mm-posku"); } catch {}
        const all = [...r.created, ...r.updated];
        toast(`${r.created.length ? `Created ${r.created.length} draft PO${r.created.length === 1 ? "" : "s"}` : ""}${r.created.length && r.updated.length ? " · " : ""}${r.updated.length ? `added to ${r.updated.length} draft${r.updated.length === 1 ? "" : "s"}` : ""}`);
        location.hash = all.length === 1 ? `#/purch-pos?id=${all[0]}` : "#/purch-pos?tab=Draft";
      } catch (e) { toast(e.message, true); }
    };
  };
  draw();
};

// ---------------- invoice upload from the PO list ----------------
async function uploadInvoiceDialog(pos, presetId, done) {
  const open = pos.filter((p) => p.status !== "Deleted").sort((a, b) => b.id - a.id);
  const m = modal(`<h2>Upload invoice</h2><div class="form-grid">
    <label class="f" style="grid-column:1/-1">Purchase order<select id="iv-po">${open.map((p) => `<option value="${p.id}" ${p.id === presetId ? "selected" : ""}>PO ${p.id} · ${esc(p.vendor_name || "")} · ${esc(p.status)} · ${fmtC(p.subtotal)}</option>`).join("")}</select></label>
    <label class="f">Invoice # (optional)<input id="iv-n"></label><label class="f">Invoice date (optional)<input id="iv-d" type="date"></label>
    <label class="f">File type<select id="iv-k"><option value="invoice">Invoice</option><option value="other">Other document</option></select></label></div>
    <div class="dropzone" id="iv-z"><b>Drop a PDF or photo here</b><div class="small muted">or click to choose · PDF, JPG, PNG up to 15 MB</div></div>
    <div class="foot"><button data-close>Cancel</button></div>`);
  const send = async (file) => {
    if (!file) return;
    const fd = new FormData(); fd.append("file", file); fd.append("kind", $("#iv-k", m.el).value); fd.append("invoiceNumber", $("#iv-n", m.el).value); fd.append("invoiceDate", $("#iv-d", m.el).value);
    const id = Number($("#iv-po", m.el).value);
    $("#iv-z", m.el).innerHTML = `<span class="spinner"></span> Uploading ${esc(file.name)}…`;
    try { const r = await api("POST", `/purch/pos/${id}/attach`, fd); m.close(); toast(`Attached to PO ${id}`); done && done(r, id); }
    catch (e) { toast(e.message, true); $("#iv-z", m.el).innerHTML = `<b>Drop a PDF or photo here</b><div class="small muted">or click to choose</div>`; }
  };
  dropzone($("#iv-z", m.el), "application/pdf,image/*", send);
}
function dropzone(z, accept, onFile) {
  z.onclick = () => { const inp = document.createElement("input"); inp.type = "file"; inp.accept = accept; inp.onchange = () => onFile(inp.files[0]); inp.click(); };
  z.ondragover = (e) => { e.preventDefault(); z.classList.add("over"); };
  z.ondragleave = () => z.classList.remove("over");
  z.ondrop = (e) => { e.preventDefault(); z.classList.remove("over"); onFile(e.dataTransfer.files[0]); };
}

// ======================================================================
// SEND-TO-FBA LISTS
// ======================================================================
const SEND_COLORS = {
  "Pending": ["#2a5bb5", "#fff"], "Boxing": ["#f8c9a8", "#5a2d0c"], "Labels printed": ["#c6dbe6", "#17394d"], "In Progress": ["#ddd0f2", "#3b2466"],
  "Pallet": ["#11613a", "#fff"], "Need to order": ["#f6c6c6", "#7a1414"], "Ordered": ["#c8ebd1", "#14532d"], "Backordered": ["#7b3f12", "#fff"],
  "Out Of Stock": ["#9b1c1c", "#fff"], "Issue": ["#e02424", "#fff"], "Other": ["#e5e7eb", "#374151"],
};
const STYLE_COLORS = { "Packing": ["#fbf1c4", "#5c4a05"], "Label Only": ["#d3ecd9", "#14532d"] };
const sPill = (s) => { const [bg, fg] = SEND_COLORS[s] || ["#e5e7eb", "#374151"]; return `<span class="spill" style="background:${bg};color:${fg}">${esc(s)}</span>`; };
const fmtP = (v) => v === null || v === undefined ? "—" : (Math.round(v * 10) / 10).toFixed(1);

/** "Add to send list" from FBA inventory status: new list or an open one. */
async function addToSendList(items, done) {
  const d = await GET("/send/lists");
  const open = d.lists.filter((l) => l.status === "open");
  const today = new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
  const m = modal(`<h2>Add ${items.length} product${items.length === 1 ? "" : "s"} to a send list</h2>
    <div class="stack">
      <label class="opt-card"><input type="radio" name="sl" value="new" checked><div><b>New send list</b><div class="row" style="margin-top:6px"><input id="sl-n" value="${esc(today)}" style="width:200px"></div></div></label>
      ${open.map((l) => `<label class="opt-card"><input type="radio" name="sl" value="${l.id}"><div><b>${esc(l.name)}</b><div class="small muted">${fmtN(l.lines)} lines · ${fmtN(l.units)} units · started ${new Date(l.created_at).toLocaleDateString("en-US")} by ${esc(l.created_by || "")}</div></div></label>`).join("")}
    </div>
    <p class="small muted">${fmtN(items.reduce((a, i) => a + i.qty, 0))} units. A SKU already on the chosen list gets its quantity added.</p>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="sl-ok">Add to list</button></div>`);
  $("#sl-ok", m.el).onclick = async () => {
    const v = $("input[name=sl]:checked", m.el).value;
    try {
      const r = await api("POST", "/send/lists", v === "new" ? { name: $("#sl-n", m.el).value, items } : { listId: Number(v), items });
      m.close(); toast(`${r.added} added${r.merged ? `, ${r.merged} merged` : ""}`); done && done(r); location.hash = `#/send?id=${r.id}`;
    } catch (e) { toast(e.message, true); }
  };
}

PAGES.send = async (el, params) => {
  if (params.get("id")) return sendListPage(el, Number(params.get("id")));
  const d = await GET("/send/lists");
  let tab = "open";
  const draw = () => {
    const rows = d.lists.filter((l) => tab === "all" || l.status === tab);
    el.innerHTML = header("Send lists", "Products to send to FBA — build the list, the warehouse packs it, then it becomes a shipment",
      `<a class="btn" href="#/send-pack">Pack settings</a><a class="btn" href="#/inventory?f=low">From inventory status</a>${canShip() ? `<button class="primary" id="new">New list</button>` : ""}`) + `
      <div class="card" style="padding:0 16px"><div class="tabs" style="margin:0">${[["open", "Open"], ["done", "Done"], ["all", "All"]].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${l} <span class="faint">${k === "all" ? d.lists.length : d.lists.filter((x) => x.status === k).length}</span></button>`).join("")}</div></div>
      <div class="send-cards">${rows.map((l) => {
        const tot = Object.values(l.byStatus).reduce((a, b) => a + b, 0) || 1;
        return `<a class="card send-card" href="#/send?id=${l.id}"><div class="row between"><b style="font-size:16px">${esc(l.name)}</b>${l.status === "done" ? '<span class="badge good">Done</span>' : '<span class="badge info">Open</span>'}</div>
          <div class="small muted">${fmtN(l.lines)} lines · ${fmtN(l.units)} units · ${new Date(l.created_at).toLocaleDateString("en-US")} · ${esc(l.created_by || "")}</div>
          <div class="sbar">${d.statuses.filter((s) => l.byStatus[s]).map((s) => `<span title="${esc(s)}: ${l.byStatus[s]}" style="flex:${l.byStatus[s] / tot};background:${SEND_COLORS[s][0]}"></span>`).join("")}</div>
          <div class="row small" style="flex-wrap:wrap;gap:4px">${d.statuses.filter((s) => l.byStatus[s]).map((s) => `${sPill(s)}<b>${l.byStatus[s]}</b>`).join(" ")}</div></a>`;
      }).join("") || `<div class="card empty-state"><p>No ${tab === "all" ? "" : tab} send lists.</p></div>`}</div>`;
    $$("[data-t]").forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(); });
    if ($("#new")) $("#new").onclick = () => pasteToSendList(null, (r, stay) => { if (!stay) location.hash = `#/send?id=${r.id}`; });
  };
  draw();
};

async function sendListPage(el, id) {
  let d = await GET(`/send/lists/${id}`);
  let filt = "", term = "";
  const sel = new Set();
  const pref = (k, def) => { try { return localStorage.getItem(`mm-send-${k}-${id}`) || localStorage.getItem(`mm-send-${k}`) || def; } catch { return def; } };
  const setPref = (k, v) => { try { localStorage.setItem(`mm-send-${k}-${id}`, v); localStorage.setItem(`mm-send-${k}`, v); } catch {} };
  let density = pref("density", "compact");
  let [sortK, sortDir] = (pref("sort", "|1")).split("|"); sortDir = Number(sortDir) || 1;
  // keep the place on the page (and inside the table) when something is edited
  const keepScroll = (fn) => { const y = window.scrollY, w = $(".send-wrap", el), t = w ? w.scrollTop : 0, l = w ? w.scrollLeft : 0; fn(); window.scrollTo(0, y); const w2 = $(".send-wrap", el); if (w2) { w2.scrollTop = t; w2.scrollLeft = l; } };
  const reload = async () => { d = await GET(`/send/lists/${id}`); keepScroll(draw); };
  const SORT = {
    pallets: (i) => i.pallets ?? -1, asin: (i) => i.asin || "", sku: (i) => i.sku.toLowerCase(), qty: (i) => i.qty, cases: (i) => i.cases ?? -1,
    style: (i) => i.style || "~", status: (i) => { const k = d.statuses.indexOf(i.status); return k < 0 ? 99 : k; }, notes: (i) => (i.fbaIds[0] || "") + (i.note || ""),
    priority: (i) => i.priority ?? 1e9, l30: (i) => i.l30 || 0, products: (i) => i.parts[0]?.name || "~",
  };
  const draw = () => {
    const S = d.summary, items = d.items;
    let rows = filt ? items.filter((i) => i.status === filt) : items;
    if (term) rows = rows.filter((i) => `${i.sku} ${i.asin || ""} ${i.title} ${i.note || ""} ${i.fbaIds.join(" ")}`.toLowerCase().includes(term));
    if (sortK && SORT[sortK]) { const f = SORT[sortK]; rows = rows.slice().sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * sortDir || a.id - b.id; }); }
    const th = (k, label, cls = "", title = "") => `<th class="${cls} sortable" data-sort="${k}"${title ? ` title="${title}"` : ""}>${label}${sortK === k ? (sortDir > 0 ? " ▲" : " ▼") : ""}</th>`;
    const open = d.list.status === "open";
    const palPct = Math.min(100, S.pallets / S.maxPallets * 100);
    el.innerHTML = header(`Send list · ${esc(d.list.name)}`, `${open ? '<span class="badge info">Open</span>' : '<span class="badge good">Done</span>'} · started ${new Date(d.list.created_at).toLocaleDateString("en-US")} by ${esc(d.list.created_by || "")}${d.settings.autoActive ? ' · <span title="Pending / Need to order / Ordered move by themselves from warehouse stock and open POs unless you pick a status by hand">auto statuses on</span>' : ""}`,
      `<a class="btn" href="#/send">← Send lists</a><button id="print">Print details</button>${canShip() ? `<button id="dup">Duplicate</button>${open ? `<button id="close">Mark done</button>` : `<button id="reopen">Reopen</button>`}` : ""}${canEdit() && ["admin", "manager"].includes(state.me.role) ? `<button class="danger" id="del">Delete</button>` : ""}`) + `
      <div class="card send-sum">
        <div><div class="sm-k">Date</div><div class="sm-v">${esc(d.list.name)}</div></div>
        <div><div class="sm-k">Total ASINs</div><div class="sm-v">${fmtN(S.asins)}</div></div>
        <div><div class="sm-k">Total units</div><div class="sm-v">${fmtN(S.units)}</div></div>
        <div><div class="sm-k">Total cases</div><div class="sm-v">${fmtN(S.cases, 1)}</div></div>
        <div><div class="sm-k">No. of FBA IDs</div><div class="sm-v">${fmtN(S.fbaIds)}</div></div>
        <div style="min-width:220px"><div class="sm-k">Pallet estimate</div><div class="sm-v ${S.over ? "bad" : ""}">${fmtP(S.pallets)} <span class="faint small">of ${S.maxPallets} max</span></div>
          <div class="progress" style="height:7px;margin-top:4px"><div style="width:${palPct}%;background:${S.over ? "var(--bad)" : palPct > 85 ? "var(--warn)" : "var(--good)"}"></div></div>
          ${S.noPallet ? `<div class="small warn" style="margin-top:3px">${S.noPallet} line${S.noPallet === 1 ? " has" : "s have"} no units-per-pallet — <a href="#/send-pack">set it</a></div>` : ""}</div>
      </div>
      ${S.over ? `<div class="banner bad"><div class="txt"><b>Over ${S.maxPallets} pallets.</b> This list needs about ${fmtP(S.pallets)} pallets — move some lines to another list (Duplicate) or lower quantities.</div></div>` : ""}
      <div class="card"><div class="row between" style="flex-wrap:wrap;gap:10px">
        <div class="row" style="flex-wrap:wrap;gap:6px"><button class="fchip ${!filt ? "on" : ""}" data-f="">All <b>${items.length}</b></button>${d.statuses.filter((s) => S.byStatus[s]).map((s) => `<button class="fchip ${filt === s ? "on" : ""}" data-f="${esc(s)}">${sPill(s)} <b>${S.byStatus[s]}</b></button>`).join("")}</div>
        <div class="row" style="gap:8px"><label class="row small muted" style="gap:6px">Rows<select id="dens"><option value="compact" ${density === "compact" ? "selected" : ""}>Compact</option><option value="normal" ${density === "normal" ? "selected" : ""}>Normal</option><option value="roomy" ${density === "roomy" ? "selected" : ""}>Roomy</option></select></label>
        ${sortK ? `<button class="sm" id="unsort" title="Back to the list's own order">Clear sort</button>` : ""}
        <input id="q" placeholder="Search SKU, ASIN, description, FBA ID" style="width:260px" value="${esc(term)}"></div></div>
        ${canShip() && open ? `<div class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap"><div id="addpk" style="width:340px"></div><input id="addq" type="number" min="1" class="w-num" placeholder="qty"><button id="addgo">+ Add SKU</button><button class="primary" id="paste">Paste list…</button></div>` : ""}</div>
      <div class="card hidden" id="selbar" style="position:sticky;top:8px;z-index:20;border-color:var(--brand-2)"><div class="row between" style="flex-wrap:wrap;gap:8px">
        <b id="selcount"></b>
        <div class="row" style="gap:8px;flex-wrap:wrap">${canShip() ? `<select id="bulkst"><option value="">Set status…</option>${d.statuses.map((s) => `<option>${esc(s)}</option>`).join("")}<option value="auto">↺ Back to automatic</option></select>
          ${d.openLists.length ? `<select id="mv"><option value="">Copy to list…</option>${d.openLists.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join("")}</select>` : ""}
          <button class="primary" id="mkplan">Create FBA shipment →</button>` : ""}<button id="unitlbl" title="Print FNSKU unit labels for the selected lines">🏷 Unit labels</button><button id="selclear">Clear</button></div></div></div>
      <div class="card flush"><div class="tbl-wrap tall send-wrap"><table class="t send-t d-${density}"><thead><tr>
        <th><input type="checkbox" id="all"></th>${th("pallets", "Pallet", "n")}${th("asin", "ASIN")}${th("sku", "SKU")}${th("qty", "Qty", "n")}${th("cases", "Cases", "n", "Cases needed to pack the goods")}${th("style", "Style")}${th("status", "Status")}${th("notes", "Notes / FBA ID")}${th("priority", "Imp.", "n", "Order of importance")}${th("l30", "30 days", "n", "Units sold, last 30 days")}${th("products", "Products · stock")}<th></th></tr></thead><tbody>
      ${rows.map((i) => {
        const [sbg, sfg] = SEND_COLORS[i.status] || ["#eee", "#333"];
        const [ybg, yfg] = STYLE_COLORS[i.style] || ["transparent", "inherit"];
        return `<tr class="${sel.has(i.id) ? "sel" : ""}">
          <td><input type="checkbox" data-s="${i.id}" ${sel.has(i.id) ? "checked" : ""}></td>
          <td class="n">${i.pallets === null ? `<span class="faint" title="No units-per-pallet for this ASIN">—</span>` : fmtP(i.pallets)}</td>
          <td class="small mono">${i.asin ? `<a href="https://www.amazon.com/dp/${esc(i.asin)}" target="_blank" rel="noopener">${esc(i.asin)}</a>` : ""}</td>
          <td class="small" title="${esc(i.sku)} — ${esc(i.title)}"><b>${esc(i.sku)}</b>${i.fnsku ? `<div class="faint mono">${esc(i.fnsku)}</div>` : ""}</td>
          <td class="n">${canShip() && open && !i.plan_id ? `<input class="w-num" type="number" min="1" data-q="${i.id}" value="${i.qty}">` : `<b>${fmtN(i.qty)}</b>`}</td>
          <td class="n">${i.cases === null ? `<span class="faint" title="No units-per-case for this ASIN">—</span>` : fmtN(i.cases, i.cases % 1 ? 1 : 0)}</td>
          <td>${canShip() && open ? `<select class="ssel" data-y="${i.id}" style="background:${ybg};color:${yfg}"><option value="">—</option>${d.styles.map((s) => `<option ${s === i.style ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>` : i.style ? `<span class="spill" style="background:${ybg};color:${yfg}">${esc(i.style)}</span>` : ""}</td>
          <td>${canShip() && open ? `<select class="ssel" data-st="${i.id}" style="background:${sbg};color:${sfg}">${d.statuses.map((s) => `<option ${s === i.status ? "selected" : ""}>${esc(s)}</option>`).join("")}${i.status_manual ? `<option value="auto">↺ Automatic</option>` : ""}</select>` : sPill(i.status)}
            ${!i.status_manual && d.settings.autoActive ? `<div class="tiny faint">auto</div>` : ""}</td>
          <td class="small">${i.fbaIds.map((f) => `<a class="mono" href="#/shipping?fba=${esc(f)}">${esc(f)}</a>`).join("<br>")}${i.plan && !i.fbaIds.length ? `<a href="#/shipping?id=${i.plan.id}">Shipment draft</a>` : ""}
            ${canShip() ? `<div class="note-edit" data-n="${i.id}" title="Click to edit">${i.note ? esc(i.note) : `<span class="faint">+ note</span>`}</div>` : esc(i.note || "")}</td>
          <td class="n">${i.priority ?? ""}</td>
          <td class="n">${fmtN(i.l30)}${i.daysLeft !== null ? `<div class="tiny ${i.daysLeft < 14 ? "bad" : "faint"}">${fmtN(i.daysLeft)}d left</div>` : ""}</td>
          <td class="small">${i.parts.length ? i.parts.map((p) => `<div title="${esc(p.name)}: needs ${fmtN(p.need)} (${fmtN(p.per)} per unit) · ${fmtN(p.onHand)} in the warehouse"><b>${esc(p.name)}</b> <span class="${p.onHand >= p.need ? "good" : "bad"}">${fmtN(p.need)} / ${fmtN(p.onHand)}</span>${p.onPo ? ' <span class="badge info" title="On an open PO">PO</span>' : ""}</div>`).join("") : `<a class="badge warn" href="#/inv-skus">not mapped</a>`}</td>
          <td>${canShip() && open && !i.plan_id ? `<button class="sm danger" data-del="${i.id}" title="Remove line">×</button>` : ""}</td></tr>`;
      }).join("") || `<tr><td colspan="13" class="empty">No lines${filt ? ` with status ${esc(filt)}` : ""}.</td></tr>`}</tbody></table></div></div>
      <p class="small muted">Products column: units needed / units in the warehouse. Pallet and cases come from <a href="#/send-pack">Pack settings</a> (units per pallet and per case for each ASIN).</p>`;
    // events
    $$("[data-f]").forEach((b) => b.onclick = () => { filt = b.dataset.f; draw(); });
    $$("th[data-sort]").forEach((h) => h.onclick = () => { const k = h.dataset.sort; if (sortK === k) sortDir = -sortDir; else { sortK = k; sortDir = 1; } setPref("sort", `${sortK}|${sortDir}`); keepScroll(draw); });
    if ($("#unsort")) $("#unsort").onclick = () => { sortK = ""; setPref("sort", "|1"); keepScroll(draw); };
    $("#dens").onchange = () => { density = $("#dens").value; setPref("density", density); keepScroll(draw); };
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250);
    const upd = async (iid, patch) => { try { await api("POST", `/send/items/${iid}`, patch); await reload(); } catch (e) { toast(e.message, true); } };
    $$("[data-st]").forEach((s) => s.onchange = () => upd(s.dataset.st, { status: s.value }));
    $$("[data-y]").forEach((s) => s.onchange = () => upd(s.dataset.y, { style: s.value }));
    $$("[data-q]").forEach((s) => s.onchange = () => upd(s.dataset.q, { qty: s.value }));
    $$("[data-n]").forEach((x) => x.onclick = () => {
      const it = items.find((i) => i.id === Number(x.dataset.n));
      const m = modal(`<h2>Note — ${esc(it.sku)}</h2><textarea id="nv" rows="3" style="width:100%">${esc(it.note || "")}</textarea>
        <label class="f" style="margin-top:8px">FBA shipment ID (if shipped outside this system)<input id="nf" value="${esc(it.fba_id || "")}" placeholder="FBA…"></label>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="nok">Save</button></div>`);
      $("#nok", m.el).onclick = () => { m.close(); upd(it.id, { note: $("#nv", m.el).value, fbaId: $("#nf", m.el).value }); };
    });
    $$("[data-del]").forEach((b) => b.onclick = async () => { if (await confirmBox("Remove line?", "<p>The line is removed from this list.</p>", "Remove")) { await api("DELETE", `/send/items/${b.dataset.del}`); reload(); } });
    const updSel = () => { $("#selbar").classList.toggle("hidden", !sel.size); $("#selcount").textContent = `${sel.size} line${sel.size === 1 ? "" : "s"} selected · ${fmtN(items.filter((i) => sel.has(i.id)).reduce((a, i) => a + i.qty, 0))} units`; };
    $$("[data-s]").forEach((c) => c.onchange = () => { c.checked ? sel.add(Number(c.dataset.s)) : sel.delete(Number(c.dataset.s)); c.closest("tr").classList.toggle("sel", c.checked); updSel(); });
    $("#all").onchange = () => { rows.forEach((i) => $("#all").checked ? sel.add(i.id) : sel.delete(i.id)); draw(); };
    updSel();
    $("#selclear").onclick = () => { sel.clear(); draw(); };
    $("#unitlbl").onclick = () => unitLabelsDialog(items.filter((i) => sel.has(i.id)).map((i) => ({ sku: i.sku, fnsku: i.fnsku, title: i.title, qty: i.qty })));
    if ($("#bulkst")) $("#bulkst").onchange = async () => { const v = $("#bulkst").value; if (!v) return; try { await api("POST", "/send/items/bulk", { ids: [...sel], status: v }); toast(`${sel.size} lines → ${v === "auto" ? "automatic" : v}`); await reload(); } catch (e) { toast(e.message, true); } };
    if ($("#mv")) $("#mv").onchange = async () => {
      const lid = Number($("#mv").value); if (!lid) return;
      const its = items.filter((i) => sel.has(i.id)).map((i) => ({ sku: i.sku, qty: i.qty, style: i.style, note: i.note }));
      try { const r = await api("POST", `/send/lists/${lid}/add`, { items: its }); toast(`Copied ${r.added + r.merged} lines`); $("#mv").value = ""; } catch (e) { toast(e.message, true); }
    };
    if ($("#mkplan")) $("#mkplan").onclick = async () => {
      const its = items.filter((i) => sel.has(i.id));
      const done = its.filter((i) => i.plan_id);
      if (done.length) return toast(`${done.length} selected line${done.length === 1 ? " is" : "s are"} already in a shipment.`, true);
      const notReady = its.filter((i) => ["Need to order", "Ordered", "Backordered", "Out Of Stock", "Issue"].includes(i.status));
      if (!await confirmBox("Create FBA shipment?", `<p>${its.length} lines · ${fmtN(its.reduce((a, i) => a + i.qty, 0))} units go into a new shipment plan. You'll pick warehouses, boxes and labels next.</p>${notReady.length ? `<div class="banner warn"><div class="txt">${notReady.length} of them are marked ${[...new Set(notReady.map((i) => i.status))].join(" / ")}.</div></div>` : ""}`, "Create shipment")) return;
      try { const r = await api("POST", `/send/lists/${id}/plan`, { itemIds: [...sel] }); location.hash = `#/shipping?id=${r.planId}`; } catch (e) { toast(e.message, true); }
    };
    if ($("#addpk")) {
      let pick = null;
      picker($("#addpk"), { single: true, placeholder: "Search SKU, ASIN or title to add…", onChange: (x) => pick = x[0] || null });
      $("#addgo").onclick = async () => {
        if (!pick || !(Number($("#addq").value) > 0)) return toast("Pick a SKU and a quantity.", true);
        try { await api("POST", `/send/lists/${id}/add`, { items: [{ sku: pick, qty: Number($("#addq").value) }] }); await reload(); } catch (e) { toast(e.message, true); }
      };
    }
    if ($("#paste")) $("#paste").onclick = () => pasteToSendList(id, () => reload());
    if ($("#dup")) $("#dup").onclick = () => {
      const today = new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
      const m = modal(`<h2>Duplicate list</h2><label class="f">New list name<input id="dn" value="${esc(today)}"></label>
        <label class="chk" style="margin-top:10px"><input type="checkbox" id="dall"> Include lines already in a shipment</label>
        <label class="chk"><input type="checkbox" id="dclose" checked> Mark “${esc(d.list.name)}” as done</label>
        <div class="foot"><button data-close>Cancel</button><button class="primary" id="dok">Duplicate</button></div>`);
      $("#dok", m.el).onclick = async () => { try { const r = await api("POST", `/send/lists/${id}/duplicate`, { name: $("#dn", m.el).value, all: $("#dall", m.el).checked, closeOld: $("#dclose", m.el).checked }); m.close(); toast(`${r.lines} lines copied`); location.hash = `#/send?id=${r.id}`; } catch (e) { toast(e.message, true); } };
    };
    if ($("#close")) $("#close").onclick = async () => { await api("PUT", `/send/lists/${id}`, { status: "done" }); reload(); };
    if ($("#reopen")) $("#reopen").onclick = async () => { await api("PUT", `/send/lists/${id}`, { status: "open" }); reload(); };
    if ($("#del")) $("#del").onclick = async () => { if (await confirmBox("Delete this list?", `<p>${esc(d.list.name)} and its ${items.length} lines are deleted. Shipments already created stay.</p>`, "Delete")) { await api("DELETE", `/send/lists/${id}`); location.hash = "#/send"; } };
    $("#print").onclick = async () => {
      const w = window.open("", "_blank");
      const logo = await fetch("/api/purch/logo").then((r) => r.ok ? r.blob() : null).then((bl) => bl && new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(bl); })).catch(() => null);
      const pr = (filt ? items.filter((i) => i.status === filt) : items);
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Send list ${esc(d.list.name)}</title><style>
        body{font:11.5px Arial,sans-serif;margin:18px;color:#17202e} .top{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #e3242b;padding-bottom:8px;margin-bottom:10px}
        .top img{height:60px} h1{margin:0;font-size:20px} .sum{display:flex;gap:22px;margin:6px 0 10px} .sum b{font-size:14px}
        table{border-collapse:collapse;width:100%} th{background:#f39a2b;color:#fff;text-align:left;padding:5px;font-size:10.5px} td{border-bottom:1px solid #ddd;padding:5px;vertical-align:top}
        .n{text-align:right} .sp{display:inline-block;padding:1px 7px;border-radius:9px;font-size:10px} .box{display:inline-block;width:12px;height:12px;border:1.5px solid #333;border-radius:2px}
        @media print{body{margin:8mm}}</style></head><body>
        <div class="top"><div><h1>Products to send to FBA</h1><div>${esc(d.list.name)}${filt ? ` · ${esc(filt)} only` : ""} · printed ${new Date().toLocaleString("en-US")}</div></div>${logo ? `<img src="${logo}">` : ""}</div>
        <div class="sum"><span>ASINs <b>${fmtN(S.asins)}</b></span><span>Units <b>${fmtN(S.units)}</b></span><span>Cases <b>${fmtN(S.cases, 1)}</b></span><span>Pallets <b>${fmtP(S.pallets)}</b></span><span>FBA IDs <b>${fmtN(S.fbaIds)}</b></span></div>
        <table><thead><tr><th></th><th class="n">Pallet</th><th>ASIN</th><th>SKU</th><th class="n">Qty</th><th class="n">Cases</th><th>Description</th><th>Style</th><th>Status</th><th>Notes</th><th>Products</th></tr></thead><tbody>
        ${pr.map((i) => { const [bg, fg] = SEND_COLORS[i.status] || ["#eee", "#333"]; const [ybg] = STYLE_COLORS[i.style] || ["transparent"]; return `<tr><td><span class="box"></span></td><td class="n">${i.pallets === null ? "" : fmtP(i.pallets)}</td><td>${esc(i.asin || "")}</td><td><b>${esc(i.sku)}</b></td><td class="n"><b>${fmtN(i.qty)}</b></td><td class="n">${i.cases === null ? "" : fmtN(i.cases, i.cases % 1 ? 1 : 0)}</td><td>${esc(i.title)}</td>
          <td style="background:${ybg}">${esc(i.style || "")}</td><td><span class="sp" style="background:${bg};color:${fg}">${esc(i.status)}</span></td><td>${esc([...i.fbaIds, i.note || ""].filter(Boolean).join(" · "))}</td><td>${i.parts.map((p) => `${esc(p.name)} × ${fmtN(p.need)}`).join("<br>")}</td></tr>`; }).join("")}</tbody></table>
        <script>setTimeout(()=>window.print(),250)<\/script></body></html>`);
      w.document.close();
    };
  };
  draw();
}

PAGES["send-pack"] = async (el) => {
  let rows = await GET("/send/pack"), term = "", f = "all";
  const set = (await GET("/send/lists")).settings;
  const draw = () => {
    let list = rows;
    if (f === "missing") list = list.filter((r) => !r.pallet_units || !r.case_units);
    if (term) list = list.filter((r) => `${r.asin} ${r.title || ""} ${r.skus || ""}`.toLowerCase().includes(term));
    el.innerHTML = header("Pack settings", "Per ASIN: style, units per case (for cases to pack) and units per pallet when ready packed (for the pallet estimate)",
      `<a class="btn" href="#/send">← Send lists</a><button id="dl">Download CSV</button>${canShip() ? `<button id="up">Upload CSV</button>` : ""}`) + `
      <div class="card"><div class="row between" style="flex-wrap:wrap;gap:10px"><div class="row"><div class="seg" id="seg">${[["all", "All"], ["missing", "Missing case or pallet"]].map(([k, l]) => `<button data-f="${k}" class="${k === f ? "on" : ""}">${l}</button>`).join("")}</div>
        <input id="q" placeholder="Search ASIN, SKU, title" style="width:240px" value="${esc(term)}"></div>
        ${["admin", "manager"].includes(state.me.role) ? `<div class="row small"><label class="row" style="gap:6px">Max pallets per send <input id="mp" type="number" class="w-num" value="${set.maxPallets}"></label>
          <label class="row" style="gap:6px">Automatic statuses <select id="as"><option value="auto" ${set.autoStatus === null ? "selected" : ""}>When warehouse stock is counted</option><option value="1" ${set.autoStatus === true ? "selected" : ""}>Always on</option><option value="0" ${set.autoStatus === false ? "selected" : ""}>Off</option></select></label><button class="sm" id="sv">Save</button></div>` : ""}</div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "asin", l: "ASIN", f: (r) => `<span class="mono">${esc(r.asin)}</span>` },
      { k: "title", l: "Product", f: (r) => `<div class="small" style="max-width:380px">${esc(r.title || "")}</div><div class="tiny faint">${esc(r.skus || "")}</div>` },
      { k: "style", l: "Style", f: (r) => canShip() ? `<select data-k="style" data-a="${r.asin}"><option value="">—</option>${["Packing", "Label Only"].map((s) => `<option ${s === r.style ? "selected" : ""}>${s}</option>`).join("")}</select>` : esc(r.style || "") },
      { k: "case_units", l: "Units per case", n: 1, f: (r) => canShip() ? `<input class="w-num" type="number" step="any" data-k="caseUnits" data-a="${r.asin}" value="${r.case_units ?? ""}">` : fmtN(r.case_units) },
      { k: "pallet_units", l: "Units per pallet", n: 1, f: (r) => canShip() ? `<input class="w-num" type="number" step="any" data-k="palletUnits" data-a="${r.asin}" value="${r.pallet_units ?? ""}">` : fmtN(r.pallet_units) },
    ], list, { sort: "asin", dir: 1, after: (t) => $$("[data-a]", t).forEach((x) => x.onchange = async () => {
      const r = rows.find((y) => y.asin === x.dataset.a);
      const nv = { asin: r.asin, style: r.style, caseUnits: r.case_units, palletUnits: r.pallet_units, priority: r.priority, [x.dataset.k]: x.value };
      try { await api("POST", "/send/pack", nv); Object.assign(r, { style: nv.style, case_units: nv.caseUnits === "" ? null : Number(nv.caseUnits), pallet_units: nv.palletUnits === "" ? null : Number(nv.palletUnits), priority: nv.priority === "" ? null : Number(nv.priority) }); toast("Saved"); } catch (e) { toast(e.message, true); }
    }) });
    $$("#seg button").forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    $("#dl").onclick = () => downloadCsv(`pack-settings-${todayLA()}.csv`, ["ASIN", "Style", "UnitsPerCase", "UnitsPerPallet", "Title", "SKUs"], rows.map((r) => [r.asin, r.style || "", r.case_units ?? "", r.pallet_units ?? "", r.title || "", r.skus || ""]));
    if ($("#up")) $("#up").onclick = () => uploadCsvTo("/send/pack/import", "Pack settings", ["ASIN", "Style", "UnitsPerCase", "UnitsPerPallet"], async () => { rows = await GET("/send/pack"); draw(); });
    if ($("#sv")) $("#sv").onclick = async () => { const v = $("#as").value; try { await api("PUT", "/send/settings", { maxPallets: $("#mp").value, autoStatus: v === "auto" ? null : v === "1" }); toast("Saved"); } catch (e) { toast(e.message, true); } };
  };
  draw();
};

/** Generic Add/Update CSV upload to any endpoint taking {csv, mode}. */
function uploadCsvTo(path, label, cols, done) {
  const m = modal(`<h2>Upload ${esc(label)}</h2><div class="stack">
      <label class="opt-card"><input type="radio" name="um" value="add" checked><div><b>Add</b><div class="small muted">Only new rows are added; existing rows stay as they are.</div></div></label>
      <label class="opt-card"><input type="radio" name="um" value="update"><div><b>Update</b><div class="small muted">New rows are added and existing rows are overwritten with the file's values.</div></div></label></div>
    <p class="small muted">Columns: ${cols.map(esc).join(", ")} · <a href="javascript:void 0" id="um-t">Download template</a></p>
    <div class="foot"><button data-close>Cancel</button><button class="primary" id="um-f">Choose file…</button></div>`);
  $("#um-t", m.el).onclick = () => downloadCsv(`${label.toLowerCase().replace(/\W+/g, "-")}-template.csv`, cols, []);
  $("#um-f", m.el).onclick = () => {
    const mode = $("input[name=um]:checked", m.el).value;
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".csv,.txt,text/csv";
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return; m.close();
      try { const r = await api("POST", path, { csv: await f.text(), mode }); toast(`${label}: ${fmtN(r.added)} added · ${fmtN(r.updated)} updated · ${fmtN(r.skipped)} skipped`); done && done(r); }
      catch (e) { toast(e.message, true); }
    };
    inp.click();
  };
}

/** Owner side: lines the warehouse marked "Need to order" → straight into the PO-by-SKU screen. */
async function needOrderBanner(slot) {
  if (!slot || !canEdit()) return;
  const rows = await GET("/send/need-order").catch(() => []);
  const need = rows.filter((r) => r.status === "Need to order");
  if (!rows.length) { slot.innerHTML = ""; return; }
  slot.innerHTML = `<div class="banner warn"><div class="txt"><b>${need.length} send-list line${need.length === 1 ? "" : "s"} marked “Need to order”</b>${rows.length > need.length ? ` · ${rows.length - need.length} backordered / out of stock` : ""}
    <div class="small" style="margin-top:4px">${rows.slice(0, 8).map((r) => `${sPill(r.status)} <b>${esc(r.sku)}</b> × ${fmtN(r.qty)} <a class="faint" href="#/send?id=${r.list_id}">${esc(r.list_name)}</a>${r.note ? ` <span class="faint">“${esc(r.note)}”</span>` : ""}`).join(" · ")}${rows.length > 8 ? ` · +${rows.length - 8} more` : ""}</div></div>
    ${need.length ? `<button class="primary" id="nob">Order these →</button>` : ""}</div>`;
  const b = $("#nob", slot);
  if (b) b.onclick = async () => {
    const csv = "SKU,Qty\n" + need.map((r) => `"${r.sku.replace(/"/g, '""')}",${r.qty}`).join("\n");
    try {
      poSkuData = { ...(await api("POST", "/purch/by-sku/preview", { csv })), file: "Send lists — Need to order" };
      try { sessionStorage.setItem("mm-posku", JSON.stringify(poSkuData)); } catch {}
      location.hash = "#/purch-by-sku";
    } catch (e) { toast(e.message, true); }
  };
}

// ======================================================================
// PROFIT & LOSS (NetYard-style)
// ======================================================================
const pct = (v, d = 1) => v === null || v === undefined || !isFinite(v) ? "—" : fmtN(v * 100, d) + "%";
const PNL_FEE_GROUPS = ["selling_fees", "fba_fees", "refund_fees", "storage_fees", "inbound_fees", "account_fees", "other_fees", "reimburse"];
PAGES.pnl = async (el) => {
  let preset = "30", [from, to] = presetRange("30"), group = "day", view = "statement", skuTerm = "";
  try { const s = JSON.parse(localStorage.getItem("mm-pnl") || "null"); if (s) ({ preset, from, to, group, view } = { ...{ preset, from, to, group, view }, ...s }); } catch {}
  const open = new Set();
  el.innerHTML = header("Profit & loss", "Every Amazon charge, FIFO cost of goods, advertising and your own expenses — pick any time frame",
    `<a class="btn" href="#/expenses">Expenses</a><a class="btn" href="#/fifo">FIFO costs</a>${canEdit() ? `<button id="ads">Upload ads data</button>` : ""}<button id="csv">Export</button>`) + `
    <div class="card"><div class="filters"><div class="row" id="rng"></div>
      <label class="f">Group by<select id="grp">${[["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"]].map(([k, l]) => `<option value="${k}" ${k === group ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <div class="seg" id="views" style="margin-left:auto">${[["statement", "Statement"], ["periods", "By period"], ["skus", "By product"], ["fees", "Every fee type"]].map(([k, l]) => `<button data-v="${k}" class="${k === view ? "on" : ""}">${l}</button>`).join("")}</div></div></div>
    <div id="body"><div class="loading"><span class="spinner"></span></div></div>`;
  let d = null;
  const save = () => { try { localStorage.setItem("mm-pnl", JSON.stringify({ preset, from, to, group, view })); } catch {} };
  const rc = rangeCtl($("#rng"), preset, (f, t) => { from = f; to = t; preset = $(".rp", $("#rng")).value; save(); load(); });
  if (preset === "custom") rc.set(from, to);
  $("#grp").onchange = () => { group = $("#grp").value; save(); load(); };
  $$("#views button").forEach((b) => b.onclick = () => { view = b.dataset.v; $$("#views button").forEach((x) => x.classList.toggle("on", x === b)); save(); draw(); });
  const load = async () => {
    $("#body").innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
    try { d = await GET("/pnl" + qs({ from, to, group, compare: 1 })); draw(); }
    catch (e) { $("#body").innerHTML = `<div class="banner bad"><div class="txt">${esc(e.message)}</div></div>`; }
  };
  const money = (v, strong) => `<span class="${v < 0 ? "bad" : v > 0 && strong ? "good" : ""}">${fmt$(v)}</span>`;
  const delta = (cur, prev, invert) => { if (prev === null || prev === undefined || !isFinite(prev) || !prev) return ""; const ch = (cur - prev) / Math.abs(prev) * 100; return `<span class="small ${signCls(ch, invert)}">${fmtPct(ch, 0)}</span>`; };
  const draw = () => {
    if (!d) return;
    const T = d.totals, Pv = d.previous?.totals || null, C = d.coverage;
    const cov = [];
    if (C.financeDays < C.days) cov.push(`<b>Amazon finance data:</b> ${fmtN(C.financeDays)} of ${fmtN(C.days)} days loaded${C.progress?.remaining ? ` — still loading history from Amazon (${fmtN(C.progress.remaining)} days to go, roughly ${C.progress.remaining > 90 ? Math.ceil(C.progress.remaining / 60) + " hours" : C.progress.remaining + " minutes"}; newest days first)` : ""}.`);
    if (C.deferred) cov.push(`<b>${fmt$(C.deferred)}</b> of recent sales is still deferred by Amazon (not released yet) and isn't counted until it is.`);
    if (C.noCost.length) cov.push(`<b>No cost for ${C.noCost.length} SKU${C.noCost.length === 1 ? "" : "s"}</b> (${fmtN(C.noCost.reduce((a, x) => a + x.units, 0))} units) — not mapped to products, or no purchase found: ${C.noCost.slice(0, 6).map((x) => `<span class="mono">${esc(x.sku)}</span>`).join(", ")}${C.noCost.length > 6 ? "…" : ""}. <a href="#/inv-skus">Map them</a>.`);
    if (!C.adDays && !d.categories.some((c) => c.g === "ads")) cov.push(`<b>No advertising data</b> for this period yet — upload the Sponsored Products “Advertised product” daily report (or we connect Amazon Ads directly).`);
    const kp = (l, v, sub, cls = "") => `<div class="kpi"><div class="l">${l}</div><div class="v ${cls}">${v}</div><div class="s">${sub || ""}</div></div>`;
    let html = `${cov.length ? `<div class="banner info"><div class="txt">${cov.join("<br>")}</div></div>` : ""}
      <div class="grid g4" style="margin-bottom:12px">
        ${kp("Net sales", fmt$0(T.netSales), `${fmtN(T.units)} units ${Pv ? "· " + delta(T.netSales, Pv.netSales) + " vs previous" : ""}`)}
        ${kp("Gross profit", fmt$0(T.grossProfit), `${pct(T.grossMargin)} margin ${Pv ? "· " + delta(T.grossProfit, Pv.grossProfit) : ""}`, T.grossProfit < 0 ? "bad" : "")}
        ${kp("Net profit", fmt$0(T.netProfit), `${pct(T.margin)} margin ${Pv ? "· " + delta(T.netProfit, Pv.netProfit) : ""}`, T.netProfit < 0 ? "bad" : "good")}
        ${kp("ROI", pct(T.roi, 0), "net profit ÷ cost of goods")}
      </div>
      <div class="grid g4" style="margin-bottom:16px">
        ${kp("Amazon fees", fmt$0(-T.amazonFees), `${pct(T.netSales ? -T.amazonFees / T.netSales : null)} of sales`)}
        ${kp("Cost of goods (FIFO)", fmt$0(-T.cogs), `${pct(T.netSales ? -T.cogs / T.netSales : null)} of sales`)}
        ${kp("Advertising", fmt$0(-T.ads), `TACoS ${pct(T.tacos)}`)}
        ${kp("Refunds", fmt$0(-T.refunds), `${fmtN(T.refundUnits)} units · ${pct(T.refundRate)} of units`)}
      </div>
      <div class="card"><div class="card-h"><h2>${group === "day" ? "Daily" : group === "week" ? "Weekly" : group === "month" ? "Monthly" : "Yearly"} net sales &amp; profit</h2></div><div class="chart-box"><canvas id="pc"></canvas></div></div>`;
    if (view === "statement") html += statement();
    if (view === "periods") html += `<div class="card flush"><div class="tbl-wrap tall">${periodTable()}</div></div>`;
    if (view === "skus") html += `<div class="card"><input id="sq" placeholder="Search SKU / title" style="width:260px" value="${esc(skuTerm)}"></div><div class="card flush" id="skt"></div>`;
    if (view === "fees") html += feeTypes();
    $("#body").innerHTML = html;
    const P = d.periods, CC = COLORS();
    chart($("#pc"), { data: { labels: P.map((p) => group === "day" || group === "week" ? dayShort(p.period) : p.period), datasets: [
      { type: "bar", label: "Net profit", data: P.map((p) => p.netProfit), backgroundColor: P.map((p) => p.netProfit < 0 ? css("--bad") : css("--good")), order: 2 },
      { type: "line", label: "Net sales", data: P.map((p) => p.netSales), borderColor: CC[0], backgroundColor: CC[0], tension: .25, pointRadius: P.length > 60 ? 0 : 2, order: 1 },
      { type: "line", label: "Gross profit", data: P.map((p) => p.grossProfit), borderColor: CC[1], backgroundColor: CC[1], borderDash: [4, 3], tension: .25, pointRadius: 0, order: 1 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt$(c.raw)}` } } }, scales: { y: { ticks: { callback: (v) => fmt$0(v) } } } } });
    $$("[data-tog]").forEach((r) => r.onclick = () => { const k = r.dataset.tog; open.has(k) ? open.delete(k) : open.add(k); draw(); });
    if (view === "skus") skuTable();
  };
  const statement = () => {
    const T = d.totals, Pv = d.previous?.totals || null;
    const ns = T.netSales || 0, u = T.units || 0;
    const cats = (g) => d.categories.filter((c) => c.g === g);
    const row = (label, v, opts = {}) => `<tr class="${opts.cls || ""}" ${opts.tog ? `data-tog="${opts.tog}" style="cursor:pointer"` : ""}>
      <td>${opts.tog ? `<span class="tw">${open.has(opts.tog) ? "▾" : "▸"}</span>` : ""}${opts.indent ? `<span style="padding-left:${opts.indent * 18}px"></span>` : ""}${label}</td>
      <td class="n">${opts.strong ? `<b>${money(v, true)}</b>` : money(v)}</td><td class="n faint">${ns ? pct(v / ns) : ""}</td><td class="n faint">${u ? fmt$(v / u) : ""}</td>
      <td class="n faint">${Pv && opts.pk ? fmt$(Pv[opts.pk]) : ""}</td></tr>`;
    const sub = (g) => open.has(g) ? cats(g).map((c) => row(`<span title="${esc(c.cat)}">${esc(c.label)}</span> <span class="tiny faint">${esc(c.cat.split("|")[0])}</span>`, c.amount, { indent: 2, cls: "subrow" })).join("") : "";
    const grp = (g, label, pk) => cats(g).length || T[g] ? row(`${label} <span class="tiny faint">${cats(g).length} type${cats(g).length === 1 ? "" : "s"}</span>`, T[g], { tog: g, indent: 1, pk: pk || g }) + sub(g) : "";
    const expRows = open.has("exp") ? d.expenseCats.map((e) => row(esc(e.category), e.amount, { indent: 2, cls: "subrow" })).join("") : "";
    return `<div class="card flush"><table class="t pnl-t"><thead><tr><th>${dayFmt(d.from)} – ${dayFmt(d.to)}</th><th class="n">Amount</th><th class="n">% of net sales</th><th class="n">Per unit</th><th class="n">${Pv ? `Previous ${dayShort(d.previous.from)}–${dayShort(d.previous.to)}` : ""}</th></tr></thead><tbody>
      ${grp("sales", "Sales (product + shipping credits)")}${grp("promos", "Promotions & discounts")}${grp("refunds", "Refunds")}
      ${row("Net sales", T.netSales, { cls: "tot", strong: true, pk: "netSales" })}
      ${PNL_FEE_GROUPS.map((g) => grp(g, (d.groups.find((x) => x[0] === g) || [g, g])[1])).join("")}
      ${row("Amazon fees & charges", T.amazonFees, { cls: "tot", pk: "amazonFees" })}
      ${row(`Cost of goods sold (FIFO) <span class="tiny faint">${fmtN(T.units)} units</span>`, T.cogs, { indent: 1, pk: "cogs" })}
      ${T.inv_loss ? row(`Inventory lost / damaged at Amazon <span class="tiny faint">at cost · compare with reimbursements</span>`, T.inv_loss, { indent: 1, pk: "inv_loss" }) : ""}
      ${row("Gross profit", T.grossProfit, { cls: "tot big", strong: true, pk: "grossProfit" })}
      ${grp("ads", "Advertising")}${!d.categories.some((c) => c.g === "ads") && T.ads ? row("Advertising (Amazon Ads upload)", T.ads, { indent: 1, pk: "ads" }) : ""}
      ${row(`Indirect expenses <span class="tiny faint">${d.expenseCats.length} categor${d.expenseCats.length === 1 ? "y" : "ies"}</span>`, T.expenses, { tog: "exp", indent: 1, pk: "expenses" })}${expRows}
      ${row("Net profit", T.netProfit, { cls: "tot big", strong: true, pk: "netProfit" })}
      </tbody></table>
      <div class="small muted" style="padding:10px 14px">Excluded: sales tax Amazon collects and remits (${fmt$(d.categories.filter((c) => c.g === "tax").reduce((a, c) => a + c.amount, 0))} net) and payouts to your bank. Money is counted on the day Amazon posts it. Click a line to see every fee type inside it.</div></div>`;
  };
  const LINES = [["netSales", "Net sales"], ["sales", "Sales"], ["promos", "Promotions"], ["refunds", "Refunds"], ["amazonFees", "Amazon fees"], ["cogs", "COGS (FIFO)"], ["inv_loss", "Inventory lost (cost)"], ["grossProfit", "Gross profit"], ["ads", "Advertising"], ["expenses", "Expenses"], ["netProfit", "Net profit"], ["units", "Units"], ["margin", "Net margin"]];
  const periodTable = () => `<table class="t pnl-t"><thead><tr><th>Line</th>${d.periods.map((p) => `<th class="n">${group === "day" || group === "week" ? dayShort(p.period) : p.period}</th>`).join("")}<th class="n">Total</th></tr></thead><tbody>
    ${LINES.map(([k, l]) => `<tr class="${/Profit|netSales/.test(k) ? "tot" : ""}"><td><b>${l}</b></td>${d.periods.map((p) => `<td class="n">${k === "units" ? fmtN(p[k]) : k === "margin" ? pct(p[k]) : money(p[k])}</td>`).join("")}<td class="n"><b>${k === "units" ? fmtN(d.totals[k]) : k === "margin" ? pct(d.totals[k]) : money(d.totals[k])}</b></td></tr>`).join("")}</tbody></table>`;
  const feeTypes = () => `<div class="card flush"><div class="card-h"><h2>Every charge type in this period (${d.categories.length})</h2></div>
    <table class="t"><thead><tr><th>Counted as</th><th>Fee / charge</th><th>Amazon category</th><th class="n">Lines</th><th class="n">Amount</th></tr></thead><tbody>
    ${d.categories.map((c) => `<tr><td><span class="badge ${c.g === "tax" || c.g === "payout" ? "" : c.amount < 0 ? "warn" : "good"}">${esc((d.groups.find((x) => x[0] === c.g) || [c.g, c.g])[1])}</span></td><td><b>${esc(c.label)}</b></td><td class="mono tiny">${esc(c.cat)}</td><td class="n">${fmtN(c.n)}</td><td class="n">${money(c.amount)}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No Amazon finance data in this period yet.</td></tr>`}</tbody></table></div>`;
  const skuTable = () => {
    const rows = skuTerm ? d.skus.filter((s) => `${s.sku} ${s.title} ${s.asin}`.toLowerCase().includes(skuTerm)) : d.skus;
    table($("#skt"), [
      { k: "sku", l: "Product", f: (s) => s.sku === "(account level)" ? `<b>Account-level charges</b><div class="small faint">storage, subscription, inbound & other fees not tied to one SKU</div>` : prodCell(s), cls: "prod" },
      { k: "units", l: "Units", n: 1, f: (s) => fmtN(s.units) },
      { k: "netSales", l: "Net sales", n: 1, f: (s) => fmt$(s.netSales) },
      { k: "amazonFees", l: "Amazon fees", n: 1, f: (s) => money(s.amazonFees) },
      { k: "cogs", l: "COGS", n: 1, f: (s) => money(s.cogs) },
      { k: "grossProfit", l: "Gross profit", n: 1, f: (s) => money(s.grossProfit, true) },
      { k: "ads", l: "Ads", n: 1, f: (s) => s.ads ? money(s.ads) : "—" },
      { k: "netProfit", l: "Net profit", n: 1, f: (s) => `<b>${money(s.netProfit, true)}</b>` },
      { k: "margin", l: "Margin", n: 1, f: (s) => `<span class="${signCls(s.margin)}">${pct(s.margin)}</span>` },
      { k: "roi", l: "ROI", n: 1, f: (s) => pct(s.roi, 0) },
      { k: "perUnit", l: "Profit / unit", n: 1, f: (s) => fmt$(s.perUnit) },
      { k: "refundUnits", l: "Refunded", n: 1, f: (s) => s.refundUnits ? fmtN(s.refundUnits) : "" },
    ], rows, { sort: "netProfit" });
    $("#sq").oninput = debounce(() => { skuTerm = $("#sq").value.toLowerCase(); skuTable(); }, 250);
  };
  $("#csv").onclick = () => {
    if (!d) return;
    if (view === "skus") return downloadCsv(`profit-by-product-${d.from}-${d.to}.csv`, ["SKU", "ASIN", "Title", "Units", "NetSales", "AmazonFees", "COGS", "GrossProfit", "Ads", "NetProfit", "Margin", "ROI", "RefundedUnits"],
      d.skus.map((s) => [s.sku, s.asin, s.title, s.units, s.netSales, s.amazonFees, s.cogs, s.grossProfit, s.ads, s.netProfit, s.margin === null ? "" : Math.round(s.margin * 1000) / 10, s.roi === null ? "" : Math.round(s.roi * 1000) / 10, s.refundUnits]));
    if (view === "fees") return downloadCsv(`amazon-charges-${d.from}-${d.to}.csv`, ["Group", "Charge", "AmazonCategory", "Lines", "Amount"], d.categories.map((c) => [c.g, c.label, c.cat, c.n, c.amount]));
    downloadCsv(`pnl-${d.from}-${d.to}.csv`, ["Period", ...LINES.map((x) => x[1])], [...d.periods.map((p) => [p.period, ...LINES.map(([k]) => p[k] ?? "")]), ["Total", ...LINES.map(([k]) => d.totals[k] ?? "")]]);
  };
  if ($("#ads")) $("#ads").onclick = () => {
    const m = modal(`<h2>Upload advertising data</h2>
      <p class="small">In Amazon Ads: <b>Reports → Create report → Sponsored Products → Advertised product</b>, time unit <b>Daily</b>, any date range → download the CSV/XLSX (save as CSV) and upload it here. Spend is taken per day and per SKU. Uploading the same days again replaces them.</p>
      <p class="small muted">Columns used: Date, Advertised SKU, Spend, 7 Day Total Sales, 7 Day Total Orders, Clicks, Impressions.</p>
      <div id="adsum" class="small"></div><div class="foot"><button data-close>Close</button><button class="primary" id="adf">Choose file…</button></div>`);
    GET("/ads/summary").then((r) => { if (r.length) $("#adsum", m.el).innerHTML = `<b>Already loaded:</b> ` + r.slice(0, 12).map((x) => `${x.month}: ${fmt$0(x.spend)}`).join(" · "); }).catch(() => {});
    $("#adf", m.el).onclick = () => {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".csv,.txt";
      inp.onchange = async () => { try { const r = await api("POST", "/ads/import", { csv: await inp.files[0].text() }); m.close(); toast(`Ads: ${r.days} days (${r.from} → ${r.to}) · ${fmt$(r.spend)} spend`); load(); } catch (e) { toast(e.message, true); } };
      inp.click();
    };
  };
  load();
};

// ---------------- expenses ----------------
PAGES.expenses = async (el) => {
  let d = await GET("/expenses");
  const REP = { once: "One-off", daily: "Every day", weekly: "Every week", monthly: "Every month", yearly: "Every year", spread: "Monthly, spread across the days" };
  const draw = () => {
    const monthly = d.expenses.filter((e) => !e.end_day || e.end_day >= todayLA()).reduce((a, e) => a + (e.repeat === "monthly" || e.repeat === "spread" ? e.amount : e.repeat === "weekly" ? e.amount * 52 / 12 : e.repeat === "daily" ? e.amount * 30.4 : e.repeat === "yearly" ? e.amount / 12 : 0), 0);
    el.innerHTML = header("Indirect expenses", "Costs outside Amazon — trucks, rent, wages, software… They come off gross profit in Profit & loss",
      `<a class="btn" href="#/pnl">← Profit & loss</a><button id="dl">Export</button>${canEdit() ? `<button class="primary" id="new">Add expense</button>` : ""}`) + `
      <div class="grid g3" style="margin-bottom:16px"><div class="kpi"><div class="l">Recurring per month</div><div class="v">${fmt$0(monthly)}</div><div class="s">current recurring expenses</div></div>
        <div class="kpi"><div class="l">Expenses</div><div class="v">${fmtN(d.expenses.length)}</div><div class="s">${fmtN(d.expenses.filter((e) => e.repeat !== "once").length)} recurring</div></div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "name", l: "Expense", f: (e) => `<b>${esc(e.name)}</b>${e.note ? `<div class="small faint">${esc(e.note)}</div>` : ""}` },
      { k: "category", l: "Category", f: (e) => `<span class="badge">${esc(e.category || "")}</span>` },
      { k: "amount", l: "Amount", n: 1, f: (e) => `<b>${fmt$(e.amount)}</b>` },
      { k: "repeat", l: "How often", f: (e) => esc(REP[e.repeat] || e.repeat) },
      { k: "start_day", l: "From", f: (e) => dayFmt(e.start_day) },
      { k: "end_day", l: "Until", f: (e) => e.repeat === "once" ? "" : e.end_day ? dayFmt(e.end_day) : `<span class="faint">ongoing</span>` },
      { k: "e", l: "", noSort: 1, f: (e) => canEdit() ? `<button class="sm" data-e="${e.id}">Edit</button> <button class="sm danger" data-x="${e.id}">×</button>` : "" },
    ], d.expenses, { sort: "start_day", empty: "No expenses yet — add trucking, rent, wages, software and anything else you pay outside Amazon.",
      after: (t) => { $$("[data-e]", t).forEach((b) => b.onclick = () => edit(d.expenses.find((e) => e.id === Number(b.dataset.e)))); $$("[data-x]", t).forEach((b) => b.onclick = async () => { if (await confirmBox("Delete expense?", "", "Delete")) { await api("DELETE", `/expenses/${b.dataset.x}`); d = await GET("/expenses"); draw(); } }); } });
    if ($("#new")) $("#new").onclick = () => edit({});
    $("#dl").onclick = () => downloadCsv("expenses.csv", ["Name", "Category", "Amount", "Repeat", "From", "Until", "Note"], d.expenses.map((e) => [e.name, e.category, e.amount, e.repeat, e.start_day, e.end_day || "", e.note || ""]));
  };
  const edit = (e) => {
    const m = modal(`<h2>${e.id ? "Edit expense" : "Add expense"}</h2><div class="form-grid">
      <label class="f" style="grid-column:span 2">Name<input id="x-n" value="${esc(e.name || "")}" placeholder="e.g. Truck to Amazon, Warehouse rent"></label>
      <label class="f">Category<input id="x-c" list="x-cl" value="${esc(e.category || "")}"><datalist id="x-cl">${d.categories.map((c) => `<option>${esc(c)}</option>`).join("")}</datalist></label>
      <label class="f">Amount ($)<input id="x-a" type="number" step="0.01" value="${e.amount ?? ""}"></label>
      <label class="f">How often<select id="x-r">${Object.entries(REP).map(([k, l]) => `<option value="${k}" ${k === (e.repeat || "once") ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="f">Date / starting<input id="x-s" type="date" value="${e.start_day || todayLA()}"></label>
      <label class="f">Until (optional)<input id="x-e" type="date" value="${e.end_day || ""}"></label>
      <label class="f" style="grid-column:1/-1">Note<input id="x-no" value="${esc(e.note || "")}"></label></div>
      <p class="small muted">“Every month” books the amount on the same date each month. “Spread” divides each month's amount evenly over its days, so short date ranges get their share.</p>
      <div class="foot"><button data-close>Cancel</button><button class="primary" id="x-ok">Save</button></div>`, true);
    $("#x-ok", m.el).onclick = async () => {
      try { await api("POST", "/expenses", { id: e.id, name: $("#x-n", m.el).value, category: $("#x-c", m.el).value, amount: $("#x-a", m.el).value, repeat: $("#x-r", m.el).value, startDay: $("#x-s", m.el).value, endDay: $("#x-e", m.el).value, note: $("#x-no", m.el).value }); m.close(); toast("Saved"); d = await GET("/expenses"); draw(); }
      catch (err) { toast(err.message, true); }
    };
  };
  draw();
};

// ---------------- FIFO costs ----------------
PAGES.fifo = async (el) => {
  let d = await GET("/fifo"), term = "";
  const draw = () => {
    const list = (term ? d.products.filter((p) => `${p.name} ${p.title || ""}`.toLowerCase().includes(term)) : d.products).filter((p) => p.fifoQty || p.costToday !== null);
    const val = d.products.reduce((a, p) => a + p.fifoValue, 0);
    el.innerHTML = header("FIFO costs", `Cost of goods from what you actually paid on purchase orders, oldest units sold first · ${fmtN(d.layers)} received PO lines · sales history from ${dayFmt(d.start)}`,
      `<a class="btn" href="#/pnl">← Profit & loss</a>${["admin", "manager"].includes(state.me.role) ? `<button id="set">Settings</button><button class="primary" id="apply">Update product average costs</button>` : ""}<button id="dl">Export</button>`) + `
      <div class="grid g3" style="margin-bottom:16px"><div class="kpi"><div class="l">Units still in stock (FIFO)</div><div class="v">${fmtN(d.products.reduce((a, p) => a + p.fifoQty, 0))}</div><div class="s">bought − sold, all locations</div></div>
        <div class="kpi"><div class="l">Value at FIFO cost</div><div class="v">${fmt$0(val)}</div><div class="s">what those units cost you</div></div>
        <div class="kpi"><div class="l">Sold more than bought</div><div class="v">${fmtN(d.products.filter((p) => p.uncovered).length)}</div><div class="s">products — priced at the nearest purchase</div></div></div>
      <div class="card"><input id="q" placeholder="Search product" style="width:260px" value="${esc(term)}"></div><div class="card flush" id="t"></div>
      <p class="small muted"><b>From the start of Amazon's inventory ledger (about 18 months back), each SKU at Amazon has its own cost layers</b>: a shipment takes the warehouse's oldest units and carries that cost to the SKU it was sent to; the SKU's cost changes only once its own older units have sold. See the "Cost of goods" card on each product page. Before the ledger: </p><p class="small muted">Each received PO line is a cost layer: unit price + its share of the PO's shipping/other costs − discounts, dated when it arrived. Units sold (all SKUs, kits split into their parts) use up the oldest layers first. Before sales history starts, only the newest purchases covering the first ${d.openingDays} days of sales count as opening stock.</p>`;
    table($("#t"), [
      { k: "name", l: "Product", f: (p) => prodCell({ sku: p.name, title: p.title, image: p.image }), cls: "prod" },
      { k: "fifoQty", l: "Units left", n: 1, f: (p) => fmtN(p.fifoQty) },
      { k: "fifoAvg", l: "FIFO avg cost", n: 1, f: (p) => fmtC(p.fifoAvg) },
      { k: "costToday", l: "Cost of next unit sold", n: 1, f: (p) => `<b>${fmtC(p.costToday)}</b>` },
      { k: "avg_cost", l: "Product avg cost now", n: 1, f: (p) => `<span class="${p.fifoAvg && Math.abs(p.avg_cost - p.fifoAvg) > 0.0005 ? "warn" : ""}">${fmtC(p.avg_cost)}</span>` },
      { k: "fifoValue", l: "Value", n: 1, f: (p) => fmtC(p.fifoValue) },
      { k: "uncovered", l: "Sold beyond purchases", n: 1, f: (p) => p.uncovered ? `<span class="badge warn">${fmtN(p.uncovered)}</span>` : "" },
      { k: "l", l: "", noSort: 1, f: (p) => `<button class="sm" data-l="${p.id}">Layers</button>` },
    ], list, { sort: "fifoValue", after: (t) => $$("[data-l]", t).forEach((b) => b.onclick = async () => {
      const p = d.products.find((x) => x.id === Number(b.dataset.l));
      const L = await GET("/fifo/layers?product=" + p.id);
      modal(`<h2>Purchases — ${esc(p.name)}</h2><div class="tbl-wrap" style="max-height:60vh"><table class="t"><thead><tr><th>PO</th><th>Vendor</th><th>Status</th><th>Date</th><th class="n">Ordered</th><th class="n">Received</th><th class="n">Price</th></tr></thead><tbody>
        ${L.map((x) => `<tr><td><a href="#/purch-pos?id=${x.po}">${x.po}</a></td><td>${esc(x.vendor_name || "")}</td><td>${esc(x.status)}</td><td class="small">${x.received_at ? new Date(x.received_at).toLocaleDateString("en-US") : esc(x.expected_on || (x.created_at ? new Date(x.created_at).toLocaleDateString("en-US") : ""))}</td><td class="n">${fmtN(x.qty)}</td><td class="n">${fmtN(x.received)}</td><td class="n">${fmtC(x.price)}</td></tr>`).join("")}</tbody></table></div><div class="foot"><button data-close>Close</button></div>`, true);
    }) });
    $("#q").oninput = debounce(() => { term = $("#q").value.toLowerCase(); draw(); $("#q").focus(); }, 250);
    $("#dl").onclick = () => downloadCsv("fifo-costs.csv", ["Product", "UnitsLeft", "FifoAvgCost", "NextUnitCost", "Value", "SoldBeyondPurchases"], d.products.map((p) => [p.name, p.fifoQty, p.fifoAvg ?? "", p.costToday ?? "", p.fifoValue, p.uncovered]));
    if ($("#apply")) $("#apply").onclick = async () => { const r = await api("POST", "/fifo/apply"); toast(`${r.updated} product costs updated`); d = await GET("/fifo"); draw(); };
    if ($("#set")) $("#set").onclick = () => {
      const m = modal(`<h2>FIFO settings</h2><label class="f">Opening stock: days of sales covered by purchases made before the sales history starts<input id="od" type="number" value="${d.openingDays}"></label>
        <p class="small muted">Amazon's order history goes back about 2 years; purchases older than that are mostly sold already. This keeps only the newest of them as opening stock.</p><div class="foot"><button data-close>Cancel</button><button class="primary" id="ok">Save</button></div>`);
      $("#ok", m.el).onclick = async () => { await api("PUT", "/fifo/settings", { openingDays: $("#od", m.el).value }); m.close(); d = await GET("/fifo"); draw(); };
    };
  };
  draw();
};

/** Settings → Connections: Amazon Ads — the login lives in commerce-mcp, next to the Seller Central one. */
async function adsCard(el, d) {
  if (!el) return;
  const st = await GET("/ads/status").catch(() => null);
  if (!st) { el.innerHTML = "<h2>Amazon Ads</h2><p class='small muted'>Not available.</p>"; return; }
  const isAdmin = d.isAdmin, cm = st.commerce;
  el.innerHTML = `<h2>Amazon Ads</h2>
    <p class="row"><span class="dot ${st.connected ? "good" : "bad"}"></span><b>${st.connected ? `Connected — ${esc(st.profile?.name || st.profile?.profileId || "")} (${esc(st.profile?.countryCode || "")} ${esc(st.profile?.type || "")})` : cm?.connected ? "Connected — pick a profile on the setup page" : "Not connected"}</b> <span class="muted small">via your commerce-mcp Worker</span></p>
    ${st.range?.n ? `<p class="small">Ad data from ${dayFmt(st.range.a)} to ${dayFmt(st.range.b)} · ${fmt$0(st.range.spend)} spend${st.last ? ` · last pull ${dt(st.last.at)}` : ""}${st.jobs?.length ? ` · ${st.jobs.length} report${st.jobs.length === 1 ? "" : "s"} being prepared by Amazon` : ""}</p>` : st.connected ? `<p class="small muted">${st.jobs?.length ? `Amazon is preparing ${st.jobs.length} reports (a few minutes)…` : "First pull starts within the hour."}</p>` : ""}
    <p class="small muted">Amazon keeps ads in a separate system from Seller Central, so it needs its own one-time permission. It's stored in your commerce-mcp Worker next to the Seller Central login, so every tool (this system, Claude) can use it.</p>
    <ol class="small" style="padding-left:18px;line-height:1.6">
      <li>Apply for <b>Amazon Ads API</b> access for your advertising account (advertising.amazon.com → API / Partner Network). Approval usually takes a few days.</li>
      <li>At <b>developer.amazon.com → Login with Amazon</b>, create a security profile and add the <b>Allowed Return URL</b> shown on the setup page.</li>
      <li>On the setup page: paste the profile's Client ID and Secret, click <b>Connect Amazon Ads</b>, sign in, and pick your profile.</li></ol>
    ${isAdmin ? `<div class="row" style="flex-wrap:wrap"><button class="primary" id="ad-setup">Open Ads setup page</button>${st.connected ? `<button id="ad-sync">Pull now</button>` : ""}<button id="ad-refresh">Check again</button></div>
      <p class="tiny faint">The setup page address contains your commerce-mcp secret — don't share it.</p>` : `<p class="small muted">Only admins can change connections.</p>`}`;
  if (!isAdmin) return;
  $("#ad-setup", el).onclick = async () => { try { const r = await GET("/ads/setup-link"); window.open(r.url, "_blank", "noopener"); } catch (e) { toast(e.message, true); } };
  $("#ad-refresh", el).onclick = () => adsCard(el, d);
  if ($("#ad-sync", el)) $("#ad-sync", el).onclick = async () => { try { const r = await api("POST", "/ads/sync"); toast(r.r === false ? "Requested — Amazon prepares the reports in a few minutes" : String(r.r)); adsCard(el, d); } catch (e) { toast(e.message, true); } };
}

PAGES.overview = async (el) => {
  const d = await GET("/overview");
  const card = (l, v, s = "", href = "", cls = "") => `<${href ? `a href="${href}"` : "div"} class="kpi ${href ? "kpi-link" : ""}"><div class="l">${l}</div><div class="v ${cls}">${v}</div><div class="s">${s}</div></${href ? "a" : "div"}>`;
  const sec = (title, sub, body) => `<div class="ov-sec"><div class="ov-h"><h2>${title}</h2><span class="small muted">${sub || ""}</span></div>${body}</div>`;
  let html = header(`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}${state.me.name ? ", " + esc(state.me.name.split(" ")[0]) : ""}`, `Business overview · ${dayFmt(d.today)}`);
  if (d.sales) {
    const S = d.sales;
    html += sec("Sales", `<a href="#/dashboard">Sales dashboard →</a>`, `<div class="grid g4">
      ${card("Today so far", fmt$0(S.today.r), `${fmtN(S.today.u)} units`)}${card("Yesterday", fmt$0(S.yesterday.r), `${fmtN(S.yesterday.u)} units`)}
      ${card("Last 7 days", fmt$0(S.last7.r), `${fmtN(S.last7.u)} units`)}${card("Month to date", fmt$0(S.mtd.r), `${fmtN(S.mtd.u)} units`, "#/pnl")}</div>
      <div class="card" style="margin-top:12px"><div class="chart-box sm"><canvas id="ovc"></canvas></div></div>`);
  }
  if (d.inventory) {
    const I = d.inventory;
    html += sec("Inventory value", "at cost — FIFO / average cost", `<div class="grid g4">
      ${card("Total inventory value", fmt$0(I.totalValue), "warehouse + FBA + on order", "", "big")}
      ${card("In the warehouse", fmt$0(I.warehouseValue), `${fmtN(I.warehouseUnits)} units`, "#/inv-products")}
      ${card("At Amazon (FBA)", fmt$0(I.fbaValue), `${fmtN(I.fbaUnits)} units${I.fbaUnitsNoCost ? ` · ${fmtN(I.fbaUnitsNoCost)} without a cost` : ""}`, "#/inventory")}
      ${card("On open POs", fmt$0(I.inboundValue), `${fmtN(I.inboundUnits)} units still to arrive`, "#/purch-pos")}</div>`);
  }
  if (d.fba) {
    const F = d.fba;
    const need = F.sendByStatus.find((x) => x.status === "Need to order")?.n || 0;
    html += sec("FBA", "", `<div class="grid g4">
      ${card("Open send lists", fmtN(F.sendLists), `${fmtN(F.sendLines)} lines · ${fmtN(F.sendUnits)} units${need ? ` · <span class="bad">${need} need ordering</span>` : ""}`, "#/send")}
      ${card("Shipments being built", fmtN(F.drafts + F.working.n), `${fmtN(F.drafts)} drafts here · ${fmtN(F.working.n)} working at Amazon`, "#/shipping")}
      ${card("In transit / receiving", fmtN(F.inTransit.n + F.receiving.n), `${fmtN(F.inTransit.u + F.receiving.u)} units on the way · ${fmtN(F.closed30)} closed in 30 days`, "#/shipping")}
      ${card("Needs shipping", fmtN(F.lowStock), `${fmtN(F.oos)} selling items out of stock`, "#/inventory?f=low", F.lowStock ? "warn" : "")}</div>
      ${F.sendByStatus.length ? `<div class="card" style="margin-top:12px"><div class="row" style="flex-wrap:wrap;gap:8px"><span class="small muted">Send list lines by status:</span>${F.sendByStatus.sort((a, b) => b.n - a.n).map((x) => `${typeof sPill === "function" ? sPill(x.status) : esc(x.status)} <b>${x.n}</b>`).join(" ")}</div></div>` : ""}`);
  }
  if (d.purchasing) {
    const P = d.purchasing;
    html += sec("Purchasing", "", `<div class="grid g4">
      ${card("Open purchase orders", fmtN(P.open), `${fmt$0(P.openValue)} still to receive`, "#/purch-pos")}
      ${card("Draft POs", fmtN(P.drafts), "not sent yet", "#/purch-pos?tab=Draft")}
      ${card("Overdue", fmtN(P.overdue), "past their expected date", "#/purch-pos", P.overdue ? "bad" : "")}
      ${card("Need to order", fmtN(P.needOrder), "flagged on send lists", "#/purch-forecast", P.needOrder ? "warn" : "")}</div>`);
  }
  if (d.monitoring) {
    const M = d.monitoring;
    html += sec("Monitoring", "", `<div class="grid g3">
      ${card("FBA fee changes", fmtN(M.feeChanges7), "in the last 7 days", "#/fees")}
      ${card("Low-inventory fee", fmtN(M.lowInvFee), "SKUs paying it now", "#/fees", M.lowInvFee ? "warn" : "")}
      ${card("Seller count changes", fmtN(M.sellerChanges), "in the last 24 hours", "#/sellers")}</div>`);
  }
  el.innerHTML = html;
  if (d.sales && $("#ovc")) {
    const C = COLORS();
    chart($("#ovc"), { type: "bar", data: { labels: d.sales.daily.map((x) => dayShort(x.day)), datasets: [{ label: "Sales", data: d.sales.daily.map((x) => x.r), backgroundColor: C[0], borderRadius: 3 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => fmt$(c.raw) } } }, scales: { y: { ticks: { callback: (v) => fmt$0(v) } } } } });
  }
};

/** Bulk stock: download a count sheet, fill in counts, upload (set counts or add). */
async function stockUploadDialog(done) {
  const whs = await GET("/inv/warehouses");
  const act = whs.filter((w) => w.active);
  const m = modal(`<h2>Upload stock</h2>
    <div class="stack">
      <label class="opt-card"><input type="radio" name="sm" value="set" checked><div><b>Set counts (stock take)</b><div class="small muted">The number in the file <b>becomes</b> the stock for that product in that warehouse. Use this for your opening inventory and for stock counts. Blank counts are left alone.</div></div></label>
      <label class="opt-card"><input type="radio" name="sm" value="add"><div><b>Add to current stock</b><div class="small muted">The number in the file is <b>added</b> (or taken away if negative). For stock that arrived without a PO.</div></div></label>
    </div>
    <div class="form-grid" style="margin-top:10px">
      <label class="f">Count sheet for<select id="sw"><option value="">All warehouses</option>${act.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join("")}</select></label>
      <label class="f" style="grid-column:span 2">Note (shown on every movement)<input id="sn" placeholder="e.g. Opening stock Dec 2026"></label></div>
    <p class="small muted">Columns: <b>Product</b> (name as in Products), <b>Warehouse</b> (blank = ${esc(act.find((w) => w.is_default)?.name || "default")}), <b>Count</b>, and optional <b>UnitCost</b> (for units added — re-averages the cost; otherwise the product's average cost is used).</p>
    <div class="foot"><button id="sdl" style="margin-right:auto">Download count sheet</button><button data-close>Cancel</button><button class="primary" id="sup">Choose file…</button></div>`);
  $("#sdl", m.el).onclick = async () => {
    const wid = $("#sw", m.el).value;
    const rows = await GET("/inv/stock" + (wid ? "?warehouse=" + wid : ""));
    downloadCsv(`stock-count-${todayLA()}.csv`, ["Product", "Title", "Warehouse", "CurrentQty", "Count", "UnitCost"], rows.map((r) => [r.product, r.title || "", r.warehouse, r.qty, "", ""]));
  };
  $("#sup", m.el).onclick = () => {
    const mode = $("input[name=sm]:checked", m.el).value, note = $("#sn", m.el).value;
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".csv,.txt,text/csv";
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const r = await api("POST", "/inv/stock-import", { csv: await f.text(), mode, note });
        m.close();
        modal(`<h2>Stock ${mode === "set" ? "counts" : "added"}</h2>
          <p><b>${fmtN(r.changed)}</b> product${r.changed === 1 ? "" : "s"} changed · ${fmtN(r.same)} already right · ${fmtN(r.skipped)} skipped</p>
          <p>Net change: <b>${r.units > 0 ? "+" : ""}${fmtN(r.units)}</b> units · <b>${fmtC(r.value)}</b></p>
          ${r.errors.length ? `<div class="banner warn"><div class="txt">${r.errors.map(esc).join("<br>")}</div></div>` : ""}
          <div class="foot"><a class="btn" href="#/inv-moves">See stock movements</a><button class="primary" data-close>OK</button></div>`);
        done && done(r);
      } catch (e) { toast(e.message, true); }
    };
    inp.click();
  };
}

/** Paste "SKU qty" / "ASIN qty" lines into a send list (new or existing). */
function pasteToSendList(listId, done) {
  const today = new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
  const m = modal(`<h2>${listId ? "Paste products into this list" : "New send list"}</h2>
    ${listId ? "" : `<label class="f">List name<input id="pl-n" value="${esc(today)}"></label>`}
    <label class="f" style="margin-top:8px">One product per line — SKU or ASIN, then the quantity
      <textarea id="pl-t" rows="12" style="width:100%;font-family:ui-monospace,Menlo,Consolas,monospace" placeholder="MrM 4lb K Bag Pk 100 A  270&#10;B07D91971R  1500&#10;Dart 6JL case of 1000, 44"></textarea></label>
    <p class="small muted">Space, tab or comma before the quantity all work (copy two columns straight from a sheet). An ASIN with more than one SKU goes to its active FBA SKU that sells most. A SKU listed twice is added up.</p>
    <div id="pl-res"></div>
    <div class="foot"><button id="pl-chk" style="margin-right:auto">Check</button><button data-close>Cancel</button><button class="primary" id="pl-ok">${listId ? "Add to list" : "Create list"}</button></div>`, true);
  const show = (r, added) => {
    $("#pl-res", m.el).innerHTML = `${added ? `<div class="banner info"><div class="txt"><b>${added}</b></div></div>` : `<p class="small"><b>${r.items.length}</b> line${r.items.length === 1 ? "" : "s"} OK</p>`}
      ${r.picked?.length ? `<div class="banner info"><div class="txt small">${r.picked.map((p) => `<span class="mono">${esc(p.line)}</span> → <b>${esc(p.sku)}</b> <span class="faint">(1 of ${p.of} SKUs on that ASIN)</span>`).join("<br>")}</div></div>` : ""}
      ${r.bad?.length ? `<div class="banner warn"><div class="txt small"><b>${r.bad.length} line${r.bad.length === 1 ? "" : "s"} not added</b> — fix them in the box and add again:<br>${r.bad.map((b) => `<span class="mono">${esc(b.line)}</span> — ${esc(b.reason)}`).join("<br>")}</div></div>` : ""}`;
  };
  $("#pl-chk", m.el).onclick = async () => { try { show(await api("POST", "/send/check", { text: $("#pl-t", m.el).value })); } catch (e) { toast(e.message, true); } };
  $("#pl-ok", m.el).onclick = async () => {
    const text = $("#pl-t", m.el).value;
    if (!text.trim()) return toast("Paste some lines first.", true);
    try {
      const r = listId ? await api("POST", `/send/lists/${listId}/add`, { text }) : await api("POST", "/send/lists", { name: $("#pl-n", m.el).value, text });
      const msg = `${r.added} added${r.merged ? ` · ${r.merged} added onto lines already on the list` : ""}`;
      if (r.bad.length || r.picked.length) { show(r, msg); $("#pl-t", m.el).value = r.bad.map((b) => b.line).join("\n"); if (!listId) listId = r.id; $("#pl-ok", m.el).textContent = "Add to list"; done && done(r, true); }
      else { m.close(); toast(msg); done && done(r); }
    } catch (e) { toast(e.message, true); }
  };
}

// ---------------- Monitoring → Record ----------------
PAGES.records = async (el, params) => {
  let f = { asin: params.get("asin") || "", reminder: params.get("r") || (params.get("asin") ? "" : "due"), change: "", q: "", on: "" };
  let d = null;
  const sel = new Set();
  const load = async () => { d = await GET("/records" + qs({ asin: f.asin, reminder: f.reminder, change: f.change, q: f.q, on: f.on })); draw(); };
  const remCls = (r) => !r.reminder || r.done ? "" : r.reminder < d.today ? "bad" : r.reminder === d.today ? "warn" : "";
  const draw = () => {
    const C = d.counts;
    el.innerHTML = header("Record", "Every change made to an ASIN, with a reminder to follow up — manual price changes and image updates made here are added automatically",
      `<button id="set">Email &amp; settings</button><button id="dl">Download</button>${canEdit() ? `<button id="up">Upload</button><button class="primary" id="new">Add a change</button>` : ""}`) + `
      <div class="grid g4" style="margin-bottom:14px">
        <a class="kpi kpi-link" href="javascript:void 0" data-rf="due"><div class="l">Reminders due</div><div class="v ${C.due ? "bad" : ""}">${fmtN(C.due)}</div><div class="s">today and earlier, not done</div></a>
        <a class="kpi kpi-link" href="javascript:void 0" data-rf="today"><div class="l">Due today</div><div class="v">${fmtN(C.today)}</div><div class="s">${dayFmt(d.today)}</div></a>
        <a class="kpi kpi-link" href="javascript:void 0" data-rf="upcoming"><div class="l">Upcoming</div><div class="v">${fmtN(C.upcoming)}</div><div class="s">reminders still ahead</div></a>
        <a class="kpi kpi-link" href="javascript:void 0" data-rf=""><div class="l">All changes</div><div class="v">${fmtN(C.all)}</div><div class="s">the full history</div></a></div>
      <div class="card"><div class="filters">
        <label class="f">ASIN<input id="fa" placeholder="Type an ASIN to see its history" value="${esc(f.asin)}" style="width:220px"></label>
        <label class="f">Reminders<select id="fr">${[["", "All"], ["due", "Due (today & overdue)"], ["today", "Due today"], ["upcoming", "Upcoming"], ["on", "On a date…"]].map(([k, l]) => `<option value="${k}" ${k === f.reminder ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="f ${f.reminder === "on" ? "" : "hidden"}" id="fon-w">Reminder date<input type="date" id="fon" value="${esc(f.on)}"></label>
        <label class="f">Change<select id="fc"><option value="">All</option>${d.types.map((t) => `<option ${t === f.change ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label class="f" style="flex:1;min-width:180px">Search notes<input id="fq" value="${esc(f.q)}" placeholder="e.g. case, sale, 17.99"></label>
        ${f.asin || f.reminder || f.change || f.q ? `<button id="fx">Clear</button>` : ""}</div></div>
      ${f.asin && d.rows.length ? `<div class="card"><div class="row" style="gap:12px">${thumb(d.rows.find((r) => r.image)?.image, 44)}<div><b class="mono">${esc(f.asin)}</b> · ${fmtN(d.rows.length)} change${d.rows.length === 1 ? "" : "s"} since ${dayFmt(d.rows[d.rows.length - 1].day)}<div class="small muted">${esc(d.rows[0].title || "")}</div></div></div></div>` : ""}
      <div class="card hidden" id="selbar" style="position:sticky;top:8px;z-index:20;border-color:var(--brand-2)"><div class="row between"><b id="selcount"></b>
        <div class="row" style="gap:8px"><button id="sdone">Mark done</button><button id="ssn7">Remind again in 7 days</button><button id="sclr">Clear</button></div></div></div>
      <div class="card flush" id="t"></div>`;
    table($("#t"), [
      { k: "sel", l: "", noSort: 1, f: (r) => `<input type="checkbox" data-s="${r.id}" ${sel.has(r.id) ? "checked" : ""}>` },
      { k: "day", l: "Date", f: (r) => `<span class="small">${dayFmt(r.day)}</span>` },
      { k: "asin", l: "ASIN", f: (r) => `<a class="mono" href="javascript:void 0" data-asin="${esc(r.asin)}" title="${esc(r.title || "")}">${esc(r.asin)}</a><div class="tiny faint" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.title || "")}</div>` },
      { k: "change", l: "Change", f: (r) => `<span class="badge ${r.change === "Price" ? "info" : r.change === "Image" ? "good" : r.change === "Case" ? "warn" : ""}">${esc(r.change)}</span>${r.source === "system" ? ' <span class="tiny faint" title="Recorded automatically">auto</span>' : ""}` },
      { k: "note", l: "What changed", f: (r) => `<span class="small">${esc(r.note || "")}</span>` },
      { k: "reminder", l: "Reminder", f: (r) => r.reminder ? `<span class="small ${remCls(r)}">${dayFmt(r.reminder)}</span>${r.done ? ' <span class="badge good">done</span>' : ""}` : `<span class="faint small">—</span>` },
      { k: "act", l: "", noSort: 1, f: (r) => canEdit() ? `${r.reminder && !r.done ? `<button class="sm" data-dn="${r.id}">Done</button>` : r.done ? `<button class="sm" data-un="${r.id}">Undo</button>` : ""} <button class="sm" data-ed="${r.id}">Edit</button>` : "" },
    ], d.rows, { sort: f.reminder === "due" || f.reminder === "upcoming" ? "reminder" : "day", dir: f.reminder === "due" || f.reminder === "upcoming" ? 1 : -1, limit: 3000, empty: "Nothing here." , after: (t) => {
      $$("[data-asin]", t).forEach((a) => a.onclick = () => { f = { ...f, asin: a.dataset.asin, reminder: "" }; load(); });
      $$("[data-dn]", t).forEach((b) => b.onclick = async () => { await api("POST", `/records/${b.dataset.dn}/done`, { done: true }); load(); });
      $$("[data-un]", t).forEach((b) => b.onclick = async () => { await api("POST", `/records/${b.dataset.un}/done`, { done: false }); load(); });
      $$("[data-ed]", t).forEach((b) => b.onclick = () => edit(d.rows.find((r) => r.id === Number(b.dataset.ed))));
      $$("[data-s]", t).forEach((c) => c.onchange = () => { c.checked ? sel.add(Number(c.dataset.s)) : sel.delete(Number(c.dataset.s)); updSel(); });
    } });
    const updSel = () => { $("#selbar").classList.toggle("hidden", !sel.size); $("#selcount").textContent = `${sel.size} selected`; };
    updSel();
    $("#sclr").onclick = () => { sel.clear(); draw(); };
    $("#sdone").onclick = async () => { for (const id of sel) await api("POST", `/records/${id}/done`, { done: true }); sel.clear(); load(); };
    $("#ssn7").onclick = async () => { for (const id of sel) await api("POST", `/records/${id}/snooze`, { days: 7 }); sel.clear(); toast("Reminders moved 7 days ahead"); load(); };
    $$("[data-rf]").forEach((a) => a.onclick = () => { f = { asin: "", reminder: a.dataset.rf, change: "", q: "", on: "" }; load(); });
    $("#fa").onchange = () => { f.asin = $("#fa").value.trim().toUpperCase(); if (f.asin) f.reminder = ""; load(); };
    $("#fr").onchange = () => { f.reminder = $("#fr").value; if (f.reminder !== "on") load(); else { $("#fon-w").classList.remove("hidden"); } };
    $("#fon").onchange = () => { f.on = $("#fon").value; load(); };
    $("#fc").onchange = () => { f.change = $("#fc").value; load(); };
    $("#fq").onchange = () => { f.q = $("#fq").value.trim(); load(); };
    if ($("#fx")) $("#fx").onclick = () => { f = { asin: "", reminder: "", change: "", q: "", on: "" }; load(); };
    $("#dl").onclick = () => downloadCsv(`asin-record-${d.today}.csv`, ["Date", "ASIN", "Change", "Reminder", "Note", "Done", "Source", "SKU", "By"], d.rows.map((r) => [r.day, r.asin, r.change, r.reminder || "", r.note || "", r.done ? "yes" : "", r.source || "", r.sku || "", r.user || ""]));
    if ($("#new")) $("#new").onclick = () => edit({ asin: f.asin });
    if ($("#up")) $("#up").onclick = () => {
      const m = modal(`<h2>Upload changes</h2><p class="small">A CSV with columns <b>Date, ASIN, Change, Reminder, Note</b> (the same as your Changes sheet). Rows already in the record (same date, ASIN, change and note) are skipped.</p>
        <label class="chk"><input type="checkbox" id="upd" checked> Mark reminders that are already in the past as done</label>
        <div class="foot"><button id="ut" style="margin-right:auto">Download template</button><button data-close>Cancel</button><button class="primary" id="uf">Choose file…</button></div>`);
      $("#ut", m.el).onclick = () => downloadCsv("asin-record-template.csv", ["Date", "ASIN", "Change", "Reminder", "Note"], [[d.today, "B07D91971R", "Price", addDays(d.today, 7), "Made $11.99"]]);
      $("#uf", m.el).onclick = () => { const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".csv,.txt";
        inp.onchange = async () => { try { const r = await api("POST", "/records/import", { csv: await inp.files[0].text(), markPastDone: $("#upd", m.el).checked }); m.close(); toast(`${r.added} added · ${r.dupes} already there${r.errors.length ? " · " + r.errors.length + " problems" : ""}`, !!r.errors.length); load(); } catch (e) { toast(e.message, true); } };
        inp.click(); };
    };
    $("#set").onclick = () => {
      const S = d.settings;
      const m = modal(`<h2>Record settings</h2><div class="stack">
        <label class="chk"><input type="checkbox" id="rs-e" ${S.emailEnabled ? "checked" : ""}> Send the <b>Daily ASIN changes</b> email</label>
        <div class="form-grid"><label class="f">Send at (your time zone)<select id="rs-h">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${S.hour === h ? "selected" : ""}>${(h % 12 || 12) + (h < 12 ? " am" : " pm")}</option>`).join("")}</select></label>
          <label class="f">Default reminder (days after the change)<input id="rs-d" type="number" min="0" value="${S.defaultReminderDays}"></label></div>
        <label class="f">Send to (blank = the main alert email)<input id="rs-to" value="${esc(S.recipients.join(", "))}"></label>
        <label class="chk"><input type="checkbox" id="rs-p" ${S.autoPrice ? "checked" : ""}> Record price changes made in this system automatically (not the repricer)</label>
        <label class="chk"><input type="checkbox" id="rs-i" ${S.autoImage ? "checked" : ""}> Record image updates made in this system automatically</label></div>
        <div class="foot"><button id="rs-pv" style="margin-right:auto">Preview email</button><button id="rs-snd">Send now</button><button data-close>Cancel</button><button class="primary" id="rs-ok" ${canEdit() ? "" : "disabled"}>Save</button></div>`);
      const pl = () => ({ emailEnabled: $("#rs-e", m.el).checked, hour: Number($("#rs-h", m.el).value), defaultReminderDays: $("#rs-d", m.el).value, recipients: $("#rs-to", m.el).value, autoPrice: $("#rs-p", m.el).checked, autoImage: $("#rs-i", m.el).checked });
      $("#rs-ok", m.el).onclick = async () => { await api("PUT", "/records/settings", pl()); toast("Saved"); m.close(); load(); };
      $("#rs-pv", m.el).onclick = () => window.open("/api/records/email/preview", "_blank");
      $("#rs-snd", m.el).onclick = async () => { try { const r = await api("POST", "/records/email/send"); toast(`Sent (${r.count} reminders)`); } catch (e) { toast(e.message, true); } };
    };
  };
  const edit = (r) => {
    const quick = [3, 7, 14, 30, 60];
    const m = modal(`<h2>${r.id ? "Edit change" : "Add a change"}</h2><div class="form-grid">
      <label class="f">ASIN<input id="e-a" value="${esc(r.asin || "")}" placeholder="B0…" style="text-transform:uppercase"></label>
      <label class="f">Change<select id="e-c">${d.types.map((t) => `<option ${t === (r.change || "Price") ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label class="f">Date<input id="e-d" type="date" value="${esc(r.day || d.today)}"></label>
      <label class="f">Reminder<input id="e-r" type="date" value="${esc(r.id ? r.reminder || "" : addDays(d.today, d.settings.defaultReminderDays))}"></label>
      <label class="f" style="grid-column:1/-1">What changed<textarea id="e-n" rows="3" placeholder="e.g. Increased price from $16.99 to $17.99 ahead of Q4 fee · Case 23219246211">${esc(r.note || "")}</textarea></label></div>
      <div class="row small" style="gap:6px;flex-wrap:wrap"><span class="muted">Remind me in</span>${quick.map((q) => `<button class="sm" data-qd="${q}">${q} days</button>`).join("")}<button class="sm" data-qd="">No reminder</button></div>
      <div class="foot">${r.id ? `<button class="danger" id="e-x" style="margin-right:auto">Remove</button>` : ""}<button data-close>Cancel</button><button class="primary" id="e-ok">Save</button></div>`, true);
    $$("[data-qd]", m.el).forEach((b) => b.onclick = () => { $("#e-r", m.el).value = b.dataset.qd ? addDays($("#e-d", m.el).value || d.today, Number(b.dataset.qd)) : ""; });
    $("#e-ok", m.el).onclick = async () => {
      try { await api("POST", "/records", { id: r.id, asin: $("#e-a", m.el).value, change: $("#e-c", m.el).value, day: $("#e-d", m.el).value, reminder: $("#e-r", m.el).value, note: $("#e-n", m.el).value }); m.close(); toast("Saved"); load(); }
      catch (e) { toast(e.message, true); }
    };
    if ($("#e-x", m.el)) $("#e-x", m.el).onclick = async () => { if (await confirmBox("Remove this change?", "", "Remove")) { await api("DELETE", `/records/${r.id}`); m.close(); load(); } };
  };
  load();
};

// shared with public/scan.js (Warehouse scanning)
window.MM = { PAGES, state, GET, api, esc, toast, modal, confirmBox, fmtN, header, $, $$, loadBarcodes, boxLabelHtml };
boot();
})();
