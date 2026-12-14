/*
 * The panel shown on Amazon product pages.
 * Uses a shadow root so Amazon's CSS can't break it (and ours can't break Amazon).
 */
(function () {
  'use strict';
  if (window.__alaLoaded) return;
  window.__alaLoaded = true;

  const { parser, estimator } = window.ALA;
  const HOST = location.host;
  const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // re-fetch a variation after 12 hours
  const FETCH_CONCURRENCY = 3;
  const FETCH_DELAY_MS = 350;

  const hasStorage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  const state = {
    product: null,          // enriched current page
    variations: [],         // [{asin,label,status,data,error}]
    varsOpen: false,
    varsLoading: false,
    blocked: false,
    sort: { key: 'revenue', dir: -1 },
    open: true,
  };

  // ---------------- helpers ----------------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtInt = (n) => (n == null ? '—' : Math.round(n).toLocaleString());
  const fmtMoney = (n, cur = '$') => (n == null ? '—' : cur + Math.round(n).toLocaleString());
  const fmtPrice = (n, cur = '$') => (n == null ? '—' : cur + n.toFixed(2));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  }

  /** Adds the main rank, monthly units and revenue to parsed page data. */
  function enrich(p) {
    const ranks = (p.bsr && p.bsr.ranks) || [];
    // Prefer the rank in a top-level category; Amazon sometimes only shows subcategory ranks.
    const main = ranks.find((r) => estimator.isTopLevelCategory(r.category)) || ranks[0] || null;
    const isSubcategory = !!main && !estimator.isTopLevelCategory(main.category);
    const est = estimator.estimateMonthlyUnits(main && main.rank, main && main.category, HOST, {
      isSubcategory,
      boughtFloor: p.bought && p.bought.value,
    });
    const units = est ? est.units : null;
    const price = p.price ? p.price.value : null;
    return {
      ...p,
      mainRank: main ? main.rank : null,
      mainCategory: main ? main.category : null,
      subRanks: ranks.filter((r) => r !== main),
      rankIsSubcategory: isSubcategory,
      estimate: est,
      units,
      revenue: units != null && price != null ? units * price : null,
      currency: (p.price && p.price.currency) || (HOST.endsWith('.co.uk') ? '£' : '$'),
    };
  }

  // ---------------- cache ----------------
  const memCache = new Map();
  async function cacheGet(asin) {
    const key = `ala:${HOST}:${asin}`;
    if (memCache.has(key)) return memCache.get(key);
    if (!hasStorage) return null;
    const got = await chrome.storage.local.get(key);
    const v = got[key];
    if (v && Date.now() - v.t < CACHE_TTL_MS) {
      memCache.set(key, v.d);
      return v.d;
    }
    return null;
  }
  async function cacheSet(asin, data) {
    const key = `ala:${HOST}:${asin}`;
    memCache.set(key, data);
    if (hasStorage) {
      try { await chrome.storage.local.set({ [key]: { t: Date.now(), d: data } }); } catch { /* quota: ignore */ }
    }
  }

  // ---------------- fetching variations ----------------
  async function fetchVariation(asin) {
    const cached = await cacheGet(asin);
    if (cached) return cached;
    const res = await fetch(`https://${HOST}/dp/${asin}?th=1&psc=1`, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (parser.isBlockedPage(doc)) {
      const err = new Error('Amazon showed a robot check');
      err.blocked = true;
      throw err;
    }
    const p = parser.parseProduct(doc, `https://${HOST}/dp/${asin}`);
    // Keep only what we show, so the cache stays small.
    const slim = { asin, title: p.title, price: p.price, bsr: p.bsr, rating: p.rating, reviews: p.reviews, bought: p.bought, availability: p.availability };
    await cacheSet(asin, slim);
    return slim;
  }

  async function loadVariations(force = false) {
    if (state.varsLoading) return;
    state.varsLoading = true;
    state.blocked = false;
    const cur = state.product;
    const queue = state.variations.filter((v) => force || v.status !== 'done');
    if (force) for (const v of queue) { memCache.delete(`ala:${HOST}:${v.asin}`); if (hasStorage) chrome.storage.local.remove(`ala:${HOST}:${v.asin}`); }

    for (const v of queue) {
      if (v.asin === cur.asin) { v.status = 'done'; v.data = cur; }
      else v.status = 'pending';
    }
    render();

    const work = queue.filter((v) => v.status === 'pending');
    let i = 0;
    const worker = async () => {
      while (i < work.length && !state.blocked) {
        const v = work[i++];
        v.status = 'loading';
        render();
        try {
          v.data = enrich(await fetchVariation(v.asin));
          v.status = 'done';
        } catch (e) {
          v.status = 'error';
          v.error = e.message;
          if (e.blocked) state.blocked = true;
        }
        render();
        await sleep(FETCH_DELAY_MS);
      }
    };
    await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));
    state.varsLoading = false;
    render();
  }

  // ---------------- analysis ----------------
  function analyze() {
    if (!parser.isProductPage(document, location.href)) return false;
    const p = enrich(parser.parseProduct(document, location.href));
    const prevParent = state.product && state.product.parentAsin;
    state.product = p;
    // Keep loaded variation data when moving between variations of the same parent.
    if (!(prevParent && prevParent === p.parentAsin && state.variations.length)) {
      state.variations = p.variations.map((v) => ({ ...v, status: 'idle', data: null }));
    } else {
      const cur = state.variations.find((v) => v.asin === p.asin);
      if (cur) { cur.data = p; cur.status = 'done'; }
    }
    render();
    if (state.varsOpen) loadVariations();
    return true;
  }

  function variationSummary() {
    const done = state.variations.filter((v) => v.status === 'done' && v.data);
    const ranks = done.map((v) => v.data.mainRank).filter(Boolean);
    const sharedBsr = done.length >= 2 && ranks.length === done.length && new Set(ranks).size === 1;
    let units = 0, revenue = 0, anyUnits = false, anyRevenue = false;
    if (sharedBsr) {
      // Every variation shows the same rank: Amazon is ranking the parent, so count it once.
      const d = done[0].data;
      units = d.units; revenue = d.revenue; anyUnits = units != null; anyRevenue = revenue != null;
    } else {
      for (const v of done) {
        if (v.data.units != null) { units += v.data.units; anyUnits = true; }
        if (v.data.revenue != null) { revenue += v.data.revenue; anyRevenue = true; }
      }
    }
    return {
      loaded: done.length,
      total: state.variations.length,
      sharedBsr,
      units: anyUnits ? units : null,
      revenue: anyRevenue ? revenue : null,
    };
  }

  function sortedVariations() {
    const { key, dir } = state.sort;
    const val = (v) => {
      const d = v.data;
      switch (key) {
        case 'label': return (v.label || '').toLowerCase();
        case 'price': return d && d.price ? d.price.value : null;
        case 'bsr': return d ? d.mainRank : null;
        case 'units': return d ? d.units : null;
        case 'revenue': return d ? d.revenue : null;
        case 'reviews': return d ? d.reviews : null;
        default: return null;
      }
    };
    return [...state.variations].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1; // blanks always last
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }

  function toCsv() {
    const rows = [['Variation', 'ASIN', 'Parent ASIN', 'Price', 'BSR', 'Category', 'Est. monthly units', 'Est. monthly revenue', 'Bought past month (Amazon)', 'Rating', 'Reviews']];
    for (const v of sortedVariations()) {
      const d = v.data || {};
      rows.push([v.label, v.asin, state.product.parentAsin || '', d.price ? d.price.value : '', d.mainRank || '', d.mainCategory || '',
        d.units ?? '', d.revenue != null ? Math.round(d.revenue) : '', d.bought ? d.bought.text : '', d.rating ?? '', d.reviews ?? '']);
    }
    return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  }

  // ---------------- UI ----------------
  const hostEl = document.createElement('div');
  hostEl.id = 'ala-root';
  hostEl.style.cssText = 'all:initial;position:fixed;z-index:2147483646;top:90px;right:16px;';
  const shadow = hostEl.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${CSS()}</style><div id="app"></div>`;
  const app = shadow.getElementById('app');

  const copyBtn = (value, title = 'Copy') =>
    `<button class="copy" data-copy="${esc(value)}" title="${esc(title)}" aria-label="${esc(title)}">
       <svg viewBox="0 0 24 24" width="13" height="13"><path fill="currentColor" d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg>
     </button>`;

  function render() {
    if (!state.open) {
      app.innerHTML = `<button class="launcher" data-act="open" title="Open Listing Analyzer">📈 Sales</button>`;
      return;
    }
    const p = state.product;
    if (!p) { app.innerHTML = ''; return; }
    const cur = p.currency;
    const conf = p.estimate ? p.estimate.confidence : null;

    const subRanks = p.subRanks.map((r) => `<div class="subrank">#${fmtInt(r.rank)} in ${esc(r.category)}</div>`).join('');
    const hasVars = state.variations.length > 1;
    const sum = variationSummary();

    app.innerHTML = `
      <div class="panel">
        <header>
          <div class="brandmark">📈 Listing Analyzer</div>
          <div class="hdr-btns">
            <button data-act="refresh" title="Re-read this page">↻</button>
            <button data-act="close" title="Minimize">–</button>
          </div>
        </header>

        <div class="product">
          ${p.image ? `<img src="${esc(p.image)}" alt="">` : ''}
          <div>
            <div class="title" title="${esc(p.title)}">${esc(p.title || 'Untitled listing')}</div>
            ${p.brand ? `<div class="muted">${esc(p.brand)}</div>` : ''}
          </div>
        </div>

        <div class="cards">
          <div class="card">
            <div class="label">Monthly sales</div>
            <div class="big">${fmtInt(p.units)}<span class="unit"> units</span></div>
          </div>
          <div class="card">
            <div class="label">Monthly revenue</div>
            <div class="big">${fmtMoney(p.revenue, cur)}</div>
          </div>
        </div>
        <div class="estnote">
          ${p.estimate ? `Estimate from ${esc(p.estimate.source)} · <span class="conf conf-${conf}">${conf} confidence</span>`
            : 'No Best Sellers Rank on this page, so sales can\'t be estimated.'}
          ${p.bought ? `<div class="badge">Amazon: ${esc(p.bought.text)}</div>` : ''}
        </div>

        <section>
          <div class="label">Best Sellers Rank</div>
          ${p.mainRank ? `<div class="rank">#${fmtInt(p.mainRank)} <span>in ${esc(p.mainCategory)}</span></div>${subRanks}`
            : '<div class="muted">Not shown on this page</div>'}
        </section>

        <section class="rows">
          <div class="row"><span>Price</span><b>${p.price ? fmtPrice(p.price.value, cur) : '—'}</b></div>
          <div class="row"><span>Rating</span><b>${p.rating ? `${p.rating} ★` : '—'} <span class="muted">(${fmtInt(p.reviews)} ratings)</span></b></div>
          <div class="row"><span>ASIN</span><b class="mono">${esc(p.asin)} ${copyBtn(p.asin, 'Copy ASIN')}</b></div>
          <div class="row"><span>Parent ASIN</span><b class="mono">${p.parentAsin ? `${esc(p.parentAsin)} ${copyBtn(p.parentAsin, 'Copy parent ASIN')}` : '<span class="muted">No variations</span>'}</b></div>
        </section>

        ${hasVars ? `
        <section class="vars">
          <button class="vars-toggle" data-act="toggle-vars">
            <span class="chev ${state.varsOpen ? 'open' : ''}">▸</span>
            Variations (${state.variations.length})
            ${state.varsLoading ? `<span class="muted"> · loading ${sum.loaded}/${sum.total}…</span>` : ''}
          </button>
          ${state.varsOpen ? renderVariations(sum, cur) : ''}
        </section>` : ''}
      </div>`;
  }

  function renderVariations(sum, cur) {
    const maxRev = Math.max(0, ...state.variations.map((v) => (v.data && v.data.revenue) || 0));
    const head = (key, label) => {
      const active = state.sort.key === key;
      return `<th data-sort="${key}" class="${active ? 'active' : ''}">${label}${active ? (state.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`;
    };
    const rows = sortedVariations().map((v) => {
      const d = v.data;
      const isCur = v.asin === state.product.asin;
      let cells;
      if (v.status === 'done' && d) {
        const share = maxRev && d.revenue ? (d.revenue / maxRev) * 100 : 0;
        cells = `
          <td>${d.price ? fmtPrice(d.price.value, cur) : '<span class="muted">n/a</span>'}</td>
          <td title="${esc(d.mainCategory || '')}">${d.mainRank ? '#' + fmtInt(d.mainRank) : '—'}</td>
          <td>${fmtInt(d.units)}${d.bought ? `<div class="tiny" title="${esc(d.bought.text)}">${esc(d.bought.text.replace(/\s*in past month/i, '/mo'))}</div>` : ''}</td>
          <td class="rev">${fmtMoney(d.revenue, cur)}<div class="bar"><i style="width:${share.toFixed(1)}%"></i></div></td>`;
      } else if (v.status === 'error') {
        cells = `<td colspan="4" class="err">Couldn't load (${esc(v.error)})</td>`;
      } else {
        cells = `<td colspan="4" class="muted">${v.status === 'loading' ? 'Loading…' : v.status === 'pending' ? 'Queued' : ''}</td>`;
      }
      return `<tr class="${isCur ? 'cur' : ''}">
        <td class="vlabel"><a href="/dp/${esc(v.asin)}?th=1&psc=1" title="${esc(v.label)}">${esc(v.label || v.asin)}</a>
          <div class="mono tiny">${esc(v.asin)} ${copyBtn(v.asin, 'Copy ASIN')}</div></td>
        ${cells}
      </tr>`;
    }).join('');

    return `
      <div class="totals">
        <div><div class="label">All variations · units/mo</div><div class="mid">${fmtInt(sum.units)}</div></div>
        <div><div class="label">All variations · revenue/mo</div><div class="mid">${fmtMoney(sum.revenue, cur)}</div></div>
      </div>
      ${sum.sharedBsr ? '<div class="warn">Every variation shows the same BSR, so Amazon is ranking the parent listing. The total counts it once; per-variation numbers here are the whole listing, not each variation.</div>' : ''}
      ${sum.loaded < sum.total ? `<div class="muted small">Totals include ${sum.loaded} of ${sum.total} variations.</div>` : ''}
      ${state.blocked ? '<div class="warn">Amazon showed a robot check, so loading stopped. Open any Amazon page, solve the check, then press Reload.</div>' : ''}
      <div class="muted small0">Per month · click a column to sort · yellow row = this page</div>
      <div class="tablewrap">
        <table>
          <thead><tr>${head('label', 'Variation')}${head('price', 'Price')}${head('bsr', 'BSR')}${head('units', 'Units')}${head('revenue', 'Revenue')}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="var-actions">
        <button data-act="copy-csv">Copy as CSV</button>
        <button data-act="copy-asins">Copy all ASINs</button>
        <button data-act="reload-vars" ${state.varsLoading ? 'disabled' : ''}>Reload</button>
      </div>`;
  }

  shadow.addEventListener('click', async (e) => {
    const t = e.target.closest('button, th[data-sort]');
    if (!t) return;
    if (t.dataset.copy != null) {
      e.preventDefault();
      await copyText(t.dataset.copy);
      flash(t);
      return;
    }
    if (t.dataset.sort) {
      const key = t.dataset.sort;
      state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: key === 'label' || key === 'bsr' ? 1 : -1 };
      render();
      return;
    }
    switch (t.dataset.act) {
      case 'close': state.open = false; render(); break;
      case 'open': state.open = true; if (!state.product) analyze(); render(); break;
      case 'refresh': analyze(); break;
      case 'toggle-vars':
        state.varsOpen = !state.varsOpen;
        render();
        if (state.varsOpen) loadVariations();
        break;
      case 'reload-vars': loadVariations(true); break;
      case 'copy-csv': await copyText(toCsv()); flash(t, 'Copied!'); break;
      case 'copy-asins': await copyText(state.variations.map((v) => v.asin).join('\n')); flash(t, 'Copied!'); break;
    }
  });

  function flash(btn, text) {
    btn.classList.add('ok');
    const old = btn.innerHTML;
    if (text) btn.textContent = text;
    setTimeout(() => { btn.classList.remove('ok'); if (text) btn.innerHTML = old; }, 1100);
  }

  // Messages from the toolbar popup.
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (msg && msg.type === 'ala-show') {
        state.open = true;
        const ok = analyze();
        reply({ ok });
      }
    });
  }

  // ---------------- start ----------------
  async function start() {
    if (!parser.isProductPage(document, location.href)) return;
    let autoShow = true;
    try { if (chrome.storage && chrome.storage.sync) autoShow = (await chrome.storage.sync.get({ autoShow: true })).autoShow; } catch { /* ignore */ }
    state.open = autoShow;
    document.documentElement.appendChild(hostEl);
    analyze();

    // Picking a different color/size swaps the page in place; follow it.
    let lastAsin = state.product && state.product.asin;
    let lastUrl = location.href;
    setInterval(() => {
      const asinNow = (document.querySelector('input#ASIN') || {}).value || parser.asinFromUrl(location.href);
      if (asinNow !== lastAsin || location.href !== lastUrl) {
        lastAsin = asinNow;
        lastUrl = location.href;
        setTimeout(analyze, 900); // let Amazon finish swapping the page
      }
    }, 1000);
  }

  function CSS() {
    return `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    button { font: inherit; cursor: pointer; }
    .launcher { background:#0f172a; color:#fff; border:0; border-radius:20px; padding:8px 14px; font-size:13px; font-weight:600; box-shadow:0 4px 14px rgba(0,0,0,.25); }
    .panel { width: 420px; max-height: calc(100vh - 110px); overflow-y: auto; background:#fff; color:#0f172a; border-radius:12px;
      box-shadow: 0 10px 40px rgba(15,23,42,.25), 0 0 0 1px rgba(15,23,42,.08); font-size:13px; line-height:1.35; }
    header { display:flex; justify-content:space-between; align-items:center; padding:10px 12px; background:#0f172a; color:#fff;
      border-radius:12px 12px 0 0; position:sticky; top:0; z-index:2; }
    .brandmark { font-weight:700; font-size:13px; letter-spacing:.2px; }
    .hdr-btns button { background:rgba(255,255,255,.12); color:#fff; border:0; width:24px; height:24px; border-radius:6px; margin-left:4px; font-size:14px; line-height:1; }
    .hdr-btns button:hover { background:rgba(255,255,255,.25); }
    .product { display:flex; gap:10px; padding:12px; align-items:flex-start; }
    .product img { width:48px; height:48px; object-fit:contain; border-radius:6px; border:1px solid #e2e8f0; background:#fff; flex:none; }
    .title { font-weight:600; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .muted { color:#64748b; font-weight:400; }
    .small { font-size:11px; padding:0 12px 6px; }
    .small0 { font-size:11px; margin-top:4px; }
    .label { font-size:11px; text-transform:uppercase; letter-spacing:.5px; color:#64748b; font-weight:600; margin-bottom:3px; }
    .cards { display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:0 12px; }
    .card { background:#f1f5f9; border-radius:10px; padding:10px; }
    .big { font-size:22px; font-weight:800; color:#0f172a; }
    .unit { font-size:12px; font-weight:500; color:#64748b; }
    .estnote { padding:6px 12px 2px; font-size:11px; color:#64748b; }
    .conf { font-weight:600; }
    .conf-high { color:#15803d; } .conf-medium { color:#b45309; } .conf-low { color:#b91c1c; }
    .badge { display:inline-block; margin-top:6px; background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 8px; border-radius:999px; font-weight:600; font-size:11px; }
    section { padding:10px 12px; border-top:1px solid #f1f5f9; margin-top:8px; }
    .rank { font-size:16px; font-weight:700; } .rank span { font-size:13px; font-weight:500; color:#334155; }
    .subrank { color:#475569; font-size:12px; margin-top:2px; }
    .rows .row { display:flex; justify-content:space-between; align-items:center; padding:3px 0; }
    .rows .row > span { color:#64748b; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight:600; }
    .copy { border:1px solid #cbd5e1; background:#fff; color:#475569; border-radius:5px; width:22px; height:20px; padding:0; vertical-align:middle;
      display:inline-flex; align-items:center; justify-content:center; margin-left:4px; }
    .copy:hover { background:#f1f5f9; color:#0f172a; }
    .copy.ok, button.ok { background:#dcfce7 !important; border-color:#86efac !important; color:#15803d !important; }
    .vars-toggle { width:100%; text-align:left; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; font-weight:700; color:#0f172a; }
    .vars-toggle:hover { background:#f1f5f9; }
    .chev { display:inline-block; transition:transform .15s; margin-right:4px; } .chev.open { transform:rotate(90deg); }
    .totals { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin:10px 0 6px; }
    .totals > div { background:#eff6ff; border-radius:8px; padding:8px; }
    .mid { font-size:17px; font-weight:800; }
    .warn { background:#fffbeb; border:1px solid #fde68a; color:#92400e; padding:6px 8px; border-radius:6px; font-size:11px; margin:6px 0; }
    .tablewrap { margin-top:6px; border:1px solid #e2e8f0; border-radius:8px; overflow:hidden; }
    table { width:100%; border-collapse:collapse; font-size:12px; }
    th { background:#f8fafc; text-align:left; font-size:10px; text-transform:uppercase; letter-spacing:.3px; color:#64748b; padding:6px 5px; cursor:pointer; user-select:none; white-space:nowrap; position:sticky; top:0; }
    th.active { color:#1d4ed8; }
    td { padding:6px 5px; border-top:1px solid #f1f5f9; vertical-align:top; }
    tr.cur td { background:#fefce8; }
    .vlabel { max-width:130px; }
    .vlabel a { color:#0f172a; text-decoration:none; font-weight:600; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .vlabel a:hover { color:#1d4ed8; text-decoration:underline; }
    .tiny { font-size:10.5px; color:#64748b; font-weight:500; margin-top:2px; white-space:nowrap; }
    .tiny .copy { width:18px; height:16px; }
    .rev { font-weight:700; white-space:nowrap; }
    .bar { height:4px; background:#e2e8f0; border-radius:2px; margin-top:4px; overflow:hidden; }
    .bar i { display:block; height:100%; background:linear-gradient(90deg,#3b82f6,#22c55e); }
    .err { color:#b91c1c; font-size:11px; }
    .var-actions { display:flex; gap:6px; margin-top:8px; }
    .var-actions button { flex:1; background:#fff; border:1px solid #cbd5e1; border-radius:6px; padding:6px; font-size:12px; font-weight:600; color:#0f172a; }
    .var-actions button:hover { background:#f1f5f9; }
    .var-actions button:disabled { opacity:.5; cursor:default; }
    `;
  }

  start();
})();
