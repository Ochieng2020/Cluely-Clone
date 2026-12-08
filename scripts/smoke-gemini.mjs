import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const origin = 'http://127.0.0.1:8787'

class SmokeFailure extends Error {}

// Report the Worker's public error, bounded to plain text. Never print raw SDK errors or HTTP bodies.
function failWithWorkerError(error, httpStatus) {
  const prefix = 'Gemini smoke failed' + (httpStatus ? ` (HTTP ${httpStatus})` : '')
  const code = error?.code
  const message = error?.message
  if (typeof code === 'string' && /^[A-Z_]{1,32}$/.test(code) &&
    typeof message === 'string' && message.length <= 240 && /^[A-Za-z0-9_ .,‘’'-]+$/.test(message)) {
    throw new SmokeFailure(`${prefix} — ${code}. ${message}`)
  }
  throw new SmokeFailure(`${prefix}. The Worker returned an unexpected error response.`)
}

async function smoke() {
  const health = await fetch(origin + '/health', { redirect: 'error', signal: AbortSignal.timeout(2500) })
  if (!health.ok || (await health.json()).implementation !== 'gemini') {
    throw new SmokeFailure('Start the local Worker in Gemini mode.')
  }
  if (health.headers.get('X-Rehearsal-Gemini-Max-Output-Tokens') !== '256') {
    throw new SmokeFailure('Set GEMINI_MAX_OUTPUT_TOKENS=256 and restart the local Worker before running this smoke test.')
  }

  const { ASSIST_TOKEN: token } = parseEnv(readFileSync(new URL('../apps/desktop/.assist.env', import.meta.url), 'utf8'))
  if (!token) throw new SmokeFailure('Run npm run setup:local to configure the local bearer token.')

  const requestId = randomUUID()
  const response = await fetch(origin + '/assist', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: '1', requestId, mode: 'explanation', language: 'TypeScript', history: [],
      question: 'Explain the hash map solution to Two Sum in three short bullet points.',
    }),
    signal: AbortSignal.timeout(125_000),
  })

  if (!response.ok) {
    const body = await response.json().catch(() => null)
    failWithWorkerError(body?.error, response.status)
  }
  if (response.status !== 200 || response.headers.get('X-Rehearsal-Provider') !== 'gemini' ||
    response.headers.get('Content-Type') !== 'text/event-stream; charset=utf-8' || !response.body) {
    await response.body?.cancel()
    throw new SmokeFailure('The Worker did not open a Gemini event stream.')
  }

  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  let started = false
  let finished = false
  let deltas = 0
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true })
    let end
    while ((end = pending.indexOf('\n\n')) >= 0) {
      const frame = pending.slice(0, end)
      pending = pending.slice(end + 2)
      if (!frame.startsWith('data: ') || frame.length > 256 * 1024) throw new SmokeFailure('Invalid Gemini SSE frame.')
      const event = JSON.parse(frame.slice(6))
      if (event.version !== '1' || event.requestId !== requestId || finished) {
        throw new SmokeFailure('Unexpected Gemini event identity or order.')
      }
      if (!started && event.type === 'start') started = true
      else if (started && event.type === 'delta' && typeof event.text === 'string' && event.text.length) deltas++
      else if (started && event.type === 'error') failWithWorkerError(event)
      else if (started && event.type === 'done' && event.finishReason === 'stop') finished = true
      else if (started && event.type === 'done' && event.finishReason === 'length') {
        throw new SmokeFailure('Gemini reached the smoke test output limit before completing the answer.')
      } else throw new SmokeFailure('Unexpected Gemini event or finish reason.')
    }
    if (pending.length > 256 * 1024) throw new SmokeFailure('Gemini SSE frame exceeded the smoke test buffer limit.')
  }
  if (pending + decoder.decode() !== '' || !finished || deltas < 2) {
    throw new SmokeFailure('Expected at least two Gemini text deltas and a normal completion.')
  }
  console.log(`Live Gemini smoke passed with ${deltas} text deltas and a normal completion.`)
}

if (process.env.REHEARSAL_LIVE_GEMINI !== '1') {
  console.log('Live Gemini smoke disabled. Follow the opt-in steps in the README to send one request.')
} else {
  try {
    await smoke()
  } catch (error) {
    console.error(error instanceof SmokeFailure ? error.message : 'Gemini smoke could not complete. Check the local Worker and desktop token configuration.')
    process.exitCode = 1
  }
}
