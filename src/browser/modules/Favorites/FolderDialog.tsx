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
import { useLayoutEffect, useRef } from 'react'

import {
  Actions,
  Button,
  ConfirmationSurface,
  Field
} from './favorites-dialog.styled'

interface FolderDialogProps {
  draft: { id?: string; name: string }
  error?: string
  onChange: (name: string) => void
  onSave: () => void
  onCancel: () => void
}

export default function FolderDialog({
  draft,
  error,
  onChange,
  onSave,
  onCancel
}: FolderDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <ConfirmationSurface
      ref={ref}
      aria-labelledby="favorites-folder-title"
      onCancel={event => {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }}
    >
      <h2 id="favorites-folder-title">
        {draft.id ? 'Rename folder' : 'New folder'}
      </h2>
      <form
        onSubmit={event => {
          event.preventDefault()
          onSave()
        }}
      >
        <p>
          <Field>
            Folder name
            <input
              value={draft.name}
              onChange={event => onChange(event.target.value)}
            />
          </Field>
        </p>
        {error && <p role="alert">{error}</p>}
        <Actions>
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" $variant="primary">
            Save folder
          </Button>
        </Actions>
      </form>
    </ConfirmationSurface>
  )
}
