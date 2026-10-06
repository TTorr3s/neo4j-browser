import { fireEvent, render } from '@testing-library/react'

import { FrameEditor } from './FrameEditor'
import { Frame } from 'shared/modules/frames/framesDuck'

test('rerun reads live editor text before the 300ms parent debounce', () => {
  const run = jest.fn()
  const frame = {
    id: 'frame',
    cmd: 'RETURN 1',
    requestId: 'old',
    useDb: 'neo4j'
  } as Frame
  const view = render(
    <FrameEditor
      frame={frame}
      reRun={run}
      editorHandleRef={{
        current: { getValue: () => 'RETURN 2', setValue: jest.fn() }
      }}
      codeFontLigatures={false}
      enableMultiStatementMode={false}
      newFavorite={jest.fn()}
      cancelQuery={jest.fn()}
      onTitlebarCmdClick={jest.fn()}
      fullscreenToggle={jest.fn()}
      exportItems={[]}
      copyItems={[]}
      bus={{} as any}
      params={{}}
    />
  )
  fireEvent.click(view.getByTestId('rerunFrameButton'))
  expect(run).toHaveBeenCalledWith(frame, 'RETURN 2')
})
