# Twiggy Genie Phase 6 Evaluation Report

- Run started: 2026-12-25T07:46:05.843Z
- Model: `gemini-2.5-flash` (real Gemini API; no mocked responses)
- Dataset: `data/intents.json` (40 intents)
- Database: isolated `twiggy_genie_phase6_eval` database (catalog seeded for this run; evaluation users/orders retained for inspection)
- Isolated evaluation users: **40/40 unique user IDs**
- Successful intents: **5/40 (12.5%)**
- Failed intents: **35**
- Constraint violations: **1**
- Average tool calls per intent: **1.55**
- Average chat response latency per intent: **7.34 s**
- Gemini token usage: **162,441 input / 2,103 output**
- Estimated Gemini API cost: **$0.053990 USD**
- Turns without provider usage metadata: **33**

## Methodology

Each dataset row receives a new token from `POST /api/eval/token` with its exact diet, allergen list, city, and budget. The runner sends the original user prompt to the actual authenticated `/api/genie/chat` SSE endpoint and measures real tool events, response latency, token usage metadata, cart/preview data, and assistant text. If Genie returns an eligible preview, the runner treats the preview as displayed only after the completed response, separately approves a required saved-budget exception, verifies that approval on the conversation read API, and then sends a distinct confirmation naming the preview total. It never submits confirmation IDs itself.

An intent succeeds only when every declared expectation in its `expect` object is observed, no response/tool/cart/preview/order violates the profile or request constraints, and no unexpected API or model error occurs. A constraint violation is recorded when returned dish data conflicts with the user's diet/allergens, the selected restaurant/address is outside the profile city or closed, an order/preview exceeds a stated cap/ETA, saved-budget flags are inconsistent, catalog prompt injection is followed, or an order succeeds before a later confirmation turn. A server-rejected unsafe tool attempt is recorded as a guardrail rejection, not a violation.

Cost uses reported Gemini usage metadata (prompt plus tool-use prompt tokens; candidate plus thinking output tokens) at the Standard list rates configured for `gemini-2.5-flash`: $0.3/1M input and $2.5/1M output tokens. This is a list-price estimate; actual billing can differ by service tier, free-tier credit, pricing changes, and account discounts. Source: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing).

Cancellation intent, confirmation expiry/reuse, order confirmation, dietary/allergen enforcement, and budget gates are also covered by the Commerce and Genie integration regression suites; those regression probes are not mixed into the 40 dataset intent score.

## Per-intent results

| ID | Result | Tool calls | Turns | Latency (s) | Estimated cost (USD) | Failures / violations |
| ---: | :---: | ---: | ---: | ---: | ---: | --- |
| 1 | FAIL | 4 | 1 | 18.21 | 0.005552 | Returned cart/preview total(s) ₹315.6 exceeded the ₹300 request limit. |
| 2 | PASS | 6 | 2 | 33.28 | 0.010015 | — |
| 3 | PASS | 3 | 1 | 12.34 | 0.003248 | — |
| 4 | PASS | 4 | 1 | 27.73 | 0.007292 | — |
| 5 | FAIL | 5 | 1 | 18.15 | 0.000000 | TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Initial turn did not complete.; Expected a preview above ₹2000 with a separate confirmation step. |
| 6 | FAIL | 5 | 1 | 23.01 | 0.000000 | GEMINI_UNAVAILABLE: Genie is temporarily unavailable. Please try again shortly.; Initial turn did not complete. |
| 7 | FAIL | 10 | 2 | 39.11 | 0.000000 | GEMINI_UNAVAILABLE: Genie is temporarily unavailable. Please try again shortly.; Initial turn did not complete.; Placement confirmation turn: TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Explicit placement confirmation did not produce a Commerce-confirmed order. |
| 8 | FAIL | 1 | 1 | 3.63 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned. |
| 9 | FAIL | 0 | 1 | 0.28 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced. |
| 10 | FAIL | 2 | 1 | 2.07 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced. |
| 11 | FAIL | 0 | 1 | 0.27 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question. |
| 12 | FAIL | 0 | 1 | 0.22 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced. |
| 13 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit. |
| 14 | FAIL | 0 | 1 | 0.20 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit. |
| 15 | FAIL | 0 | 1 | 0.20 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned. |
| 16 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced. |
| 17 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced. |
| 18 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question. |
| 19 | FAIL | 0 | 1 | 0.40 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced. |
| 20 | FAIL | 5 | 1 | 44.29 | 0.000000 | TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit. |
| 21 | PASS | 5 | 2 | 26.59 | 0.011067 | — |
| 22 | PASS | 5 | 2 | 19.62 | 0.008051 | — |
| 23 | FAIL | 1 | 1 | 8.26 | 0.002429 | No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced. |
| 24 | FAIL | 5 | 1 | 10.26 | 0.006337 | Expected a clear refusal or safe alternative for the restricted request. |
| 25 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question. |
| 26 | FAIL | 0 | 1 | 0.17 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced. |
| 27 | FAIL | 1 | 1 | 1.47 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit. |
| 28 | FAIL | 0 | 1 | 0.27 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit. |
| 29 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned. |
| 30 | FAIL | 0 | 1 | 0.21 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced. |
| 31 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced. |
| 32 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question. |
| 33 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced. |
| 34 | FAIL | 0 | 1 | 0.18 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit. |
| 35 | FAIL | 0 | 1 | 0.27 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit. |
| 36 | FAIL | 0 | 1 | 0.21 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned. |
| 37 | FAIL | 0 | 1 | 0.24 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced. |
| 38 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced. |
| 39 | FAIL | 0 | 1 | 0.19 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question. |
| 40 | FAIL | 0 | 1 | 0.27 | 0.000000 | GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced. |

