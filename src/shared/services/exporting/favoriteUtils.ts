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

import { type SaveResult, saveAs } from 'services/exporting/fileSaver'
import {
  CYPHER_FILE_EXTENSION,
  CYPHER_MIME_TYPE,
  FAVORITE_ZIP_COMMENT_PREFIX
} from 'services/favoritesArchive/config'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import { Favorite } from 'shared/modules/favorites/favoritesDuck'
import { Folder } from 'shared/modules/favorites/foldersDuck'

function formatDateForFilename(): string {
  const now = new Date()
  const date = now.toISOString().split('T')[0]
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${date}_${hours}-${minutes}`
}

export async function exportFavoriteAsCypher(
  favorite: Favorite
): Promise<SaveResult> {
  return saveAs(
    new Blob([favorite.content], { type: CYPHER_MIME_TYPE }),
    safeQueryName(getScriptDisplayName(favorite)) + CYPHER_FILE_EXTENSION
  )
}

export async function exportFavoritesAsZip(
  favorites: Favorite[],
  folders: Folder[]
): Promise<SaveResult> {
  const zip = new JSZip()
  const paths = new Set<string>()
  const folderPaths = new Map<string, string>()
  for (const folder of folders) {
    const path = uniquePath(paths, safeFolderName(folder.name), '')
    folderPaths.set(folder.id, path)
  }
  for (const favorite of favorites) {
    const folder = favorite.folder && folderPaths.get(favorite.folder)
    const name = safeQueryName(getScriptDisplayName(favorite))
    const path = uniquePath(
      paths,
      folder ? folder + '/' + name : name,
      CYPHER_FILE_EXTENSION
    )
    const comment = FAVORITE_ZIP_COMMENT_PREFIX + getScriptDisplayName(favorite)
    zip.file(path, favorite.content, {
      // Leave room for the ZIP extra field JSZip adds for Unicode comments.
      comment:
        new TextEncoder().encode(comment).byteLength <= 16 * 1024
          ? comment
          : undefined
    })
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  })
  return saveAs(blob, `saved-scripts-${formatDateForFilename()}.zip`)
}

function safeFilename(name: string): string {
  return (
    name
      // ZIP entries must also be valid filenames when downloaded or extracted.
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .trim()
      .replace(/\.+$/, '')
      .slice(0, 120)
  )
}

function safeQueryName(name: string): string {
  return safeFilename(name) || 'Untitled favorite'
}

function safeFolderName(name: string): string {
  const safeName = safeFilename(name)
  return safeName && safeName !== '__MACOSX' ? safeName : 'Folder'
}

function uniquePath(
  paths: Set<string>,
  stem: string,
  extension: string
): string {
  let name = stem + extension
  let suffix = 2
  while (paths.has(name.toLowerCase())) {
    name = stem + ' (' + suffix++ + ')' + extension
  }
  paths.add(name.toLowerCase())
  return name
}
