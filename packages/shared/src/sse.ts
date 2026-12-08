import { AssistEventSchema } from './events'
import type { AssistEvent } from './events'
import { AssistStreamError } from './lifecycle'
import { ASSIST_LIMITS } from './limits'

const lineFeed = 0x0a
const carriageReturn = 0x0d
const colon = 0x3a

function checkEventSize(bytes: number) {
  if (bytes > ASSIST_LIMITS.sseEventBytes) {
    throw new AssistStreamError('event_too_large', 'The SSE event exceeds 256 KiB.')
  }
}

export function encodeAssistEvent(event: AssistEvent): string {
  const line = 'data: ' + JSON.stringify(AssistEventSchema.parse(event)) + '\n'
  checkEventSize(new TextEncoder().encode(line).byteLength)
  return line + '\n'
}

function parseEvent(data: string): AssistEvent {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    throw new AssistStreamError('invalid_event', 'The SSE data is not valid JSON.')
  }

  const parsed = AssistEventSchema.safeParse(value)
  if (!parsed.success) {
    throw new AssistStreamError('invalid_event', 'The SSE data does not match the assist event schema.')
  }
  return parsed.data
}

export async function* decodeAssistSse(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): AsyncGenerator<AssistEvent> {
  for await (const data of decodeSseData(chunks)) yield parseEvent(data)
}

export async function* decodeSseData(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const lineBytes = new Uint8Array(ASSIST_LIMITS.sseEventBytes)
  const dataLines: string[] = []
  let lineLength = 0
  let eventBytes = 0
  let firstLine = true
  let skipLineFeed = false

  for await (const chunk of chunks) {
    for (const byte of chunk) {
      if (skipLineFeed) {
        skipLineFeed = false
        if (byte === lineFeed) continue
      }
      if (byte !== lineFeed && byte !== carriageReturn) {
        checkEventSize(++eventBytes)
        lineBytes[lineLength++] = byte
        continue
      }

      skipLineFeed = byte === carriageReturn
      let line: string
      try {
        line = decoder.decode(lineBytes.subarray(0, lineLength))
      } catch {
        throw new AssistStreamError('invalid_event', 'The SSE line is not valid UTF-8.')
      }
      if (firstLine && line.startsWith('\uFEFF')) line = line.slice(1)
      firstLine = false
      lineLength = 0

      if (line === '') {
        eventBytes = 0
        if (dataLines.length) {
          const data = dataLines.join('\n')
          dataLines.length = 0
          yield data
        }
        continue
      }

      // Count one logical line ending, regardless of how the server encodes it.
      checkEventSize(++eventBytes)
      if (line === 'data') dataLines.push('')
      if (line.startsWith('data:')) {
        const value = line.slice(5)
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value)
      }
    }
  }

  if (dataLines.length || (lineLength > 0 && lineBytes[0] !== colon)) {
    throw new AssistStreamError('interrupted', 'The stream ended in an unfinished SSE event.')
  }
}
