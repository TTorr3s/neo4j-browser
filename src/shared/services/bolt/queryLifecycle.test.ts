import neo4j from 'neo4j-driver'

import WorkPool from '../WorkPool'
import { recursivelyTypeGraphItems } from './boltMappings'
import {
  CYPHER_RESPONSE_MESSAGE,
  POST_CANCEL_TRANSACTION_MESSAGE,
  RESULT_BATCH_MESSAGE
} from './boltWorkerMessages'
import { setupBoltWorker } from './setup-bolt-worker'

function fixture() {
  const worker = {
    postMessage: jest.fn(),
    terminate: jest.fn(),
    onmessage: null,
    onerror: null
  } as unknown as Worker
  const pool = new WorkPool(() => worker, 1)
  const start = (id: string) =>
    setupBoltWorker(pool, id, { requestId: id, generation: 1 })
  const deliver = (id: string, type: string, extra = {}) =>
    worker.onmessage!({
      data: { requestId: id, generation: 1, type, ...extra }
    } as MessageEvent)
  return { pool, worker, start, deliver }
}
const empty = { records: [], summary: {} }

test('queued cancellation settles without posting, finish clears references exactly once', async () => {
  const { pool, start, deliver, worker } = fixture()
  const first = start('first')
  const second = start('second')
  const canceled = expect(second).rejects.toThrow('canceled')
  expect(pool.cancelQueued('second')).toBe(true)
  expect(pool.getQueueSize()).toBe(0)
  await canceled
  const callback = jest.fn()
  pool.getWorkById('first')!.onFinish = callback
  deliver('first', CYPHER_RESPONSE_MESSAGE, { result: empty })
  await first
  pool.finishWork('first')
  expect(callback).toHaveBeenCalledTimes(1)
  expect(pool.getWorkById('first')).toBeNull()
  expect(worker.postMessage).toHaveBeenCalledTimes(1)
})

test('cancel terminal settles A; late A and previous-generation B cannot settle B', async () => {
  const { start, deliver, worker } = fixture()
  const first = start('A')
  const rejected = expect(first).rejects.toThrow('canceled')
  const second = start('B')
  deliver('A', POST_CANCEL_TRANSACTION_MESSAGE)
  await rejected
  let settled = false
  second.then(() => {
    settled = true
  })
  deliver('A', CYPHER_RESPONSE_MESSAGE, { result: empty })
  worker.onmessage!({
    data: {
      requestId: 'B',
      generation: 0,
      type: CYPHER_RESPONSE_MESSAGE,
      result: empty
    }
  } as MessageEvent)
  await Promise.resolve()
  expect(settled).toBe(false)
  deliver('B', CYPHER_RESPONSE_MESSAGE, { result: empty })
  await second
})

test('worker technical failure retires worker without retrying a write', async () => {
  const { start, worker, pool } = fixture()
  const execution = start('write')
  const rejected = expect(execution).rejects.toThrow('crashed')
  worker.onerror!({ message: 'crashed' } as ErrorEvent)
  await rejected
  expect(worker.terminate).toHaveBeenCalledTimes(1)
  expect(pool.getPoolSize()).toBe(0)
  expect(worker.postMessage).toHaveBeenCalledTimes(1)
})

test('retry drops provisional rows, duplicate batches do not duplicate rows, preserves types', async () => {
  const { start, deliver } = fixture()
  const result = start('query')
  const row = (value: string) =>
    new neo4j.types.Record(['value'], [neo4j.int(value)])
  const batch = (attempt: number, sequence: number, records: unknown[]) =>
    deliver('query', RESULT_BATCH_MESSAGE, {
      attempt,
      sequence,
      records: recursivelyTypeGraphItems(records)
    })
  batch(1, 0, [])
  batch(1, 1, [row('1')])
  batch(2, 0, [])
  batch(2, 1, [row('9007199254740993')])
  batch(2, 1, [row('9007199254740993')])
  deliver('query', CYPHER_RESPONSE_MESSAGE, { result: empty })
  const final = await result
  expect(final.records).toHaveLength(1)
  expect(final.records[0].get('value').toString()).toBe('9007199254740993')
})

test('only two diagnostics run; user execution bypasses queued hints', () => {
  const workers: Worker[] = []
  const pool = new WorkPool(() => {
    const worker = { postMessage: jest.fn() } as unknown as Worker
    workers.push(worker)
    return worker
  }, 3)
  for (let i = 0; i < 10; i++)
    pool.doWork({ id: `hint${i}`, payload: { background: true } })
  expect(pool.getPoolSize()).toBe(2)
  pool.doWork({ id: 'user', payload: { background: false } })
  expect(pool.getWorkerById('user')).not.toBeNull()
  expect(pool.getQueueSize()).toBe(8)
})
