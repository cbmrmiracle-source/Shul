// Amazon Ads API (advertising-api.amazon.com) next to the SP-API login.
// The Ads login (LWA client id/secret, refresh token, chosen profile) is kept in the BridgeHub Durable Object's
// storage, entered on the setup page /ads/setup/<MCP_SECRET> — never in chat, never in code.
import type { Env } from "../mcp";
import { hubFetch } from "../tools/browser";

const REGION_API: Record<string, string> = { na: "https://advertising-api.amazon.com", eu: "https://advertising-api-eu.amazon.com", fe: "https://advertising-api-fe.amazon.com" };
const AUTH_HOST: Record<string, string> = { na: "https://www.amazon.com", eu: "https://eu.account.amazon.com", fe: "https://apac.account.amazon.com" };

export interface AdsConfig { clientId?: string; clientSecret?: string; refreshToken?: string; profile?: { profileId: string; name?: string; countryCode?: string; type?: string }; state?: { v: string; at: number } }

export async function adsConfig(env: Env): Promise<AdsConfig> {
  const r = await hubFetch(env, "/kv?k=ads");
  return ((await r.json()) as any)?.v || {};
}
export async function saveAdsConfig(env: Env, patch: Partial<AdsConfig>) {
  const cur = await adsConfig(env);
  const next: any = { ...cur, ...patch };
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
  await hubFetch(env, "/kv?k=ads", { method: "PUT", body: JSON.stringify(next) });
  return next as AdsConfig;
}
const creds = (env: Env, c: AdsConfig) => ({ id: c.clientId || env.LWA_CLIENT_ID || "", secret: c.clientSecret || env.LWA_CLIENT_SECRET || "" });

