// Amazon Ads API (separate from SP-API): OAuth connect, profile, daily reports →
//   ad_api (day × SKU × ad type): Sponsored Products & Sponsored Display per advertised SKU, Sponsored Brands per day (account level).
// Amazon keeps ~95 days of report data, so older history comes from the CSV upload (ad_daily) or seller-account ad charges.
import type { Store } from "./store";
import { InvError } from "./inventory";
import { invalidateFifo } from "./finance";
import { addDays, randomToken, round2 } from "./util";

const API = "https://advertising-api.amazon.com";
const need = (c: any, m: string) => { if (!c) throw new InvError(m); };

const REPORTS: Record<string, any> = {
  SP: { adProduct: "SPONSORED_PRODUCTS", reportTypeId: "spAdvertisedProduct", groupBy: ["advertiser"],
    columns: ["date", "advertisedSku", "advertisedAsin", "cost", "sales7d", "purchases7d", "clicks", "impressions"] },
  SD: { adProduct: "SPONSORED_DISPLAY", reportTypeId: "sdAdvertisedProduct", groupBy: ["advertiser"],
    columns: ["date", "promotedSku", "promotedAsin", "cost", "sales", "purchases", "clicks", "impressions"] },
  SB: { adProduct: "SPONSORED_BRANDS", reportTypeId: "sbCampaigns", groupBy: ["campaign"],
    columns: ["date", "cost", "sales", "purchases", "clicks", "impressions"] },
};

