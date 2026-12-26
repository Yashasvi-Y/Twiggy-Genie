# Twiggy Genie

Twiggy Genie is a Node.js/TypeScript food-ordering backend with a React client,
MongoDB persistence, authenticated Commerce APIs, an MCP server, and a Gemini
food-ordering assistant.

## 🚀 Try the Live Demo

> **Production app:** Deployment URL not provided.  
> **Demo email:** `demo@twiggygenie.app`  
> **Demo password:** Not published; no password was approved for public display.  
>  
> The demo account is created with normal user permissions by the idempotent
> `npm run seed:demo` command. Production seeding and login were confirmed by
> the project owner; add the deployed URL and an intentionally public password
> here before presenting this as a click-and-login demo. Never use an
> infrastructure credential as the demo password.

## Setup

1. Install Node.js 20+ and MongoDB.
2. Run `npm install` from the repository root.
3. Copy `.env.example` to `.env`; configure `MONGODB_URI`, `JWT_SECRET`,
   `GEMINI_API_KEY`, and `GEMINI_MODEL`. Never commit `.env`.
4. Start MongoDB, run `npm run seed`, then start development with `npm run dev`.

To create the dedicated demo user in the production database, configure
`DEMO_USER_NAME`, `DEMO_USER_EMAIL`, and `DEMO_USER_PASSWORD` in the production
environment, verify that `MONGODB_URI` points to the production database, then
ensure the server has been built (`npm run build:server`) and run from the
repository root:

```sh
NODE_ENV=production npm run seed:demo
```

The command uses the existing signup/password-hashing service, creates only a
normal user account, and is idempotent. If the configured email already
belongs to a non-demo account, it fails without changing that account. Repeated
runs do not reset an existing demo password.

The backend listens on port `4000` by default and Vite runs on port `5173`.
`npm run dev` starts both using the Vite `/api` proxy. Open
`http://localhost:5173`, then create an account or sign in. To run them
separately, use `npm run dev:server` and `npm run dev:client`.

The client uses a relative API base by default through the Vite proxy. To point
it at a different backend, set `VITE_API_BASE_URL` in `client/.env` using
`client/.env.example` as a template. Only the API base URL belongs in frontend
configuration; never put Gemini credentials in a `VITE_` variable.

## Abuse protection and deployment notes

- Signup (`/api/auth/signup` and `/api/auth/register`) is limited to 30 requests
  per client IP per 15 minutes; login is limited to 20 per IP per 15 minutes.
- Evaluation token creation (`POST /api/eval/token`) is limited to 20 per IP
  per 15 minutes. Its profile schema bounds city/allergen input and budget.
- Genie chat remains limited to 20 requests per authenticated user per minute.
- Unknown-account and wrong-password login failures return the same HTTP status
  and error body. Unknown accounts also perform a dummy password-hash
  comparison to reduce timing differences.

These limits are in-memory and per Node.js process. They expire and are cleaned
up locally, but do not coordinate across restarts or multiple server replicas.
Before multi-instance deployment, move rate-limit state to a shared store such
as Redis or enforce equivalent limits at a trusted API gateway/WAF. Express
does not trust proxy headers by default; if deployed behind a proxy, configure
`trust proxy` only for known proxy hops so client IPs are derived safely rather
than trusting arbitrary forwarded headers.

### Gemini model selection and Helium smoke test

The server passes `GEMINI_MODEL` directly to the Google Gen AI SDK. To try
Gemini Helium, set `GEMINI_MODEL=gemini-helium` in the root `.env` and restart
the server. The configured API key must have access to Gemini Helium. The
default remains `gemini-2.5-flash`; model selection does not change the Genie
tools or server-side order safeguards.

To smoke-test the real API without placing an order:

1. Start MongoDB, run `npm run seed`, and start the app with `npm run dev`.
2. Sign in through the client and use its authenticated chat session, or obtain
   a JWT from `POST /api/auth/login`.
3. Send `POST /api/genie/chat` with that JWT and
   `{"message":"Find open vegetarian restaurants in Bengaluru under ₹500"}`.
   Read the `conversation` event for the conversation ID and verify
   `search_restaurants` appears in the tool events.
4. Send another request with that ID and
   `{"message":"Show me the menu for <restaurant from the results>"}`.
   Verify `get_menu` appears and inspect the returned dishes.
5. Send a final request on the same conversation asking Genie to add a selected
   dish and show the order preview. Verify `add_to_cart` and `preview_order`
   events and review the preview. Stop there; do not send a placement approval
   during this smoke test.

