import type { Webhook } from './admin';

export const WARN_AT = Number(process.env.WARN_AT_FAILURES ?? 3); // early-warning streak; our choice, not Sitecore's
const SYSTEM_DISABLE_TEXT = 'now disabled'; // docs: "The webhook has failed the past 10 consecutive executions and is now disabled"

export interface WebhookHealth {
  id: string; label?: string; disabled: boolean; disabledBySystem: boolean;
  consecutiveFailures: number; lastSuccess?: string; firstFailureInStreak?: string;
  recentMessages: string[]; status: 'disabled_by_system' | 'disabled_other' | 'at_risk' | 'healthy';
}

/** Pure analysis of a webhook object. Never returns headers (they may hold secrets). */
export function analyzeWebhook(w: Webhook): WebhookHealth {
  const runs = [...(w.lastRuns ?? [])].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  let streak = 0, first: string | undefined;
  for (let i = runs.length - 1; i >= 0 && !runs[i].success; i--) { streak++; first = runs[i].timestamp; }
  const lastSuccess = [...runs].reverse().find((r) => r.success)?.timestamp;
  const disabled = Boolean(w.disabled);
  const disabledBySystem = disabled && runs.some((r) => (r.message ?? '').toLowerCase().includes(SYSTEM_DISABLE_TEXT));
  const status = disabled ? (disabledBySystem ? 'disabled_by_system' : 'disabled_other') : streak >= WARN_AT ? 'at_risk' : 'healthy';
  return { id: w.id, label: w.label, disabled, disabledBySystem, consecutiveFailures: streak, lastSuccess, firstFailureInStreak: first,
    recentMessages: runs.filter((r) => !r.success && r.message).slice(-3).map((r) => r.message as string), status };
}