async function token(S: Store): Promise<string> {
  const c = (S as any).adsToken as { v: string; exp: number } | undefined;
  if (c && c.exp > Date.now() + 60_000) return c.v;
  const id = S.secret("ADS_CLIENT_ID"), sec = S.secret("ADS_CLIENT_SECRET"), rt = S.secret("ADS_REFRESH_TOKEN");
  need(id && sec, "Add the Amazon Ads client ID and secret in Settings → Connections.");
  need(rt, "Amazon Ads isn't connected yet — click “Connect Amazon Ads” in Settings → Connections.");
  const r = await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt!, client_id: id!, client_secret: sec! }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Amazon Ads login failed: ${j.error_description || j.error || r.status}`);
  (S as any).adsToken = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}

/** Ads goes through commerce-mcp (where the Ads login lives) unless this system has its own Ads login. */
const direct = (S: Store) => !!S.secret("ADS_REFRESH_TOKEN");
async function viaCommerce(S: Store) {
  const c = (S as any).adsCommerce as { v: any; at: number } | undefined;
  if (c && Date.now() - c.at < 10 * 60_000) return c.v;
  let v: any = null;
  try { v = S.amz.mode() === "commerce-mcp" ? await S.amz.tool("amazon_ads_status", {}) : null; } catch { v = null; }
  (S as any).adsCommerce = { v, at: Date.now() };
  return v;
}
async function ads(S: Store, method: string, path: string, body?: any, contentType = "application/json", scope = true): Promise<any> {
  if (!direct(S)) {
    const r = await S.amz.tool("amazon_ads_request", { method, path, body, contentType: body !== undefined ? contentType : undefined, profileScope: scope });
    const j = r.body;
    if (r.status === 425 && j?.detail) return { duplicate: j.detail };
    if (r.status < 200 || r.status >= 300) throw new Error(`Amazon Ads ${method} ${path} → ${r.status}: ${j?.message || j?.details || j?.code || JSON.stringify(j).slice(0, 200)}`);
    return j;
  }
  const h: Record<string, string> = { Authorization: `Bearer ${await token(S)}`, "Amazon-Advertising-API-ClientId": S.secret("ADS_CLIENT_ID")!, accept: "application/json" };
  if (scope) { const p = S.setting("ads_profile", null); need(p?.profileId, "Pick the Amazon Ads profile in Settings → Connections."); h["Amazon-Advertising-API-Scope"] = String(p.profileId); }
  if (body !== undefined) h["content-type"] = contentType;
  const r = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
  if (r.status === 425 && j?.detail) return { duplicate: j.detail }; // same report already requested
  if (!r.ok) throw new Error(`Amazon Ads ${method} ${path} → ${r.status}: ${j?.message || j?.details || j?.code || text.slice(0, 200)}`);
  return j;
}

export async function adsStatus(S: Store) {
  const cm = direct(S) ? null : await viaCommerce(S);
  const origin = S.publicOrigin() || "";
  return {
    via: direct(S) ? "direct" : "commerce", commerce: cm, commerceSetup: origin.includes("mr-miracle-fba.") ? origin.replace("mr-miracle-fba.", "commerce-mcp.") + "/ads/setup/" : null,
    hasKeys: !!(S.secret("ADS_CLIENT_ID") && S.secret("ADS_CLIENT_SECRET")), connected: direct(S) ? true : !!(cm?.connected && cm?.profile),
    profile: direct(S) ? S.setting("ads_profile", null) : cm?.profile || null, jobs: S.setting("ads_jobs", []), last: S.setting("ads_last", null),
    range: S.one(`SELECT MIN(day) a, MAX(day) b, ROUND(SUM(spend),2) spend, COUNT(*) n FROM ad_api`),
  };
}

/** Background: request missing/recent windows, poll pending reports, store finished ones. */
export async function adsTick(S: Store): Promise<string | false> {
  if (direct(S) ? !S.setting("ads_profile", null) : !(await viaCommerce(S))?.profile) return "not connected";
  let jobs: any[] = S.setting("ads_jobs", []);
  const today = S.salesToday();
  // windows: the last 14 days every day (attribution keeps moving), plus a one-time backfill of what Amazon still keeps (~90 days)
  if (!jobs.length) {
    const want: [string, string][] = [];
    const lastFull = S.setting("ads_backfilled", null);
    const end = addDays(today, -1);
    if (!lastFull) for (let e = end; e > addDays(end, -90); e = addDays(e, -30)) want.push([addDays(e, -29) < addDays(end, -89) ? addDays(end, -89) : addDays(e, -29), e]);
    else if (S.setting("ads_recent_day", "") !== today) want.push([addDays(end, -13), end]);
    for (const [from, to] of want) for (const t of Object.keys(REPORTS)) {
      const c = REPORTS[t];
      try {
        const r = await ads(S, "POST", "/reporting/reports", { name: `MrM ${t} ${from}..${to} ${randomToken(3)}`, startDate: from, endDate: to,
          configuration: { adProduct: c.adProduct, groupBy: c.groupBy, columns: c.columns, reportTypeId: c.reportTypeId, timeUnit: "DAILY", format: "GZIP_JSON" } },
          "application/vnd.createasyncreportrequest.v3+json");
        const id = r.reportId || (r.duplicate && String(r.duplicate).match(/[0-9a-f-]{36}/)?.[0]);
        if (id) jobs.push({ id, type: t, from, to, at: Date.now() });
      } catch (e: any) {
        // an account without Sponsored Brands / Display simply has nothing to report
        if (!/not.*(authorized|enabled|found)|NOT_FOUND|404|401/i.test(e.message) || t === "SP") throw e;
      }
    }
    if (want.length) { if (!lastFull) S.setSetting("ads_backfilled", today); else S.setSetting("ads_recent_day", today); }
    S.setSetting("ads_jobs", jobs);
    if (!jobs.length) return "nothing to request";
  }
  // poll
  const left: any[] = [];
  let stored = 0;
  for (const j of jobs) {
    const r = await ads(S, "GET", `/reporting/reports/${j.id}`);
    if (r.status === "COMPLETED" && r.url) {
      const res = await fetch(r.url);
      if (!res.ok || !res.body) throw new Error(`Ads report download failed: ${res.status}`);
      const rows: any[] = JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text());
      storeRows(S, j, rows); stored++;
    } else if (r.status === "FAILURE") S.log("ads", `report ${j.type} ${j.from}..${j.to} failed: ${r.failureReason || ""}`);
    else if (Date.now() - j.at < 6 * 3600_000) left.push(j);
  }
  S.setSetting("ads_jobs", left);
  if (stored) { S.setSetting("ads_last", { at: Date.now(), reports: stored }); invalidateFifo(); }
  return left.length ? false : `${stored} ad reports stored`;
}

function storeRows(S: Store, job: any, rows: any[]) {
  const agg = new Map<string, any>();
  for (const r of rows) {
    const day = String(r.date || "").slice(0, 10); if (!day) continue;
    const sku = job.type === "SB" ? "" : String(r.advertisedSku || r.promotedSku || "");
    const k = day + "\u0001" + sku;
    const a = agg.get(k) || { day, sku, spend: 0, sales: 0, orders: 0, clicks: 0, impressions: 0 };
    a.spend += Number(r.cost || 0); a.sales += Number(r.sales7d ?? r.sales ?? 0); a.orders += Number(r.purchases7d ?? r.purchases ?? 0);
    a.clicks += Number(r.clicks || 0); a.impressions += Number(r.impressions || 0);
    agg.set(k, a);
  }
  S.ctx.storage.transactionSync(() => {
    S.run(`DELETE FROM ad_api WHERE type=? AND day >= ? AND day <= ?`, job.type, job.from, job.to);
    for (const a of agg.values()) S.run(`INSERT OR REPLACE INTO ad_api (day, sku, type, spend, sales, orders, clicks, impressions) VALUES (?,?,?,?,?,?,?,?)`,
      a.day, a.sku, job.type, round2(a.spend), round2(a.sales), a.orders, a.clicks, a.impressions);
  });
}

export async function adsRoutes(S: Store, request: Request, url: URL, path: string, method: string, body: () => Promise<any>, who: string, role: string): Promise<any> {
  if (!path.startsWith("/api/ads/") || path === "/api/ads/import" || path === "/api/ads/summary") return undefined;
  const admin = role === "admin";
  if (path === "/api/ads/status") { (S as any).adsCommerce = undefined; return adsStatus(S); }
  if (path === "/api/ads/setup-link" && method === "GET") {
    need(admin, "Admins only.");
    const st = await adsStatus(S);
    need(st.commerceSetup && S.secret("COMMERCE_MCP_SECRET"), "Can't work out the commerce-mcp address.");
    return { url: st.commerceSetup + S.secret("COMMERCE_MCP_SECRET") };
  }
  if (path === "/api/ads/connect" && method === "GET") {
    need(admin, "Admins only.");
    const id = S.secret("ADS_CLIENT_ID");
    need(id, "Add the Amazon Ads client ID and secret first.");
    const state = randomToken(12);
    S.setSetting("ads_oauth_state", { state, at: Date.now() });
    const q = new URLSearchParams({ client_id: id!, scope: "advertising::campaign_management", response_type: "code", redirect_uri: `${url.origin}/api/ads/callback`, state });
    return new Response(null, { status: 302, headers: { location: `https://www.amazon.com/ap/oa?${q}` } });
  }
  if (path === "/api/ads/callback" && method === "GET") {
    const st = S.setting("ads_oauth_state", null);
    const back = (msg: string) => new Response(null, { status: 302, headers: { location: `/#/settings?ads=${encodeURIComponent(msg)}` } });
    if (!st || st.state !== url.searchParams.get("state") || Date.now() - st.at > 15 * 60_000) return back("The Amazon sign-in expired — try Connect again.");
    if (url.searchParams.get("error")) return back(`Amazon said: ${url.searchParams.get("error_description") || url.searchParams.get("error")}`);
    const r = await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: url.searchParams.get("code") || "", redirect_uri: `${url.origin}/api/ads/callback`,
        client_id: S.secret("ADS_CLIENT_ID")!, client_secret: S.secret("ADS_CLIENT_SECRET")! }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) return back(`Connecting failed: ${j.error_description || j.error || r.status}`);
    const cur = S.setting<Record<string, string>>("secrets", {});
    cur.ADS_REFRESH_TOKEN = j.refresh_token;
    S.setSetting("secrets", cur); (S as any).secretsCache = null; (S as any).adsToken = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    S.setSetting("ads_oauth_state", null);
    // pick the US seller profile automatically when there's just one
    try {
      const profs: any[] = await ads(S, "GET", "/v2/profiles", undefined, "application/json", false);
      const us = profs.filter((p) => p.countryCode === "US");
      const pick = us.length === 1 ? us[0] : us.find((p) => p.accountInfo?.type === "seller") || null;
      if (pick) S.setSetting("ads_profile", { profileId: pick.profileId, name: pick.accountInfo?.name || "", countryCode: pick.countryCode, type: pick.accountInfo?.type });
    } catch { /* chosen in settings */ }
    S.audit(who, "ads.connect", {});
    return back("connected");
  }
  if (path === "/api/ads/profiles" && method === "GET") {
    const profs: any[] = await ads(S, "GET", "/v2/profiles", undefined, "application/json", false);
    return profs.map((p) => ({ profileId: p.profileId, countryCode: p.countryCode, name: p.accountInfo?.name || "", type: p.accountInfo?.type || "" }));
  }
  if (path === "/api/ads/profile" && method === "PUT") {
    need(admin, "Admins only.");
    const b = await body();
    S.setSetting("ads_profile", { profileId: b.profileId, name: b.name || "", countryCode: b.countryCode || "", type: b.type || "" });
    S.setSetting("ads_backfilled", null); S.setSetting("ads_jobs", []);
    return { ok: true };
  }
  if (path === "/api/ads/sync" && method === "POST") {
    need(admin || role === "manager", "Managers only.");
    S.setSetting("ads_recent_day", ""); S.run(`DELETE FROM jobs_state WHERE name='ads'`);
    return { ok: true, r: await adsTick(S) };
  }
  if (path === "/api/ads/disconnect" && method === "POST") {
    need(admin, "Admins only.");
    const cur = S.setting<Record<string, string>>("secrets", {}); delete cur.ADS_REFRESH_TOKEN;
    S.setSetting("secrets", cur); (S as any).secretsCache = null; (S as any).adsToken = undefined;
    S.setSetting("ads_profile", null); S.setSetting("ads_jobs", []); S.setSetting("ads_backfilled", null);
    return { ok: true };
  }
  return undefined;
}
