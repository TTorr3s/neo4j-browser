/*
 * Copyright (c) "Neo4j"
 * Neo4j Sweden AB [http://neo4j.com]
 *
 * This file is part of Neo4j.
 *
 * Neo4j is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
import JSZip from 'jszip'
import { v4 as uuidv4 } from 'uuid'

import {
  CYPHER_FILE_EXTENSION,
  FAVORITE_ZIP_COMMENT_PREFIX,
  favoritesArchiveLimits
} from './config'
import type { Favorite } from 'shared/modules/favorites/favoritesDuck'
import type { Folder } from 'shared/modules/favorites/foldersDuck'
import {
  type ImportFavoritesAction,
  importFavorites
} from 'shared/modules/favorites/importFavoritesAction'

export interface FavoriteImportCandidate {
  id: string
  path: string
  name: string
  content: string
  folderName: string
}

function readArchiveFile(file: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

// JSZip exposes this browser stream on entries, but its declarations omit it.
interface ZipEntryStream {
  on(event: 'data', handler: (chunk: Uint8Array) => void): void
  on(event: 'end' | 'error', handler: () => void): void
  pause(): void
  resume(): void
}

type StreamableZipEntry = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): ZipEntryStream
}

function readQuery(
  entry: JSZip.JSZipObject,
  byteLimit: number
): Promise<{ content: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    const stream = (entry as StreamableZipEntry).internalStream('uint8array')
    const parts: string[] = []
    let bytes = 0

    stream.on('data', chunk => {
      bytes += chunk.byteLength
      if (bytes > byteLimit) {
        stream.pause()
        reject(new Error('The ZIP exceeds the size limit for queries.'))
        return
      }
      try {
        parts.push(decoder.decode(chunk, { stream: true }))
      } catch {
        stream.pause()
        reject(new Error('A query in the ZIP is not valid UTF-8.'))
      }
    })
    stream.on('error', () =>
      reject(new Error('Could not read a query in the ZIP.'))
    )
    stream.on('end', () => {
      try {
        parts.push(decoder.decode())
        resolve({ content: parts.join(''), bytes })
      } catch {
        reject(new Error('A query in the ZIP is not valid UTF-8.'))
      }
    })
    stream.resume()
  })
}

export async function readFavoritesArchive(
  file: File
): Promise<FavoriteImportCandidate[]> {
  if (file.size > favoritesArchiveLimits.compressedBytes) {
    throw new Error(
      `The ZIP exceeds the ${favoritesArchiveLimits.compressedBytes / (1024 * 1024)} MiB file size limit.`
    )
  }

  let archive: JSZip
  try {
    archive = await JSZip.loadAsync(await readArchiveFile(file))
  } catch {
    throw new Error('Could not open the ZIP file.')
  }

  const entries = Object.values(archive.files)
  if (entries.length > favoritesArchiveLimits.entries) {
    throw new Error(
      `The ZIP contains more than ${favoritesArchiveLimits.entries} entries.`
    )
  }

  const candidates: FavoriteImportCandidate[] = []
  let remainingBytes = favoritesArchiveLimits.expandedBytes
  for (const entry of entries) {
    const path = entry.name.replace(/^\/+/, '')
    if (
      entry.dir ||
      path.startsWith('__MACOSX/') ||
      !path.toLowerCase().endsWith(CYPHER_FILE_EXTENSION)
    ) {
      continue
    }

    const { content, bytes } = await readQuery(
      entry,
      Math.min(favoritesArchiveLimits.queryBytes, remainingBytes)
    )
    remainingBytes -= bytes
    const pathParts = path.split('/')
    const filename = pathParts.pop() ?? ''
    candidates.push({
      id: uuidv4(),
      path,
      name:
        (entry.comment?.startsWith(FAVORITE_ZIP_COMMENT_PREFIX)
          ? entry.comment.slice(FAVORITE_ZIP_COMMENT_PREFIX.length).trim()
          : filename.slice(0, -CYPHER_FILE_EXTENSION.length).trim()) ||
        'Untitled favorite',
      content,
      folderName: pathParts.join('/')
    })
  }
  return candidates
}

export function createFavoritesImport(
  candidates: FavoriteImportCandidate[],
  existingFolders: Folder[]
): ImportFavoritesAction {
  const folderIds = new Map(
    existingFolders.map(folder => [folder.name, folder.id])
  )
  const newFolders: Folder[] = []
  const favorites = candidates.map(
    ({ id, name, content, folderName }): Favorite => {
      if (!folderName) {
        return { id, name, content }
      }
      let folder = folderIds.get(folderName)
      if (!folder) {
        folder = uuidv4()
        folderIds.set(folderName, folder)
        newFolders.push({ id: folder, name: folderName })
      }
      return { id, name, content, folder }
    }
  )
  return importFavorites(favorites, newFolders)
}
