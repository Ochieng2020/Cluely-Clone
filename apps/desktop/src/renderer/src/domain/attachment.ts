import { ASSIST_IMAGE_MEDIA_TYPES, ASSIST_LIMITS } from '@rehearsal/shared'
import type { AssistImage } from '@rehearsal/shared'
import type { AttachmentMetadata } from './types'

type ImageType = AssistImage['mediaType']
const fileTypes: Readonly<Record<string, ImageType>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}
const unsupportedMessage = 'Choose a PNG, JPEG, or WebP image.'
export const invalidImageMessage = 'This image could not be opened. Choose another PNG, JPEG, or WebP.'
export const imageAccept = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp'

type AttachmentValidation =
  | { metadata: AttachmentMetadata }
  | { error: string }

function detectImageType(bytes: Uint8Array): ImageType | undefined {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) {
    return 'image/png'
  }
  if ([255, 216, 255].every((byte, index) => bytes[index] === byte)) return 'image/jpeg'

  const header = String.fromCharCode(...bytes)
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

export async function validateAttachment(file: File): Promise<AttachmentValidation> {
  if (file.size === 0) return { error: 'This file is empty. Choose another image.' }
  if (file.size > ASSIST_LIMITS.imageBytes) return { error: 'This image exceeds the 10 MiB limit.' }

  const extension = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase()
  const reportedType = file.type || (extension && fileTypes[extension])
  const expectedType = ASSIST_IMAGE_MEDIA_TYPES.find((type) => type === reportedType)
  if (!expectedType) return { error: unsupportedMessage }

  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    if (detectImageType(bytes) !== expectedType) return { error: invalidImageMessage }
    return { metadata: { name: file.name, type: expectedType, size: file.size } }
  } catch {
    return { error: invalidImageMessage }
  }
}

export function readAttachmentBase64(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const abort = () => reader.abort()

    reader.addEventListener('loadend', () => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) {
        reject(signal.reason)
      } else if (typeof reader.result === 'string') {
        resolve(reader.result.slice(reader.result.indexOf(',') + 1))
      } else {
        reject(new Error('The attachment could not be read.'))
      }
    }, { once: true })

    reader.readAsDataURL(file)
    signal.addEventListener('abort', abort, { once: true })
  })
}
