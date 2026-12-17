import type { Issue } from './catalog';
import type { RunLog } from './runlog';

export type Decision = { action: 'auto_fix' | 'ask_person' | 'escalate'; reason: string };

/** The only place that decides whether a repair may run without a person. Tools must call this before repairing. */
export class Policy {
  constructor(private catalog: Map<string, Issue>, private log: RunLog) {}

  decide(issueId: string, ctx: { preconditionsPassed: boolean; scope?: number }): Decision {
    const issue = this.catalog.get(issueId);
    if (!issue) return { action: 'escalate', reason: `Issue "${issueId}" is not declared in the catalog.` };
    if (issue.status === 'suspended') return { action: 'ask_person', reason: 'Automatic repair is suspended for this issue.' };
    if (!issue.auto_repair) return { action: 'ask_person', reason: 'This issue is not pre-approved for automatic repair.' };
    if (!ctx.preconditionsPassed) return { action: 'escalate', reason: 'Pre-checks did not pass, so the cause may still be present.' };
    if (issue.max_scope && (ctx.scope ?? 0) > issue.max_scope) return { action: 'ask_person', reason: `Scope ${ctx.scope} is above the declared limit of ${issue.max_scope}.` };
    if (issue.max_per_day && this.log.countToday(issueId, 'auto_fix') >= issue.max_per_day) return { action: 'escalate', reason: `Daily limit of ${issue.max_per_day} automatic fixes reached. A repeating failure needs a person.` };
    return { action: 'auto_fix', reason: 'Declared, pre-approved, pre-checks passed, within limits.' };
  }
}
