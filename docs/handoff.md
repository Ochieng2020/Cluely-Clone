# Rehearsal engineering handoff

## Current position

Rehearsal is a Windows interview-practice and coding assistant built with Electron, React, TypeScript, Tailwind CSS, electron-vite, npm workspaces, a local Cloudflare Worker, and shared Zod schemas for HTTP and SSE.

Milestones 3–5 are implemented. The milestone 6 OpenAI path is implemented, with live generation blocked by the configured API project's exhausted credit balance during the recorded probe. On 2026-12-09, the Gemini adapter switched to Google's `@google/genai` SDK and passed mocked checks in Vitest and local workerd. **Live Gemini generation and desktop GUI streaming remain unverified.** The desktop still uses the same authenticated local Worker endpoint and SSE contract. Offline mock mode also runs through the Worker using bundled fixtures.

## Implementation map

| Path | Responsibility |
| --- | --- |
| `apps/desktop/src/renderer/src/{hooks/useConversation,domain/workerAssist}.ts` | Build validated requests, apply stream events, cancel, and reject stale output. |
| `apps/desktop/src/{main/assistIpc,main/workerTransport,preload/index}.ts` | Scoped IPC for the sandboxed renderer. Main owns loopback HTTP, bearer authentication, and SSE validation. |
| `apps/worker/src/{index,provider,stream}.ts` | Authenticate, bound the body, validate requests, select the provider, and stream the shared event contract. |
| `apps/worker/src/{openai,gemini}.ts` and `apps/worker/tests/` | Provider-specific text streaming, deadlines, cancellation, and fixed public errors. |
| `packages/shared/src/` and `packages/assist-mock/src/` | Versioned schemas, limits, incremental SSE and lifecycle validation, plus deterministic mock fixtures in the latter package. |
| [API contract](assist-api.md) and [README](../readme.md) | Wire behavior, configuration, and troubleshooting. |

Provider keys belong in the Worker alone. The renderer can request assistance through preload. The Worker keeps privileged instructions separate from history, does not retry or silently switch providers, and rejects attachments in real-provider modes before an upstream call. Mock mode can acknowledge attachments.

## Milestone 8

The Worker prompt module now provides distinct Hint, Explanation, and Full solution guidance for both providers. It gives the current request settings precedence, supports an explicit language override in the current question, and directs behavioral practice toward the user’s own facts, focused questions, and labeled placeholders. The desktop captures settings before preparing a request and supplies complete eligible exchanges in chronological order. It preserves the existing policy of blocking over-budget follow-ups with a visible notice. Request and SSE formats stayed at version 1.

