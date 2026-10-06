import { Result, types } from 'neo4j-driver'

import { consumeResult } from './resultBatches'

test('consumes inside callback, waits for acknowledgment and preserves final summary', async () => {
  const rows = Array.from(
    { length: 600 },
    (_, i) => new types.Record(['i'], [i])
  )
  const summary = { notifications: [{ title: 'test' }] }
  let consumed = 0
  const result = {
    [Symbol.asyncIterator]: () => ({
      next: async () =>
        consumed < rows.length
          ? { done: false, value: rows[consumed++] }
          : { done: true, value: summary }
    })
  } as unknown as Result
  let release!: () => void
  const batches: any[] = []
  const consuming = consumeResult(result, 2, batch => {
    batches.push(batch)
    if (!batch.records.length)
      return new Promise<void>(resolve => {
        release = resolve
      })
    return Promise.resolve()
  })
  await Promise.resolve()
  expect(consumed).toBe(0)
  release()
  const completed = await consuming
  expect(completed.summary).toBe(summary)
  expect(completed.records).toEqual([])
  expect(batches.flatMap(batch => batch.records)).toEqual(rows)
  expect(batches.every(batch => batch.records.length <= 256)).toBe(true)
  expect(batches.map(batch => batch.sequence)).toEqual(batches.map((_, i) => i))
})

test.each(['record', 'ack'])(
  'cancellation interrupts a pending %s without requiring driver completion',
  async pending => {
    const controller = new AbortController()
    const result = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise(() => undefined)
      })
    } as unknown as Result
    const consuming = consumeResult(
      result,
      1,
      () =>
        pending === 'ack' ? new Promise(() => undefined) : Promise.resolve(),
      controller.signal
    )
    const rejected = expect(consuming).rejects.toThrow('Query canceled')
    await Promise.resolve()
    controller.abort()
    await rejected
  }
)
