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
import React, { type DragEvent, type ReactNode, useState } from 'react'
import { connect } from 'react-redux'
import { withBus } from 'react-suber'
import type { Dispatch } from 'redux'
import type { Bus } from 'suber'

import { FileDropIcon } from '../icons/LegacyIcons'
import {
  StyledFileDrop,
  StyledFileDropActionButton,
  StyledFileDropActions,
  StyledFileDropContent,
  StyledFileDropInner
} from './styled'
import {
  commandSources,
  executeCommand,
  showErrorMessage
} from 'shared/modules/commands/commandsDuck'
import * as editor from 'shared/modules/editor/editorDuck'
import * as favoritesDuck from 'shared/modules/favorites/favoritesDuck'
import { updateGraphStyleData } from 'shared/modules/grass/grassDuck'
import { parseGrass } from 'shared/services/grassUtils'

interface FileDropProps extends ReturnType<typeof mapDispatchToProps> {
  bus: Bus
  children: ReactNode
  onOpenFavoritesArchive: (file: File) => void
}

function FileDrop({
  bus,
  children,
  saveCypherToFavorites,
  onOpenFavoritesArchive,
  importGrass,
  dispatchErrorMessage
}: FileDropProps) {
  const [fileHoverState, setFileHoverState] = useState(false)
  const [userSelect, setUserSelect] = useState(false)
  const [file, setFile] = useState<File | null>(null)

  const resetState = () => {
    setFileHoverState(false)
    setUserSelect(false)
    setFile(null)
  }

  const pasteInEditor = (content: string) => {
    bus.send(editor.SET_CONTENT, editor.setContent(content))
  }

  const fileLoader = (file: File, callback: (content: string) => void) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') callback(reader.result)
      resetState()
    }
    reader.onerror = () => {
      dispatchErrorMessage('Could not read the file.')
      resetState()
    }
    reader.readAsText(file)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.stopPropagation()
    event.preventDefault()
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (
      !fileHoverState &&
      event.dataTransfer.types &&
      event.dataTransfer.types.length === 1 &&
      event.dataTransfer.types[0] === 'Files'
    ) {
      setFileHoverState(true)
    }
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    // Check if we're leaving the browser window
    if (
      event.clientX <= 0 ||
      event.clientY <= 0 ||
      window.innerHeight < event.clientY ||
      window.innerWidth < event.clientX
    ) {
      resetState()
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    const files = event.dataTransfer.files

    if (files.length !== 1) {
      resetState()
      return
    }

    event.stopPropagation()
    event.preventDefault()

    setFile(files[0])

    const extension = files[0].name.split('.').pop()?.toLowerCase() ?? ''

    if (['cyp', 'cypher', 'cql', 'txt'].includes(extension)) {
      setUserSelect(true)

      return
    }

    if (extension === 'zip') {
      resetState()
      onOpenFavoritesArchive(files[0])

      return
    }

    if (extension === 'grass') {
      fileLoader(files[0], result => {
        importGrass(result)
        const action = executeCommand(':style', { source: commandSources.auto })
        bus.send(action.type, action)
      })

      return
    }

    dispatchErrorMessage(`'.${extension}' is not a valid file extension`)
    resetState()
  }

  const className = ['filedrop']
  if (fileHoverState) {
    className.push('has-file-hovering')
  }

  if (userSelect) {
    className.push('has-user-select')
  }

  return (
    <StyledFileDrop
      className={className.join(' ')}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {children}
      <StyledFileDropInner onClick={resetState}>
        <StyledFileDropContent>
          <FileDropIcon width={190} title={'Import'} />
          {userSelect && file && (
            <StyledFileDropActions>
              <StyledFileDropActionButton
                className="filedrop-save-to-favorites"
                onClick={() => {
                  fileLoader(file, saveCypherToFavorites)
                }}
              >
                Save to favorites
              </StyledFileDropActionButton>
              <StyledFileDropActionButton
                className="filedrop-paste-in-editor"
                onClick={() => {
                  fileLoader(file, pasteInEditor)
                }}
              >
                Paste in editor
              </StyledFileDropActionButton>
            </StyledFileDropActions>
          )}
        </StyledFileDropContent>
      </StyledFileDropInner>
    </StyledFileDrop>
  )
}

const mapDispatchToProps = (dispatch: Dispatch) => {
  return {
    saveCypherToFavorites: (content: string) => {
      dispatch(favoritesDuck.addFavorite(content))
    },
    importGrass: (content: string) => {
      const parsedGrass = parseGrass(content)
      if (parsedGrass) {
        dispatch(updateGraphStyleData(parsedGrass))
      } else {
        dispatch(showErrorMessage('Could not parse grass data'))
      }
    },
    dispatchErrorMessage: (message: string) =>
      dispatch(showErrorMessage(message))
  }
}
export default withBus(connect(null, mapDispatchToProps)(FileDrop))
