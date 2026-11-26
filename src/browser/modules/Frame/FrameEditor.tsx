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
import { KeyCode } from 'monaco-editor/editor/editor.api'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { connect } from 'react-redux'
import { withBus } from 'react-suber'
import { Action, Dispatch } from 'redux'
import { Bus } from 'suber'
import { v4 as uuidv4 } from 'uuid'

import {
  CypherEditor,
  CypherEditorHandle,
  EditorHeightMode
} from 'neo4j-arc/cypher-language-support'

import { MAIN_WRAPPER_DOM_ID } from '../App/App'
import { EditorContainer, Header } from '../Editor/styled'
import { OPEN_FAVORITES_DIALOG } from '../Favorites/openFavorites'
import { DottedLineHover } from '../Stream/styled'
import ExportButton, { CopyItem, ExportItem } from './ExportButton'
import {
  StyledFrameCommand,
  StyledFrameEditorContainer,
  StyledFrameTitlebarButtonSection
} from './styled'
import { FrameButton, StyledEditorButton } from 'browser-components/buttons'
import {
  RunIcon,
  SaveFavoriteIcon,
  StopIcon
} from 'browser-components/icons/LegacyIcons'
import { base, stopIconColor } from 'browser-styles/themes'
import { requestEditorDiagnostics } from 'services/EditorDiagnosticsService'
import { GlobalState } from 'shared/globalState'
import * as commands from 'shared/modules/commands/commandsDuck'
import { addFavorite } from 'shared/modules/favorites/favoritesDuck'
import { Frame } from 'shared/modules/frames/framesDuck'
import { getParams } from 'shared/modules/params/paramsDuck'
import {
  BrowserRequest,
  REQUEST_STATUS_PENDING,
  cancel as cancelRequest,
  getRequest
} from 'shared/modules/requests/requestsDuck'
import {
  codeFontLigatures,
  shouldEnableMultiStatementMode
} from 'shared/modules/settings/settingsDuck'

type FrameEditorBaseProps = {
  frame: Frame
  fullscreenToggle: () => void
  exportItems: ExportItem[]
  copyItems: CopyItem[]
  bus: Bus
  diagnosticsSchema?: unknown
  diagnosticsConnection?: unknown
  params: Record<string, unknown>
  heightMode?: EditorHeightMode
  fixedHeight?: number | null
  /**
   * Owned by the parent so the resize handle, which lives outside this
   * component, can read the editor's current height at gesture start.
   */
  editorHandleRef?: React.RefObject<CypherEditorHandle | null>
}

type FrameEditorProps = FrameEditorBaseProps & {
  request: BrowserRequest | null
  codeFontLigatures: boolean
  enableMultiStatementMode: boolean
  newFavorite: (cmd: string) => string
  cancelQuery: (requestId: string) => void
  reRun: (obj: Frame, cmd: string) => void
  onTitlebarCmdClick: (cmd: string) => void
}

