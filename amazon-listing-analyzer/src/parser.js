/*
 * Reads product data out of an Amazon product page. Works on the live page
 * (document) and on pages fetched in the background for each variation
 * (parsed with DOMParser), so it only relies on the HTML, never on page JS.
 */
(function (root) {
  'use strict';

  const ASIN_RE = /^[A-Z0-9]{10}$/;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function asinFromUrl(url) {
    const m = String(url || '').match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})/i);
    return m ? m[1].toUpperCase() : null;
  }

  function getAsin(doc, url) {
    const input = doc.querySelector('input#ASIN, input[name="ASIN"], input[name="asin"]');
    if (input && ASIN_RE.test(input.value)) return input.value;
    const el = doc.querySelector('#averageCustomerReviews[data-asin], #dp[data-asin]');
    if (el && ASIN_RE.test(el.getAttribute('data-asin'))) return el.getAttribute('data-asin');
    return asinFromUrl(url);
  }

  function allScriptText(doc) {
    let out = '';
    for (const s of doc.querySelectorAll('script')) {
      const t = s.textContent;
      if (t && (t.includes('dimension') || t.includes('parentAsin') || t.includes('Asin'))) out += t + '\n';
    }
    return out;
  }

  /** Finds `"key" : {...}` or `"key" : [...]` in text and returns the parsed JSON value. */
  function extractJsonValue(text, key) {
    const needle = `"${key}"`;
    let from = 0;
    while (true) {
      const idx = text.indexOf(needle, from);
      if (idx === -1) return null;
      from = idx + needle.length;
      let i = from;
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text[i] !== ':') continue;
      i++;
      while (i < text.length && /\s/.test(text[i])) i++;
      const open = text[i];
      if (open !== '{' && open !== '[') continue;
      const close = open === '{' ? '}' : ']';
      let depth = 0, inStr = false, esc = false;
      for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === open) depth++;
        else if (ch === close && --depth === 0) {
          try { return JSON.parse(text.slice(i, j + 1)); } catch { break; }
        }
      }
    }
  }

  function parseNumber(str) {
    if (str == null) return null;
    const m = String(str).match(/\d[\d,]*(?:\.\d+)?/);
    if (!m) return null;
    const n = parseFloat(m[0].replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  // ---------- Price ----------
  const PRICE_SELECTORS = [
    '#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price) .a-offscreen',
    '#corePrice_desktop .a-price:not(.a-text-price) .a-offscreen',
    '#apex_desktop .a-price:not(.a-text-price) .a-offscreen',
    '#priceblock_ourprice',
    '#priceblock_dealprice',
    '#priceblock_saleprice',
    '#price_inside_buybox',
    '#newBuyBoxPrice',
    '#tp_price_block_total_price_ww .a-offscreen',
    '#buybox .a-price .a-offscreen',
  ];

  function getPrice(doc) {
    for (const sel of PRICE_SELECTORS) {
      const el = doc.querySelector(sel);
      const text = clean(el && el.textContent);
      const value = parseNumber(text);
      if (value) return { value, currency: (text.match(/[^\d\s.,]+/) || ['$'])[0], text };
    }
    // Split price: .a-price-whole + .a-price-fraction
    const whole = doc.querySelector('#corePriceDisplay_desktop_feature_div .a-price-whole, #corePrice_feature_div .a-price-whole');
    if (whole) {
      const frac = whole.parentElement && whole.parentElement.querySelector('.a-price-fraction');
      const sym = whole.parentElement && whole.parentElement.querySelector('.a-price-symbol');
      const value = parseNumber(`${clean(whole.textContent).replace(/\.$/, '')}.${frac ? clean(frac.textContent) : '00'}`);
      if (value) return { value, currency: clean(sym && sym.textContent) || '$', text: '' };
    }
    return null;
  }

  // ---------- Best Sellers Rank ----------
  function getBsr(doc) {
    let best = null;
    for (const el of doc.querySelectorAll('tr, li, #SalesRank')) {
      const text = el.textContent;
      if (!text || !/Best\s*Sellers\s*Rank/i.test(text)) continue;
      if (!best || text.length < best.length) best = text;
    }
    if (!best) return { ranks: [] };

    const text = clean(best)
      .replace(/^.*?Best\s*Sellers\s*Rank\s*:?/i, '')
      .replace(/\((?:see|view)\s+top\s+\d+[^)]*\)/gi, ' ');
    const ranks = [];
    const re = /#\s*([\d,.]+)\s+in\s+([^#]+)/g;
    let m;
    while ((m = re.exec(text))) {
      const rank = parseInt(m[1].replace(/[^\d]/g, ''), 10);
      const category = clean(m[2]).replace(/[\s:;,.]+$/, '').replace(/\s*\(.*$/, '');
      if (rank && category) ranks.push({ rank, category });
    }
    // On product pages the top-level category comes first, then subcategories.
    return { ranks };
  }

  // ---------- Reviews / badge / misc ----------
  function getRating(doc) {
    const el = doc.querySelector('#acrPopover');
    const t = (el && (el.getAttribute('title') || el.textContent)) ||
      clean((doc.querySelector('#averageCustomerReviews .a-icon-alt') || {}).textContent);
    const v = parseNumber(t);
    return v && v <= 5 ? v : null;
  }

  function getReviewCount(doc) {
    const el = doc.querySelector('#acrCustomerReviewText');
    return el ? parseNumber(el.textContent) : null;
  }

  /** "10K+ bought in past month" -> 10000 */
  function getBoughtPastMonth(doc) {
    const el = doc.querySelector('#social-proofing-faceout-title-tk_bought, [id^="social-proofing-faceout-title"]');
    const text = clean(el && el.textContent);
    const m = text.match(/([\d.,]+)\s*([KkMm])?\+?\s*bought/);
    if (!m) return null;
    let n = parseFloat(m[1].replace(/,/g, ''));
    if (/k/i.test(m[2] || '')) n *= 1000;
    if (/m/i.test(m[2] || '')) n *= 1000000;
    return { value: Math.round(n), text };
  }

  function getAvailability(doc) {
    return clean((doc.querySelector('#availability') || {}).textContent) || null;
  }

  // ---------- Parent ASIN & variations ----------
  function getVariationInfo(doc, scripts, asin) {
    const parentMatch = scripts.match(/"parentAsin"\s*:\s*"([A-Z0-9]{10})"/) ||
      scripts.match(/"parent_asin"\s*:\s*"([A-Z0-9]{10})"/);
    const parentAsin = parentMatch ? parentMatch[1] : null;

    const dimensions = extractJsonValue(scripts, 'dimensionsDisplay') || [];
    const variations = new Map(); // asin -> label

    const dvdd = extractJsonValue(scripts, 'dimensionValuesDisplayData');
    if (dvdd && typeof dvdd === 'object') {
      for (const [a, vals] of Object.entries(dvdd)) {
        if (ASIN_RE.test(a)) variations.set(a, Array.isArray(vals) ? vals.join(' / ') : String(vals));
      }
    }

    // Fallback: asinVariationValues + variationValues
    if (!variations.size) {
      const avv = extractJsonValue(scripts, 'asinVariationValues');
      const vv = extractJsonValue(scripts, 'variationValues');
      if (avv && typeof avv === 'object') {
        for (const [a, dims] of Object.entries(avv)) {
          if (!ASIN_RE.test(a)) continue;
          const label = Object.entries(dims || {})
            .filter(([k]) => k !== 'ASIN')
            .map(([k, idx]) => (vv && vv[k] && vv[k][idx]) || idx)
            .join(' / ');
          variations.set(a, label);
        }
      }
    }

    // Fallback: the variation buttons in the page
    const twister = doc.querySelectorAll(
      '#twister [data-defaultasin], #twister [data-dp-url], #twister_feature_div [data-asin], ' +
      '[id^="inline-twister-row"] [data-asin], #twisterContainer [data-asin], #tp-inline-twister-dim-values-container [data-asin]'
    );
    for (const el of twister) {
      let a = el.getAttribute('data-defaultasin') || el.getAttribute('data-asin') || asinFromUrl(el.getAttribute('data-dp-url'));
      if (!a || !ASIN_RE.test(a) || variations.has(a)) continue;
      const img = el.querySelector('img');
      const label = clean(el.getAttribute('title') || (img && img.getAttribute('alt')) || el.textContent)
        .replace(/^Click to select\s*/i, '');
      variations.set(a, label || a);
    }

    if (asin && variations.size && !variations.has(asin)) variations.set(asin, 'This variation');

    return {
      parentAsin,
      dimensions: Array.isArray(dimensions) ? dimensions : [],
      variations: [...variations].map(([a, label]) => ({ asin: a, label })),
    };
  }

  function isBlockedPage(doc) {
    return !!(doc.querySelector('form[action*="validateCaptcha"]') ||
      /robot check|sorry! something went wrong/i.test(doc.title || ''));
  }

  function isProductPage(doc, url) {
    return !!(doc.querySelector('#productTitle') || (asinFromUrl(url) && doc.querySelector('#dp, #ppd')));
  }

  /** Main entry point: everything the panel needs from one product page. */
  function parseProduct(doc, url) {
    const asin = getAsin(doc, url);
    const scripts = allScriptText(doc);
    const variationInfo = getVariationInfo(doc, scripts, asin);
    const img = doc.querySelector('#landingImage, #imgBlkFront, #main-image');
    return {
      asin,
      title: clean((doc.querySelector('#productTitle') || {}).textContent) || null,
      brand: clean((doc.querySelector('#bylineInfo') || {}).textContent)
        .replace(/^(Visit the|Brand:)\s*/i, '').replace(/\s*Store$/i, '') || null,
      image: img ? img.getAttribute('data-old-hires') || img.getAttribute('src') : null,
      price: getPrice(doc),
      bsr: getBsr(doc),
      rating: getRating(doc),
      reviews: getReviewCount(doc),
      bought: getBoughtPastMonth(doc),
      availability: getAvailability(doc),
      ...variationInfo,
    };
  }

  const api = { parseProduct, isBlockedPage, isProductPage, asinFromUrl, extractJsonValue, parseNumber };
  root.ALA = Object.assign(root.ALA || {}, { parser: api });
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
