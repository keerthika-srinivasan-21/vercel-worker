import type { EdgeAdmin } from './edge/admin';
import { analyzeWebhook } from './edge/health';
import type { Policy } from './policy';
import type { RunLog } from './runlog';

export interface ProbeResult { ok: boolean; ms: number; status?: number }
export interface Deps {
  admin: Pick<EdgeAdmin, 'getWebhook' | 'setDisabled' | 'listWebhooks'>;
  policy: Policy; log: RunLog;
  probe: (url: string) => Promise<ProbeResult>;
  probeUrls: Record<string, string>; // webhookId -> safe health URL (never the real webhook URI, which could trigger work)
}

export async function reenableWebhook(d: Deps, id: string) {
  const issueId = 'webhook-disabled-by-system';
  const before = analyzeWebhook(await d.admin.getWebhook(id));
  if (before.status !== 'disabled_by_system') {
    return { performed: false, reason: `Webhook status is "${before.status}". Only a system-disabled webhook is handled automatically.`, before };
  }
  const url = d.probeUrls[id];
  const probe = url ? await d.probe(url) : undefined;
  const decision = d.policy.decide(issueId, { preconditionsPassed: Boolean(probe?.ok) });
  if (decision.action !== 'auto_fix') {
    d.log.record({ issueId, action: decision.action, target: id, signal: before.status, result: decision.reason });
    return { performed: false, decision, probe: probe ?? 'no safe probe URL configured for this webhook', before };
  }
  try {
    await d.admin.setDisabled(id, false);
  } catch (e) {
    d.log.record({ issueId, action: 'auto_fix_failed', target: id, signal: before.status, result: String(e) });
    return { performed: false, reason: `Re-enable failed: ${String(e)}`, before };
  }
  const after = analyzeWebhook(await d.admin.getWebhook(id));
  d.log.record({ issueId, action: 'auto_fix', target: id, signal: before.status, result: after.disabled ? 'still disabled' : 'enabled' });
  return { performed: true, verified: !after.disabled, decision, probe, before, after,
    note: 'Re-enabling does not replay missed publishes. Check affected pages with check_page_freshness.' };
}

export interface Publisher { canPublish(ids: string[]): Promise<boolean>; publish(ids: string[]): Promise<void> }
/** Default until the publish API is verified and wired. Policy then escalates instead of pretending. */
export class NotConfiguredPublisher implements Publisher {
  async canPublish() { return false; }
  async publish(): Promise<void> { throw new Error('No publisher configured'); }
}

export async function republishPages(d: { policy: Policy; log: RunLog; publisher: Publisher }, ids: string[]) {
  const issueId = 'page-not-republished';
  const ok = await d.publisher.canPublish(ids);
  const decision = d.policy.decide(issueId, { preconditionsPassed: ok, scope: ids.length });
  if (decision.action !== 'auto_fix') {
    d.log.record({ issueId, action: decision.action, target: ids.join(','), result: decision.reason });
    return { performed: false, decision };
  }
  await d.publisher.publish(ids);
  d.log.record({ issueId, action: 'auto_fix', target: ids.join(','), result: 'published' });
  return { performed: true, decision, note: 'Now run check_page_freshness to verify.' };
}
