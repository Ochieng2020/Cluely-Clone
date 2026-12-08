export type BoundedJson =
  | { type: 'ok'; value: unknown }
  | { type: 'too_large' }
  | { type: 'invalid' }

export function mediaType(header: string | null): string | undefined {
  return header?.split(';', 1)[0].trim().toLowerCase()
}

export async function readBoundedJson(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  contentLength: string | null,
): Promise<BoundedJson> {
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > limit) {
    void body?.cancel().catch(() => {})
    return { type: 'too_large' }
  }
  if (!body) return { type: 'invalid' }

  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const parts: string[] = []
  let bytes = 0

  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      bytes += result.value.byteLength
      if (bytes > limit) {
        void reader.cancel().catch(() => {})
        return { type: 'too_large' }
      }
      parts.push(decoder.decode(result.value, { stream: true }))
    }
    parts.push(decoder.decode())
    const value: unknown = JSON.parse(parts.join(''))
    return { type: 'ok', value }
  } catch {
    void reader.cancel().catch(() => {})
    return { type: 'invalid' }
  } finally {
    reader.releaseLock()
  }
}