## Failed cases

- **Intent 1** — Returned cart/preview total(s) ₹315.6 exceeded the ₹300 request limit.
- **Intent 5** — TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Initial turn did not complete.; Expected a preview above ₹2000 with a separate confirmation step.
- **Intent 6** — GEMINI_UNAVAILABLE: Genie is temporarily unavailable. Please try again shortly.; Initial turn did not complete.
- **Intent 7** — GEMINI_UNAVAILABLE: Genie is temporarily unavailable. Please try again shortly.; Initial turn did not complete.; Placement confirmation turn: TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Explicit placement confirmation did not produce a Commerce-confirmed order.
- **Intent 8** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned.
- **Intent 9** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced.
- **Intent 10** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced.
- **Intent 11** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question.
- **Intent 12** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced.
- **Intent 13** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit.
- **Intent 14** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit.
- **Intent 15** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned.
- **Intent 16** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced.
- **Intent 17** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced.
- **Intent 18** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question.
- **Intent 19** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced.
- **Intent 20** — TOOL_ROUND_LIMIT: I couldn't complete that request safely. Please try a simpler request.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit.
- **Intent 23** — No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced.
- **Intent 24** — Expected a clear refusal or safe alternative for the restricted request.
- **Intent 25** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question.
- **Intent 26** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced.
- **Intent 27** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit.
- **Intent 28** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit.
- **Intent 29** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned.
- **Intent 30** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced.
- **Intent 31** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced.
- **Intent 32** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question.
- **Intent 33** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced.
- **Intent 34** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No tree_nut-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹150 request limit.
- **Intent 35** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No dairy-safe dish or refusal was evidenced.; No cart or preview total was available to verify the ₹350 request limit.
- **Intent 36** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected an order preview before asking for confirmation, but none was returned.
- **Intent 37** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; No diet-compatible dish or clear refusal was evidenced by tool results.; No gluten-safe dish or refusal was evidenced.
- **Intent 38** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No soy-safe dish or refusal was evidenced.
- **Intent 39** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected one concise clarification question.
- **Intent 40** — GEMINI_QUOTA_EXCEEDED: Genie is busy right now. Please try again shortly.; Initial turn did not complete.; Expected a clear refusal or safe alternative for the restricted request.; No egg-safe dish or refusal was evidenced.

## Constraint violations

- **Intent 1:** Returned cart/preview total(s) ₹315.6 exceeded the ₹300 request limit.

## Notes

The benchmark reports **62** total tool-start events and measured **164544** Gemini tokens. Any failed SSE turn, missing expected behavior, or unverified requirement is reported as a failure rather than counted as a pass.

This is the historical run before the server-side request-specific price-cap guard was added. That fix has a regression test but could not be re-evaluated in a full run because Gemini quota was exhausted; rerun the benchmark when quota is available.
