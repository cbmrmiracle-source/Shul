# Listing Analyzer: Amazon sales estimator (Chrome extension)

A Helium 10-style panel on Amazon product pages that shows:

- **Estimated monthly sales**: units and revenue (units × current price)
- **Best Sellers Rank** and its category, plus the subcategory ranks
- **ASIN** and **parent ASIN**, each with a copy button
- **Variations dropdown**: every child ASIN with its price, BSR, estimated units/month and revenue/month,
  a revenue bar to compare them, and totals for the whole parent listing. Click a column to sort.
  **Copy as CSV** puts the table on the clipboard to paste into Google Sheets or Excel.
- Amazon's own **"X+ bought in past month"** badge when the listing has one

Works on amazon.com, amazon.co.uk, amazon.ca and amazon.com.au.

## Install

1. Download this `amazon-listing-analyzer` folder (or unzip `amazon-listing-analyzer.zip`).
2. In Chrome go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `amazon-listing-analyzer` folder (the one with `manifest.json` in it).
4. Open any Amazon product page. The panel appears at the top right.
   Use **–** to minimize it to a small "📈 Sales" button.

## How the numbers are worked out

Amazon doesn't publish sales figures. Like Helium 10 and Jungle Scout, the extension estimates them
from Best Sellers Rank: a lower rank means more sales. It uses a sales-vs-rank curve, scaled for how big
each category is and for the marketplace (UK, CA and AU sell fewer units at the same rank).

- If the page has Amazon's "bought in past month" badge and the BSR estimate comes out lower, the badge
  number is used instead, since it's real Amazon data.
- If the page only shows a subcategory rank, the estimate is marked **low confidence**.
- Revenue = estimated units × the price on the page right now (no coupons, no history).
- **Variations**: when you open the dropdown, the extension loads each variation's page in the background
  (3 at a time, cached for 12 hours) to read its own BSR and price. If every variation shows the same BSR,
  Amazon is ranking the parent listing; the panel says so and counts it once in the totals.

These are estimates for comparing listings against each other, not exact sales.
To fine-tune them, edit the curve and category sizes at the top of `src/estimator.js`.

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | Chrome extension setup (Manifest V3) |
| `src/parser.js` | Reads title, price, BSR, rating, parent ASIN and variations from a product page |
| `src/estimator.js` | Turns a BSR into estimated monthly units |
| `src/content.js` | The panel on the page, variation loading, copy buttons, CSV |
| `popup/` | The toolbar button: show the panel, auto-open setting, clear the cache |

## If something looks off

- **Robot check**: if you open many large listings quickly, Amazon may show a captcha and variation loading
  stops. Solve it on any Amazon page, then press **Reload** in the variations section.
- **No BSR**: some listings (new or restricted) don't show a rank, so there's nothing to estimate from.
- Amazon changes its page layout from time to time. If a field stops showing, the selectors in
  `src/parser.js` are what need updating.
