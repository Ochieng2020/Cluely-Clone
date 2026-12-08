import { z } from 'zod'
import { ASSIST_LIMITS, ASSIST_VERSION } from './limits'

export const ASSIST_LANGUAGES = ['TypeScript', 'JavaScript', 'Python', 'Java', 'C++'] as const
export const ASSIST_IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

const AssistLanguageSchema = z.enum(ASSIST_LANGUAGES)
const AssistModeSchema = z.enum(['hint', 'explanation', 'full_solution'])

const maxEncodedImageLength = 4 * Math.ceil(ASSIST_LIMITS.imageBytes / 3)

function withinCodeUnits(limit: number) {
  return (text: string) => text.length <= limit
}

export function decodedBase64Length(encodedLength: number, trailingPadding: 0 | 1 | 2): number {
  return (encodedLength / 4) * 3 - trailingPadding
}

function base64Digit(code: number): number {
  if (code >= 65 && code <= 90) return code - 65
  if (code >= 97 && code <= 122) return code - 97 + 26
  if (code >= 48 && code <= 57) return code - 48 + 52
  if (code === 43) return 62
  if (code === 47) return 63
  return -1
}

const ImageDataSchema = z.string().superRefine((data, context) => {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  if (data.length > maxEncodedImageLength ||
    decodedBase64Length(data.length, padding) > ASSIST_LIMITS.imageBytes) {
    context.addIssue({ code: 'custom', message: 'The decoded image exceeds 10 MiB.' })
    return
  }

  const digits = data.length - padding
  const lastDigit = base64Digit(data.charCodeAt(digits - 1))
  const paddingMask = padding === 2 ? 15 : padding === 1 ? 3 : 0
  if (data.length === 0 || data.length % 4 !== 0 || lastDigit < 0 || (lastDigit & paddingMask) !== 0) {
    context.addIssue({ code: 'custom', message: 'Use standard base64 with canonical padding.' })
    return
  }

  for (let index = 0; index < digits - 1; index++) {
    if (base64Digit(data.charCodeAt(index)) < 0) {
      context.addIssue({ code: 'custom', message: 'Use standard base64 without a data URL prefix.' })
      return
    }
  }
})

const FilenameSchema = z.string().min(1)
  .refine(withinCodeUnits(ASSIST_LIMITS.filenameCodeUnits), 'Filename exceeds 255 UTF-16 code units.')
  .refine((name) => name !== '.' && name !== '..' && !/[/\\:\u0000-\u001f\u007f]/u.test(name), {
    message: 'Use a display filename without a path.',
  })

export const AssistImageSchema = z.strictObject({
  mediaType: z.enum(ASSIST_IMAGE_MEDIA_TYPES),
  data: ImageDataSchema,
  filename: FilenameSchema.optional(),
})

export const AssistMessageSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string().regex(/\S/u).refine(
    withinCodeUnits(ASSIST_LIMITS.historyMessageCodeUnits),
    'The history message exceeds 12,000 UTF-16 code units.',
  ),
})

const HistorySchema = z.custom<unknown[]>(
  (input) => Array.isArray(input) && input.length <= ASSIST_LIMITS.historyMessages,
  { message: 'Expected an array of up to 20 history messages.' },
).pipe(z.array(AssistMessageSchema)).refine(
  (history) => history.reduce((size, message) => size + message.content.length, 0) <=
    ASSIST_LIMITS.historyContentCodeUnits,
  { message: 'Combined history exceeds 60,000 UTF-16 code units.' },
)

export const AssistRequestSchema = z.strictObject({
  version: z.literal(ASSIST_VERSION),
  requestId: z.uuid(),
  question: z.string().trim().refine(
    withinCodeUnits(ASSIST_LIMITS.questionCodeUnits),
    'The question exceeds 12,000 UTF-16 code units.',
  ),
  image: AssistImageSchema.optional(),
  mode: AssistModeSchema,
  language: AssistLanguageSchema,
  history: HistorySchema,
}).refine((request) => request.question.length > 0 || request.image !== undefined, {
  path: ['question'],
  message: 'Enter a question or attach an image.',
})

export type AssistRequest = z.infer<typeof AssistRequestSchema>
export type AssistImage = z.infer<typeof AssistImageSchema>
export type AssistMessage = z.infer<typeof AssistMessageSchema>
export type AssistLanguage = z.infer<typeof AssistLanguageSchema>
export type AssistMode = z.infer<typeof AssistModeSchema>
