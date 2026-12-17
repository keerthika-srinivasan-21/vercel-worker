export function getEnv(key: string, fallback = ''): string {
  const v = process.env[key];
  return v !== undefined && v.trim() !== '' ? v : fallback;
}
export function parseProbeUrls(raw: string): Record<string, string> {
  if (!raw.trim()) return {};
  const hint = 'WEBHOOK_PROBE_URLS must be JSON like {"<webhook id>":"https://host/health"}, or left empty';
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new Error(hint); }
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'string')) throw new Error(hint);
  return v as Record<string, string>;
}
