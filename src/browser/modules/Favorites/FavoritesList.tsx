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
import { Download, FolderPlus, Plus, Search, Trash2 } from 'lucide-react'

import {
  Actions,
  Button,
  Checkbox,
  EmptyState,
  ListFooter,
  ListPane,
  ListRow,
  ListTools,
  SearchField,
  SelectionBar,
  SelectionLabel
} from './favorites-dialog.styled'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import type { Favorite } from 'shared/modules/favorites/favoritesDuck'
import type { Folder } from 'shared/modules/favorites/foldersDuck'

interface FavoritesListProps {
  favorites: (Favorite & { id: string })[]
  folders: Folder[]
  folderId: string | null
  onFolderChange: (id: string | null) => void
  activeId?: string
  selected: Set<string>
  onSelect: (id: string) => void
  onToggle: (id: string) => void
  onToggleVisible: (ids: string[], selected: boolean) => void
  onDeleteSelected: () => void
  onExportSelected: () => void
  onCreate: () => void
  onManageFolder: (folder?: Folder) => void
  onDeleteFolder: (folder: Folder) => void
  search: string
  onSearch: (value: string) => void
}

export default function FavoritesList({
  favorites,
  folders,
  folderId,
  onFolderChange,
  activeId,
  selected,
  onSelect,
  onToggle,
  onToggleVisible,
  onDeleteSelected,
  onExportSelected,
  onCreate,
  onManageFolder,
  onDeleteFolder,
  search,
  onSearch
}: FavoritesListProps) {
  const folder = folders.find(item => item.id === folderId)
  const folderNames = new Map(folders.map(item => [item.id, item.name]))
  const term = search.trim().toLowerCase()
  const visible = favorites.filter(
    favorite =>
      (folderId === null ||
        (folderId === ''
          ? !folderNames.has(favorite.folder ?? '')
          : favorite.folder === folderId)) &&
      (getScriptDisplayName(favorite).toLowerCase().includes(term) ||
        favorite.content.toLowerCase().includes(term))
  )
  const allVisibleSelected =
    visible.length > 0 && visible.every(favorite => selected.has(favorite.id))

  return (
    <ListPane aria-label="Saved queries">
      <ListTools>
        <SearchField>
          <Search aria-hidden="true" size={16} />
          <input
            data-pane-focus={visible.length === 0 ? true : undefined}
            type="search"
            aria-label="Search favorites"
            placeholder="Search by name or Cypher"
            value={search}
            onChange={event => onSearch(event.target.value)}
          />
        </SearchField>
        <select
          aria-label="Filter by folder"
          value={folderId ?? '__all__'}
          onChange={event =>
            onFolderChange(
              event.target.value === '__all__' ? null : event.target.value
            )
          }
        >
          <option value="__all__">All folders</option>
          <option value="">No folder</option>
          {folders.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <Actions>
          <Button onClick={onCreate}>
            <Plus aria-hidden="true" />
            <span>New favorite</span>
          </Button>
          <Button onClick={() => onManageFolder()}>
            <FolderPlus aria-hidden="true" />
            <span>New folder</span>
          </Button>
          {folder && (
            <>
              <Button onClick={() => onManageFolder(folder)}>
                Rename folder
              </Button>
              <Button
                $variant="danger-outline"
                onClick={() => onDeleteFolder(folder)}
              >
                Delete folder
              </Button>
            </>
          )}
        </Actions>
      </ListTools>
      {visible.length > 0 && (
        <SelectionBar>
          <SelectionLabel>
            <Checkbox
              data-pane-focus
              ref={node => {
                if (node) {
                  node.indeterminate =
                    !allVisibleSelected &&
                    visible.some(favorite => selected.has(favorite.id))
                }
              }}
              checked={allVisibleSelected}
              onChange={event =>
                onToggleVisible(
                  visible.map(favorite => favorite.id),
                  event.target.checked
                )
              }
            />
            Select visible
          </SelectionLabel>
          <span>
            {visible.length} {visible.length === 1 ? 'query' : 'queries'}
          </span>
        </SelectionBar>
      )}
      <ul>
        {visible.map(favorite => {
          const title = getScriptDisplayName(favorite) || 'Untitled favorite'
          const folderName = folderNames.get(favorite.folder ?? '')
          return (
            <ListRow
              key={favorite.id}
              data-testid="savedScriptListItem"
              data-active={activeId === favorite.id}
            >
              <SelectionLabel>
                <Checkbox
                  aria-label={'Select ' + title}
                  checked={selected.has(favorite.id)}
                  onChange={() => onToggle(favorite.id)}
                />
              </SelectionLabel>
              <button
                type="button"
                aria-current={activeId === favorite.id}
                onClick={() => onSelect(favorite.id)}
              >
                <span>{title}</span>
                {folderId === null && folderName && <small>{folderName}</small>}
              </button>
            </ListRow>
          )
        })}
        {visible.length === 0 && (
          <li>
            <EmptyState>
              <strong>
                {favorites.length === 0
                  ? 'No saved queries yet.'
                  : 'No favorites match.'}
              </strong>
              <span>
                {favorites.length === 0
                  ? 'Create a favorite to save a query for later.'
                  : 'Try a different search or folder.'}
              </span>
            </EmptyState>
          </li>
        )}
      </ul>
      <ListFooter>
        <span role="status">{selected.size} selected</span>
        <Actions>
          <Button disabled={selected.size === 0} onClick={onExportSelected}>
            <Download aria-hidden="true" />
            <span>Export selected</span>
          </Button>
          <Button
            $variant="danger-outline"
            disabled={selected.size === 0}
            onClick={onDeleteSelected}
          >
            <Trash2 aria-hidden="true" />
            <span>Delete selected</span>
          </Button>
        </Actions>
      </ListFooter>
    </ListPane>
  )
}
