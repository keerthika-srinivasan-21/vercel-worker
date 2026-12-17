import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface LogEntry { ts: string; issueId: string; action: string; target?: string; signal?: string; result?: string }

export class RunLog {
  constructor(private path: string) { mkdirSync(dirname(path), { recursive: true }); }
  record(e: Omit<LogEntry, 'ts'>): void { appendFileSync(this.path, JSON.stringify({ ts: new Date().toISOString(), ...e }) + '\n'); }
  all(): LogEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogEntry);
  }
  countToday(issueId: string, action: string): number {
    const day = new Date().toISOString().slice(0, 10);
    return this.all().filter((e) => e.issueId === issueId && e.action === action && e.ts.startsWith(day)).length;
  }
}
