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

import { Actions, Button, ConfirmationSurface } from './favorites-dialog.styled'

interface FavoritesConfirmationProps {
  title: string
  message?: string
  label: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export default function FavoritesConfirmation({
  title,
  message,
  label,
  danger,
  onConfirm,
  onCancel
}: FavoritesConfirmationProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <ConfirmationSurface
      ref={ref}
      role="alertdialog"
      aria-labelledby="favorites-confirm-title"
      aria-describedby="favorites-confirm-description"
      onCancel={event => {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }}
    >
      <h2 id="favorites-confirm-title">{title}</h2>
      <p id="favorites-confirm-description">{message}</p>
      <Actions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button $variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
          {label}
        </Button>
      </Actions>
    </ConfirmationSurface>
  )
}
