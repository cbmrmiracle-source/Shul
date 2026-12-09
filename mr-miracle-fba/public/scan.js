// FBA → Warehouse scanning: full-screen tablet mode for packing FBA boxes by scanning.
// Flow: pick an open shipment (remembered) → home: choose a box size → scan items into the box → Close box
// (weight) → the box is saved on the shipment and its thermal label prints → back to home.
(() => {
  const { PAGES, state, GET, api, esc, toast, modal, confirmBox, fmtN, header, $, $$, loadBarcodes, boxLabelHtml } = window.MM;
  const LS = "mm-scan", LS_BOX = "mm-scan-box";
  const AVERY = { w: 4, h: 3.333, top: 0.5, left: 0.156, gapX: 0.188, gapY: 0, start: 1 };
  const ls = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

  // short beeps so the packer knows without looking
  let actx = null;
  const beep = (ok) => {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = ok ? "sine" : "square"; o.frequency.value = ok ? 1320 : 220; g.gain.value = ok ? 0.15 : 0.2;
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (ok ? 0.08 : 0.45));
    } catch { /* no audio */ }
    if (!ok && navigator.vibrate) navigator.vibrate(300);
  };

  // print a document through a hidden frame (no pop-up window to allow on the tablet)
  const printHtml = (html) => new Promise((res) => {
    $$("iframe.scan-print").forEach((f) => f.remove());
    const f = document.createElement("iframe");
    f.className = "scan-print"; f.style.cssText = "position:fixed;right:0;bottom:0;width:4in;height:6in;border:0;opacity:0;pointer-events:none";
    document.body.appendChild(f);
    const d = f.contentWindow.document; d.open(); d.write(html); d.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { /* ignore */ } res(); }, 350);
  });

  PAGES.scan = async (el) => {
    let cfg = await GET("/ship/scan/config");
    if (!cfg.enabled) { el.innerHTML = header("Warehouse scanning") + `<div class="banner warn"><div class="txt">Warehouse scanning is turned off. An admin can turn it on in Settings → Warehouse scanning.</div></div>`; return; }
    let sel = ls.get(LS, null);        // { plan, sid }
    let view = null;                   // shipment view from the server
    let box = ls.get(LS_BOX, null);    // open box: { plan, sid, size, length, width, height, items: {msku: qty}, log: [] }
    if (box && (!sel || box.plan !== sel.plan || box.sid !== sel.sid)) box = null;
    let lastBox = null;                // { index, boxNo, items } of the box closed last
    let msg = null;                    // { ok, text } — the last scan result
    let screen = "pick";
    let busy = false;
    const saveBox = () => ls.set(LS_BOX, box);
    const itemOf = (msku) => view.items.find((i) => i.msku === msku);
    const inBox = (msku) => (box?.items[msku] || 0);
    const left = (it) => it.quantity - it.boxed - inBox(it.msku);
    const boxUnits = () => Object.values(box?.items || {}).reduce((a, n) => a + n, 0);

    const fs = () => document.fullscreenElement;
    const goFull = () => { const r = document.documentElement; if (!fs() && r.requestFullscreen) r.requestFullscreen().catch(() => {}); };
    const leave = () => { if (fs()) document.exitFullscreen().catch(() => {}); location.hash = "#/shipping"; };

    const top = (title, sub, extra = "") => `<div class="sc-top"><div><div class="sc-title">${title}</div>${sub ? `<div class="sc-sub">${sub}</div>` : ""}</div>
      <div class="sc-actions">${extra}<button class="sc-btn ghost" id="sc-full" title="Full screen">⛶</button><button class="sc-btn ghost" id="sc-exit">Exit</button></div></div>`;
    const bindTop = () => { $("#sc-full", el).onclick = () => (fs() ? document.exitFullscreen() : goFull()); $("#sc-exit", el).onclick = leave; };
    const img = (u) => u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<div class="sc-noimg"></div>`;

    // ---------- 1. pick a shipment ----------
    const drawPick = async () => {
      screen = "pick";
      el.innerHTML = `<div class="sc">${top("Warehouse scanning", "Choose the shipment you're packing")}<div class="sc-body"><div class="loading"><span class="spinner"></span></div></div></div>`; bindTop();
      let list = [];
      try { list = await GET("/ship/scan/shipments"); } catch (e) { $(".sc-body", el).innerHTML = `<div class="banner bad"><div class="txt">${esc(e.message)}</div></div>`; return; }
      $(".sc-body", el).innerHTML = list.length ? `<div class="sc-grid">${list.map((s, i) => `<button class="sc-card" data-pick="${i}">
          <div class="sc-card-t">${esc(s.confirmationId || s.shipmentId)} → ${esc(s.warehouse)}</div>
          <div class="sc-card-s">${esc(s.name || s.planName)}</div>
          <div class="sc-prog"><div style="width:${s.units ? Math.round(s.boxed / s.units * 100) : 0}%"></div></div>
          <div class="sc-card-s">${fmtN(s.boxed)} of ${fmtN(s.units)} units boxed · ${s.boxes} box${s.boxes === 1 ? "" : "es"} · ${s.skus} SKU${s.skus === 1 ? "" : "s"}</div></button>`).join("")}</div>`
        : `<div class="sc-empty">No shipments are being boxed right now.<br><span>A shipment shows here once its warehouses are confirmed (Shipping → step "Boxes").</span></div>`;
      $$("[data-pick]", el).forEach((b) => b.onclick = () => { const s = list[+b.dataset.pick]; sel = { plan: s.planId, sid: s.shipmentId }; ls.set(LS, sel); goFull(); load(); });
    };

    const load = async () => {
      try { view = await GET(`/ship/scan/shipment?plan=${sel.plan}&sid=${encodeURIComponent(sel.sid)}`); }
      catch (e) { toast(e.message, true); sel = null; ls.set(LS, null); box = null; saveBox(); return drawPick(); }
      if (box) drawPack(); else drawHome();
    };

    // ---------- 2. home: pick a box size ----------
    const drawHome = () => {
      screen = "home"; msg = null;
      const units = view.items.reduce((a, i) => a + i.quantity, 0), boxed = view.items.reduce((a, i) => a + Math.min(i.quantity, i.boxed), 0);
      const sh = view.shipment;
      const c = cfg.custom || { length: 5, width: 5, height: 5 };
      el.innerHTML = `<div class="sc">${top(`${esc(sh.confirmationId || sh.shipmentId)} → ${esc(sh.warehouse)}`, `${esc(sh.name || view.planName)} · ${fmtN(boxed)} of ${fmtN(units)} units boxed · ${view.boxes} box${view.boxes === 1 ? "" : "es"}`,
        `<button class="sc-btn ghost" id="sc-change">Change shipment</button>`)}
        <div class="sc-body">
          <div class="sc-prog big"><div style="width:${units ? Math.round(boxed / units * 100) : 0}%"></div></div>
          ${lastBox ? `<div class="sc-last">Box ${lastBox.boxNo} closed (${lastBox.units} units). <button class="sc-btn ghost sm" id="sc-reprint">Reprint label</button><button class="sc-btn ghost sm" id="sc-undo">Undo box</button></div>` : ""}
          ${boxed >= units ? `<div class="sc-done">✓ Everything in this shipment is boxed. The office can now submit the box content on the Shipping page.</div>` : ""}
          <h2 class="sc-h">Select box size</h2>
          <div class="sc-sizes">
            ${cfg.sizes.map((z, i) => `<button class="sc-size" data-size="${i}"><div class="sc-size-n">${/^\d+$/.test(z.name) ? `Size ${esc(z.name)}` : esc(z.name)}</div><div class="sc-size-d">${z.length} × ${z.width} × ${z.height} in</div></button>`).join("")}
            <div class="sc-size custom"><div class="sc-size-n">Custom</div>
              <div class="sc-dims"><input type="number" inputmode="decimal" id="cu-l" value="${c.length}"><span>×</span><input type="number" inputmode="decimal" id="cu-w" value="${c.width}"><span>×</span><input type="number" inputmode="decimal" id="cu-h" value="${c.height}"><span>in</span></div>
              <button class="sc-btn primary" id="cu-go">Start custom box</button></div>
          </div>
          <h2 class="sc-h">Left to pack</h2>
          <div class="sc-items">${view.items.map((it) => { const l = it.quantity - it.boxed; return `<div class="sc-item ${l <= 0 ? "done" : ""}">${img(it.image)}<div class="sc-item-t"><div>${esc(it.title)}</div><div class="sc-mono">${esc(it.msku)} · ${esc(it.fnsku)}</div></div><div class="sc-item-q"><b>${l <= 0 ? "✓" : fmtN(l)}</b><span>${l <= 0 ? "done" : `of ${fmtN(it.quantity)}`}</span></div></div>`; }).join("")}</div>
        </div></div>`;
      bindTop();
      $("#sc-change", el).onclick = () => { sel = null; ls.set(LS, null); drawPick(); };
      const start = (size, d) => { box = { plan: sel.plan, sid: sel.sid, size, length: d.length, width: d.width, height: d.height, items: {}, log: [] }; saveBox(); drawPack(); };
      $$("[data-size]", el).forEach((b) => b.onclick = () => { const z = cfg.sizes[+b.dataset.size]; start(z.name, z); });
      $("#cu-go", el).onclick = () => {
        const d = { length: +$("#cu-l", el).value, width: +$("#cu-w", el).value, height: +$("#cu-h", el).value };
        if (!(d.length > 0 && d.width > 0 && d.height > 0)) return toast("Enter the box length, width and height.", true);
        if (Math.max(d.length, d.width, d.height) > 25) return toast("Amazon boxes can't be longer than 25 inches on any side.", true);
        start("Custom", d);
      };
      if ($("#sc-reprint", el)) $("#sc-reprint", el).onclick = () => printBox(lastBox.index, lastBox.items, true);
      if ($("#sc-undo", el)) $("#sc-undo", el).onclick = async () => {
        if (!(await confirmBox("Undo the last box?", `<p>Box ${lastBox.boxNo} will be removed from the shipment and its ${lastBox.units} units go back to "left to pack". Throw away its label.</p>`, "Undo box"))) return;
        try { await api("POST", "/ship/scan/undo", { plan: sel.plan, sid: sel.sid, index: lastBox.index }); lastBox = null; toast("Box removed."); load(); } catch (e) { toast(e.message, true); }
      };
    };

    // ---------- 3. pack: scan items into the box ----------
    const drawPack = () => {
      screen = "pack";
      const sh = view.shipment;
      const rows = Object.entries(box.items).filter(([, n]) => n > 0);
      const lastM = box.log[box.log.length - 1];
      el.innerHTML = `<div class="sc">${top(`Packing a box — ${esc(box.size)} (${box.length} × ${box.width} × ${box.height} in)`, `${esc(sh.confirmationId || sh.shipmentId)} → ${esc(sh.warehouse)} · next box is #${view.boxes + 1}`)}
        <div class="sc-body pack">
          <div class="sc-msg ${msg ? (msg.ok ? "ok" : "bad") : "idle"}">${msg ? esc(msg.text) : "Scan an item to put it in the box"}</div>
          <div class="sc-cols">
            <div class="sc-box">
              <div class="sc-box-h"><span>In this box</span><b>${fmtN(boxUnits())} unit${boxUnits() === 1 ? "" : "s"}</b></div>
              ${rows.length ? rows.map(([m, n]) => { const it = itemOf(m) || { title: m, msku: m }; return `<div class="sc-item ${m === lastM ? "hot" : ""}">${img(it.image)}<div class="sc-item-t"><div>${esc(it.title)}</div><div class="sc-mono">${esc(m)} · ${esc(it.fnsku || "")}</div></div>
                <div class="sc-qty"><button class="sc-btn ghost" data-dec="${esc(m)}">−</button><b>${n}</b><button class="sc-btn ghost" data-inc="${esc(m)}">+</button></div></div>`; }).join("")
                : `<div class="sc-empty small">Empty box. Scan the first item.</div>`}
            </div>
            <div class="sc-left">
              <div class="sc-box-h"><span>Left in shipment</span></div>
              ${view.items.map((it) => { const l = left(it); return `<div class="sc-mini ${l <= 0 ? "done" : ""}"><span>${esc(it.title.slice(0, 48))}</span><b>${l <= 0 ? "✓" : fmtN(l)}</b></div>`; }).join("")}
            </div>
          </div>
          <input id="sc-in" class="sc-in" inputmode="none" autocomplete="off" aria-label="Scanner input" placeholder="Scanner input / type a code + Enter">
        </div>
        <div class="sc-foot"><button class="sc-btn ghost big" id="sc-cancel">Cancel box</button><button class="sc-btn ghost big" id="sc-hand">Add by hand</button><button class="sc-btn go big" id="sc-close" ${rows.length ? "" : "disabled"}>Close box</button></div></div>`;
      bindTop();
      const inp = $("#sc-in", el);
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const v = inp.value; inp.value = ""; if (v.trim()) onScan(v); } };
      const keepFocus = () => { if (screen === "pack" && !document.querySelector(".modal-bg") && document.activeElement !== inp) inp.focus({ preventScroll: true }); };
      inp.onblur = () => setTimeout(keepFocus, 50); keepFocus();
      $$("[data-inc]", el).forEach((b) => b.onclick = () => addUnits(b.dataset.inc, 1));
      $$("[data-dec]", el).forEach((b) => b.onclick = () => { const m = b.dataset.dec; box.items[m] = Math.max(0, (box.items[m] || 0) - 1); if (!box.items[m]) delete box.items[m]; msg = { ok: true, text: `Took one out: ${itemOf(m)?.title || m}` }; saveBox(); drawPack(); });
      $("#sc-cancel", el).onclick = async () => {
        if (boxUnits() && !(await confirmBox("Cancel this box?", `<p>The ${boxUnits()} scanned units are taken off this box (nothing is saved).</p>`, "Cancel box"))) return;
        box = null; saveBox(); drawHome();
      };
      $("#sc-hand", el).onclick = addByHand;
      $("#sc-close", el).onclick = closeBox;
    };

    const addUnits = (msku, n) => {
      const it = itemOf(msku);
      if (!it) { beep(false); msg = { ok: false, text: `${msku} isn't in this shipment.` }; return drawPack(); }
      if (!cfg.overScan && left(it) < n) { beep(false); msg = { ok: false, text: `All ${fmtN(it.quantity)} of "${it.title.slice(0, 50)}" are already packed — don't put this one in.` }; return drawPack(); }
      box.items[msku] = (box.items[msku] || 0) + n; box.log.push(msku);
      beep(true); msg = { ok: true, text: `+${n}  ${it.title.slice(0, 70)}  (${box.items[msku]} in box)` };
      saveBox(); drawPack();
    };

    const onScan = (raw) => {
      if (busy || screen !== "pack") return;
      const code = String(raw).trim().toUpperCase().replace(/\s+/g, "");
      const vs = [code]; if (/^\d{12}$/.test(code)) vs.push("0" + code); if (/^0\d{12}$/.test(code)) vs.push(code.slice(1));
      const msku = vs.map((v) => view.codes[v]).find(Boolean);
      if (msku) return addUnits(msku, 1);
      beep(false);
      if (!cfg.learnCodes) { msg = { ok: false, text: `Barcode ${code} isn't in this shipment.` }; return drawPack(); }
      // unknown code: let the packer say which item it is (remembered for next time)
      const m = modal(`<h2>Unknown barcode</h2><p><span class="mono">${esc(code)}</span> isn't known for this shipment. If it's one of these items, tap it — the barcode is remembered from now on. Otherwise cancel and check the item.</p>
        <div class="sc-pick">${view.items.map((it) => `<button class="sc-pickrow" data-learn="${esc(it.msku)}">${img(it.image)}<span><b>${esc(it.title.slice(0, 80))}</b><br><span class="sc-mono">${esc(it.msku)} · ${esc(it.fnsku)}</span></span></button>`).join("")}</div>
        <div class="foot"><button data-close>Cancel — not in this shipment</button></div>`, true);
      $$("[data-learn]", m.el).forEach((b) => b.onclick = async () => {
        const sku = b.dataset.learn;
        try { await api("POST", "/ship/scan/learn", { code, sku }); view.codes[code] = sku; } catch (e) { toast(e.message, true); }
        m.close(); addUnits(sku, 1);
      });
      $$("[data-close]", m.el).forEach((b) => b.addEventListener("click", () => { msg = { ok: false, text: `Barcode ${code} not added.` }; drawPack(); }));
    };

    const addByHand = () => {
      const m = modal(`<h2>Add by hand</h2><p class="small muted">For items you can't scan. Tap an item, choose how many.</p>
        <div class="sc-pick">${view.items.map((it) => `<div class="sc-pickrow">${img(it.image)}<span style="flex:1"><b>${esc(it.title.slice(0, 80))}</b><br><span class="sc-mono">${esc(it.msku)} · ${fmtN(left(it))} left</span></span>
          <input type="number" inputmode="numeric" min="1" value="1" data-hq="${esc(it.msku)}" style="width:80px"><button class="sc-btn primary" data-hand="${esc(it.msku)}">Add</button></div>`).join("")}</div>
        <div class="foot"><button data-close>Done</button></div>`, true);
      $$("[data-hand]", m.el).forEach((b) => b.onclick = () => { const k = b.dataset.hand, n = Math.max(1, Math.round(+$(`[data-hq="${CSS.escape(k)}"]`, m.el).value || 1)); m.close(); addUnits(k, n); });
    };

    const closeBox = async () => {
      if (busy || !boxUnits()) return;
      let weight = null;
      if (cfg.askWeight) {
        const w0 = view.lastWeights?.[box.size] ?? cfg.sizes.find((z) => z.name === box.size)?.weight ?? cfg.defaultWeight ?? "";
        weight = await new Promise((res) => {
          const m = modal(`<h2>Box weight</h2><p>${fmtN(boxUnits())} units in a ${esc(box.size)} box. Weigh the box and enter the weight.</p>
            <label class="f">Weight (lb)<input id="bw" class="sc-weight" type="number" inputmode="decimal" step="0.1" min="0.1" max="50" value="${w0}"></label>
            <div class="foot"><button data-close>Back</button><button class="sc-btn go" id="bw-ok">Close box &amp; print label</button></div>`);
          const i = $("#bw", m.el); setTimeout(() => { i.focus(); i.select(); }, 50);
          const ok = () => { const v = +i.value; if (!(v > 0 && v <= 50)) return toast("Enter a weight between 0.1 and 50 lb.", true); m.close(); res(v); };
          $("#bw-ok", m.el).onclick = ok; i.onkeydown = (e) => { if (e.key === "Enter") ok(); };
          $$("[data-close]", m.el).forEach((b) => b.addEventListener("click", () => res(undefined)));
        });
        if (weight === undefined) return drawPack();
      } else weight = cfg.sizes.find((z) => z.name === box.size)?.weight ?? cfg.defaultWeight ?? null;
      busy = true;
      const items = Object.entries(box.items).filter(([, n]) => n > 0).map(([msku, qty]) => ({ msku, qty }));
      try {
        const r = await api("POST", "/ship/scan/box", { plan: sel.plan, sid: sel.sid, size: box.size, length: box.length, width: box.width, height: box.height, weight, items });
        lastBox = { index: r.index, boxNo: r.boxNo, items, units: items.reduce((a, x) => a + x.qty, 0) };
        box = null; saveBox();
        view = await GET(`/ship/scan/shipment?plan=${sel.plan}&sid=${encodeURIComponent(sel.sid)}`);
        toast(`Box ${r.boxNo} closed${cfg.autoPrint ? " — printing its label" : ""}.`);
        drawHome();
        if (cfg.autoPrint) printBox(r.index, items);
      } catch (e) { beep(false); toast(e.message, true); msg = { ok: false, text: e.message }; drawPack(); }
      finally { busy = false; }
    };

    const printBox = async (index, items, again) => {
      const sh = view.shipment;
      if (!sh.confirmationId) return toast("This shipment has no Amazon shipment ID yet — open it on the Shipping page and press Refresh.", true);
      let bw;
      try { bw = await loadBarcodes(); } catch { return toast("Couldn't load the barcode generator — check the connection.", true); }
      const fn = (m) => itemOf(m)?.fnsku || "", asin = (m) => itemOf(m)?.asin || m;
      const n = index + 1;
      const label = {
        n, of: view.boxes, boxId: `${sh.confirmationId}U${String(n).padStart(6, "0")}`,
        twoD: `AMZN,PO:${sh.confirmationId},` + items.map((x) => `FNSKU:${fn(x.msku)},QTY:${x.qty}`).join(","),
        contents: items.length === 1 ? `${(itemOf(items[0].msku)?.title || items[0].msku).slice(0, 60)} - [${fn(items[0].msku)}] - ${items[0].qty}` : `Mixed SKUs (${items.length}) - ${items.reduce((a, x) => a + x.qty, 0)} units`,
        mixed: items.length > 1 ? items.map((x) => `${asin(x.msku)} [${fn(x.msku)}] × ${x.qty}`) : [],
      };
      const html = boxLabelHtml(bw, { s: { ...sh, items: view.items }, planName: view.planName, from: view.from, to: sh.destAddress || {}, labels: [label], six: cfg.labelFormat === "6up", sheet: AVERY });
      await printHtml(html);
      api("POST", "/ship/scan/printed", { plan: sel.plan, sid: sel.sid, index }).catch(() => {});
      if (again) toast(`Label for box ${n} sent to the printer.`);
    };

    // a scanner types fast and ends with Enter: catch it even when the input lost focus
    let buf = "", bt = 0;
    const onKey = (e) => {
      if (state.route !== "scan") { document.removeEventListener("keydown", onKey, true); return; }
      if (screen !== "pack" || document.querySelector(".modal-bg")) return;
      if (e.target && e.target.id === "sc-in") return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const now = Date.now(); if (now - bt > 1000) buf = ""; bt = now;
      if (e.key === "Enter") { if (buf.trim().length >= 3) { e.preventDefault(); onScan(buf); } buf = ""; return; }
      if (e.key.length === 1) buf += e.key;
    };
    if (window.__scanKey) document.removeEventListener("keydown", window.__scanKey, true);
    window.__scanKey = onKey;
    document.addEventListener("keydown", onKey, true);

    if (sel) load(); else drawPick();
  };
})();
