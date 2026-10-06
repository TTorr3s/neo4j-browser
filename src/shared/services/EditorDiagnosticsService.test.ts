import { requestEditorDiagnostics } from './EditorDiagnosticsService'
import bolt from './bolt/bolt'

jest.mock('./bolt/bolt', () => ({
  __esModule: true,
  default: { cancelTransaction: jest.fn(), getConnectionGeneration: () => 1 }
}))

test('diagnostics uses supplied database, parameters and original error', async () => {
  const original = new Error('permission denied')
  const bus = {
    self: jest.fn((_, __, callback) =>
      callback({ success: false, error: original })
    )
  }
  await expect(
    requestEditorDiagnostics(bus as any, 'EXPLAIN RETURN $x', { x: 1 }, 'other')
  ).rejects.toBe(original)
  expect(bus.self.mock.calls[0][1]).toMatchObject({
    useDb: 'other',
    background: true,
    params: { x: 1 }
  })
})

test('abort and timeout cancel Bolt work and ignore late responses', async () => {
  jest.useFakeTimers()
  let callback!: (result: unknown) => void
  const bus = {
    self: jest.fn((_, __, response) => {
      callback = response
    })
  }
  const controller = new AbortController()
  const promise = requestEditorDiagnostics(
    bus as any,
    'EXPLAIN RETURN 1',
    {},
    'neo4j',
    controller.signal
  )
  const rejected = expect(promise).rejects.toThrow('canceled')
  controller.abort()
  callback({ success: true, result: {} })
  await rejected
  const timed = requestEditorDiagnostics(
    bus as any,
    'EXPLAIN RETURN 2',
    {},
    'neo4j'
  )
  const expired = expect(timed).rejects.toThrow('canceled')
  jest.advanceTimersByTime(30000)
  await expired
  expect(bolt.cancelTransaction).toHaveBeenCalledTimes(2)
  jest.useRealTimers()
})

test('identical in-flight hints share work; canceling one consumer leaves the other intact', async () => {
  let response!: (value: unknown) => void
  const bus = {
    self: jest.fn((_, __, callback) => {
      response = callback
    })
  }
  const controller = new AbortController()
  const first = requestEditorDiagnostics(
    bus as any,
    'EXPLAIN shared',
    {},
    'db',
    controller.signal
  )
  const second = requestEditorDiagnostics(
    bus as any,
    'EXPLAIN shared',
    {},
    'db'
  )
  const aborted = expect(first).rejects.toThrow('canceled')
  controller.abort()
  await aborted
  expect(bus.self).toHaveBeenCalledTimes(1)
  response({ success: true, result: { records: [], summary: {} } })
  await expect(second).resolves.toMatchObject({ records: [] })
  // No persisted cache: the next identical request is sent again.
  const third = requestEditorDiagnostics(bus as any, 'EXPLAIN shared', {}, 'db')
  expect(bus.self).toHaveBeenCalledTimes(2)
  response({ success: true, result: { records: [], summary: {} } })
  await third
})
