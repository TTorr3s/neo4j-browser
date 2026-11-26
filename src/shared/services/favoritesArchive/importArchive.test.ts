/*
 * Copyright (c) "Neo4j"
 * Neo4j Sweden AB [http://neo4j.com]
 * This file is part of Neo4j.
 * Neo4j is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import JSZip from 'jszip'
import { TextDecoder, TextEncoder } from 'node:util'

import { favoritesArchiveLimits } from './config'
import { createFavoritesImport, readFavoritesArchive } from './importArchive'
import { exportFavoritesAsZip } from 'services/exporting/favoriteUtils'
import { saveAs } from 'services/exporting/fileSaver'
import favoritesReducer from 'shared/modules/favorites/favoritesDuck'
import foldersReducer from 'shared/modules/favorites/foldersDuck'

jest.mock('services/exporting/fileSaver', () => ({
  saveAs: jest.fn().mockResolvedValue({ status: 'saved', method: 'object-url' })
}))

const previousDecoder = global.TextDecoder
const previousEncoder = global.TextEncoder
beforeAll(() => {
  global.TextDecoder = TextDecoder as typeof global.TextDecoder
  global.TextEncoder = TextEncoder as typeof global.TextEncoder
})
afterAll(() => {
  global.TextDecoder = previousDecoder
  global.TextEncoder = previousEncoder
})

async function asZip(zip: JSZip) {
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
  return new File([blob], 'favorites.zip')
}

it('lists Cypher files with their paths and only creates folders for confirmed queries', async () => {
  const zip = new JSZip()
  zip.file('Reports/A.CYPHER', 'RETURN "México"')
  zip.file('Reports/B.cypher', 'RETURN 2')
  zip.file('Skip/C.cypher', 'RETURN 3')
  zip.file('Skip/notes.txt', 'ignore')
  zip.file('__MACOSX/metadata.cypher', 'ignore')
  const candidates = await readFavoritesArchive(await asZip(zip))

  expect(candidates.map(({ path }) => path)).toEqual([
    'Reports/A.CYPHER',
    'Reports/B.cypher',
    'Skip/C.cypher'
  ])
  expect(candidates[0]).toMatchObject({
    name: 'A',
    content: 'RETURN "México"',
    folderName: 'Reports'
  })

  const existingFolders = [{ id: 'existing', name: 'Other' }]
  const action = createFavoritesImport(candidates.slice(0, 2), existingFolders)
  const folders = foldersReducer(existingFolders, action)
  const favorites = favoritesReducer(
    [{ id: 'kept', content: 'RETURN 0' }],
    action
  )
  expect(folders.map(folder => folder.name)).toEqual(['Other', 'Reports'])
  expect(favorites.map(favorite => favorite.folder)).toEqual([
    undefined,
    folders[1].id,
    folders[1].id
  ])
  expect(
    createFavoritesImport(candidates.slice(0, 2), folders).folders
  ).toEqual([])
})

it('reports invalid and oversized ZIP files, and returns an empty preview for ZIPs without scripts', async () => {
  const zip = new JSZip()
  zip.file('notes.txt', 'no queries')
  await expect(readFavoritesArchive(await asZip(zip))).resolves.toEqual([])
  await expect(
    readFavoritesArchive(new File(['broken'], 'broken.zip'))
  ).rejects.toThrow('Could not open')

  zip.file(
    'oversized.cypher',
    'a'.repeat(favoritesArchiveLimits.queryBytes + 1)
  )
  await expect(readFavoritesArchive(await asZip(zip))).rejects.toThrow(
    'size limit for queries'
  )
})

it('exports duplicate names to distinct entries and round-trips names without changing query text', async () => {
  await exportFavoritesAsZip(
    [
      { name: 'Ventas / Norte', content: 'RETURN 1', folder: 'report' },
      {
        name: 'Ventas / Norte',
        content: '// Another comment\nRETURN 2',
        folder: 'report'
      }
    ],
    [{ id: 'report', name: 'Report' }]
  )
  const [blob] = jest.mocked(saveAs).mock.calls[0]
  const imported = await readFavoritesArchive(new File([blob], 'export.zip'))

  expect(new Set(imported.map(candidate => candidate.path)).size).toBe(2)
  expect(imported.map(({ name, content }) => [name, content])).toEqual([
    ['Ventas / Norte', 'RETURN 1'],
    ['Ventas / Norte', '// Another comment\nRETURN 2']
  ])
})
