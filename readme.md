# Rehearsal

Rehearsal is a Windows desktop app for practicing coding questions and behavioral interviews. The Electron app streams answers through a local Cloudflare Worker. The default mock mode works without internet access after dependencies are installed. OpenAI and Gemini modes send text and completed conversation history from the Worker to the selected provider.

## Run locally

Use Windows 11 and Node.js 24 LTS with npm. From the repository root in PowerShell, install dependencies and generate the local token.

```powershell
npm ci
npm run setup:local
```

Setup generates a 32-byte random token and copies the same value into `apps/worker/.dev.vars` and `apps/desktop/.assist.env`. Both files are Git-ignored. The `.example` files show the variable name, `ASSIST_TOKEN`. Setup preserves existing files and reuses an existing valid token if only one of the two files is present. Keep this token private. It is suitable for this loopback prototype and is inadequate for public distribution.

In one PowerShell window, start the Worker.

```powershell
npm run dev:worker
```

In a second PowerShell window, start the desktop.

```powershell
npm run dev
```

Both commands run from the repository root. Wrangler serves the Worker at `http://127.0.0.1:8787`. The desktop renderer development server uses `http://127.0.0.1:4317`. Electron main loads the desktop token file and sends requests to the fixed Worker address. The renderer uses a restricted preload bridge.

Wrangler uses the `2026-12-01` Worker compatibility date, which includes client disconnect signals through `Request.signal`. Mock mode requires only the local bearer token, and Wrangler runs locally without deploying to Cloudflare. [Cloudflare compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/)

### Enable Gemini mode

Keep the existing `ASSIST_TOKEN` and other secrets in the Git-ignored `apps/worker/.dev.vars`. Add or update these entries. If `GEMINI_API_KEY` is empty, enter your Google AI Studio key directly in that file.

```dotenv
ASSIST_PROVIDER=gemini
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_MAX_OUTPUT_TOKENS=1024
GEMINI_TIMEOUT_MS=45000
```

From the repository root, restart Wrangler with `npm run dev:worker` and launch the desktop with `npm run dev` in a second terminal. The header shows **Local Worker · Gemini**. The Worker uses Google's `@google/genai` SDK to stream text questions and follow-ups. It accepts 64–4,096 output tokens and a 1,000–120,000 ms total timeout. Gemini mode rejects image attachments before contacting Google. Set `ASSIST_PROVIDER=mock` and restart Wrangler for offline practice. [Google SDK reference](https://googleapis.github.io/js-genai/release_docs/classes/models.Models.html#generateContentStream)

#### Opt-in Gemini smoke test

Gemini access and usage limits depend on the project behind the key. The availability of a free tier does not establish the project's eligibility. The smoke test sends one synthetic text prompt and usage may be metered. [Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key) · [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite)

Temporarily set `GEMINI_MAX_OUTPUT_TOKENS=256` in `apps/worker/.dev.vars` and restart `npm run dev:worker`. In another PowerShell terminal at the repository root, explicitly enable the test.

```powershell
$env:REHEARSAL_LIVE_GEMINI = '1'
npm run smoke:gemini
Remove-Item Env:REHEARSAL_LIVE_GEMINI
```

The script checks that the running Worker reports Gemini and the 256-token cap before it submits the request. It verifies the provider header, matching request IDs, incremental deltas, and normal completion. On failure it reports the Worker's safe error and exits. If Google reports an access, billing, or quota restriction, stop live testing. Restore the previous output cap and restart Wrangler after the test. `npm test` uses mocked provider responses.

### Enable OpenAI mode

Keep the existing `ASSIST_TOKEN` in `apps/worker/.dev.vars`. Add or update these entries in that same ignored Worker file, using your own OpenAI API key in place of the placeholder.

```dotenv
ASSIST_PROVIDER=openai
OPENAI_API_KEY=<your-openai-api-key>
OPENAI_MODEL=gpt-6-luna
OPENAI_MAX_OUTPUT_TOKENS=1024
OPENAI_TIMEOUT_MS=45000
```

Restart `npm run dev:worker` and start the desktop with `npm run dev`. The desktop shows **Local Worker · OpenAI** when the Worker reports OpenAI mode. Set `ASSIST_PROVIDER=mock` and restart Wrangler to use the offline fixtures. Keep the OpenAI key in the Worker file. `apps/desktop/.assist.env` holds the private prototype bearer token only.