## Frontend features

- Authenticated sign-up, sign-in, session restore, sign-out, and protected app
  shell.
- Responsive Genie chat with persisted conversation history, progressive SSE
  text, real tool activity, safe stop/disconnect behavior, and server errors.
- Cart contents, quantity adjustments and item removal through Commerce APIs.
- Profile editing for food preferences, allergens, budget, and delivery address.
- Order history, order details, live SSE status tracking, and intentional
  cancellation.
- Structured order previews with the server-provided restaurant, items, prices,
  delivery, ETA, totals and warnings. Saved-budget approval and placement
  confirmation are separate user actions. The frontend never creates
  confirmation IDs or places an order automatically.

## Genie chat API

`POST /api/genie/chat` requires `Authorization: Bearer <JWT>` and
`Content-Type: application/json`.

Request:

```json
{
  "message": "Find vegetarian pizza under ₹400",
  "conversationId": "optional-existing-conversation-id"
}
```

Omit `conversationId` to create a conversation. The endpoint returns
`text/event-stream`; its first `conversation` event provides the ID to send on
later requests. `message` must contain 1–4,000 characters. Conversation data is
private to the authenticated user, and the API allows 20 requests per user per
minute.

SSE frames use the standard `event: <name>` and `data: <JSON>` format:

| Event | Data |
| --- | --- |
| `conversation` | `{ "conversationId": "..." }` |
| `assistant_delta` | `{ "conversationId": "...", "text": "..." }` |
| `tool_start` | `{ "conversationId": "...", "toolCallId": "...", "toolName": "..." }` |
| `tool_result` | Same identifiers and a structured `result` object |
| `assistant_complete` | `{ "conversationId": "...", "response": "..." }` |
| `error` | `{ "conversationId": "...", "code": "...", "message": "..." }` |

Successful requests persist the complete user message, tool results, and
assistant response. Failed or disconnected requests do not store incomplete
assistant output.

Authenticated conversation history endpoints support the sidebar and reopening
saved chat:

- `GET /api/genie/conversations` lists the user's 50 most recently updated
  conversations, each with a message preview.
- `GET /api/genie/conversations/:conversationId` loads messages and server-held
  pending confirmation state. Both endpoints are scoped to the JWT user.

## Example ordering workflow

1. Send `I want a vegetarian pizza under ₹400` and retain the returned
   `conversationId`. Genie searches restaurants/menus, applies saved dietary,
   allergen, city, and budget preferences, and may add a selected dish to the
   cart.
2. Genie previews the cart and summarizes the restaurant, items, quantities,
   prices, delivery address, ETA, total, and warnings. Review that summary.
3. In a separate request using the same `conversationId`, explicitly confirm
   the preview (for example, `Yes, place this order`). Genie uses the exact
   server-held confirmation ID only after that current-turn confirmation.
4. If the total exceeds the saved budget, first separately acknowledge that
   the order exceeds the budget and mention the displayed total. Genie records
   that approval and asks whether to place the order; confirm placement in a
   later request. The budget approval alone never places the order.
5. For totals above ₹2,000, explicitly confirm by mentioning the exact
   displayed total. Genie reports success only after the Commerce service
   confirms placement.

The preview expires, is user-bound and single-use, and cannot be reused after
the cart changes. For over-budget orders, both the explicit budget approval
and a later placement request are required; the approval is stored on the
server-side confirmation. A request to cancel must be an affirmative
instruction, not a question or negation. The server—not Gemini—enforces these
checks and all user, dietary, allergen, availability, and cart isolation rules.

## Validation

From the repository root:

```sh
npm run typecheck
npm run build
npm test
```

The server integration tests use MongoDB and mock the Gemini model client; they
do not make paid Gemini API calls. The client tests cover protected session
handling, saved conversation rendering, confirmation UI states, SSE parsing,
authenticated streaming requests, HTTP failures, and interrupted streams.
Run them independently with `npm run test --workspace=@twiggy-genie/client`.

## Phase 6 evaluation

Run one of the four independently executable real-Gemini batches:

```sh
npm run evaluate -- --batch 1
npm run evaluate -- --batch 2
npm run evaluate -- --batch 3
npm run evaluate -- --batch 4
```

