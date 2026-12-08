# Assist API contract

Version 1 defines the request and response for `POST /assist`. The private npm workspace `@rehearsal/shared` exports the Zod schemas, their TypeScript types, the limits, and the streaming helpers. The Electron desktop and the local Cloudflare Worker both import that workspace.

## Local implementation

The Worker also supports `ASSIST_PROVIDER=gemini`. In this mode `GET /health` reports `implementation: gemini` and includes `X-Rehearsal-Gemini-Max-Output-Tokens` when a numeric output cap is configured. The Worker uses `@google/genai` to call `generateContentStream`. It sends system instructions separately from conversation history and forwards visible text as `delta` events. `STOP` produces `done` with `stop`, and `MAX_TOKENS` produces `done` with `length`. An interrupted, blocked, or failed provider stream produces a safe terminal error. The Worker disables retries and automatic continuation. The Gemini API key stays in the Worker's ignored `.dev.vars`. Gemini mode accepts text requests and rejects attachments before calling Google. [Gemini setup and opt-in smoke test](../readme.md#enable-gemini-mode)

Wrangler serves `http://127.0.0.1:8787`. The public `GET /health` reports `status: ok` and `implementation: mock`, `openai`, or `gemini` based on the selected configuration. `POST /assist` requires `Authorization: Bearer <private-local-token>`. The Worker checks the token before reading the body. Electron main reads its copy of the token from `apps/desktop/.assist.env` and uses the fixed loopback endpoint. The sandboxed renderer can start, read, and cancel its own requests through preload. Each read returns one validated event to the requesting window. Successful streams include `X-Rehearsal-Provider` so the desktop labels the response and applies playback pacing only to mock output. [Setup and startup](../readme.md#run-locally)

### OpenAI provider

Set `ASSIST_PROVIDER=openai` and `OPENAI_API_KEY` in `apps/worker/.dev.vars`. The default `OPENAI_MODEL` is `gpt-6-luna`. Use a text-streaming Responses model available to the OpenAI API project. The default `OPENAI_MAX_OUTPUT_TOKENS` is 1,024, with a configurable range of 64–4,096. The default `OPENAI_TIMEOUT_MS` is 45,000 milliseconds, with a configurable range of 1,000–120,000. The deadline covers opening and consuming the OpenAI stream after app-request validation.

The Worker owns the instructions and model. It sends ordered history and the current text question as messages. The Responses request uses `store: false`, disables truncation and SDK retries, and supplies text without tools. The adapter publishes output text and refusal text only. A successful `response.completed` emits `done` with `stop`. Incompletion from `max_output_tokens` emits `done` with `length`. Other incomplete results, failed responses, and premature provider EOF emit `error` and retain earlier text in the desktop.

Before stream headers, provider credential and model-access failures use `INTERNAL_ERROR`. A temporary provider rate limit uses `RATE_LIMITED`. Quota and billing failures use `UPSTREAM_ERROR` with `retryable: false`. The Worker uses safe fixed messages, and the desktop allowlists those details. App token rejection still uses `UNAUTHORIZED`. OpenAI mode reports image attachments as `INVALID_REQUEST`. [OpenAI setup and opt-in smoke test](../readme.md#enable-openai-mode)

## Request

Send a JSON object with `Content-Type: application/json`. The schema rejects unknown fields at every level.

| Field | Contract |
| --- | --- |
| `version` | The literal string `"1"`. |
| `requestId` | A UUID. Generate a new ID on the client for each generation. |
| `question` | Text trimmed by validation, up to 12,000 UTF-16 code units after trimming. An empty question requires an image. |
| `image` | Optional object with `mediaType`, `data`, and an optional `filename`. |
| `mode` | `hint`, `explanation`, or `full_solution`. |
| `language` | `TypeScript`, `JavaScript`, `Python`, `Java`, or `C++`. |
| `history` | Up to 20 prior messages, ordered oldest to newest. Each has `role` set to `user` or `assistant` and a non-blank `content` string. Content is preserved as supplied. Each message can contain up to 12,000 UTF-16 code units, with a combined limit of 60,000. |

The current question belongs in `question`. The desktop includes earlier completed exchanges with a question and a non-blank answer in `history`. It keeps stopped, interrupted, failed, and length-limited output visible while omitting those turns from later requests. A completed image-only turn can contribute the text marker `[Image attachment]`, with its answer as the next message. History in excess of a limit blocks the request and shows feedback so the user can start a new question. The selected mode and language apply to the current response. The Worker instructs the provider to honor an explicit language override in the current question.

### Text-only example

~~~json
{
  "version": "1",
  "requestId": "550e8400-e29b-41d4-a716-446655440000",
  "question": "Explain the hash map approach to Two Sum.",
  "mode": "explanation",
  "language": "TypeScript",
  "history": []
}
~~~

### Image attachment

- `mediaType` must be `image/png`, `image/jpeg`, or `image/webp`.
- `data` uses the standard base64 alphabet with canonical padding. Supply the base64 characters directly, without a data URL prefix, whitespace, or URL-safe substitutions. The decoded size must be between one byte and 10 MiB.
- `filename` is optional display metadata of up to 255 UTF-16 code units. Use a plain filename. The schema rejects slashes, backslashes, drive prefixes, and control characters.

The image object accepts only an inline payload. The schema checks base64 syntax and calculates decoded size from its length and padding without decoding the payload. The local mock acknowledges the attachment using prepared text. Treat the stated media type and filename as untrusted. Verify the actual image format and decode it safely before a future provider consumes image contents.

### HTTP body limit

The raw request limit is 15 MiB (15,728,640 UTF-8 bytes). A 10 MiB image expands to 13,981,016 base64 characters. A compact serialization of all allowed question, history, and filename text adds at most 433,530 bytes even at six bytes per UTF-16 code unit, plus the fixed fields and JSON structure. Extra formatting and escape sequences can increase the raw size.

The Worker enforces the limit before parsing JSON. A valid `Content-Length` over the limit triggers an early rejection. The body reader still counts bytes while streaming and checks each chunk before retaining it. It cancels the reader and returns HTTP 413 with `PAYLOAD_TOO_LARGE` when the total would exceed the limit. After reading and decoding the bounded UTF-8 body, the Worker parses JSON and validates it with `AssistRequestSchema`. Invalid UTF-8, JSON, schema input, and unsupported request content types receive HTTP 400 with `INVALID_REQUEST`.

## Response stream

For a successful start, send HTTP 200 with `Content-Type: text/event-stream; charset=utf-8`. Use a `POST` fetch response and place each JSON event in the SSE `data` field. The blank line after each event is part of the framing.

~~~text
data: {"version":"1","type":"start","requestId":"550e8400-e29b-41d4-a716-446655440000"}

data: {"version":"1","type":"delta","requestId":"550e8400-e29b-41d4-a716-446655440000","text":"Use a hash map.\n"}

data: {"version":"1","type":"done","requestId":"550e8400-e29b-41d4-a716-446655440000","finishReason":"stop"}

~~~

The stream starts with exactly one `start` event, continues with zero or more `delta` events, and ends with exactly one `done` or `error` event. Delta text must be non-empty and can contain whitespace. Every event carries the same `requestId` and `version`. Close the stream after the terminal event. A `done` event with `finishReason` set to `stop` means the producer finished normally. A `finishReason` of `length` means the output reached its limit and the client must label it accordingly.

The shared decoder assembles events across byte chunks and accepts LF, CRLF, and CR delimiters. It ignores SSE comments, joins multiple `data` lines with a newline, and validates their combined JSON against `AssistEventSchema`. It bounds each record at 256 KiB, counting UTF-8 content bytes and one logical line ending per nonblank line. Use `createAssistStreamValidator` after decoding to check IDs and ordering. Call `finish()` when the stream closes to require a terminal event. [WHATWG SSE parsing rules](https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream)

### Failures before the response stream

Return an `application/json` body with `version`, an optional validated `requestId`, and an `error` object with `code`, `message`, and `retryable`. Omit `requestId` when none is available or its value is invalid.

~~~json
{
  "version": "1",
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "The assist request is too large.",
    "retryable": false
  }
}
~~~

| Code | HTTP status | Meaning |
| --- | ---: | --- |
| INVALID_REQUEST | 400 | Invalid JSON or request fields |
| PAYLOAD_TOO_LARGE | 413 | Raw request body exceeds its byte limit |
| UNAUTHORIZED | 401 | Authorization is required |
| RATE_LIMITED | 429 | Request rate exceeded |
| UPSTREAM_ERROR | 502 | The response provider failed |
| TIMEOUT | 504 | The response deadline expired |
| INTERNAL_ERROR | 500 | Unexpected server failure |

### Failures after headers are sent

Send a terminal error event using the established HTTP response status. For a failure before the first delta, send start followed by error.

~~~text
data: {"version":"1","type":"error","requestId":"550e8400-e29b-41d4-a716-446655440000","code":"TIMEOUT","message":"The response took too long.","retryable":true}

~~~

Use a short, public message from `ASSIST_ERROR_MESSAGES` or a reviewed equivalent. Keep exception details, credentials, provider payloads, and stack traces out of both error formats. The desktop displays its own public wording for the received code. `retryable` is a hint for an explicit user retry. The client preserves partial text and leaves retry decisions to the user.

## Cancellation, interruption, and responsibilities

- The client passes its `AbortSignal` as a fetch option or a local service argument. The signal stays outside the JSON payload. Stop aborts the active operation and preserves partial text with a stopped status. Clear aborts it and resets the conversation. The client ignores late events from older requests.
- A user-initiated abort is a local cancellation. A disconnect can prevent a terminal event from arriving. An unfinished SSE record or a stream that closes without a terminal event is interrupted. A terminal error reports a producer failure. Keep the three outcomes distinct.
- The Worker owns authentication and validation. It propagates `Request.signal` and response stream cancellation to the mock timers or the selected provider's SDK request. Disconnects are observable when the runtime's signal or response stream cancellation fires. A provider deadline covers the upstream request and stream consumption. Cancellation cannot undo provider work already performed, and API charges can still apply. Treat history as untrusted user input. The request schema accepts user and assistant messages only.
- Electron main checks the response status and media type before reading it. It bounds JSON error bodies at 16 KiB, passes successful response bodies through `decodeAssistSse`, and validates event order and request IDs before returning events to the renderer.
- Breaking changes require an explicit protocol version change. A client or server can support multiple versions by selecting the appropriate schema for each supported version.