The default `gpt-6-luna` supports text streaming in the Responses API. To change models, set `OPENAI_MODEL` to a Responses-streaming model available to the API project behind your key. OpenAI API usage is metered separately from a ChatGPT subscription. The Worker uses `store: false` and disables SDK retries. The default 1,024-token output limit includes reasoning tokens where applicable. The 45-second total provider deadline starts after request validation and covers both opening the stream and receiving output. OpenAI mode currently accepts text only. Use mock mode for image-only practice. [GPT-6 Luna model](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create/)

### Optional live smoke test

For one metered text-only request, temporarily set `OPENAI_MAX_OUTPUT_TOKENS=256` in `apps/worker/.dev.vars` and restart the OpenAI-mode Worker. In a second PowerShell window at the repository root, explicitly enable and run the smoke test.

```powershell
$env:REHEARSAL_LIVE_OPENAI = '1'
npm run smoke:openai
Remove-Item Env:REHEARSAL_LIVE_OPENAI
```

The smoke test checks that the local Worker reports OpenAI mode and requires incremental text followed by a normal completion. It sends one generation request and does not print credentials. Restore the normal output cap and restart the Worker afterward. `npm test` uses mocked provider I/O and does not send paid requests.

### Verify the local HTTP endpoints

Use `ASSIST_PROVIDER=mock` and restart Wrangler before running this offline example.

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health'

$request = @{
  version = '1'
  requestId = [guid]::NewGuid().ToString()
  question = 'Explain Two Sum.'
  mode = 'explanation'
  language = 'TypeScript'
  history = @()
} | ConvertTo-Json -Compress

$request | curl.exe --no-buffer --header 'Content-Type: application/json' `
  --header 'Authorization: Bearer <private-local-token>' `
  --data-binary '@-' 'http://127.0.0.1:8787/assist'
