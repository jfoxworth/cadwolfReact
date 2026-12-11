# Moving Engentic's AI to LangChain, LangGraph and LangSmith

**Status:** All phases done in December 2026 (sections 9 to 15). The work is on branch `langgraph-phase-6`; it is not on `main` or deployed. Apply the two migrations (`manual_add_ai_usage_provider.sql`, `manual_add_user_ai_provider.sql`) to a database before this code runs against it.

## Context

All AI features call Anthropic directly, through hand-written loops. You want users to pick the company and model, charges that record both, every run traceable in LangSmith, and the flows visible in LangGraph Studio. Everything that works today should keep working.

**Settled:** TypeScript (the solver is TypeScript). Companies at launch: Claude, OpenAI, Google, xAI, DeepSeek. DeepSeek runs on a US host, not DeepSeek's own API.

## 1. What changes first (prerequisites)

| Change | Why |
|---|---|
| Node 20 → 22 (`package.json` engines, Heroku, local) | `@langchain/openai` requires 22. OpenAI, xAI and hosted DeepSeek depend on it |
| `@anthropic-ai/sdk` 0.90 → 1.x | Required by `@langchain/anthropic` |
| Add `langchain`/`@langchain/core`, `@langchain/langgraph`, `@langchain/anthropic`, `@langchain/openai`, `@langchain/google`, `@langchain/xai`, `langsmith`, `zod` | |
| New keys: `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `XAI_API_KEY`, `FIREWORKS_API_KEY`, `LANGSMITH_API_KEY` | A company with no key is hidden from the picker |

Fireworks is the proposed DeepSeek host. Its US hosting and data retention were checked in its docs; DeepSeek tool calling passed there (section 9).

## 2. Design

### Model layer (`lib/ai/`)

| File | Holds |
|---|---|
| `catalog.ts` (browser-safe) | Brand → models; per model: API id, effort levels, whether it reads images, output limit. Replaces `utils/aiModels.ts` |
| `rates.ts` (browser-safe) | Prices per brand and model. Replaces `utils/aiPricing.ts` |
| `models.ts` (server) | Builds the LangChain model from brand, model and effort; per-company settings (caching, thinking) live here |
| `usage.ts` | Turns every company's token counts into one shape |
| `reply.ts` | One shape for why a reply stopped (finished, tool call, cut off, refused) |
| `tracing.ts` | LangSmith metadata |

Tool definitions move from `Anthropic.Tool` to a neutral `{name, description, schema}` type (`app/api/chat/tools.ts`, `documentBuild.ts`, `agents/designPasses.ts`, `agents/partAgentTools.ts`, `generate-document/tool.ts`). The JSON schemas themselves stay.

Replies are passed back to the same model unaltered inside a loop, because thinking signatures must survive. Between turns the browser sends plain text, so a user can switch models mid-conversation.

### Starting model list

Claude Haiku, Sonnet, Opus 5.5 · OpenAI GPT-6 Astra, GPT-5.6 Sol, Terra, Luna · Gemini 4 Argon, 3.8 Flash · Grok 4.7 · DeepSeek V4 Pro, Flash.

Check ids and prices against each vendor's own page when building; newer versions may exist.

### Graphs (`graphs/`)

| Graph | Shape | Replaces |
|---|---|---|
| `chat` | model → server tools (search, read document, read part tree) → model; continue if cut off (max 3) | loop in `app/api/chat/route.ts` |
| `documentBuild` | classify → solve ⇄ check (one call, batches or auto) → write ⇄ check → plain-document fallback | `app/api/chat/documentBuild.ts` loops |
| `coordinator` | structure → requirements → interfaces → details → orientation → write documents | `agents/coordinator.ts` |
| `partAgent` | gather → calculate ⇄ solve → write ⇄ check → save | `agents/partAgent.ts` |
| `partTreeBuild` | root coordinator → work queue (depth first) → coordinator or part agent | `agents/runner.ts` |

- The checking code (`evaluateSolution`, `evaluateDocument`, `evaluateCalculation`, the `clean*` functions, solver calls, database writes) is reused unchanged.
- Retry limits, nudges and cut-off handling keep their current values.
- The browser's streamed events stay the same, so the chat and build panels need no protocol change.
- User, billing account and cancel signal are passed as run context, not saved in graph state.
- LangGraph stops at 25 steps by default; raise the limit for builds.

**For your future part tree work:** one file per agent, documents remain the state between agents, and each graph takes its model as input, so per-agent models are possible later. Approval pauses (step 14) and partial rebuilds (step 16) are not built; pauses will need saved checkpoints.

`generate-document/route.ts` has no caller today. It moves to the model layer, with no graph.

### Model picker

- Two menus, **Brand** then **Model**, plus **Effort** showing only that model's levels. In `components/chat/ChatPanel.tsx` and `context/ChatContext.tsx`.
- The panel is shared, so it appears on document, part tree, dataset and workspace pages.
- New column `User.aiProvider` (default `anthropic`); `/api/profile` validates the brand and model pair.
- The server accepts only catalog entries, never a raw model id.
- If a document has images and the model can't read them, they are left out and the user is told.
- The playground gets the same menus.

## 3. Tokens and charges

**Counting.** Per call: uncached input, cache read, cache write, output (including thinking), thinking. LangChain's `input_tokens` **includes** cached tokens, so subtract them. Whether thinking is inside `output_tokens` is tested per company with recorded replies.

**Pricing.** Rates are keyed by brand and model, with a start date (Gemini 4 Argon's price changed on December 1) and long-prompt tiers (Haiku today; others may have them). A model with no rate cannot run, so nothing is ever free by accident.

**Recording.** Manual SQL migration on `AiUsageLog`: add `provider`, `model_id` (exact), `reasoning_tokens`, `rates` (the prices applied, as JSON), `trace_id`. Existing rows become `anthropic`. `recordUsage` takes a list, one row per brand and model, ready for mixed-model builds.

**Unchanged:** balances, purchases, team pools, monthly caps, `spendBlock`, charging for failed or abandoned builds as today, and charging at list cost with no markup.

**Shown to the user (brand and model everywhere):**

| Place | Shows |
|---|---|
| Chat panel, last request | brand, model, tokens in/out, cost; conversation total and balance as now |
| Part tree build panel | the same at the end of a build (today it shows none) |
| Profile → AI usage | new Brand column |
| Billing and team usage | brand and model per row |
| Playground | per-call and total cost |

## 4. LangSmith

- `LANGSMITH_TRACING=true|false` is read by the server at run time. Changing it needs a **restart, not a rebuild** (`heroku config:set` restarts automatically). Off by default.
- Recorded when on: prompts, replies, thinking summaries, tool calls, solver results, document search, timing, tokens, errors, and our own cost figure.
- Tags: numeric user id, team id, file id, page, mode, brand, model, effort. No names or emails in tags (document text may contain them).
- `LANGSMITH_HIDE_INPUTS` / `LANGSMITH_HIDE_OUTPUTS` can keep content out while keeping timing and tokens.
- Our database stays the source of truth for charges. LangSmith's cost estimates are not.
- Update the privacy page before turning it on for other users: it sends their document contents to LangSmith.

## 5. LangGraph Studio

- `langgraph.json` at the repo root lists the five graphs; `pnpm studio` runs the local server.
- Each graph can be started from ids and a prompt, so it runs without the web app.
- Studio runs are not charged to credits but **do spend on your vendor keys**.
- **A part tree build writes to whatever database `DATABASE_URL` names.** It refuses to write from Studio unless `STUDIO_ALLOW_WRITES=true`. Use a local database.
- The Studio page is hosted by LangSmith and may need an account. With tracing off, run data stays local.

## 6. What we might lose or weaken

| Item | Detail |
|---|---|
| Consistent quality | Prompts were written for Claude. Other models may use the equation syntax or tools worse |
| Same effort scale | Levels differ: Gemini 3.8 Flash has three, DeepSeek reportedly low/high/max |
| Fine cache control | Explicit cache markers are a Claude feature; others cache their own way, so costs behave differently |
| Thinking in the playground | Some companies give no readable thinking |
| Images | Not every model reads them (all the Phase 5 models do) |
| Forced tool call | `generate-document` forces a tool; not every model allows that |
| New vendor features | LangChain can trail a vendor's newest parameters |
| Simple debugging | Errors pass through framework layers; `runner.ts`'s plain recursion becomes a graph |
| Dependency stability | Several more packages to keep current |
| Privacy simplicity | User content can go to five model companies, a DeepSeek host and LangSmith |
| Predictable spend | Expensive models can push a balance further below zero in one build (already allowed today) |
| DeepSeek V4 Pro | Not on Fireworks' US-only list; only V4.1 Flash is (Phase 0) |

If a Phase 0 check fails, the affected feature is added here before going further.

## 7. Phases

Each phase is its own branch and works on its own. Claude behaves as before until Phase 5.

| Phase | Work | Done when |
|---|---|---|
| **0. Checks** | Node 22 and SDK upgrade. Throwaway scripts: effort, thinking summaries, both cache markers and cache token counts through `ChatAnthropic`; tool calling with our real schemas on every company; Fireworks terms; Studio loading TypeScript with `@/` imports (unverified). Save baseline playground runs: prompts, outputs, tokens, cost | You have a pass/fail list and decide to continue |
| **1. Foundation** | `lib/ai/`, migration, new charging (Claude only), brand shown in usage views | Costs match the baseline to the unit |
| **2. Chat** | `chat` graph, LangSmith, Studio set up | All chat modes behave as before; tracing toggles by restart |
| **3. Document build** | `documentBuild` graph; playground on it | Baseline prompts give equivalent documents and costs |
| **4. Part trees** | Three part tree graphs, `generate-document` | Design-only and full build on a copy of a real tree. These agents are marked "not yet run", so record how they behave **before** converting |
| **5. Open the brands** | Picker, other companies, image handling, privacy page | Each model passes a test prompt in chat, document build and part tree build, or is left out |
| **6. Wrap up** | Remove old files; update `CLAUDE.md`, `PART_TREE_BUILD_PROCESS.md`, `app/ai/document/page.tsx` | Docs match the code |

The chat stays limited to user 1 (`ALLOWED_CHAT_USER_ID`) throughout. Opening it to others is a separate change, and the playground's `trace` option needs its own user check at that point.

## 8. Verification

- New unit tests for pricing, usage conversion (recorded replies per company) and graph routing with a fake model. `vitest.config.mts` currently includes only solver tests, so extend it.
- `pnpm test`, `pnpm lint`, `pnpm build` each phase.
- Manual: each chat mode, a document build in all three solve methods, cancel mid-run (charge recorded, spending stops), an empty balance, a team account at its cap.
- After each run: balance change = sum of new usage rows = cost shown, and purchases − usage = balances.
- Compare one run per company against that company's own usage dashboard.
- Studio: all five graphs render; a document build steps through.

## 9. Phase 0 results

| Check | Result |
|---|---|
| Node 22, Anthropic SDK 1.x | Pass: type check, 2,259 solver tests, production build |
| Claude through LangChain (Haiku) | Pass: effort, thinking summaries, both cache markers, cache token counts |
| Real tool definitions, 32 of them | Claude Haiku 32/32 (8 needed concrete values in the prompt); Gemini 3.5 Flash-Lite 32/32 |
| OpenAI (GPT-6 Luna, Responses API) | 32/32 (some needed a file listing in the prompt) |
| xAI (Grok 4.7) | 32/32 |
| DeepSeek V4.1 Flash on Fireworks US | 32/32 (some needed concrete values, or a file listing, in the prompt) |
| Fireworks terms | Docs say no prompt storage by default for open models, and US-only at `us.api.fireworks.ai` for 1.5x the price. US list has DeepSeek V4.1 Flash, **no V4 Pro** |
| Studio with TypeScript and `@/` imports | Pass: ran a graph using the solver code and a database read |
| LangSmith key | Accepted |
| Baseline builds | Eight runs, all solved; $0.27. Saved in `phase0-checks/baseline/` |

To carry into Phase 1:

- LangChain leaves thinking tokens out of `usage_metadata`; read `response_metadata.usage.output_tokens_details.thinking_tokens`. They are already inside the output count.
- One Claude reply with tool calls was reported as `end_turn` (not reproduced, raw reply not captured). Detect tool calls from the calls themselves.
- Newer models than section 2 lists exist (GPT-6.1 and 6.2, more Gemini 4 variants). Settle the list in Phase 5.
- The local `DATABASE_URL` is a remote database with 3,560 users. Point it at a separate copy before the Phase 1 migration or any part tree build.

Fireworks sources: [US-only serverless](https://docs.fireworks.ai/serverless/us-only-serverless.md), [data handling](https://docs.fireworks.ai/guides/security_compliance/data_handling.md).

## 10. Phase 1 results

Done:

- `lib/ai/`: `catalog.ts`, `rates.ts`, `usage.ts`, `reply.ts`, `models.ts` (Claude only). `tracing.ts` is left to Phase 2, with the rest of LangSmith.
- `utils/aiModels.ts` and `utils/aiPricing.ts` now pass through to `lib/ai/`; they are removed in Phase 6.
- Charging writes one usage row per company and model.
- Brand shown on the profile AI usage and billing pages.
- Migration `prisma/migrations/manual_add_ai_usage_provider.sql`.

Verified: charging matches all eight baseline runs to the unit; 2,285 tests and the build pass; on a local database the balance, usage rows and purchases agree, and both usage pages show the brand.

**The migration must be applied to a database before this code runs against it.** Without it the billing and AI usage pages fail, and AI requests run but are not charged. Applied so far only to the local database.

Found while building: xAI reports thinking tokens on top of output tokens (the others include them). `fromLangChain` bills them.

Local database: `pnpm prisma dev start engentic`, then set `DATABASE_URL` to the address it prints.

## 11. Phase 2 results

Done:

- `graphs/chat.ts`: every chat mode except Document Build (Phase 3). `graphs/chatContext.ts` holds the page-context text, shared with Build.
- `app/api/chat/route.ts` runs the graph; the events sent to the browser are unchanged.
- `lib/ai/tracing.ts`: tags and metadata. The trace id is saved with the charge when tracing is on.
- `langgraph.json` and `pnpm studio`.

Verified with a stand-in Anthropic API, 15 cases: requests sent to Anthropic, browser events and charges are identical to the code before. Tracing was switched on and off with one build. `LANGSMITH_HIDE_INPUTS` and `LANGSMITH_HIDE_OUTPUTS` remove content. Real Haiku calls ran in Studio, and a trace reached LangSmith.

Not tested: using the chat panel by hand in a browser.

Not traced yet: Document Build and the part tree agents, until Phases 3 and 4.

To trace the app: set `LANGSMITH_TRACING=true` (and optionally `LANGSMITH_PROJECT`) and restart.

## 12. Phase 3 results

Done:

- `graphs/documentBuild.ts` runs Build mode: classify, solve (one call, batches or auto), write, plain-document fallback.
- `app/api/chat/documentBuild.ts` keeps the tools, checks and prompts; its loops are gone. The playground runs on the graph with no change of its own.
- Build runs are traced, and appear in Studio as `documentBuild`.
- `keepToolErrors` in `lib/ai/models.ts`: LangChain drops the error flag on tool results for Claude.

Verified with a stand-in Anthropic API, 26 cases: requests, browser events (including the playground's) and charges are identical to the code before. The eight baseline prompts ran on real Claude: all produced documents, $0.26 against $0.27 before. One Haiku beam run reported a failed bending check because it assumed no lateral bracing, which the prompt left open.

`app/ai/document/page.tsx` still describes the old files; it is updated in Phase 6.

## 13. Phase 4 results

Scope: only what LangChain, LangGraph and LangSmith require. What the part tree agents do, including the prompt a build takes, is unchanged; the redesign of the part tree modes is separate work.

Done:

- `graphs/partTreeBuild.ts`, `graphs/coordinator.ts`, `graphs/partAgent.ts`, `graphs/agentShared.ts`. `agents/` keeps the reading, checks and file writing.
- `generate-document` calls Claude through `lib/ai/`.
- One LangSmith trace per build, saved with the charge. All five graphs are in Studio.
- From Studio the part tree graphs refuse to run unless `STUDIO_ALLOW_WRITES=true`.

Verified: 14 scripted builds (including cut-off replies, failures, a rebuild and a cancel) give identical requests, events, charges and files to the code before. A real Haiku build on a local test tree designed the structure and wrote three part documents for $0.03.

**Before using Studio on part trees:** `.env.local` names the remote database. Point `DATABASE_URL` at a local one first.

## 14. Phase 5 results

Done: Brand, Model and Effort pickers (chat panel on every page, playground); `User.aiProvider`; brand and model shown with each request's tokens and cost, including part tree builds; a company with no key is hidden. The privacy page is still a placeholder, with a new section on where AI content goes.

Models: Claude Haiku, Sonnet, Opus 5.5 · GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol and Astra · Gemini 3.8 Flash, 4 Carbon (Argon retires December 15) · Grok 4.7 · DeepSeek V4.1 Flash on Fireworks US. Prices are in `lib/ai/rates.ts`; Gemini 3.8 Flash doubles on January 1, 2027.

Differences handled:

| Difference | Handling |
|---|---|
| Tools in Claude's form are rejected, or silently dropped (OpenAI) | Converted per company |
| Cache markers and the tool-error form are Claude only | Sent to Claude only |
| GPT Terra, Sol and Astra send one chat edit, then wait | The chat asks OpenAI again after edits (at most 12 rounds), which costs an extra call each time |
| Fewer effort levels | The picker shows each model's own; a saved higher level uses the nearest |

All the new models read images, so none is left out of a document.

Verified: Claude's 50 scripted chat, build and part tree cases are unchanged apart from brand and model on the usage event. Each of the 8 new models ran a chat edit, a chat with history, a document build, a full part tree build and `generate-document` with no errors, and recorded charges matched the cost shown. Part trees were one small test tree per model, so this says they work, not how good each model is.

**Before deploying or running this against the real database:** apply `prisma/migrations/manual_add_ai_usage_provider.sql` and `manual_add_user_ai_provider.sql`. Without the second, anything that loads a user fails. Add the new API keys to the server.

## 15. Phase 6 results

Removed: `utils/aiModels.ts`, `utils/aiPricing.ts`, `utils/anthropicClient.ts`, `addMessageUsage`, `fromAnthropic` (now inside its test) and the throwaway `phase0-checks/` scripts and results, which remain in git history (commit `925e3fa`).

Updated: `CLAUDE.md`, `PART_TREE_BUILD_PROCESS.md`, `app/ai/document/page.tsx`, `app/ai/partTree/page.tsx`.

Left as it was: tool definitions are still typed as `Anthropic.Tool` and converted per company, rather than moved to a neutral type as section 2 proposed. So `@anthropic-ai/sdk` stays.
