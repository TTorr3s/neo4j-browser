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
import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { FavoritesDialogRequest } from './openFavorites'
import {
  FavoriteImportCandidate,
  readFavoritesArchive
} from 'services/favoritesArchive/importArchive'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import type { Favorite } from 'shared/modules/favorites/favoritesDuck'

export interface FavoriteDraft {
  id?: string
  name: string
  content: string
  folder?: string
}

type FavoriteWithId = Favorite & { id: string }

type ImportPreview =
  | { status: 'loading'; filename: string }
  | { status: 'error'; filename: string; message: string }
  | { status: 'ready'; filename: string; candidates: FavoriteImportCandidate[] }

interface Confirmation {
  title: string
  message: string
  label: string
  confirm: () => void
  danger?: boolean
}

export function toggleSelection(selected: Set<string>, id: string) {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export function useFavoritesDialog(
  request: FavoritesDialogRequest,
  favorites: Favorite[],
  onClose: () => void
) {
  const manageable = favorites.filter((favorite): favorite is FavoriteWithId =>
    Boolean(favorite.id)
  )
  const [activeId, setActiveId] = useState<string | null>(
    request.favoriteId ?? null
  )
  const active = manageable.find(favorite => favorite.id === activeId)
  const [draft, setDraft] = useState<FavoriteDraft | null>(null)
  const [selected, setSelected] = useState(new Set<string>())
  const [view, setView] = useState<'favorites' | 'stats'>('favorites')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [previewSelection, setPreviewSelection] = useState(new Set<string>())
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [message, setMessage] = useState<{
    text: string
    error?: boolean
  } | null>(null)
  const fileRead = useRef(0)

  const dirty =
    draft !== null &&
    (!draft.id ||
      !active ||
      draft.name !== getScriptDisplayName(active) ||
      draft.content !== active.content)

  function afterDiscard(next: () => void) {
    if (!dirty) {
      setDraft(null)
      next()
      return
    }
    setConfirmation({
      title: 'Discard changes?',
      message: 'The unsaved changes to this favorite will be lost.',
      label: 'Discard changes',
      confirm: () => {
        setDraft(null)
        next()
      }
    })
  }

  function leaveImport() {
    fileRead.current += 1
    setPreview(null)
    setPreviewSelection(new Set())
    setMessage(null)
  }

  async function loadArchive(file: File) {
    const currentRead = ++fileRead.current
    setPreview({ status: 'loading', filename: file.name })
    setPreviewSelection(new Set())
    setMessage(null)
    try {
      const candidates = await readFavoritesArchive(file)
      if (fileRead.current !== currentRead) return
      setPreview({ status: 'ready', filename: file.name, candidates })
      setPreviewSelection(new Set(candidates.map(candidate => candidate.id)))
    } catch (error) {
      if (fileRead.current !== currentRead) return
      setPreview({
        status: 'error',
        filename: file.name,
        message:
          error instanceof Error
            ? error.message
            : 'Could not open the ZIP file.'
      })
    }
  }

  function startImport(file: File) {
    afterDiscard(() => {
      void loadArchive(file)
    })
  }

  const handleRequest = useEffectEvent((incoming: FavoritesDialogRequest) => {
    if (incoming.archive) startImport(incoming.archive)
    if (incoming.favoriteId) {
      afterDiscard(() => {
        leaveImport()
        setView('favorites')
        setActiveId(incoming.favoriteId ?? null)
      })
    }
  })

  useEffect(() => {
    handleRequest(request)
  }, [request])

  useEffect(
    () => () => {
      fileRead.current += 1
    },
    []
  )

  function close() {
    afterDiscard(() => {
      leaveImport()
      onClose()
    })
  }

  function selectFavorite(id: string) {
    if (id === activeId && draft?.id === id) return
    afterDiscard(() => {
      setActiveId(id)
      setMessage(null)
    })
  }

  function editFavorite(favorite: FavoriteWithId) {
    setMessage(null)
    setDraft({
      id: favorite.id,
      name: getScriptDisplayName(favorite),
      content: favorite.content
    })
  }

  function createFavorite(folder?: string) {
    afterDiscard(() => {
      setActiveId(null)
      setDraft({ name: 'Untitled favorite', content: '', folder })
      setMessage(null)
    })
  }

  function changeView(next: 'favorites' | 'stats') {
    afterDiscard(() => {
      setView(next)
      setMessage(null)
    })
  }

  return {
    active,
    draft,
    setDraft,
    selected,
    setSelected,
    view,
    preview,
    previewSelection,
    setPreviewSelection,
    confirmation,
    setConfirmation,
    message,
    setMessage,
    manageable,
    afterDiscard,
    close,
    startImport,
    leaveImport,
    selectFavorite,
    editFavorite,
    createFavorite,
    changeView,
    setActiveId
  }
}
