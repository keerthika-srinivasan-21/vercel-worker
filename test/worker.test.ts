import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCatalog } from '../lib/catalog';
import { catalogData } from '../lib/catalog-data';
import { RunLog } from '../lib/runlog';
import { Policy } from '../lib/policy';
import { isAllowed, type Webhook } from '../lib/edge/admin';
import { analyzeWebhook } from '../lib/edge/health';
import { checkFreshness } from '../lib/edge/delivery';
import { reenableWebhook, republishPages, NotConfiguredPublisher } from '../lib/actions';

const mk = () => { const catalog = buildCatalog(catalogData); const log = new RunLog(join(mkdtempSync(join(tmpdir(), 'w-')), 'log.jsonl')); return { catalog, log, policy: new Policy(catalog, log) }; };
const fails = (n: number, msgLast?: string) => Array.from({ length: n }, (_, i) => ({ timestamp: `2026-12-0${i + 1}T10:00:00Z`, success: false, message: i === n - 1 ? msgLast ?? 'timeout' : 'timeout' }));
const disabledHook = (id = 'w1'): Webhook => ({ id, uri: 'https://x', disabled: true, lastRuns: [{ timestamp: '2026-11-30T09:00:00Z', success: true }, ...fails(9), { timestamp: '2026-12-10T10:00:00Z', success: false, message: 'The webhook has failed the past 10 consecutive executions and is now disabled' }] });

test('allow-list blocks DELETE /content and allows webhook calls', () => {
  assert.equal(isAllowed('DELETE', '/content'), false);
  assert.equal(isAllowed('PUT', '/webhooks/abc-1'), true);
  assert.equal(isAllowed('GET', '/webhooks'), true);
  assert.equal(isAllowed('POST', '/webhooks'), false);
});
test('analyze: system-disabled, streak, last success, no headers', () => {
  const h = analyzeWebhook({ ...disabledHook(), headers: { authorization: 'secret' } });
  assert.equal(h.status, 'disabled_by_system'); assert.equal(h.consecutiveFailures, 10);
  assert.equal(h.lastSuccess, '2026-11-30T09:00:00Z'); assert.ok(!JSON.stringify(h).includes('secret'));
});
test('analyze: at risk and healthy', () => {
  assert.equal(analyzeWebhook({ id: 'a', uri: 'u', lastRuns: fails(3) }).status, 'at_risk');
  assert.equal(analyzeWebhook({ id: 'a', uri: 'u', lastRuns: [{ timestamp: 't', success: true }] }).status, 'healthy');
});
test('policy: unknown, suspended, not pre-approved, failed precheck, scope', () => {
  const { policy, catalog } = mk();
  assert.equal(policy.decide('nope', { preconditionsPassed: true }).action, 'escalate');
  assert.equal(policy.decide('item-name-clash', { preconditionsPassed: true }).action, 'ask_person');
  assert.equal(policy.decide('webhook-disabled-by-system', { preconditionsPassed: false }).action, 'escalate');
  assert.equal(policy.decide('page-not-republished', { preconditionsPassed: true, scope: 11 }).action, 'ask_person');
  catalog.get('webhook-disabled-by-system')!.status = 'suspended';
  assert.equal(policy.decide('webhook-disabled-by-system', { preconditionsPassed: true }).action, 'ask_person');
});
test('re-enable: fixes once, verifies, then hits the daily cap', async () => {
  const { policy, log } = mk(); let hook = disabledHook(); let puts = 0;
  const admin = { getWebhook: async () => hook, listWebhooks: async () => [hook], setDisabled: async (_: string, d: boolean) => { puts++; hook = { ...hook, disabled: d }; } };
  const deps = { admin, policy, log, probe: async () => ({ ok: true, ms: 40, status: 200 }), probeUrls: { w1: 'https://health' } };
  const r1: any = await reenableWebhook(deps, 'w1'); assert.equal(r1.performed, true); assert.equal(r1.verified, true);
  for (let i = 0; i < 1; i++) { hook = disabledHook(); await reenableWebhook(deps, 'w1'); } // second fix allowed (limit 2)
  hook = disabledHook(); const r3: any = await reenableWebhook(deps, 'w1');
  assert.equal(r3.performed, false); assert.equal(r3.decision.action, 'escalate'); assert.equal(puts, 2);
});
test('re-enable: refuses when probe fails or no safe probe URL', async () => {
  const { policy, log } = mk(); let puts = 0;
  const admin = { getWebhook: async () => disabledHook(), listWebhooks: async () => [], setDisabled: async () => { puts++; } };
  const bad: any = await reenableWebhook({ admin, policy, log, probe: async () => ({ ok: false, ms: 9000 }), probeUrls: { w1: 'u' } }, 'w1');
  const none: any = await reenableWebhook({ admin, policy, log, probe: async () => ({ ok: true, ms: 1 }), probeUrls: {} }, 'w1');
  assert.equal(bad.performed, false); assert.equal(none.performed, false); assert.equal(puts, 0);
});
test('republish escalates when no publisher is configured', async () => {
  const { policy, log } = mk();
  const r: any = await republishPages({ policy, log, publisher: new NotConfiguredPublisher() }, ['p1']);
  assert.equal(r.performed, false); assert.equal(r.decision.action, 'escalate');
});
test('freshness verdicts', async () => {
  const a = { itemId: 'i', field: 'Title', lang: 'en', site: 's', route: '/' };
  const d = (item?: string, layout?: string) => ({ itemField: async () => item, pageLayoutJson: async () => layout });
  assert.equal((await checkFreshness(d('Spring promo', '{"x":"Spring promo"}'), a)).verdict, 'live');
  assert.equal((await checkFreshness(d('Holiday offer', '{"x":"Spring promo"}'), a)).verdict, 'page_stale');
  assert.equal((await checkFreshness(d(undefined, '{}'), a)).verdict, 'item_missing');
  assert.equal((await checkFreshness(d('v', undefined), a)).verdict, 'page_missing');
});