let cached: { v: string; exp: number; rt: string } | null = null;
async function accessToken(env: Env, c: AdsConfig): Promise<string> {
  if (!c.refreshToken) throw new Error("Amazon Ads isn't connected — open the Ads setup page (/ads/setup/<MCP secret>) and click Connect.");
  if (cached && cached.rt === c.refreshToken && cached.exp > Date.now() + 60_000) return cached.v;
  const { id, secret } = creds(env, c);
  const r = await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refreshToken, client_id: id, client_secret: secret }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Amazon Ads login failed: ${j.error_description || j.error || r.status}`);
  cached = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, rt: c.refreshToken };
  return j.access_token;
}

/** Any Ads API call. `profile` false = no profile scope header (e.g. /v2/profiles). */
export async function adsRequest(env: Env, o: { method: string; path: string; query?: Record<string, any>; body?: any; contentType?: string; accept?: string; profileId?: string | false }) {
  const c = await adsConfig(env);
  const base = REGION_API[(env.SP_REGION || "na").toLowerCase()] || REGION_API.na;
  const url = new URL(base + o.path);
  for (const [k, v] of Object.entries(o.query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const h: Record<string, string> = { Authorization: `Bearer ${await accessToken(env, c)}`, "Amazon-Advertising-API-ClientId": creds(env, c).id, accept: o.accept || "application/json" };
  const prof = o.profileId === false ? null : (o.profileId || c.profile?.profileId);
  if (o.profileId !== false) { if (!prof) throw new Error("No Amazon Ads profile chosen — pick one on the Ads setup page."); h["Amazon-Advertising-API-Scope"] = String(prof); }
  if (o.body !== undefined) h["content-type"] = o.contentType || "application/json";
  const r = await fetch(url, { method: o.method, headers: h, body: o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body) });
  const text = await r.text();
  let body: any; try { body = JSON.parse(text); } catch { body = text.slice(0, 5000); }
  return { status: r.status, body };
}

// ---------- setup page ----------
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const page = (title: string, body: string) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,Arial;margin:0;background:#f4f6f9;color:#17202e}main{max-width:720px;margin:30px auto;padding:0 16px}.card{background:#fff;border:1px solid #e3e7ee;border-radius:10px;padding:18px 20px;margin-bottom:14px}
h1{font-size:22px}h2{font-size:16px;margin:0 0 8px}label{display:block;margin:10px 0 4px;font-size:13px;color:#5d6879}input{width:100%;padding:8px;border:1px solid #cbd2dc;border-radius:7px;font:inherit;box-sizing:border-box}
button,.btn{display:inline-block;margin-top:12px;padding:8px 14px;border-radius:7px;border:1px solid #0f3d63;background:#0f3d63;color:#fff;font:inherit;text-decoration:none;cursor:pointer}.ghost{background:#fff;color:#0f3d63}
code{background:#eef1f5;padding:2px 6px;border-radius:4px;word-break:break-all}.ok{color:#067647;font-weight:600}.bad{color:#b42318;font-weight:600}.muted{color:#5d6879;font-size:13px}</style></head><body><main>${body}</main></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

export async function adsSetupRoute(request: Request, url: URL, env: Env, secretOk: (s: string) => boolean): Promise<Response | null> {
  const parts = url.pathname.split("/").filter(Boolean); // ads, setup|connect, <secret>  |  ads, callback
  if (parts[0] !== "ads") return null;
  const callback = `${url.origin}/ads/callback`;
  if (parts[1] === "callback") {
    const c = await adsConfig(env);
    const back = (msg: string, ok = false) => page("Amazon Ads", `<div class="card"><h2 class="${ok ? "ok" : "bad"}">${esc(msg)}</h2><p class="muted">You can close this tab, or go back to the setup page from your bookmark.</p></div>`);
    if (!c.state || c.state.v !== url.searchParams.get("state") || Date.now() - c.state.at > 15 * 60_000) return back("The sign-in link expired — start Connect again from the setup page.");
    if (url.searchParams.get("error")) return back(`Amazon said: ${url.searchParams.get("error_description") || url.searchParams.get("error")}`);
    const { id, secret } = creds(env, c);
    const r = await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: url.searchParams.get("code") || "", redirect_uri: callback, client_id: id, client_secret: secret }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) return back(`Connecting failed: ${j.error_description || j.error || r.status}`);
    await saveAdsConfig(env, { refreshToken: j.refresh_token, state: null as any });
    cached = null;
    // choose the profile automatically when the login has a single US one
    try {
      const pr = await adsRequest(env, { method: "GET", path: "/v2/profiles", profileId: false });
      const us = (Array.isArray(pr.body) ? pr.body : []).filter((p: any) => p.countryCode === "US");
      const pick = us.length === 1 ? us[0] : us.find((p: any) => p.accountInfo?.type === "seller");
      if (pick) await saveAdsConfig(env, { profile: { profileId: String(pick.profileId), name: pick.accountInfo?.name, countryCode: pick.countryCode, type: pick.accountInfo?.type } });
    } catch { /* picked on the setup page */ }
    return back("Amazon Ads is connected. Open the setup page again to check the profile.", true);
  }
  if (!parts[2] || !secretOk(parts[2])) return new Response("Unauthorized", { status: 401 });
  const self = `${url.origin}/ads/setup/${parts[2]}`;
  if (parts[1] === "connect") {
    const c = await adsConfig(env);
    const { id } = creds(env, c);
    if (!id) return Response.redirect(self, 302);
    const state = crypto.randomUUID();
    await saveAdsConfig(env, { state: { v: state, at: Date.now() } });
    const auth = AUTH_HOST[(env.SP_REGION || "na").toLowerCase()] || AUTH_HOST.na;
    const q = new URLSearchParams({ client_id: id, scope: "advertising::campaign_management", response_type: "code", redirect_uri: callback, state });
    return Response.redirect(`${auth}/ap/oa?${q}`, 302);
  }
  if (parts[1] !== "setup") return new Response("Not found", { status: 404 });
  if (request.method === "POST") {
    const f = await request.formData();
    const act = String(f.get("act") || "");
    if (act === "keys") {
      const id = String(f.get("clientId") || "").trim(), sec = String(f.get("clientSecret") || "").trim();
      const patch: any = {};
      if (id) patch.clientId = id;
      if (sec) patch.clientSecret = sec;
      if (id || sec) { patch.refreshToken = null; patch.profile = null; cached = null; }
      await saveAdsConfig(env, patch);
    } else if (act === "profile") {
      const [pid, name, cc, type] = String(f.get("profile") || "").split("|");
      if (pid) await saveAdsConfig(env, { profile: { profileId: pid, name, countryCode: cc, type } });
    } else if (act === "disconnect") { await saveAdsConfig(env, { refreshToken: null as any, profile: null as any }); cached = null; }
    return Response.redirect(self, 303);
  }
  const c = await adsConfig(env);
  const { id } = creds(env, c);
  let profiles = "";
  if (c.refreshToken) {
    try {
      const pr = await adsRequest(env, { method: "GET", path: "/v2/profiles", profileId: false });
      const list = Array.isArray(pr.body) ? pr.body : [];
      profiles = pr.status === 200 ? `<form method="post"><input type="hidden" name="act" value="profile">${list.map((p: any) => `<label style="display:flex;gap:8px;align-items:center;color:#17202e"><input type="radio" style="width:auto" name="profile" value="${esc(`${p.profileId}|${p.accountInfo?.name || ""}|${p.countryCode}|${p.accountInfo?.type || ""}`)}" ${String(p.profileId) === String(c.profile?.profileId) ? "checked" : ""}> <b>${esc(p.accountInfo?.name || p.profileId)}</b> <span class="muted">${esc(p.countryCode)} · ${esc(p.accountInfo?.type || "")} · ${esc(p.profileId)}</span></label>`).join("") || "<p>No advertising profiles on this login.</p>"}<button>Use this profile</button></form>`
        : `<p class="bad">Amazon answered ${pr.status}: ${esc(JSON.stringify(pr.body).slice(0, 300))}</p>`;
    } catch (e: any) { profiles = `<p class="bad">${esc(e.message)}</p>`; }
  }
  return page("Amazon Ads setup", `<h1>Amazon Ads — commerce-mcp</h1>
    <div class="card"><h2>Status</h2>
      <p>${c.refreshToken ? `<span class="ok">Connected</span>${c.profile ? ` — profile <b>${esc(c.profile.name || c.profile.profileId)}</b> (${esc(c.profile.countryCode || "")} ${esc(c.profile.type || "")})` : ` — <span class="bad">pick a profile below</span>`}` : `<span class="bad">Not connected</span>`}</p>
      <p class="muted">Client ID in use: ${id ? `<code>${esc(id.slice(0, 32))}…</code> ${c.clientId ? "(entered here)" : "(your SP-API app's — works only if Amazon approved it for the Ads API)"}` : "none yet"}</p></div>
    <div class="card"><h2>1 · Get Ads API access (one time)</h2>
      <p class="muted">Apply for Amazon Ads API access for your advertising account (advertising.amazon.com → API / Partner Network). Then at developer.amazon.com → Login with Amazon, create a security profile and add this <b>Allowed Return URL</b> in its Web Settings:</p>
      <p><code>${esc(callback)}</code></p></div>
    <div class="card"><h2>2 · Security profile keys</h2>
      <form method="post"><input type="hidden" name="act" value="keys">
        <label>Client ID ${c.clientId ? "(saved — leave blank to keep)" : ""}</label><input name="clientId" autocomplete="off" placeholder="amzn1.application-oa2-client.…">
        <label>Client Secret ${c.clientSecret ? "(saved — leave blank to keep)" : ""}</label><input name="clientSecret" type="password" autocomplete="off">
        <button>Save keys</button></form></div>
    <div class="card"><h2>3 · Connect</h2><p class="muted">Sign in with the Amazon account that runs your ads and allow access.</p>
      ${id ? `<a class="btn" href="${esc(`${url.origin}/ads/connect/${parts[2]}`)}">${c.refreshToken ? "Reconnect" : "Connect Amazon Ads"}</a>` : `<p class="muted">Save the keys first.</p>`}
      ${c.refreshToken ? `<form method="post" style="display:inline"><input type="hidden" name="act" value="disconnect"><button class="ghost">Disconnect</button></form>` : ""}</div>
    ${c.refreshToken ? `<div class="card"><h2>4 · Advertising profile</h2>${profiles}</div>` : ""}
    <p class="muted">Keep this page's address private — it contains your MCP secret.</p>`);
}
