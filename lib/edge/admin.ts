export interface EdgeAdminConfig { baseUrl: string; authUrl: string; clientId: string; clientSecret: string }
export interface Webhook {
  id: string; tenantId?: string; label?: string; uri: string; method?: string; headers?: Record<string, string>;
  body?: string; bodyInclude?: string; executionMode?: string; disabled?: boolean;
  lastRuns?: { timestamp: string; success: boolean; message?: string }[];
}

// Allow-list: the worker can only touch webhook endpoints. DELETE /content (wipes all Edge data) is unreachable by design.
const ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: 'GET', pattern: /^\/webhooks$/ },
  { method: 'GET', pattern: /^\/webhooks\/[\w-]+$/ },
  { method: 'PUT', pattern: /^\/webhooks\/[\w-]+$/ },
];
export function isAllowed(method: string, path: string): boolean {
  return ALLOWED.some((a) => a.method === method && a.pattern.test(path));
}

// Fields sent back on update. Based on the documented PUT example; confirm against a dev webhook.
const UPDATE_FIELDS = ['tenantId', 'label', 'uri', 'method', 'headers', 'body', 'bodyInclude', 'executionMode', 'disabled'] as const;

export class EdgeAdmin {
  private token?: { value: string; exp: number };
  constructor(private cfg: EdgeAdminConfig, private fetchImpl: typeof fetch = fetch) {}

  private async getToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    if (!this.cfg.clientId || !this.cfg.clientSecret) throw new Error('EDGE_CLIENT_ID and EDGE_CLIENT_SECRET are not set in the worker environment');
    const res = await this.fetchImpl(this.cfg.authUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ audience: 'https://api.sitecorecloud.io', grant_type: 'client_credentials', client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret }),
    });
    if (!res.ok) throw new Error(`Token request failed: ${res.status} ${(await res.text()).slice(0, 300)}`); // auth error bodies carry a reason, never the secret
    const j = (await res.json()) as { access_token: string; expires_in?: number };
    this.token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T | undefined> {
    if (!isAllowed(method, path)) throw new Error(`Blocked by allow-list: ${method} ${path}`);
    const res = await this.fetchImpl(this.cfg.baseUrl + path, {
      method,
      headers: { authorization: `Bearer ${await this.getToken()}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Edge Admin ${method} ${path} failed: ${res.status} ${(await res.text()).slice(0, 300)}`); // error bodies carry a code such as edge.cdn.3
    return res.status === 204 ? undefined : ((await res.json()) as T);
  }

  listWebhooks() { return this.call<Webhook[]>('GET', '/webhooks').then((r) => r ?? []); }
  getWebhook(id: string) { return this.call<Webhook>('GET', `/webhooks/${id}`) as Promise<Webhook>; }
  async setDisabled(id: string, disabled: boolean): Promise<void> {
    const w = await this.getWebhook(id);
    const body: Record<string, unknown> = {};
    for (const f of UPDATE_FIELDS) if (w[f] !== undefined) body[f] = w[f];
    body.disabled = disabled;
    await this.call('PUT', `/webhooks/${id}`, body);
  }
}
