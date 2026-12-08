import { expect, it } from 'vitest'
import { invalidImageMessage, validateAttachment } from '../src/renderer/src/domain/attachment'

it('rejects empty, unsupported, oversized, and mislabeled files', async () => {
  const oversized = new Uint8Array(10 * 1024 * 1024 + 1)
  await expect(validateAttachment(new File([], 'empty.png'))).resolves.toMatchObject({ error: /empty/ })
  await expect(validateAttachment(new File(['gif'], 'animated.gif', { type: 'image/gif' })))
    .resolves.toMatchObject({ error: /PNG, JPEG, or WebP/ })
  await expect(validateAttachment(new File([oversized], 'large.png', { type: 'image/png' })))
    .resolves.toMatchObject({ error: /10 MiB/ })
  await expect(validateAttachment(new File(['not an image'], 'renamed.png', { type: 'image/png' })))
    .resolves.toEqual({ error: invalidImageMessage })
})

it('recognizes a supported file signature when the system omits the MIME type', async () => {
  const bytes = Uint8Array.of(82, 73, 70, 70, 194, 162, 0, 0, 87, 69, 66, 80)
  await expect(validateAttachment(new File([bytes], 'practice.WEBP'))).resolves.toEqual({
    metadata: { name: 'practice.WEBP', type: 'image/webp', size: bytes.length },
  })
})
