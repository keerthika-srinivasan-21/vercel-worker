export interface DeliveryConfig { url: string; apiKey: string }

// Queries are constants so you can adjust them after trying them in the Edge GraphQL IDE.
// Verified in docs: item(path, language) and all-variable queries. To confirm in your schema: field(name:) and layout(...){ item { rendered } }.
export const ITEM_FIELD_QUERY = `query($id: String!, $lang: String!, $field: String!) { item(path: $id, language: $lang) { id name field(name: $field) { value } } }`;
export const LAYOUT_QUERY = `query($site: String!, $route: String!, $lang: String!) { layout(site: $site, routePath: $route, language: $lang) { item { rendered } } }`;

export class EdgeDelivery {
  constructor(private cfg: DeliveryConfig, private fetchImpl: typeof fetch = fetch, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  async query<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.fetchImpl(this.cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', sc_apikey: this.cfg.apiKey }, body: JSON.stringify({ query, variables }) });
      if (res.status === 429) { await this.sleep(250 * 2 ** attempt); continue; } // documented: 429 above 80 req/sec
      if (!res.ok) throw new Error(`Edge delivery failed: ${res.status}`);
      const j = (await res.json()) as { data?: T; errors?: { message: string }[] };
      if (j.errors?.length) throw new Error(`Edge GraphQL: ${j.errors[0].message}`);
      return j.data as T;
    }
    throw new Error('Edge delivery still rate-limited after retries');
  }

  async itemField(id: string, lang: string, field: string): Promise<string | undefined> {
    const d = await this.query<{ item: { field: { value: string } | null } | null }>(ITEM_FIELD_QUERY, { id, lang, field });
    return d.item?.field?.value;
  }
  async pageLayoutJson(site: string, route: string, lang: string): Promise<string | undefined> {
    const d = await this.query<{ layout: { item: { rendered: unknown } | null } | null }>(LAYOUT_QUERY, { site, route, lang });
    const r = d.layout?.item?.rendered;
    return r === undefined || r === null ? undefined : JSON.stringify(r);
  }
}

export type Freshness = { verdict: 'live' | 'page_stale' | 'item_missing' | 'page_missing'; itemValue?: string };
/** Does the page's published layout snapshot contain the item's current field value? */
export async function checkFreshness(d: Pick<EdgeDelivery, 'itemField' | 'pageLayoutJson'>, a: { itemId: string; field: string; lang: string; site: string; route: string }): Promise<Freshness> {
  const value = await d.itemField(a.itemId, a.lang, a.field);
  if (value === undefined) return { verdict: 'item_missing' };
  const layout = await d.pageLayoutJson(a.site, a.route, a.lang);
  if (layout === undefined) return { verdict: 'page_missing', itemValue: value };
  return { verdict: layout.includes(JSON.stringify(value).slice(1, -1)) ? 'live' : 'page_stale', itemValue: value };
}
