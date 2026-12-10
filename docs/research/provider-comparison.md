# Tool platform comparison: Treg, Monid, o11, ToolRouter

> Renamed: on 2026-12-10 the project was renamed to **Every Free API** (commands `every-free-api` / `efapi`, data folder `~/.every-free-api`, `EVERY_FREE_API_HOME`, MCP server name `every-free-api`). This document predates the rename and keeps the old name (Agent Switch, `agent-switch`) as written. Old and new names and the migration: [ADR-0005](../adr/0005-rename-every-free-api.md).

Investigated on 2026-12-09 by reading each platform's public docs, OpenAPI files and terms, and by
calling only free, no-account endpoints (public catalogs and the unauthenticated MCP `tools/list`).
No account was created, no OAuth login was done, nothing was paid. `UNKNOWN` means the item was
searched for and not found in public material on that date.

## Summary

| | Treg | Monid | o11 | ToolRouter |
|---|---|---|---|---|
| Catalog size (claimed) | thousands of endpoints | 4,400+ endpoints | 8,078 tools in tool-reference index | 430 tools / 1,841 skills |
| Free public catalog | yes (`/catalog/search`) | yes (`/public/v1/endpoints`) | yes (static tool-reference JSON) | yes (`/v1/tools`, `/v1/tools/search`) |
| Call API | `GET/POST /call/<id>` | `POST /v1/run` | `POST /v1/call` | `POST /v1/tools/call` |
| Auth | `X-Treg-Token` header | `Authorization: Bearer` | `Authorization: Bearer` (card key) | `Authorization: Bearer tr_live_*` |
| Per-call price in catalog | USD per endpoint | USD per call / per result | micro-USD (`capturedPrice`, estimate) | only `"free"` / `"paid"` per skill |
| Per-call cost ceiling | `X-Treg-Route-Max-Cost` | `maxCost` (USD) | `maxCostMicros` | none found (UNKNOWN) |
| Balance API | `GET /orgs/<id>/balance` | `GET /v1/wallet/balance` | `POST /v1/balance` | `GET /v1/billing/balance` |
| Official MCP | `https://treg.to/mcp/` (OAuth) | `https://mcp.monid.ai/v1` (OAuth only) | `<wallet>/mcp` (bearer key or OAuth), `o11 mcp` (stdio) | `https://api.toolrouter.com/mcp` (bearer key), `npx -y toolrouter-mcp` |
| BYOK | yes (team's own keys first) | UNKNOWN | yes (`credentialMode: "customer"` + `connectionId`) | yes (saved credentials or `X-Provider-Key-*`) |
| Aggregation by a third-party tool | resale supported | forbidden to resell as a standalone API/catalog/marketplace | no clause found | resale/redistribution without authorization forbidden |

What this means for agent-switch: agent-switch is a local, single-user router that uses the user's
own key for each platform. It does not resell, re-host or share any platform's catalog or
credentials, so it stays inside all four sets of terms. Publishing agent-switch as a hosted service
that resells these platforms would not.

## Treg

| Item | Finding | Source |
|---|---|---|
| Tool listing | Public, free search: `GET https://treg.to/catalog/search?q=` and `GET /catalog/endpoints/<id>` | https://treg.to/llms.txt |
| Tool calling | `GET|POST https://treg.to/call/<id>` with `X-Treg-Token`; cost in `X-Treg-Cost-Micro` | https://treg.to/integrate.md |
| Auth | Org-scoped token in `X-Treg-Token`; MCP at `https://treg.to/mcp/` uses OAuth | https://treg.to/llms.txt |
| Pricing | USD price per endpoint in the catalog (`cost.usd`); Treg's own account at 0% markup | https://treg.to/llms.txt |
| Balance API | `GET /orgs/<id>/balance` | https://treg.to/integrate.md |
| Free tier | $1 one-time credit for new verified accounts; free routes used when verified | https://treg.to/llms.txt |
| Rate limits | Configurable spend/call caps answer `429` (`platform_daily_cap_reached`, `end_user_call_cap_reached`); global numeric limit UNKNOWN | https://treg.to/integrate.md |
| Aggregation / BYOK | Team's own provider key first, then a free route, then Treg's key; reselling to end users is a documented use case | https://treg.to/integrate.md, https://treg.to/terms |
| Official SDK | UNKNOWN (HTTP API and MCP only) | https://treg.to/llms.txt |

## Monid

| Item | Finding | Source |
|---|---|---|
| Tool listing | Free, no auth: `GET https://api.monid.ai/public/v1/endpoints?q=&limit=&cursor=&provider=&category=` returns `{items, cursor, total}`; detail at `/public/v1/providers/{p}/endpoints/{e}` (no input schema). Authed: `POST /v1/discover/endpoints`, `POST /v1/inspect` (input schema, price, limits) | https://monid.ai/openapi.json |
| Tool calling | `POST /v1/run` with `{provider, endpoint, input:{body, queryParams, pathParams}, maxCost}`; async runs answer `202`, poll `GET /v1/runs/{runId}` | https://monid.ai/openapi.json |
| Auth | `Authorization: Bearer <key>`; keys from the dashboard or `monid setup` (CLI) | https://monid.ai/docs/llms.txt, https://monid.ai/SKILL.md |
| Pricing | Per endpoint `price{type: PER_CALL or PER_RESULT, amount{value, currency:USD}, per, unit}`; `maxCost` in USD (0 = only free runs); estimate above `maxCost` answers `400 MAX_COST_EXCEEDED` with no charge; metered endpoints can finish above it | https://monid.ai/openapi.json |
| Balance API | `GET /v1/wallet/balance` returns `{balance{value, currency}, held, topup}` | https://monid.ai/openapi.json |
| Free tier | Endpoints tagged `free` (e.g. provider `sft`, `/free/reddit/search`, price 0) with tighter limits: 50/hour and 200/day for social tools, 300/day for all `sft` endpoints, per workspace | `GET https://api.monid.ai/public/v1/endpoints?provider=sft` (live, 2026-12-09) |
| Rate limits | Per endpoint, given as text in inspect/offer (e.g. "30/min, 500/hour per workspace"); `429` on overrun; public catalog has no rate-limit headers | https://monid.ai/openapi.json |
| Aggregation / BYOK | Terms §3.3 forbid reselling or offering the Services or Provider Products as a standalone API, catalog or marketplace, sharing credentials outside the account, and building substitutes. BYOK: UNKNOWN | https://monid.ai/legal/terms |
| Official SDK | CLI `@monid-ai/cli`; no language SDK found (UNKNOWN). MCP `https://mcp.monid.ai/v1` is OAuth only, so agent-switch cannot use it with a key | https://monid.ai/docs/guide/quickstart-mcp.md |

## o11

| Item | Finding | Source |
|---|---|---|
| Tool listing | Free, no auth: `GET https://go.o11.ai/v1/tool-reference/index.json` (`{toolCount, tools:[{id, file, url}]}`, 2.2 MB) and per-tool `<sha>.json` with request contract and `capturedPrice`. Authed: `POST /v1/find_tools`, `POST /v1/inspect` (401 without key) | https://docs.o11.ai/tool-contracts/, live probe |
| Tool calling | `POST /v1/call` with `{tool, params, maxCostMicros?, idempotencyKey?, credentialMode?}`; pending receipts are fetched with `get_invocation` | https://docs.o11.ai/http-api/ |
| Auth | Card-scoped API key, `Authorization: Bearer`; setup keys expire after 15 min if unused; OAuth tokens 1 h, renew up to 30 days | https://docs.o11.ai/authentication/ |
| Pricing | Micro-USD strings; `find_tools` price `{micros, basis: free|call|variable, ...}`; the public tool-reference price is a captured snapshot and o11 says to use inspect/quote for the selected card | https://docs.o11.ai/pricing/ |
| Balance API | `POST /v1/balance {}` returns `availableMicros`, `reservedMicros`, `status` (available = card allowance and wallet funds) | https://docs.o11.ai/pricing/ |
| Free tier | Tools with price basis `free`; no account-level free credit found (UNKNOWN) | https://docs.o11.ai/pricing/ |
| Rate limits | `429 BUSY` with `Retry-After`; supplier rate limits are retried by o11 for up to 5 min. Numeric limits UNKNOWN | https://docs.o11.ai/errors-and-limits/ |
| Aggregation / BYOK | BYOK: `credentialMode: "customer"` with a `connectionId` charges the user's own provider account. Terms §3 forbid automated access to the website; no clause on third-party aggregation found | https://docs.o11.ai/tools-and-connections/, https://o11.ai/terms-of-service |
| Official SDK | `@o11/sdk` (`ToolClient`), CLI `o11` (also `o11 mcp` stdio bridge); remote MCP `<wallet>/mcp` with bearer key | https://docs.o11.ai/typescript-sdk/, https://docs.o11.ai/mcp/ |

## ToolRouter

| Item | Finding | Source |
|---|---|---|
| Tool listing | Free, no auth: `GET https://api.toolrouter.com/v1/tools` (~5 MB), `/v1/tools/search?q=`, `/v1/tools/{tool}`; a tool has several skills with `inputSchema` and `pricing` | https://api.toolrouter.com/openapi.json, live probe |
| Tool calling | `POST /v1/tools/call` with `{tool, skill, input}`; long jobs return `job_id`, poll `GET /v1/jobs/{jobId}` | https://toolrouter.com/docs/api-reference |
| Auth | `Authorization: Bearer tr_live_*` for REST and hosted MCP `tools/call`; MCP `tools/list` works without auth | https://toolrouter.com/docs/integration |
| Pricing | Skill `pricing` is only `"free"` or `"paid"`; paid calls bill `max($0.01, raw_cost)`, up to $15, reserved before the call; failed paid calls are not charged; response `usage.cost` is the charge | https://toolrouter.com/docs/billing |
| Balance API | `GET /v1/billing/balance` returns `{available_usd, plan}` | https://api.toolrouter.com/openapi.json |
| Free tier | Free skills never charge; optional Lite $9/mo and Plus $19/mo add credits and higher limits | https://toolrouter.com/docs/billing, https://toolrouter.com/llms.txt |
| Rate limits | `RateLimit` / `RateLimit-Policy` headers and `429`; numbers per plan UNKNOWN | https://api.toolrouter.com/openapi.json |
| Aggregation / BYOK | BYOK via saved credentials or `X-Provider-Key-*` headers, metered at 5% of provider cost (min $0.001). Terms forbid reselling or redistributing access without authorization and creating accounts or keys by automated means | https://toolrouter.com/docs/billing, https://toolrouter.com/terms.md |
| Official SDK | `toolrouter-mcp` (npm, MCP server), `toolrouter` CLI; no language SDK found (UNKNOWN) | https://toolrouter.com/llms.txt, https://github.com/Humanleap/toolrouter-mcp |

## How agent-switch maps these

| | Adapter | search / describe | call | balance | price source |
|---|---|---|---|---|---|
| Treg | `treg` (HTTP) | public catalog | token | not implemented | `official-live` |
| Monid | `monid` (HTTP) | public catalog; `inspect` when a key is set | key | `/v1/wallet/balance` | `official-live` (catalog price, minimum for per-result) |
| o11 | `o11` (HTTP), `o11-mcp` (MCP + balance) | public tool-reference; `inspect` when a key is set | key | `/v1/balance` | `local-estimate` (captured price) or `official-live` (inspect) |
| ToolRouter | `toolrouter` (HTTP), `toolrouter-mcp` (MCP + balance) | public catalog | key | `/v1/billing/balance` | free: `official-live` $0; paid: `unknown` (blocked by policy) |

Monid's official MCP needs OAuth, which the generic MCP upstream does not support, so Monid has only
the HTTP adapter.

Calls that create accounts, keys or payments are never made by agent-switch: ToolRouter
`POST /v1/auth/provision`, `account_setup`, `key_create`, `top_up_credits`; o11 `topup`, `create_api_key`;
Monid top-up and promo endpoints.
