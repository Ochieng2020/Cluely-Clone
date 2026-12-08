import { useEffect, useRef, useState } from 'react'
import { invalidImageMessage, validateAttachment } from '../domain/attachment'
import type { SelectedAttachment } from '../domain/types'

interface SelectedImage extends SelectedAttachment {
  previewUrl: string
}

export function useAttachment() {
  const [image, setImage] = useState<SelectedImage>()
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const selection = useRef(0)
  const previewUrl = useRef<string | undefined>(undefined)

  useEffect(() => () => {
    selection.current++
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
  }, [])

  async function select(file: File) {
    const currentSelection = ++selection.current
    setChecking(true)
    setError('')

    const result = await validateAttachment(file)
    if (currentSelection !== selection.current) return
    if ('error' in result) {
      setError(result.error)
      setChecking(false)
      return
    }

    try {
      const bitmap = await createImageBitmap(file)
      bitmap.close()
      if (currentSelection !== selection.current) return

      const url = URL.createObjectURL(file)
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
      previewUrl.current = url
      setImage({ file, metadata: result.metadata, previewUrl: url })
    } catch {
      if (currentSelection === selection.current) setError(invalidImageMessage)
    } finally {
      if (currentSelection === selection.current) setChecking(false)
    }
  }

  function clear() {
    selection.current++
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = undefined
    setImage(undefined)
    setError('')
    setChecking(false)
  }

  return { image, error, checking, select, clear }
}
