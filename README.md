# Headless ops worker (Vercel version, for testing)

The same catalog, policy and Edge clients as the standalone worker, served as an MCP endpoint from a Next.js route (`app/api/mcp/route.ts`, using `mcp-handler`).

## Two modes
- **Safe mode (no `MCP_BEARER`):** only `ping` and `list_issues` are registered. No credentials needed. Use this to prove Agentic Studio can reach the server.
- **Full mode (`MCP_BEARER` set):** every request must send `Authorization: Bearer <MCP_BEARER>`. Also registers `get_webhook_health`, `reenable_webhook`, `check_page_freshness`, `republish_pages`. Needs the Edge variables below.

## Run locally
```
npm install
npm test
npm run build && npm start      # http://localhost:3000/api/mcp
```
Local env goes in `.env.local` (copy `.env.example`). Never commit it.

## Deploy to Vercel
1. Put this folder in a private Git repo and import it at vercel.com (Next.js is detected, Node 22).
2. First deploy with NO environment variables (safe mode). Test `https://<project>.vercel.app/api/mcp`.
3. Then add, in Project Settings > Environment Variables: `MCP_BEARER` (long random value), `EDGE_CLIENT_ID`, `EDGE_CLIENT_SECRET`, `EDGE_DELIVERY_KEY` (only for check_page_freshness), `WEBHOOK_PROBE_URLS`. Redeploy.
4. Connector URL for Agentic Studio: `https://<project>.vercel.app/api/mcp`.

## Test without Agentic Studio
MCP Inspector (`npx @modelcontextprotocol/inspector`), transport Streamable HTTP, the URL above, and the bearer token in its Authentication section for full mode.

## Limits to know
- The run log is in `/tmp`, which is temporary on Vercel, so the daily-limit counter resets. Fine for testing only.
- The catalog is in `lib/catalog-data.ts` (edit, commit, redeploy).
- `republish_pages` has no publisher wired, so it escalates.
- Vercel's free Hobby plan is for non-commercial, personal use only.