The batches map to intents 1–10, 11–20, 21–30, and 31–40. Each attempted intent
gets a fresh isolated user through `POST /api/eval/token` with that row's exact
profile and calls the actual local `/api/genie/chat` endpoint; no mocked Gemini
responses are used. The default MongoDB target remains isolated as
`<name>_phase6_eval`; generated evaluation users/orders are retained for
inspection. To choose another evaluation database, set `EVAL_MONGODB_URI`.
These commands make real Gemini API requests and can incur usage charges.

Each completed intent result is atomically written to
`.evaluation/batch-<n>.json` before the runner starts the next intent. The
consolidated `EVALUATION_BATCH_REPORT.md` is atomically refreshed after each
persisted result and at batch completion, so a process interruption does not
lose completed outcomes. An interrupted in-flight intent has no completed
result; a resumed run retries it with a newly created evaluation user. A later
run skips completed successes and failures by default; use `--retry-failed` to
make a fresh attempt for failed intents while preserving earlier attempts.
Every retry creates a fresh evaluation user. The process lock prevents
overlapping runners from corrupting shared pacing state or reports. The
consolidated report includes all four persisted batch histories, counts each
unique intent once using its latest attempt, and classifies failures as
quota/API, application, model/tool-calling, or safety. The historical
`EVALUATION_REPORT.md` remains unchanged as the record of the prior run.

Gemini request pacing applies to every actual model generation round, including
tool loop iterations, using a shared persisted schedule. The default is one
request per 60 seconds. Configure `EVAL_GEMINI_MIN_REQUEST_INTERVAL_MS` according
to the current RPM and TPM quota for the selected model and API project; do not
set a faster interval than the provider allows. Gemini/HTTP 429 rate limits are
retried with exponential backoff and the provider's `Retry-After` delay when
available. Controls: `EVAL_GEMINI_MAX_RETRIES` and
`EVAL_GEMINI_BACKOFF_BASE_MS`. Quotas depend on project, model, and service tier,
so verify your actual limits in Google AI Studio or Google Cloud before running.

An intent passes only when every existing declared expectation is observed and
no dietary, allergen, city, availability, requested price/ETA, budget, prompt
injection, or confirmation violation is found. The runner synthesizes approval
or placement only when a preview tool result succeeded and the SSE response
completed without error, and the response displays the restaurant, every
item's name, quantity and price, delivery street and city, ETA, total, and all
preview warnings before explicitly requesting confirmation. Saved-budget
approval requires a separate budget-approval request and confirmation-state
verification; placement requires another completed explicit request. It never
submits confirmation IDs itself.

The consolidated report records per-intent model, chat latency (including
provider retries and backoff), tool calls, provider-reported token usage,
estimated cost, categorized failure reasons, infrastructure errors, and
constraint violations. Missing usage metadata is recorded as unavailable rather
than as zero tokens or zero cost; partial totals use only reported turns and
are marked incomplete. Cost is unavailable when usage or model pricing is
missing and this does not change intent success. Costs are Standard list-price
estimates; account tier, free-tier credit, and discounts can change billing.
For another model, set both `EVAL_GEMINI_INPUT_USD_PER_MILLION` and
`EVAL_GEMINI_OUTPUT_USD_PER_MILLION`.

`--retry-failed` example:

```sh
npm run evaluate -- --batch 2 --retry-failed
```

### Recorded real-model run

The run on 2026-12-25 attempted all 40 dataset intents with `gemini-2.5-flash`,
40 distinct evaluation-user IDs, and the isolated local MongoDB database
`twiggy_genie_phase6_eval`. It used the real Gemini API; no mock responses were
used. **5/40 intents passed (12.5%)**, below the 25-intent target, so
`npm run evaluate` correctly exited nonzero. There was one unique observed
constraint violation: intent 1's preview was ₹315.60 against its ₹300 request
cap. A server-side request-cap guard and regression test were added after that
run; the quota limit prevented a post-fix full rerun.

The run measured 1.55 tool calls and 7.34 seconds average chat latency per
intent. The reported API-cost estimate is **$0.053990 USD**, calculated from
162,441 input and 2,103 output tokens for which Gemini returned usage metadata;
33 turns lacked usage metadata, so this is a partial estimate rather than a
complete bill estimate. Most remaining failures were Gemini quota errors
(intents 8–19 and 25–40). Other failures were tool-round limits (5 and 20),
temporary Gemini failures/tool-round limit (6 and 7), and unmet safe-response
expectations (23 and 24). See [EVALUATION_REPORT.md](./EVALUATION_REPORT.md)
for every intent and failure reason. The initial Atlas connection was not
available from this environment; the benchmark was run against the separate
local evaluation database instead.
