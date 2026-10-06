import { ensureConnection } from './boltConnection'
import {
  CANCEL_TRANSACTION_MESSAGE,
  CYPHER_ERROR_MESSAGE,
  CYPHER_RESPONSE_MESSAGE,
  POST_CANCEL_TRANSACTION_MESSAGE,
  RUN_CYPHER_MESSAGE
} from './boltWorkerMessages'
import { handleBoltWorkerMessage } from './handleBoltWorkerMessage'
import { cancelTransaction, routedWriteTransaction } from './transactions'

jest.mock('./boltConnection', () => ({
  DIRECT_CONNECTION: 'direct',
  ROUTED_READ_CONNECTION: 'read',
  ROUTED_WRITE_CONNECTION: 'write',
  ensureConnection: jest.fn(),
  closeGlobalConnection: jest.fn()
}))
jest.mock('./transactions', () => ({
  cancelTransaction: jest.fn(),
  routedWriteTransaction: jest.fn(),
  routedReadTransaction: jest.fn(),
  directTransaction: jest.fn()
}))
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const run = {
  type: RUN_CYPHER_MESSAGE,
  requestId: 'A',
  generation: 1,
  connectionType: 'write',
  input: 'RETURN 1',
  parameters: {},
  connectionProperties: { opts: {} }
}

beforeEach(() => jest.clearAllMocks())

test('Stop during connection never creates a transaction; one identified terminal', async () => {
  let connected!: () => void
  ;(ensureConnection as jest.Mock).mockReturnValue(
    new Promise<void>(resolve => {
      connected = resolve
    })
  )
  ;(cancelTransaction as jest.Mock).mockResolvedValue(undefined)
  const post = jest.fn()
  const handle = handleBoltWorkerMessage(post)
  handle({ data: run } as any)
  handle({
    data: { type: CANCEL_TRANSACTION_MESSAGE, id: 'A', generation: 1 }
  } as any)
  connected()
  await flush()
  expect(routedWriteTransaction).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][0]).toEqual({
    type: POST_CANCEL_TRANSACTION_MESSAGE,
    requestId: 'A',
    generation: 1
  })
})

test('Stop waits for execution and close; failed close is an error rather than confirmed cancellation', async () => {
  ;(ensureConnection as jest.Mock).mockResolvedValue(undefined)
  let complete!: (value: unknown) => void
  let failClose!: (reason: Error) => void
  ;(routedWriteTransaction as jest.Mock).mockReturnValue([
    'A',
    new Promise(resolve => {
      complete = resolve
    })
  ])
  ;(cancelTransaction as jest.Mock).mockReturnValue(
    new Promise<void>((_, reject) => {
      failClose = reject
    })
  )
  const post = jest.fn()
  const handle = handleBoltWorkerMessage(post)
  handle({ data: run } as any)
  await flush()
  handle({
    data: { type: CANCEL_TRANSACTION_MESSAGE, id: 'A', generation: 1 }
  } as any)
  complete({ records: [], summary: {} })
  await flush()
  expect(post).not.toHaveBeenCalled()
  failClose(new Error('close failed'))
  await flush()
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][0].type).toBe(CYPHER_ERROR_MESSAGE)
  expect(post.mock.calls[0][0].error.message).toBe('close failed')
})

test('completion processed before Stop wins; late Stop has no new terminal', async () => {
  ;(ensureConnection as jest.Mock).mockResolvedValue(undefined)
  ;(routedWriteTransaction as jest.Mock).mockReturnValue([
    'A',
    Promise.resolve({ records: [], summary: {} })
  ])
  const post = jest.fn()
  const handle = handleBoltWorkerMessage(post)
  handle({ data: run } as any)
  await flush()
  handle({
    data: { type: CANCEL_TRANSACTION_MESSAGE, id: 'A', generation: 1 }
  } as any)
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][0].type).toBe(CYPHER_RESPONSE_MESSAGE)
  expect(cancelTransaction).not.toHaveBeenCalled()
})
