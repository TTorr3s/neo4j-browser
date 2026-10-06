import { getFilePickerTypes } from './mimeRegistry'
import { saveAs } from './saveAs'
import { SaveResult, WritableFileStream } from './types'
import { validateFilename } from './validation'

// Open the picker while the user activation is still live. Native streams
// receive one chunk at a time; browsers without that API keep the Blob fallback.
export async function saveChunks(
  chunks: AsyncIterable<string>,
  filename: string,
  mime: string
): Promise<SaveResult> {
  validateFilename(filename)
  let writable: WritableFileStream | undefined
  try {
    if (typeof window.showSaveFilePicker === 'function') {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: getFilePickerTypes(filename)
      })
      writable = await handle.createWritable()
      for await (const chunk of chunks) await writable.write(chunk)
      await writable.close()
      return { status: 'saved', method: 'file-system-access' }
    }
    const parts: string[] = []
    for await (const chunk of chunks) parts.push(chunk)
    return saveAs(new Blob(parts, { type: mime }), filename, {
      forceMethod: 'object-url'
    })
  } catch (error) {
    if (!writable && error instanceof Error && error.name === 'AbortError')
      return { status: 'cancelled' }
    try {
      await writable?.abort?.()
    } catch {
      /* Preserve the original write error. */
    }
    return {
      status: 'error',
      error: error instanceof Error ? error : new Error(String(error))
    }
  }
}
