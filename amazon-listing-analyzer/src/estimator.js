/*
 * Sales estimator: turns a Best Sellers Rank into estimated monthly units.
 *
 * Amazon does not publish sales numbers. Tools like Helium 10 and Jungle Scout
 * estimate them from BSR with a curve fitted per category: the lower the rank,
 * the more units sold. This file does the same with a reference curve
 * (calibrated to Amazon.com "Home & Kitchen") that is scaled per category and
 * per marketplace. Treat the output as a ballpark for comparing listings, not
 * as exact sales.
 */
(function (root) {
  'use strict';

  // [rank, monthly units] for the reference category on amazon.com.
  // Interpolated on a log-log scale between points.
  const REFERENCE_CURVE = [
    [1, 120000],
    [10, 45000],
    [100, 15000],
    [1000, 3300],
    [10000, 650],
    [50000, 140],
    [100000, 60],
    [300000, 15],
    [1000000, 3],
  ];

  // How big each top-level category is compared with Home & Kitchen.
  // Matched against the start of the category name, first match wins.
  const CATEGORY_FACTORS = [
    [/^kitchen\s*&\s*dining/i, 0.7],
    [/^home\s*&\s*kitchen|^home$/i, 1.0],
    [/^(clothing|fashion|shoes|jewel)/i, 1.0],
    [/^(beauty|luxury beauty)/i, 0.9],
    [/^health/i, 1.0],
    [/^toys/i, 0.8],
    [/^(books|kindle)/i, 0.8],
    [/^sports/i, 0.6],
    [/^electronics/i, 0.6],
    [/^grocery/i, 0.55],
    [/^pet/i, 0.55],
    [/^(tools|diy)/i, 0.5],
    [/^(garden|patio|lawn)/i, 0.5],
    [/^(cell phones|mobile phones)/i, 0.5],
    [/^(office|stationery)/i, 0.45],
    [/^baby/i, 0.4],
    [/^(automotive|car & motorbike)/i, 0.4],
    [/^arts/i, 0.35],
    [/^computers/i, 0.35],
    [/^(video games|pc & video)/i, 0.25],
    [/^(industrial|business)/i, 0.15],
    [/^musical/i, 0.12],
    [/^camera/i, 0.1],
    [/^(appliances|large appliances)/i, 0.1],
    [/^handmade/i, 0.05],
    [/^software/i, 0.05],
  ];

  // Top-level ("root") categories. A rank in anything else is a subcategory rank.
  const TOP_LEVEL = new Set([
    'Appliances', 'Arts, Crafts & Sewing', 'Automotive', 'Baby', 'Baby Products', 'Beauty', 'Beauty & Personal Care',
    'Books', 'Business, Industry & Science', 'Camera & Photo', 'Car & Motorbike', 'CDs & Vinyl', 'Cell Phones & Accessories',
    'Clothing, Shoes & Jewelry', 'Collectibles & Fine Art', 'Computers & Accessories', 'DIY & Tools', 'Electronics',
    'Electronics & Photo', 'Everything Else', 'Fashion', 'Garden', 'Garden & Outdoors', 'Grocery', 'Grocery & Gourmet Food',
    'Handmade Products', 'Health & Household', 'Health & Personal Care', 'Health, Household & Baby Care', 'Home',
    'Home & Kitchen', 'Home Improvement', 'Industrial & Scientific', 'Kindle Store', 'Kitchen & Dining', 'Large Appliances',
    'Lighting', 'Luxury Beauty', 'Movies & TV', 'Musical Instruments', 'Musical Instruments & DJ', 'Office Products',
    'Patio, Lawn & Garden', 'Pet Supplies', 'PC & Video Games', 'Software', 'Sports & Outdoors', 'Stationery & Office Supplies',
    'Tools & Home Improvement', 'Toys & Games', 'Video Games', 'Amazon Devices & Accessories',
  ].map((s) => s.toLowerCase()));

  function isTopLevelCategory(category) {
    return !!category && TOP_LEVEL.has(category.trim().toLowerCase());
  }

  const DEFAULT_CATEGORY_FACTOR = 0.4;

  // Smaller marketplaces sell fewer units at the same rank.
  const MARKETPLACE_FACTORS = {
    'www.amazon.com': 1,
    'www.amazon.co.uk': 0.35,
    'www.amazon.ca': 0.12,
    'www.amazon.com.au': 0.07,
  };

  function categoryFactor(category) {
    if (!category) return DEFAULT_CATEGORY_FACTOR;
    for (const [re, f] of CATEGORY_FACTORS) if (re.test(category)) return f;
    return DEFAULT_CATEGORY_FACTOR;
  }

  function referenceUnits(rank) {
    const c = REFERENCE_CURVE;
    if (rank <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) {
      if (rank <= c[i][0]) return logInterp(rank, c[i - 1], c[i]);
    }
    // Past the end: keep the last slope.
    return logInterp(rank, c[c.length - 2], c[c.length - 1]);
  }

  function logInterp(x, [x0, y0], [x1, y1]) {
    const t = (Math.log(x) - Math.log(x0)) / (Math.log(x1) - Math.log(x0));
    return Math.exp(Math.log(y0) + t * (Math.log(y1) - Math.log(y0)));
  }

  /**
   * @param {number} rank        Best Sellers Rank in the top-level category
   * @param {string} category    top-level category name
   * @param {string} host        e.g. www.amazon.com
   * @param {object} [opts]
   * @param {boolean} [opts.isSubcategory] rank is only a subcategory rank (less reliable)
   * @param {number}  [opts.boughtFloor]   Amazon's "X+ bought in past month" number
   * @returns {{units:number, confidence:'high'|'medium'|'low', source:string}|null}
   */
  function estimateMonthlyUnits(rank, category, host, opts = {}) {
    if (!rank || rank < 1) {
      if (opts.boughtFloor) {
        return { units: opts.boughtFloor, confidence: 'medium', source: 'Amazon "bought in past month" badge' };
      }
      return null;
    }
    const mf = MARKETPLACE_FACTORS[host] ?? 1;
    let units = referenceUnits(rank) * categoryFactor(category) * mf;
    // A subcategory rank says a lot less: shrink it so it is not overstated.
    if (opts.isSubcategory) units *= 0.25;

    let confidence = opts.isSubcategory ? 'low' : rank <= 200000 ? 'high' : 'medium';
    let source = opts.isSubcategory ? 'subcategory BSR' : 'BSR';

    // Amazon's own badge ("1K+ bought in past month") is a real lower bound.
    if (opts.boughtFloor && units < opts.boughtFloor) {
      units = opts.boughtFloor;
      source = 'Amazon "bought in past month" badge (BSR estimate was lower)';
      confidence = 'medium';
    }
    return { units: Math.max(0, Math.round(units)), confidence, source };
  }

  const api = { estimateMonthlyUnits, categoryFactor, referenceUnits, isTopLevelCategory };
  root.ALA = Object.assign(root.ALA || {}, { estimator: api });
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
