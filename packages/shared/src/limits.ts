export const ASSIST_VERSION = '1'
export const ASSIST_SSE_CONTENT_TYPE = 'text/event-stream; charset=utf-8'

export const ASSIST_LIMITS = {
  questionCodeUnits: 12_000,
  historyMessages: 20,
  historyMessageCodeUnits: 12_000,
  historyContentCodeUnits: 60_000,
  imageBytes: 10 * 1024 * 1024,
  filenameCodeUnits: 255,
  httpBodyBytes: 15 * 1024 * 1024,
  sseEventBytes: 256 * 1024,
} as const
