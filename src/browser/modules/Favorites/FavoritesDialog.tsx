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
import { Download, FileArchive, Star, Upload, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useDispatch, useSelector, useStore } from 'react-redux'
import type { Bus } from 'suber'
import { v4 as uuidv4 } from 'uuid'

import { copyToClipboard } from 'neo4j-arc/common'

import FavoriteDetail from './FavoriteDetail'
import FavoritesConfirmation from './FavoritesConfirmation'
import FavoritesList from './FavoritesList'
import FavoritesSplitLayout from './FavoritesSplitLayout'
import FolderDialog from './FolderDialog'
import ImportFavoritesView from './ImportFavoritesView'
import {
  Actions,
  Button,
  DetailPane,
  DialogSurface,
  Header,
  HeaderBar,
  HeaderTitle,
  Status,
  ViewButton,
  ViewSwitcher
} from './favorites-dialog.styled'
import type { FavoritesDialogRequest } from './openFavorites'
import { toggleSelection, useFavoritesDialog } from './useFavoritesDialog'
import QueryStatsSection from 'browser-components/SavedScripts/QueryStatsSection'
import {
  exportFavoriteAsCypher,
  exportFavoritesAsZip
} from 'services/exporting/favoriteUtils'
import type { SaveResult } from 'services/exporting/fileSaver'
import { createFavoritesImport } from 'services/favoritesArchive/importArchive'
import { persistFavoriteChanges } from 'services/localstorage'
import type { GlobalState } from 'shared/globalState'
import {
  commandSources,
  executeCommand
} from 'shared/modules/commands/commandsDuck'
import * as editor from 'shared/modules/editor/editorDuck'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import favoritesReducer, {
  type Favorite,
  type FavoriteAction,
  editFavorite,
  getFavorites,
  moveFavorite,
  removeFavorites
} from 'shared/modules/favorites/favoritesDuck'
import foldersReducer, {
  type Folder,
  addFolder,
  getFolders,
  removeFolder,
  updateFolders
} from 'shared/modules/favorites/foldersDuck'
import { importFavorites } from 'shared/modules/favorites/importFavoritesAction'
import {
  clearQueryStats,
  getRecentQueries,
  getTopQueries
} from 'shared/modules/queryStats/queryStatsDuck'

interface FavoritesDialogProps {
  bus: Bus
  request: FavoritesDialogRequest
  onClose: () => void
}

type FolderAction = ReturnType<
  typeof addFolder | typeof removeFolder | typeof updateFolders
>

