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
import {
  ArrowLeft,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Pencil,
  Play,
  Trash2
} from 'lucide-react'

import {
  Actions,
  Button,
  CodePanel,
  DetailPane,
  DetailToolbar,
  EmptyState,
  Field,
  MobileBackButton
} from './favorites-dialog.styled'
import type { FavoriteDraft } from './useFavoritesDialog'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import type { Favorite } from 'shared/modules/favorites/favoritesDuck'
import type { Folder } from 'shared/modules/favorites/foldersDuck'

interface FavoriteDetailProps {
  favorite?: Favorite
  draft: FavoriteDraft | null
  folders: Folder[]
  onBack: () => void
  onDraftChange: (draft: FavoriteDraft) => void
  onSave: () => void
  onDiscard: () => void
  onEdit: () => void
  onCopy: () => void
  onExport: () => void
  onDelete: () => void
  onOpenInEditor: () => void
  onRun: () => void
  onMove: (folder?: string) => void
}

export default function FavoriteDetail({
  favorite,
  draft,
  folders,
  onBack,
  onDraftChange,
  onSave,
  onDiscard,
  onEdit,
  onCopy,
  onExport,
  onDelete,
  onOpenInEditor,
  onRun,
  onMove
}: FavoriteDetailProps) {
  if (!favorite && !draft)
    return (
      <DetailPane>
        <EmptyState>
          <FileCode2 aria-hidden="true" size={28} />
          <strong>Select a favorite</strong>
          <span>Open a query to view its Cypher and available actions.</span>
        </EmptyState>
      </DetailPane>
    )

  return (
    <DetailPane aria-label="Favorite details">
      <MobileBackButton data-pane-focus $variant="quiet" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
        <span>Back to list</span>
      </MobileBackButton>
      {draft ? (
        <>
          <h2>{draft.id ? 'Edit favorite' : 'New favorite'}</h2>
          <Field>
            Name
            <input
              value={draft.name}
              onChange={event =>
                onDraftChange({ ...draft, name: event.target.value })
              }
            />
          </Field>
          <CodePanel>
            <label htmlFor="favorite-cypher">Cypher</label>
            <textarea
              id="favorite-cypher"
              spellCheck={false}
              value={draft.content}
              onChange={event =>
                onDraftChange({ ...draft, content: event.target.value })
              }
            />
          </CodePanel>
          <Actions>
            <Button
              $variant="primary"
              disabled={
                !draft.name.trim() || (!draft.id && !draft.content.trim())
              }
              onClick={onSave}
            >
              Save favorite
            </Button>
            <Button onClick={onDiscard}>Discard changes</Button>
          </Actions>
        </>
      ) : (
        favorite && (
          <>
            <h2>{getScriptDisplayName(favorite) || 'Untitled favorite'}</h2>
            <DetailToolbar>
              <Actions>
                <Button $variant="primary" onClick={onEdit}>
                  <Pencil aria-hidden="true" />
                  <span>Edit</span>
                </Button>
                <Button onClick={onCopy}>
                  <Copy aria-hidden="true" />
                  <span>Copy Cypher</span>
                </Button>
                <Button onClick={onExport}>
                  <Download aria-hidden="true" />
                  <span>Export .cypher</span>
                </Button>
                <Button onClick={onOpenInEditor}>
                  <ExternalLink aria-hidden="true" />
                  <span>Open in editor</span>
                </Button>
                <Button disabled={favorite.not_executable} onClick={onRun}>
                  <Play aria-hidden="true" />
                  <span>Run</span>
                </Button>
              </Actions>
              <Button $variant="danger-outline" onClick={onDelete}>
                <Trash2 aria-hidden="true" />
                <span>Delete favorite</span>
              </Button>
            </DetailToolbar>
            <Field>
              Folder
              <select
                value={
                  folders.some(folder => folder.id === favorite.folder)
                    ? favorite.folder
                    : ''
                }
                onChange={event => onMove(event.target.value || undefined)}
              >
                <option value="">No folder</option>
                {folders.map(folder => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </Field>
            <CodePanel>
              <span aria-hidden="true">Cypher</span>
              <pre aria-label="Cypher" tabIndex={0}>
                {favorite.content}
              </pre>
            </CodePanel>
          </>
        )
      )}
    </DetailPane>
  )
}
