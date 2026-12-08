import type { AssistImage, AssistLanguage, AssistMode } from '@rehearsal/shared'

export { ASSIST_LANGUAGES as languages } from '@rehearsal/shared'
export const responseModes = ['Hint', 'Explanation', 'Full solution'] as const
export const streamingSpeeds = ['Normal', 'Fast'] as const

export interface Preferences {
  language: AssistLanguage
  mode: (typeof responseModes)[number]
  speed: (typeof streamingSpeeds)[number]
}

export const assistModes = {
  Hint: 'hint',
  Explanation: 'explanation',
  'Full solution': 'full_solution',
} satisfies Record<Preferences['mode'], AssistMode>

export interface AttachmentMetadata {
  name: string
  type: AssistImage['mediaType']
  size: number
}

export interface SelectedAttachment {
  file: File
  metadata: AttachmentMetadata
}