export default function FavoritesDialog({
  bus,
  request,
  onClose
}: FavoritesDialogProps) {
  const dispatch = useDispatch()
  const store = useStore<GlobalState>()
  const favorites = useSelector(getFavorites)
  const folders = useSelector(getFolders)
  const recent = useSelector(getRecentQueries)
  const frequent = useSelector(getTopQueries)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [folderDraft, setFolderDraft] = useState<{
    id?: string
    name: string
  }>()
  const [folderError, setFolderError] = useState<string>()

  function dismiss() {
    dialogRef.current?.close()
    onClose()
  }

  const model = useFavoritesDialog(request, favorites, dismiss)
  const { active, draft, manageable, preview, previewSelection, confirmation } =
    model
  const selectedFavorites = manageable.filter(favorite =>
    model.selected.has(favorite.id)
  )
  const selectedIds = new Set(selectedFavorites.map(favorite => favorite.id))

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  function commit(
    favoriteAction?: FavoriteAction,
    folderAction?: FolderAction
  ) {
    const state = store.getState()
    const nextDocuments = favoriteAction
      ? favoritesReducer(state.documents, favoriteAction)
      : state.documents
    const nextFolders =
      folderAction || favoriteAction
        ? foldersReducer(state.folders, folderAction ?? favoriteAction)
        : state.folders

    if (
      !persistFavoriteChanges(state, {
        documents: nextDocuments,
        folders: nextFolders
      })
    ) {
      model.setMessage({
        text: 'Changes could not be saved to browser storage. Free up space and try again.',
        error: true
      })
      return false
    }
    if (folderAction) dispatch(folderAction)
    if (favoriteAction) dispatch(favoriteAction)
    return true
  }

  function saveDraft() {
    if (!draft) return
    const name = draft.name.trim()
    if (!name || (!draft.id && !draft.content.trim())) return
    const id = draft.id ?? uuidv4()
    if (
      draft.id &&
      !store.getState().documents.some(favorite => favorite.id === id)
    ) {
      model.setMessage({
        text: 'This favorite was deleted while you were editing it.',
        error: true
      })
      return
    }
    const action = draft.id
      ? editFavorite(id, name, draft.content)
      : importFavorites(
          [{ id, name, content: draft.content, folder: draft.folder }],
          []
        )
    if (commit(action)) {
      if (!draft.id) setSearch('')
      model.setDraft(null)
      model.setActiveId(id)
      model.setMessage({ text: 'Favorite saved.' })
    }
  }

  function confirmDelete(targets: typeof manageable, folder?: Folder) {
    const ids = targets.map(favorite => favorite.id)
    const title = folder
      ? 'Delete folder?'
      : ids.length === 1
        ? 'Delete favorite?'
        : 'Delete favorites?'
    const message = folder
      ? `Delete “${folder.name}” and its ${ids.length} saved queries?`
      : ids.length === 1
        ? `Delete “${getScriptDisplayName(targets[0]) || 'Untitled favorite'}”?`
        : `Delete ${ids.length} saved queries?`

    model.setConfirmation({
      title,
      message,
      label: 'Delete',
      danger: true,
      confirm: () => {
        if (commit(removeFavorites(ids), folder && removeFolder(folder.id))) {
          model.setSelected(
            new Set([...model.selected].filter(id => !ids.includes(id)))
          )
          if (active && ids.includes(active.id)) {
            model.setActiveId(null)
            model.setDraft(null)
          }
          if (folder && folderId === folder.id) setFolderId(null)
          model.setMessage({
            text: folder
              ? 'Folder deleted.'
              : ids.length === 1
                ? 'Favorite deleted.'
                : `${ids.length} favorites deleted.`
          })
        }
      }
    })
  }

  async function runOperation(
    operation: () => Promise<void>,
    success: string,
    failure: string
  ) {
    try {
      await operation()
      model.setMessage({ text: success })
    } catch {
      model.setMessage({ text: failure, error: true })
    }
  }

  async function saveExport(
    operation: Promise<SaveResult>,
    success: string,
    failure: string
  ) {
    try {
      const result = await operation
      if (result.status === 'cancelled') return
      model.setMessage({
        text: result.status === 'saved' ? success : failure,
        error: result.status === 'error'
      })
    } catch {
      model.setMessage({ text: failure, error: true })
    }
  }

  function exportZip(items: Favorite[]) {
    void saveExport(
      exportFavoritesAsZip(items, folders),
      'ZIP exported.',
      'Could not export the ZIP.'
    )
  }

  function importSelected() {
    if (preview?.status !== 'ready') return
    const candidates = preview.candidates.filter(candidate =>
      previewSelection.has(candidate.id)
    )
    if (!candidates.length) return
    if (commit(createFavoritesImport(candidates, store.getState().folders))) {
      model.leaveImport()
      model.changeView('favorites')
      model.setActiveId(candidates[0].id)
      setFolderId(null)
      setSearch('')
      model.setMessage({
        text:
          candidates.length === 1
            ? '1 query imported.'
            : `${candidates.length} queries imported.`
      })
    }
  }

  function saveFolder() {
    if (!folderDraft) return
    const name = folderDraft.name.trim()
    const existing = store.getState().folders
    if (
      !name ||
      existing.some(
        folder =>
          folder.id !== folderDraft.id &&
          folder.name.toLowerCase() === name.toLowerCase()
      )
    ) {
      setFolderError('Enter a unique folder name.')
      return
    }

    const id = folderDraft.id ?? uuidv4()
    const action = folderDraft.id
      ? updateFolders(
          existing.map(folder =>
            folder.id === id ? { ...folder, name } : folder
          )
        )
      : addFolder(id, name)
    if (commit(undefined, action)) {
      setFolderId(id)
      setFolderDraft(undefined)
      model.setMessage({
        text: folderDraft.id ? 'Folder renamed.' : 'Folder created.'
      })
    } else {
      setFolderError('The folder could not be saved to browser storage.')
    }
  }

  function openInEditor(query: string, favorite?: Favorite) {
    dismiss()
    if (favorite) {
      bus.send(
        editor.EDIT_CONTENT,
        editor.editContent(favorite.id, query, { name: favorite.name })
      )
    } else {
      bus.send(editor.SET_CONTENT, editor.setContent(query))
    }
    bus.send(editor.FOCUS, null)
  }

  function runQuery(query: string, source: string) {
    dismiss()
    dispatch(executeCommand(query, { source }))
  }

  return (
    <DialogSurface
      ref={dialogRef}
      aria-labelledby="favorites-title"
      onCancel={event => {
        event.preventDefault()
        model.close()
      }}
      onDragEnter={event => {
        if (event.dataTransfer.types.includes('Files')) event.stopPropagation()
      }}
      onDragOver={event => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        event.stopPropagation()
        const [file] = Array.from(event.dataTransfer.files)
        if (
          event.dataTransfer.files.length === 1 &&
          file.name.toLowerCase().endsWith('.zip')
        ) {
          model.startImport(file)
        } else {
          model.setMessage({
            text: 'Choose one ZIP file containing Cypher queries.',
            error: true
          })
        }
      }}
    >
      <Header>
        <HeaderBar>
          <HeaderTitle>
            {preview ? (
              <FileArchive size={20} aria-hidden="true" />
            ) : (
              <Star size={20} aria-hidden="true" />
            )}
            <h1 id="favorites-title">
              {preview ? 'Import favorites' : 'Favorites'}
            </h1>
          </HeaderTitle>
          <Actions>
            {!preview && (
              <>
                <Button
                  $variant="primary"
                  onClick={() => inputRef.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  <span>Import ZIP</span>
                </Button>
                <Button
                  disabled={!manageable.length}
                  onClick={() => exportZip(manageable)}
                >
                  <Download aria-hidden="true" />
                  <span>Export all</span>
                </Button>
              </>
            )}
            <Button
              $variant="quiet"
              aria-label="Close favorites"
              onClick={model.close}
            >
              <X aria-hidden="true" />
              <span>Close</span>
            </Button>
          </Actions>
        </HeaderBar>
        {!preview && (
          <ViewSwitcher aria-label="Favorites views">
            <ViewButton
              aria-pressed={model.view === 'favorites'}
              onClick={() => {
                if (model.view !== 'favorites') model.changeView('favorites')
              }}
            >
              Saved queries
            </ViewButton>
            <ViewButton
              aria-pressed={model.view === 'stats'}
              onClick={() => {
                if (model.view !== 'stats') model.changeView('stats')
              }}
            >
              Query activity
            </ViewButton>
          </ViewSwitcher>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip"
          aria-label="Choose favorites ZIP"
          hidden
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) model.startImport(file)
          }}
        />
      </Header>
      {preview?.status === 'ready' && (
        <ImportFavoritesView
          key={preview.candidates[0]?.id ?? preview.filename}
          filename={preview.filename}
          candidates={preview.candidates}
          selected={previewSelection}
          onToggle={id =>
            model.setPreviewSelection(previous => toggleSelection(previous, id))
          }
          onSelectAll={select =>
            model.setPreviewSelection(
              new Set(
                select ? preview.candidates.map(candidate => candidate.id) : []
              )
            )
          }
          onImport={importSelected}
          onCancel={model.leaveImport}
        />
      )}
      {preview && preview.status !== 'ready' && (
        <DetailPane>
          <strong>{preview.filename}</strong>
          {preview.status === 'loading' ? (
            <p role="status">Reading ZIP…</p>
          ) : (
            <p role="alert">{preview.message}</p>
          )}
          <Actions>
            <Button onClick={model.leaveImport}>Cancel import</Button>
            {preview.status === 'error' && (
              <Button onClick={() => inputRef.current?.click()}>
                Choose another ZIP
              </Button>
            )}
          </Actions>
        </DetailPane>
      )}
      {!preview && model.view === 'favorites' && (
        <FavoritesSplitLayout showDetail={Boolean(active || draft)}>
          <FavoritesList
            favorites={manageable}
            folders={folders}
            folderId={folderId}
            onFolderChange={setFolderId}
            activeId={active?.id}
            selected={selectedIds}
            onSelect={model.selectFavorite}
            onToggle={id =>
              model.setSelected(previous => toggleSelection(previous, id))
            }
            onToggleVisible={(ids, select) =>
              model.setSelected(previous => {
                const next = new Set(previous)
                for (const id of ids) {
                  if (select) next.add(id)
                  else next.delete(id)
                }
                return next
              })
            }
            onDeleteSelected={() => confirmDelete(selectedFavorites)}
            onExportSelected={() => exportZip(selectedFavorites)}
            onCreate={() => model.createFavorite(folderId || undefined)}
            onManageFolder={folder => {
              setFolderError(undefined)
              setFolderDraft(folder ?? { name: '' })
            }}
            onDeleteFolder={folder =>
              confirmDelete(
                manageable.filter(favorite => favorite.folder === folder.id),
                folder
              )
            }
            search={search}
            onSearch={setSearch}
          />
          <FavoriteDetail
            favorite={active}
            draft={draft}
            folders={folders}
            onBack={() => model.afterDiscard(() => model.setActiveId(null))}
            onDraftChange={model.setDraft}
            onSave={saveDraft}
            onDiscard={() => {
              model.setDraft(null)
              model.setMessage(null)
            }}
            onEdit={() => {
              if (active) model.editFavorite(active)
            }}
            onCopy={() => {
              if (active)
                void runOperation(
                  () =>
                    copyToClipboard(
                      active.content,
                      dialogRef.current ?? undefined
                    ),
                  'Cypher copied.',
                  'Could not copy the Cypher query.'
                )
            }}
            onExport={() => {
              if (active)
                void saveExport(
                  exportFavoriteAsCypher(active),
                  'Query exported.',
                  'Could not export the query.'
                )
            }}
            onDelete={() => {
              if (active) confirmDelete([active])
            }}
            onOpenInEditor={() => {
              if (active) openInEditor(active.content, active)
            }}
            onRun={() => {
              if (active) runQuery(active.content, commandSources.favorite)
            }}
            onMove={folder => {
              if (active && commit(moveFavorite(active.id, folder))) {
                setFolderId(null)
                model.setMessage({ text: 'Favorite moved.' })
              }
            }}
          />
        </FavoritesSplitLayout>
      )}
      {!preview && model.view === 'stats' && (
        <DetailPane aria-label="Query activity">
          {!frequent.length && !recent.length && <p>No query activity yet.</p>}
          <QueryStatsSection
            title="Top queries"
            queries={frequent}
            onSelect={openInEditor}
            onExec={query => runQuery(query, commandSources.sidebar)}
            onClear={() => dispatch(clearQueryStats())}
            showCount
          />
          <QueryStatsSection
            title="Recent queries"
            queries={recent}
            onSelect={openInEditor}
            onExec={query => runQuery(query, commandSources.sidebar)}
          />
        </DetailPane>
      )}
      {model.message && (
        <Status
          $error={model.message.error}
          role={model.message.error ? 'alert' : 'status'}
        >
          {model.message.text}
        </Status>
      )}
      {confirmation && (
        <FavoritesConfirmation
          title={confirmation.title}
          message={confirmation.message}
          label={confirmation.label}
          danger={confirmation.danger}
          onCancel={() => model.setConfirmation(null)}
          onConfirm={() => {
            model.setConfirmation(null)
            confirmation.confirm()
          }}
        />
      )}
      {folderDraft && (
        <FolderDialog
          draft={folderDraft}
          error={folderError}
          onChange={name => setFolderDraft({ ...folderDraft, name })}
          onSave={saveFolder}
          onCancel={() => setFolderDraft(undefined)}
        />
      )}
    </DialogSurface>
  )
}