export function FrameEditor({
  request,
  codeFontLigatures,
  enableMultiStatementMode,
  newFavorite,
  cancelQuery,
  reRun,
  frame,
  fullscreenToggle,
  exportItems,
  copyItems,
  bus,
  params,
  diagnosticsSchema,
  diagnosticsConnection,
  heightMode = 'auto',
  fixedHeight = null,
  editorHandleRef
}: FrameEditorProps) {
  const sendDiagnostics = useCallback(
    (text: string, signal?: AbortSignal) =>
      requestEditorDiagnostics(
        bus,
        text,
        params,
        frame.useDb,
        signal,
        diagnosticsSchema
      ),
    [bus, params, frame.useDb, diagnosticsSchema, diagnosticsConnection]
  )
  const isFixedHeight = heightMode === 'fixed'
  const [editorValue, setEditorValue] = useState(frame.cmd)
  const [renderEditor, setRenderEditor] = useState(
    frame.isRerun || isFixedHeight
  )

  useEffect(() => {
    // makes sure the frame is updated as links in frame is followed
    editorRef.current?.setValue(frame.cmd)
  }, [frame.cmd])
  const localEditorRef = useRef<CypherEditorHandle>(null)
  const editorRef = editorHandleRef ?? localEditorRef

  // A height the user pinned by hand only makes sense with the editor showing.
  useEffect(() => {
    if (isFixedHeight) {
      setRenderEditor(true)
    }
  }, [isFixedHeight])

  function run(cmd: string) {
    editorRef.current?.cancelDiagnostics?.()
    reRun(frame, cmd)
  }
  function onPreviewClick() {
    setRenderEditor(true)
  }

  const titleBarRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // We want clicks outside the frame itself, not just the titlebar.
    // Because of how the component tree is built (we don't have a
    // reference to the full frame body) we'd need to pass
    // a ref from each parent to avoid this dom traversal
    function handleClickOutside(event: MouseEvent) {
      if (!(event.target instanceof Element)) {
        return
      }
      const insideFrame = titleBarRef.current
        ?.closest('article')
        ?.contains(event.target)

      const insideMainWrapper = document
        .getElementById(MAIN_WRAPPER_DOM_ID)
        ?.contains(event.target)

      if (!insideFrame && insideMainWrapper) {
        // Monaco has a 300ms debounce on calling it's onChange
        // using this ref prevents us from losing the edits made in the
        // last 300ms before clicking
        const editorRefVal = editorRef.current?.getValue()
        if (editorRefVal && editorRefVal !== editorValue) {
          setEditorValue(editorRefVal)
        }
        if (!isFixedHeight) {
          setRenderEditor(false)
        }
      }
    }

    document.addEventListener('mouseup', handleClickOutside)
    return () => {
      document.removeEventListener('mouseup', handleClickOutside)
    }
  })

  useEffect(() => {
    if (renderEditor) {
      editorRef.current?.focus()

      // Jump cursor to end
      const lines = (editorRef.current?.getValue() || '').split('\n')
      const linesLength = lines.length
      editorRef.current?.setPosition({
        lineNumber: linesLength,
        column: lines[linesLength - 1].length + 1
      })
    }
  }, [renderEditor])

  // the last run command (history index 1) is already in the editor
  // don't show it as history as well
  const history = (frame.history || []).slice(1)

  return (
    <StyledFrameEditorContainer ref={titleBarRef}>
      <Header>
        {renderEditor ? (
          <EditorContainer onClick={onPreviewClick} data-testid="frameCommand">
            <CypherEditor
              enableMultiStatementMode={enableMultiStatementMode}
              fontLigatures={codeFontLigatures}
              history={history}
              id={`editor-${frame.id}`}
              heightMode={heightMode}
              fixedHeight={fixedHeight}
              onChange={setEditorValue}
              onExecute={run}
              ref={editorRef}
              additionalCommands={{
                [KeyCode.Escape]: {
                  handler: fullscreenToggle,
                  context: '!suggestWidgetVisible && !findWidgetVisible'
                }
              }}
              useDb={frame.useDb}
              value={editorValue}
              diagnosticsSchema={diagnosticsSchema}
              diagnosticsConnection={diagnosticsConnection}
              sendCypherQuery={sendDiagnostics}
            />
          </EditorContainer>
        ) : (
          <StyledFrameCommand
            selectedDb={frame.useDb}
            onClick={onPreviewClick}
            data-testid="frameCommand"
            title="Click to edit"
          >
            <DottedLineHover>
              {editorValue.split('\n').join(' ')}
            </DottedLineHover>
          </StyledFrameCommand>
        )}
        {request?.status === REQUEST_STATUS_PENDING ? (
          <StyledEditorButton
            data-testid="stopRunFrameButton"
            onClick={() => cancelQuery(frame.requestId)}
            color={stopIconColor}
          >
            <StopIcon width={16} title={'Stop'} />
          </StyledEditorButton>
        ) : (
          <StyledEditorButton
            data-testid="rerunFrameButton"
            onClick={() => run(editorRef.current?.getValue() ?? editorValue)}
            color={base.primary}
          >
            <RunIcon width={16} title={'Rerun'} />
          </StyledEditorButton>
        )}
      </Header>
      <StyledFrameTitlebarButtonSection>
        <FrameButton
          title="Save as Favorite"
          dataTestId="frame-Favorite"
          onClick={() => {
            const favoriteId = newFavorite(
              editorRef.current?.getValue() ?? editorValue
            )
            bus.send(OPEN_FAVORITES_DIALOG, { favoriteId })
          }}
        >
          <SaveFavoriteIcon />
        </FrameButton>
        <ExportButton exportItems={exportItems} copyItems={copyItems} />
      </StyledFrameTitlebarButtonSection>
    </StyledFrameEditorContainer>
  )
}

const mapStateToProps = (
  state: GlobalState,
  ownProps: FrameEditorBaseProps
) => {
  const request = ownProps.frame.requestId
    ? getRequest(state, ownProps.frame.requestId)
    : null

  return {
    request,
    codeFontLigatures: codeFontLigatures(state),
    enableMultiStatementMode: shouldEnableMultiStatementMode(state),
    diagnosticsSchema: state.meta,
    diagnosticsConnection: state.connections,
    params: getParams(state)
  }
}

const mapDispatchToProps = (dispatch: Dispatch<Action>) => {
  return {
    newFavorite: (cmd: string) => {
      const id = uuidv4()
      dispatch(addFavorite(cmd, id))
      return id
    },
    cancelQuery: (requestId: string) => {
      dispatch(cancelRequest(requestId))
    },
    reRun: ({ useDb, id, requestId }: Frame, cmd: string) => {
      if (requestId) {
        dispatch(cancelRequest(requestId))
      }

      dispatch(
        commands.executeCommand(cmd, {
          id,
          useDb,
          isRerun: true,
          source: commands.commandSources.rerunFrame
        })
      )
    }
  }
}

export default withBus(
  connect(mapStateToProps, mapDispatchToProps)(FrameEditor)
)