Verification on 2026-12-09 passed all 105 tests across shared, Worker, and desktop. Type checking passed in all four workspaces. The desktop build and Wrangler dry-run Worker build passed. Tests exercise the prompt and request construction with mocked provider I/O. Live adherence to the guidance remains unverified. The [README manual cases](../readme.md#manual-evaluation) describe the remaining quality checks.

## Remaining work

1. Restart Wrangler after editing the Gemini settings. Check `GET /health` at `http://127.0.0.1:8787/health` and look for **Local Worker · Gemini** in the desktop window.
2. Run the capped smoke test below only after the user explicitly opts in. It checks one authenticated text request for `X-Rehearsal-Provider: gemini`, a shared request ID, one `start`, incremental text deltas, and one normal `done`. If Google blocks access or reports a quota or billing restriction, record the safe error and stop live testing.
3. Verify live desktop streaming, Stop, and Clear when separately authorized. OpenAI generation requires a funded API project before another useful probe.

## Verification evidence

- On 2026-12-09, `npm test` passed all **100 tests** with mocked provider I/O. `npm run typecheck` passed across all four workspaces. `npm run build` and the Wrangler dry-run `npm run build:worker` succeeded. The built Worker also streamed two mocked text deltas and normal completion under local workerd with dummy credentials.
- The Gemini smoke command's disabled mode sent zero requests. Mocked command checks exercised successful completion, refusal to submit when the Worker cap is 1,024, and exact safe billing error reporting after a single POST. No live Gemini API call was made for the SDK integration.
- On 2026-12-08, the Worker returned HTTP 200 with `implementation: gemini`, the renderer served Rehearsal, and the running Electron window showed **Local Worker · Gemini**. The local bearer tokens matched. The window already contained a turn with the generic Gemini upstream error. The underlying provider status was unavailable, and this check did not submit a prompt or change the open conversation.
- Google AI Studio showed a project labeled **Free tier**, **Payment required**, and **Action needed**. Its association with the configured key remains unverified. Live Worker generation, desktop streaming, Stop, and Clear are still pending.
- The 2026-12-08 focused rerun passed all 9 Worker Gemini tests and all 8 desktop transport and conversation tests.
- Before the SDK migration, local HTTP checks confirmed Gemini health, HTTP 401 without the bearer token, and a structured attachment rejection before an upstream call. An authenticated Google model metadata GET returned HTTP 200 and advertised `generateContent`.
- Earlier authenticated Worker mock smoke streamed Two Sum in 39 deltas over 41 reads. An earlier OpenAI probe returned `credit_balance_exhausted` inside an HTTP 200 stream. A regression test covers that error shape. Successful live OpenAI generation is not verified.
- `npm start` was executed before the SDK migration. Live GUI answer streaming, Stop, and Clear remain unverified.

## Local operation

Run from the repository root in PowerShell. The README recommends Windows 11 and Node.js 24 LTS.

~~~powershell
npm ci                  # initial install
npm run setup:local       # generate or reuse matching local bearer tokens
npm run dev:worker        # terminal 1, 127.0.0.1:8787
npm run dev               # terminal 2, renderer at 127.0.0.1:4317
npm test
npm run typecheck
npm run build
npm run build:worker
npm start                 # built desktop, with the Worker running
~~~

- Required `ASSIST_TOKEN` matches across `apps/worker/.dev.vars`, read by Wrangler, and `apps/desktop/.assist.env`, read by Electron main.
- Optional `ASSIST_PROVIDER` selects `mock` (default), `openai`, or `gemini` in the Worker. `OPENAI_API_KEY` and `GEMINI_API_KEY` are required only for their selected provider.
- Optional Worker overrides are `OPENAI_MODEL`, `GEMINI_MODEL`, `OPENAI_MAX_OUTPUT_TOKENS`, `GEMINI_MAX_OUTPUT_TOKENS`, `OPENAI_TIMEOUT_MS`, and `GEMINI_TIMEOUT_MS`. Wrangler defaults are `gpt-6-luna`, `gemini-3.1-flash-lite`, 1,024 tokens, and 45,000 ms. Restart Wrangler after configuration changes.
- `REHEARSAL_LIVE_OPENAI=1` opts `npm run smoke:openai` into a metered probe. The README documents the temporary 256-token cap. Preserve both ignored settings files and omit secrets from output.

Gemini settings in `apps/worker/.dev.vars` use the values below. Keep the existing bearer token and secrets. Fill `GEMINI_API_KEY` directly in the ignored file if it is missing.

~~~dotenv
ASSIST_PROVIDER=gemini
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_MAX_OUTPUT_TOKENS=1024
GEMINI_TIMEOUT_MS=45000
~~~

For a user-enabled Gemini smoke, temporarily set `GEMINI_MAX_OUTPUT_TOKENS=256`, restart `npm run dev:worker`, and run these commands from the repository root in another PowerShell terminal. Restore the prior cap and restart Wrangler after the test.

~~~powershell
$env:REHEARSAL_LIVE_GEMINI = '1'
npm run smoke:gemini
Remove-Item Env:REHEARSAL_LIVE_GEMINI
~~~

## Worktree and resume

Branch `main` at `987e8e14160bc197f0432989578b70558f7fd70f`. Root `package.json` and `readme.md` are modified. Git reports deletion of the original empty `apps/desktop` placeholder, replaced by the untracked desktop directory. The Worker, shared and mock packages, `.gitignore`, lockfile, scripts, and API documentation are also untracked. This handoff adds `docs/handoff.md`. File-level authorship is unverified. Preserve the entire worktree.

1. Read `AGENTS.md`, this handoff, and [the API contract](assist-api.md).
2. Check Git status and Worker health. Continue with the authorized Gemini smoke above and record the actual result.
3. Preserve the existing workspace and IPC contract. Skip re-scaffolding and completed milestones.
