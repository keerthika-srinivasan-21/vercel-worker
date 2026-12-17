import { timingSafeEqual } from 'node:crypto';
import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import { z } from 'zod';
import { buildCatalog } from '../../../lib/catalog';
import { catalogData } from '../../../lib/catalog-data';
import { RunLog } from '../../../lib/runlog';
import { Policy } from '../../../lib/policy';
import { EdgeAdmin } from '../../../lib/edge/admin';
import { EdgeDelivery, checkFreshness } from '../../../lib/edge/delivery';
import { analyzeWebhook } from '../../../lib/edge/health';
import { NotConfiguredPublisher, reenableWebhook, republishPages, type Deps } from '../../../lib/actions';
import { getEnv, parseProbeUrls } from '../../../lib/env';

export const dynamic = 'force-dynamic';

const catalog = buildCatalog(catalogData);
const bearer = getEnv('MCP_BEARER');
const out = (o: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(o, null, 2) }] });

function makeDeps() {
  const log = new RunLog(getEnv('RUNLOG_PATH', '/tmp/headless-ops-runlog.jsonl')); // /tmp is temporary on Vercel: fine for testing, not for the daily limit in production
  const policy = new Policy(catalog, log);
  const admin = new EdgeAdmin({ baseUrl: getEnv('EDGE_ADMIN_BASE', 'https://edge.sitecorecloud.io/api/admin/v1'), authUrl: getEnv('AUTH_URL', 'https://auth.sitecorecloud.io/oauth/token'), clientId: getEnv('EDGE_CLIENT_ID'), clientSecret: getEnv('EDGE_CLIENT_SECRET') });
  const delivery = new EdgeDelivery({ url: getEnv('EDGE_DELIVERY_URL', 'https://edge.sitecorecloud.io/api/graphql/v1'), apiKey: getEnv('EDGE_DELIVERY_KEY') });
  const probe: Deps['probe'] = async (url) => {
    const t = Date.now(); const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), Number(getEnv('PROBE_TIMEOUT_MS', '5000')));
    try { const r = await fetch(url, { signal: ac.signal }); const ms = Date.now() - t; return { ok: r.status < 400 && ms < Number(getEnv('PROBE_MAX_MS', '5000')), ms, status: r.status }; }
    catch { return { ok: false, ms: Date.now() - t }; } finally { clearTimeout(timer); }
  };
  const deps: Deps = { admin, policy, log, probe, probeUrls: parseProbeUrls(getEnv('WEBHOOK_PROBE_URLS')) };
  return { deps, delivery, policy, log };
}

const handler = createMcpHandler((server) => {
  server.registerTool('ping', { description: 'Connectivity test. Returns the server time and the mode (safe or full).', inputSchema: z.object({}) },
    async () => out({ ok: true, time: new Date().toISOString(), mode: bearer ? 'full' : 'safe' }));
  server.registerTool('list_issues', { description: 'List declared issues, their risk level and whether automatic repair is pre-approved.', inputSchema: z.object({}) },
    async () => out([...catalog.values()].map(({ id, title, risk, auto_repair, status, escalate }) => ({ id, title, risk, auto_repair, status, escalate }))));

  // Safe mode: with no MCP_BEARER set, the admin tools below are NOT registered at all.
  if (!bearer) return;
  const { deps, delivery, policy, log } = makeDeps();
  server.registerTool('get_webhook_health', { description: 'Check Experience Edge webhooks: disabled state, consecutive failures, last success, recent error messages. Never returns headers.', inputSchema: z.object({ webhookId: z.string().optional() }) },
    async ({ webhookId }) => out((webhookId ? [await deps.admin.getWebhook(webhookId)] : await deps.admin.listWebhooks()).map(analyzeWebhook)));
  server.registerTool('reenable_webhook', { description: 'Re-enable a webhook the system switched off. Runs only if policy allows: pre-approved, safe receiver probe passes, within daily limit.', inputSchema: z.object({ webhookId: z.string() }) },
    async ({ webhookId }) => out(await reenableWebhook(deps, webhookId)));
  server.registerTool('check_page_freshness', { description: 'Compare a shared item field on Experience Edge with the page layout snapshot. Verdict: live, page_stale, item_missing, page_missing.', inputSchema: z.object({ itemId: z.string(), field: z.string(), language: z.string().default('en'), site: z.string(), route: z.string() }) },
    async (a) => out(await checkFreshness(delivery, { itemId: a.itemId, field: a.field, lang: a.language, site: a.site, route: a.route })));
  server.registerTool('republish_pages', { description: 'Republish pages whose shared content changed. Policy-gated; escalates if no publisher is configured.', inputSchema: z.object({ pageIds: z.array(z.string()).min(1) }) },
    async ({ pageIds }) => out(await republishPages({ policy, log, publisher: new NotConfiguredPublisher() }, pageIds)));
});

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const verifyToken = (_req: Request, token?: string) =>
  bearer && token && sameToken(token, bearer) ? { token, clientId: 'ops-client', scopes: ['ops'], expiresAt: Math.floor(Date.now() / 1000) + 3600 } : undefined;

const authed = withMcpAuth(handler, verifyToken, { required: Boolean(bearer) });
export { authed as GET, authed as POST };
