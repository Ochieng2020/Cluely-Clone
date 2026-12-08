import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const origin = 'http://127.0.0.1:8787'

async function smoke() {
  const response = await fetch(origin + '/health', { redirect: 'error', signal: AbortSignal.timeout(2500) })
  assert(response.ok && (await response.json()).implementation === 'openai', 'Start the local Worker in OpenAI mode.')

  const { ASSIST_TOKEN: token } = parseEnv(readFileSync(new URL('../apps/desktop/.assist.env', import.meta.url), 'utf8'))
  assert(token, 'Run npm run setup:local to configure the prototype bearer token.')
  const requestId = randomUUID()
  const answer = await fetch(origin + '/assist', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: '1', requestId, mode: 'explanation', language: 'TypeScript', history: [],
      question: 'In three short bullet points, explain how a hash map helps solve Two Sum.',
    }),
    signal: AbortSignal.timeout(60_000),
  })
  assert(answer.status === 200 && answer.headers.get('X-Rehearsal-Provider') === 'openai' &&
    answer.headers.get('Content-Type') === 'text/event-stream; charset=utf-8' && answer.body,
  'The Worker did not open an OpenAI event stream.')

  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending = ''
  let started = false
  let finished = false
  let deltas = 0
  for await (const chunk of answer.body) {
    pending += decoder.decode(chunk, { stream: true })
    assert(pending.length <= 256 * 1024, 'The Worker stream exceeded the smoke test buffer limit.')
    let end
    while ((end = pending.indexOf('\n\n')) >= 0) {
      const frame = pending.slice(0, end)
      pending = pending.slice(end + 2)
      assert(frame.startsWith('data: '), 'The Worker sent an invalid event frame.')
      const event = JSON.parse(frame.slice(6))
      assert(event.version === '1' && event.requestId === requestId && !finished, 'Unexpected event identity or order.')
      if (!started) {
        assert(event.type === 'start', 'The first event was not start.')
        started = true
      } else if (event.type === 'delta') {
        assert(typeof event.text === 'string' && event.text.length, 'The Worker sent an empty delta.')
        deltas++
      } else {
        assert(event.type === 'done' && event.finishReason === 'stop', 'The provider did not complete successfully.')
        finished = true
      }
    }
  }
  assert(pending + decoder.decode() === '' && finished && deltas >= 2, 'Expected incremental text and a complete terminal event.')
  console.log('Live OpenAI smoke passed with ' + deltas + ' text deltas and a normal completion.')
}

if (process.env.REHEARSAL_LIVE_OPENAI !== '1') {
  console.log('Live smoke disabled. Configure the 256-token Worker limit and explicitly enable it as described in the README.')
} else {
  try {
    await smoke()
  } catch {
    console.error('Live OpenAI smoke failed. Check the Worker mode, project access, billing, and output limit.')
    process.exitCode = 1
  }
}
