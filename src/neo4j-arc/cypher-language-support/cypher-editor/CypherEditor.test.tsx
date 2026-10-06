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
import { render } from '@testing-library/react'
import * as monaco from 'monaco-editor/editor/editor.api'
import React from 'react'

import { CypherEditor } from './CypherEditor'

const noOp = () => undefined

describe('CypherEditor', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders without crashing', () => {
    const { container } = render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={true}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="test-id"
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
      />
    )

    expect(container.querySelector('#monaco-test-id')).toBeInTheDocument()
  })

  it('creates monaco editor on mount', () => {
    render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={true}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="test-id"
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
      />
    )

    expect(monaco.editor.create).toHaveBeenCalled()
  })

  it('passes fontLigatures option to monaco editor', () => {
    render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={false}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="test-id"
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
      />
    )

    expect(monaco.editor.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        fontLigatures: false
      })
    )
  })

  it('sets initial value in monaco editor', () => {
    const initialValue = 'MATCH (n) RETURN n'

    render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={true}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="test-id"
        value={initialValue}
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
      />
    )

    expect(monaco.editor.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        value: initialValue
      })
    )
  })

  it('renders with correct container id', () => {
    const { container } = render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={true}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="custom-id"
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
      />
    )

    expect(container.querySelector('#monaco-custom-id')).toBeInTheDocument()
  })
})

describe('CypherEditor auto height', () => {
  // jsdom's viewport is 768px tall, so the auto ceiling is the 400px floor
  const AUTO_CEILING = 400

  type MockEditor = {
    layout: jest.Mock
    getContentHeight: jest.Mock
    onDidContentSizeChange: jest.Mock
  }

  function renderEditor(props: Record<string, unknown> = {}) {
    render(
      <CypherEditor
        enableMultiStatementMode={true}
        fontLigatures={true}
        useDb={null}
        history={[]}
        onChange={noOp}
        onExecute={noOp}
        id="height-test"
        sendCypherQuery={
          (() => Promise.resolve({ summary: { notifications: [] } })) as any
        }
        {...props}
      />
    )

    const editor = (monaco.editor.create as jest.Mock).mock.results[0]
      .value as MockEditor
    // The handler the editor registered for Monaco's content-size events
    const onContentSizeChange = editor.onDidContentSizeChange.mock
      .calls[0][0] as () => void

    return { editor, onContentSizeChange }
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('grows to fit the content as the query gets longer', () => {
    const { editor, onContentSizeChange } = renderEditor()

    editor.getContentHeight.mockReturnValue(230)
    editor.layout.mockClear()
    onContentSizeChange()

    expect(editor.layout).toHaveBeenCalledWith(
      expect.objectContaining({ height: 230 })
    )
  })

  it('stops growing at the ceiling', () => {
    const { editor, onContentSizeChange } = renderEditor()

    editor.getContentHeight.mockReturnValue(5000)
    editor.layout.mockClear()
    onContentSizeChange()

    expect(editor.layout).toHaveBeenCalledWith(
      expect.objectContaining({ height: AUTO_CEILING })
    )
  })

  it('does not lay out again when the height is unchanged', () => {
    const { editor, onContentSizeChange } = renderEditor()

    editor.getContentHeight.mockReturnValue(230)
    onContentSizeChange()
    editor.layout.mockClear()

    // Monaco re-fires after a layout; without the guard this loops forever
    onContentSizeChange()
    onContentSizeChange()

    expect(editor.layout).not.toHaveBeenCalled()
  })

  it('ignores content growth once a height is pinned', () => {
    const { editor, onContentSizeChange } = renderEditor({
      heightMode: 'fixed',
      fixedHeight: 250
    })

    editor.getContentHeight.mockReturnValue(5000)
    editor.layout.mockClear()
    onContentSizeChange()

    expect(editor.layout).not.toHaveBeenCalled()
  })
})

it('Monaco shortcuts execute the current callback and current text after rerender', () => {
  const first = jest.fn()
  const second = jest.fn()
  const props = {
    id: 'live-callback',
    enableMultiStatementMode: true,
    fontLigatures: true,
    history: []
  }
  const view = render(<CypherEditor {...props} onExecute={first} />)
  const editor = (monaco.editor.create as jest.Mock).mock.results.at(-1).value
  editor.getValue.mockReturnValue('RETURN 2')
  const execute = editor.addAction.mock.calls.find(
    ([action]: any[]) => action.id === 'live-callback-ctrl-enter'
  )[0].run
  const created = (monaco.editor.create as jest.Mock).mock.calls.length
  view.rerender(<CypherEditor {...props} onExecute={second} />)
  execute()
  expect(second).toHaveBeenCalledWith('RETURN 2')
  expect(first).not.toHaveBeenCalled()
  expect(monaco.editor.create).toHaveBeenCalledTimes(created)
})

it('drops diagnostic notifications immediately after text changes', async () => {
  jest.useFakeTimers()
  let finish!: (value: unknown) => void
  let version = 1
  const sender = jest.fn(
    (_query: string, _signal?: AbortSignal) =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  render(
    <CypherEditor
      id="diagnostic-revision"
      enableMultiStatementMode={true}
      fontLigatures={false}
      history={[]}
      sendCypherQuery={sender as any}
    />
  )
  const editor = (monaco.editor.create as jest.Mock).mock.results.at(-1).value
  const model = {
    getVersionId: () => version,
    getLinesContent: () => ['RETURN 1'],
    getLineCount: () => 1
  }
  editor.getModel.mockReturnValue(model)
  const changed = editor.onDidChangeModelContent.mock.calls[0][0]
  changed()
  jest.advanceTimersByTime(300)
  expect(sender).toHaveBeenCalledTimes(1)
  version++
  changed()
  const markerCalls = (monaco.editor.setModelMarkers as jest.Mock).mock.calls
    .length
  finish({
    summary: {
      notifications: [
        {
          title: 'obsolete',
          description: 'old context',
          position: { line: 1, column: 1 }
        }
      ]
    }
  })
  await Promise.resolve()
  await Promise.resolve()
  expect(monaco.editor.setModelMarkers).toHaveBeenCalledTimes(markerCalls)
  expect(sender.mock.calls[0][1].aborted).toBe(true)
  jest.useRealTimers()
})
