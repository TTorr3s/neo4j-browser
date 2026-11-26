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
import { ArrowLeft, FileArchive, Upload } from 'lucide-react'
import { useState } from 'react'

import FavoritesSplitLayout from './FavoritesSplitLayout'
import {
  Actions,
  ArchiveName,
  Button,
  Checkbox,
  CodePanel,
  DetailPane,
  DialogFooter,
  EmptyState,
  ListPane,
  ListRow,
  MobileBackButton,
  SelectionBar,
  SelectionLabel
} from './favorites-dialog.styled'
import type { FavoriteImportCandidate } from 'services/favoritesArchive/importArchive'

interface ImportFavoritesViewProps {
  filename: string
  candidates: FavoriteImportCandidate[]
  selected: Set<string>
  onToggle: (id: string) => void
  onSelectAll: (selected: boolean) => void
  onImport: () => void
  onCancel: () => void
}

export default function ImportFavoritesView({
  filename,
  candidates,
  selected,
  onToggle,
  onSelectAll,
  onImport,
  onCancel
}: ImportFavoritesViewProps) {
  const [activeId, setActiveId] = useState<string>()
  const active =
    candidates.find(candidate => candidate.id === activeId) ?? candidates[0]

  return (
    <>
      <FavoritesSplitLayout showDetail={Boolean(activeId)}>
        <ListPane aria-label="Queries to import">
          <ArchiveName>
            <FileArchive size={19} aria-hidden="true" />
            <strong>{filename}</strong>
          </ArchiveName>
          {candidates.length > 0 && (
            <SelectionBar>
              <SelectionLabel>
                <Checkbox
                  data-pane-focus
                  checked={selected.size === candidates.length}
                  ref={node => {
                    if (node)
                      node.indeterminate =
                        selected.size > 0 && selected.size < candidates.length
                  }}
                  onChange={event => onSelectAll(event.target.checked)}
                />
                Select all queries
              </SelectionLabel>
              <span>
                {candidates.length}{' '}
                {candidates.length === 1 ? 'query' : 'queries'}
              </span>
            </SelectionBar>
          )}
          <ul>
            {candidates.map(candidate => (
              <ListRow
                key={candidate.id}
                data-active={active?.id === candidate.id}
              >
                <SelectionLabel>
                  <Checkbox
                    aria-label={'Import ' + candidate.path}
                    checked={selected.has(candidate.id)}
                    onChange={() => onToggle(candidate.id)}
                  />
                </SelectionLabel>
                <button
                  type="button"
                  aria-current={active?.id === candidate.id}
                  onClick={() => setActiveId(candidate.id)}
                >
                  <span>{candidate.name}</span>
                  <small>{candidate.path}</small>
                </button>
              </ListRow>
            ))}
            {candidates.length === 0 && (
              <li>
                <EmptyState>The ZIP contains no .cypher files.</EmptyState>
              </li>
            )}
          </ul>
        </ListPane>
        <DetailPane aria-label="Import preview">
          <MobileBackButton
            data-pane-focus
            $variant="quiet"
            onClick={() => setActiveId(undefined)}
          >
            <ArrowLeft aria-hidden="true" />
            <span>Back to list</span>
          </MobileBackButton>
          {active && (
            <>
              <h2>{active.name}</h2>
              <CodePanel>
                <span aria-hidden="true">Cypher preview</span>
                <pre aria-label="Cypher preview" tabIndex={0}>
                  {active.content}
                </pre>
              </CodePanel>
            </>
          )}
        </DetailPane>
      </FavoritesSplitLayout>
      <DialogFooter>
        <span role="status">
          {selected.size} of {candidates.length} selected
        </span>
        <Actions>
          <Button onClick={onCancel}>Cancel import</Button>
          <Button
            $variant="primary"
            disabled={selected.size === 0}
            onClick={onImport}
          >
            <Upload aria-hidden="true" />
            <span>
              Import {selected.size} {selected.size === 1 ? 'query' : 'queries'}
            </span>
          </Button>
        </Actions>
      </DialogFooter>
    </>
  )
}