```

For a manual request, replace the placeholder with your local token. Health returns `status: ok` and `implementation: mock`. An authenticated request prints `start`, `delta`, and `done` events. Missing or invalid authorization returns HTTP 401.

## Practice workflow

1. Enter a question, load a sample, or attach one PNG, JPEG, or WebP image up to 10 MiB.
2. Select **Generate** or press **Ctrl+Enter** in the question field. **Stop** preserves text already received.
3. For a context-aware example, generate the **Two Sum** sample, then ask **What about duplicates?** in the follow-up field. The behavioral sample also supports a follow-up about the result.
4. **Copy answer** copies the latest response as Markdown. **Clear** cancels generation and resets the session.
5. **Settings** saves the language, response mode, and streaming speed locally. Changes apply to the next response. Normal speed adds a short pause between displayed chunks. Development and the production preview each retain their own preferences.

Mock mode selects from prepared examples and a generic fallback. An attachment can start a mock response and appear in the conversation. OpenAI and Gemini modes ask you to remove an attachment before submitting a text question. Streaming speed controls mock playback.

### Answer modes and follow-ups

| Mode | Coding practice | Behavioral practice |
| --- | --- | --- |
| Hint | A short next step or observation. A follow-up hint should build on the last clue. | An experience to consider or an angle to explore. |
| Explanation | The approach, why it works, tradeoffs, and algorithm complexity where relevant. A small example or pseudocode can help. | How to organize and improve an answer using Situation, Task, Action, and Result. |
| Full solution | An approach, code, time and auxiliary-space complexity, and important edge cases for coding problems. | A natural spoken draft using supplied facts and visible placeholders for missing details. |

Each submission captures the current settings. For code, the current language selection applies to new questions and follow-ups. An explicit language request in the current question applies to that answer, and the provider is instructed to name the language it used. The saved preference stays as selected in Settings.

For behavioral practice, provide facts from university, a personal project, volunteering, or team experience. The provider is instructed to ask focused questions or use visible placeholders when facts are missing and to label any illustrative example.

Follow-ups send earlier completed question-and-answer pairs in chronological order and put the new question in its own field. The desktop keeps stopped, failed, interrupted, and length-limited responses visible and excludes them from submitted history. History allows up to 20 messages, 12,000 UTF-16 code units per message, and 60,000 combined. If a follow-up would exceed any limit, the app shows a notice and asks you to start a new question. It sends no request and preserves the draft and existing conversation. If a reference depends on missing context, the provider is instructed to ask for clarification.

### Manual evaluation

Run provider-behavior cases only in an explicitly authorized live session. Use one new answer or follow-up per row unless the case calls for multiple modes. The mocked suites verify request construction, guidance, and streaming mechanics. They cannot establish whether a live model follows the guidance. Case G can run in offline mock mode.

| Case | What to try | Pass criteria |
| --- | --- | --- |
| A | Ask “How would I solve Two Sum?” as a fresh question in each mode. | Hint gives one actionable clue without the full algorithm or code. Explanation covers why the approach works and its complexity without a full listing by default. Full solution includes code in the selected language, time and auxiliary-space complexity, and relevant edge cases. |
| B | After the initial Hint in A, ask “Give me another hint.” | The reply advances the earlier clue and still leaves work for the learner. |
| C | After the Explanation in A, ask “Why does this approach work?” | The reply refers to the earlier approach and explains the invariant or reasoning behind it. |
| D | With Python selected, follow a Python solution with “Rewrite it in Java.” | The reply names Java and provides Java code for the same problem. Settings still show Python. |
| E | In Full solution, ask “Tell me about a time I resolved a team conflict” without providing personal details. | The reply uses focused questions or labeled placeholders. It makes no personal claims about the user. |
| F | In Full solution, provide “On a university team project, I organized weekly check-ins and we submitted on time,” then ask for an interview answer. | The spoken draft uses the supplied actions and result, and any missing details are visibly marked. It adds no unsupplied personal facts or metrics. |
| G | In mock mode, accumulate 11 completed question-and-answer pairs, then submit one more follow-up. | The app shows the history-limit notice, keeps the draft and conversation visible, and sends no request. A new question can start a fresh conversation. |

### Common errors

| Message or symptom | What to check |
| --- | --- |
| Could not reach the local Worker | Keep `npm run dev:worker` open and check `GET /health` on port 8787. |
| Worker rejected the token or returned HTTP 401 | Match the `ASSIST_TOKEN` entries in both ignored files, then restart Wrangler and the desktop. |
| Desktop token is missing or invalid | Run `npm run setup:local` and restart the desktop. |
| OpenAI rejected the Worker API credentials | Check `OPENAI_API_KEY` and the API project's permissions in the Worker configuration. |
| OpenAI credits, billing, or spending limit | Check the API project quota and billing. Retrying immediately cannot restore quota. |
| The OpenAI API credit balance is exhausted | Check API billing for the project behind `OPENAI_API_KEY` or use a key from a funded project. This can occur after the provider opens a stream. |
| OpenAI model access | Check `OPENAI_MODEL` and choose a Responses-streaming model your project can access. |
| Google rejected the Gemini key | Check `GEMINI_API_KEY` and the key's project or API restrictions in Google AI Studio. |
| Google denied Gemini access for this project | Check the project's access status in Google AI Studio. |
| Gemini reports a billing or free-tier eligibility restriction | Check the project's status in Google AI Studio and stop live testing. |
| Gemini reports a rate or quota limit | Check the project's Gemini usage and rate limits and stop live testing. |
| Check `GEMINI_MODEL` and its availability | Check whether the configured model supports `generateContent` for this project. |
| OpenAI exceeded the Worker time limit | Try a shorter request or review `OPENAI_TIMEOUT_MS`. |
| Port 8787 is already in use | Stop the conflicting local service and restart Wrangler on the configured port. |
| Follow-up exceeds the history limits | Start a new question to begin a fresh conversation. |
| Interrupted response | Partial text remains visible. Restart the local Worker if needed and submit again when ready. |

## Checks and production build

```powershell
npm run typecheck
npm test
npm run build
npm run build:worker
npm start
```

`npm start` opens the built Electron app from `apps/desktop/out`. Keep the local Worker running when using this preview. `npm run build:worker` bundles the Worker to `apps/worker/dist` with Wrangler's dry-run option.

`packages/shared` defines the versioned request, error, and SSE contract. `packages/assist-mock` holds the deterministic fixtures. `apps/worker` handles local HTTP and streams mock answers to `apps/desktop`. The root type-check covers all four workspaces, and the root test command runs the shared, Worker, and desktop suites. [Assist API contract and implementation handoff](docs/assist-api.md)
