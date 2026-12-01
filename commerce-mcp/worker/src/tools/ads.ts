import { type Tool, s, schema, ToolError } from "../mcp";
import { adsConfig, adsRequest } from "../amazon/ads";

export const adsTools: Tool[] = [
  {
    name: "amazon_ads_status",
    description: "Whether the Amazon Ads API is connected and which advertising profile is used. Set up at /ads/setup/<MCP secret> on this Worker.",
    inputSchema: schema({}, []),
    annotations: { readOnlyHint: true },
    run: async (_a, env) => {
      const c = await adsConfig(env);
      return { connected: !!c.refreshToken, keys: !!(c.clientId || env.LWA_CLIENT_ID), profile: c.profile || null };
    },
  },
  {
    name: "amazon_ads_request",
    description: "Calls any Amazon Ads API path (advertising-api.amazon.com), e.g. GET /v2/profiles (profileScope:false), POST /reporting/reports (contentType application/vnd.createasyncreportrequest.v3+json), GET /reporting/reports/{id}, /sp/campaigns/list. Uses the connected profile unless profileId is given. Writes that change campaigns, bids or budgets act on live ads — confirm with the owner first.",
    inputSchema: schema({
      method: s.enum(["GET", "POST", "PUT", "PATCH", "DELETE"], "HTTP method"),
      path: s.str("Path starting with /"),
      query: s.obj("Query parameters"),
      body: s.obj("JSON body"),
      contentType: s.str("Content-Type for the body (Ads API v3 endpoints use vendor types)"),
      accept: s.str("Accept header (default application/json)"),
      profileId: s.str("Advertising profile id (default: the connected one)"),
      profileScope: { type: "boolean", description: "false = send no profile header (needed for /v2/profiles)" },
    }, ["method", "path"]),
    annotations: { openWorldHint: true },
    run: async ({ method, path, query, body, contentType, accept, profileId, profileScope }, env) => {
      if (!String(path || "").startsWith("/")) throw new ToolError("path must start with /");
      return adsRequest(env, { method, path, query, body, contentType, accept, profileId: profileScope === false ? false : profileId });
    },
  },
];
