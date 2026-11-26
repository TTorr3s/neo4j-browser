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
import {
  Dispatch,
  type JSX,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { connect } from 'react-redux'
import { withBus } from 'react-suber'
import { Action } from 'redux'
import { Bus } from 'suber'

import { isMac } from 'neo4j-arc/common'
import {
  CypherEditor,
  CypherEditorHandle
} from 'neo4j-arc/cypher-language-support'

import { EditorResizer } from './EditorResizer'
import {
  CurrentEditIconContainer,
  EditorContainer,
  FlexContainer,
  Header,
  MainEditorWrapper,
  ScriptTitle
} from './styled'
import { useEditorHeightMode } from './useEditorHeightMode'
import {
  FrameButton,
  StyledEditorButton,
  StyledMainEditorButtonsContainer
} from 'browser-components/buttons'
import {
  CloseIcon,
  ContractIcon,
  EditorExtendIcon,
  EditorShrinkIcon,
  ExpandIcon,
  FavoriteIcon,
  RunIcon
} from 'browser-components/icons/LegacyIcons'
import { useHistoryProvider } from 'browser-hooks/useHistoryProvider'
import { base } from 'browser-styles/themes'
import {
  FULLSCREEN_SHORTCUT,
  printShortcut
} from 'browser/modules/App/keyboardShortcuts'
import { requestEditorDiagnostics } from 'services/EditorDiagnosticsService'
import { GlobalState } from 'shared/globalState'
import {
  commandSources,
  executeCommand
} from 'shared/modules/commands/commandsDuck'
import { getUseDb } from 'shared/modules/connections/connectionsDuck'
import {
  EDIT_CONTENT,
  EXPAND,
  FOCUS,
  SET_CONTENT
} from 'shared/modules/editor/editorDuck'
import { getScriptDisplayName } from 'shared/modules/favorites/favoriteName'
import {
  EDIT_FAVORITE,
  REMOVE_FAVORITE,
  REMOVE_FAVORITES,
  updateFavoriteContent
} from 'shared/modules/favorites/favoritesDuck'
import { getHistory } from 'shared/modules/history/historyDuck'
import { getParams } from 'shared/modules/params/paramsDuck'
import {
  codeFontLigatures,
  shouldEnableMultiStatementMode
} from 'shared/modules/settings/settingsDuck'

type EditorFrameProps = {
  bus: Bus
  codeFontLigatures: boolean
  enableMultiStatementMode: boolean
  executeCommand: (cmd: string, source: string) => void
  history: string[]
  updateFavorite: (id: string, value: string) => void
  useDb: null | string
  diagnosticsSchema?: unknown
  diagnosticsConnection?: unknown
  params: Record<string, unknown>
}

type SavedScript = {
  content: string
  directory?: string
  id: string
  name?: string
}

export function MainEditor({
  bus,
  codeFontLigatures,
  enableMultiStatementMode,
  executeCommand,
  history,
  updateFavorite,
  useDb,
  params,
  diagnosticsSchema,
  diagnosticsConnection
}: EditorFrameProps): JSX.Element {
  const sendDiagnostics = useCallback(
    (text: string, signal?: AbortSignal) =>
      requestEditorDiagnostics(
        bus,
        text,
        params,
        useDb,
        signal,
        diagnosticsSchema
      ),
    [bus, params, useDb, diagnosticsSchema, diagnosticsConnection]
  )
  const [unsaved, setUnsaved] = useState(false)
  const [isFullscreen, setFullscreen] = useState(false)
  const [currentlyEditing, setCurrentlyEditing] = useState<SavedScript | null>(
    null
  )
  const editorRef = useRef<CypherEditorHandle>(null)
  const {
    mode: heightMode,
    fixedHeight,
    isFixed,
    setManualHeight,
    resetToAuto,
    togglePreset
  } = useEditorHeightMode()

  // Use the history provider for IndexedDB-backed async history navigation
  const historyProvider = useHistoryProvider()

  const toggleFullscreen = () => {
    setFullscreen(fs => !fs)
  }

  const getEditorHeight = useCallback(
    () => editorRef.current?.getHeight() ?? 0,
    []
  )

  useEffect(() => bus && bus.take(EXPAND, toggleFullscreen), [bus])
  useEffect(() => {
    const clearFavorite = () => {
      setCurrentlyEditing(null)
      setUnsaved(false)
      editorRef.current?.setValue('')
    }
    const unsubscribeSingle = bus?.take(REMOVE_FAVORITE, ({ id }) => {
      if (id === currentlyEditing?.id) clearFavorite()
    })
    const unsubscribeBatch = bus?.take(REMOVE_FAVORITES, ({ ids }) => {
      if (currentlyEditing && ids.includes(currentlyEditing.id)) clearFavorite()
    })
    return () => {
      unsubscribeSingle?.()
      unsubscribeBatch?.()
    }
  }, [bus, currentlyEditing])

  useEffect(
    () =>
      bus?.take(EDIT_FAVORITE, ({ id, name, content }) => {
        if (!currentlyEditing || currentlyEditing.id !== id) return
        setCurrentlyEditing({ ...currentlyEditing, name, content })
        if (!unsaved) editorRef.current?.setValue(content)
      }),
    [bus, currentlyEditing, unsaved]
  )

  useEffect(
    () =>
      bus &&
      bus.take(EDIT_CONTENT, ({ message, id, name, directory }) => {
        setUnsaved(false)
        setCurrentlyEditing({
          content: message,
          id,
          name,
          directory
        })
        editorRef.current?.setValue(message)
      }),
    [bus]
  )

  useEffect(() => {
    bus.take(FOCUS, () => {
      editorRef.current?.focus()
    })
  }, [bus])

  useEffect(
    () =>
      bus &&
      bus.take(SET_CONTENT, ({ message }) => {
        setUnsaved(false)
        setCurrentlyEditing(null)
        editorRef.current?.setValue(message)
      }),
    [bus]
  )

  function discardEditor() {
    editorRef.current?.setValue('')
    setCurrentlyEditing(null)
    setFullscreen(false)
    resetToAuto()
  }

  const buttons = [
    {
      onClick: togglePreset,
      title: isFixed ? 'Fit editor to query' : 'Extend editor',
      icon: isFixed ? <EditorShrinkIcon /> : <EditorExtendIcon />,
      testId: 'extended',
      disabled: isFullscreen
    },

    {
      onClick: toggleFullscreen,
      title: `${
        isFullscreen ? 'Close fullscreen ' : 'Fullscreen'
      } (${printShortcut(FULLSCREEN_SHORTCUT)})`,
      icon: isFullscreen ? <ContractIcon /> : <ExpandIcon />,
      testId: 'fullscreen'
    },
    {
      onClick: discardEditor,
      title: 'Clear',
      icon: <CloseIcon />,
      testId: 'discard'
    }
  ]

  function createRunCommandFunction(source: string) {
    return () => {
      editorRef.current?.cancelDiagnostics?.()
      executeCommand(editorRef.current?.getValue() || '', source)
      editorRef.current?.setValue('')
      setCurrentlyEditing(null)
      setFullscreen(false)
      resetToAuto()
    }
  }

  const showUnsaved = !!(unsaved && currentlyEditing)

  return (
    <MainEditorWrapper isFullscreen={isFullscreen} data-testid="activeEditor">
      {currentlyEditing && (
        <ScriptTitle data-testid="currentlyEditing" unsaved={showUnsaved}>
          <CurrentEditIconContainer>
            <FavoriteIcon width={12} />
          </CurrentEditIconContainer>
          {' Favorite: '}
          {getScriptDisplayName(currentlyEditing)}
          {showUnsaved ? '*' : ''}
        </ScriptTitle>
      )}
      <FlexContainer>
        <Header>
          <EditorContainer>
            <CypherEditor
              enableMultiStatementMode={enableMultiStatementMode}
              fontLigatures={codeFontLigatures}
              history={history}
              historyProvider={historyProvider}
              id={'main-editor'}
              heightMode={isFullscreen ? 'fullscreen' : heightMode}
              fixedHeight={fixedHeight}
              onChange={() => {
                setUnsaved(true)
              }}
              onDisplayHelpKeys={() =>
                executeCommand(':help keys', commandSources.editor)
              }
              onExecute={createRunCommandFunction(commandSources.editor)}
              ref={editorRef}
              additionalCommands={{
                [KeyCode.Escape]: {
                  handler: toggleFullscreen,
                  context: '!suggestWidgetVisible && !findWidgetVisible'
                }
              }}
              useDb={useDb}
              diagnosticsSchema={diagnosticsSchema}
              diagnosticsConnection={diagnosticsConnection}
              sendCypherQuery={sendDiagnostics}
            />
          </EditorContainer>
          {currentlyEditing && (
            <StyledEditorButton
              data-testid="editor-Favorite"
              onClick={() => {
                setUnsaved(false)
                const editorValue = editorRef.current?.getValue() || ''
                updateFavorite(currentlyEditing.id, editorValue)
                setCurrentlyEditing({
                  ...currentlyEditing,
                  content: editorValue
                })
              }}
              key={'editor-Favorite'}
            >
              <FavoriteIcon width={16} title={'Update favorite'} />
            </StyledEditorButton>
          )}
          <StyledEditorButton
            data-testid="editor-Run"
            onClick={createRunCommandFunction(commandSources.playButton)}
            key="editor-Run"
            color={base.primary}
          >
            <RunIcon
              width={16}
              title={isMac ? 'Run (⌘↩)' : 'Run (ctrl+enter)'}
            />
          </StyledEditorButton>
        </Header>
        <StyledMainEditorButtonsContainer>
          {buttons.map(({ onClick, icon, title, testId, disabled }) =>
            disabled ? null : (
              <FrameButton
                key={`frame-${title}`}
                title={title}
                onClick={onClick}
                dataTestId={`editor-${testId}`}
              >
                {icon}
              </FrameButton>
            )
          )}
        </StyledMainEditorButtonsContainer>
      </FlexContainer>
      {!isFullscreen && (
        <EditorResizer
          getCurrentHeight={getEditorHeight}
          onResize={setManualHeight}
          onReset={resetToAuto}
        />
      )}
    </MainEditorWrapper>
  )
}

const mapStateToProps = (state: GlobalState) => {
  return {
    codeFontLigatures: codeFontLigatures(state),
    enableMultiStatementMode: shouldEnableMultiStatementMode(state),
    history: getHistory(state),
    useDb: getUseDb(state),
    diagnosticsSchema: state.meta,
    diagnosticsConnection: state.connections,
    params: getParams(state)
  }
}

const mapDispatchToProps = (dispatch: Dispatch<Action>) => {
  return {
    updateFavorite: (id: string, cmd: string) => {
      dispatch(updateFavoriteContent(id, cmd))
    },
    executeCommand: (cmd: string, source: string) => {
      dispatch(executeCommand(cmd, { source }))
    }
  }
}

export default withBus(connect(mapStateToProps, mapDispatchToProps)(MainEditor))