test('token: clear message when credentials are missing, reason shown on 400', async () => {
  const { EdgeAdmin } = await import('../lib/edge/admin');
  const cfg = { baseUrl: 'b', authUrl: 'a', clientId: '', clientSecret: '' };
  await assert.rejects(new EdgeAdmin(cfg).listWebhooks(), /not set/);
  const f = (async () => new Response('{"error":"invalid_request","error_description":"bad audience"}', { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(new EdgeAdmin({ ...cfg, clientId: 'x', clientSecret: 'y' }, f).listWebhooks(), /400.*bad audience/);
});


test('probe URLs: empty is fine, bad JSON gives a clear message; blank env counts as unset', async () => {
  const { parseProbeUrls, getEnv } = await import('../lib/env');
  assert.deepEqual(parseProbeUrls(''), {}); assert.deepEqual(parseProbeUrls('  '), {});
  assert.deepEqual(parseProbeUrls('{"a":"https://x"}'), { a: 'https://x' });
  assert.throws(() => parseProbeUrls('{oops'), /must be JSON/); assert.throws(() => parseProbeUrls('{"a":1}'), /must be JSON/);
  process.env.T_BLANK = ''; assert.equal(getEnv('T_BLANK', 'dflt'), 'dflt');
});

test('admin: 401 body is surfaced', async () => {
  const { EdgeAdmin } = await import('../lib/edge/admin');
  const f = (async (u: string) => String(u).includes('oauth') ? new Response('{"access_token":"t","expires_in":86400}', { status: 200 }) : new Response('edge.cdn.3: Invalid JWT', { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(new EdgeAdmin({ baseUrl: 'https://b/api/admin/v1', authUrl: 'https://a/oauth/token', clientId: 'x', clientSecret: 'y' }, f).listWebhooks(), /401 edge\.cdn\.3: Invalid JWT/);
});
