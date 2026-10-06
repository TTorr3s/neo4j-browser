import { metadataGroup, scopeMetadataStore } from './metadataRequests'

test('metadata groups coalesce within database and connection, release on both success and error', async () => {
  let finish!: () => void
  const load = jest.fn(
    () =>
      new Promise<void>(resolve => {
        finish = resolve
      })
  )
  const first = metadataGroup('1:db:labels', load)
  expect(metadataGroup('1:db:labels', load)).toBe(first)
  finish()
  await first
  const different = jest.fn().mockResolvedValue(undefined)
  await Promise.all([
    metadataGroup('1:other:labels', different),
    metadataGroup('2:db:labels', different)
  ])
  expect(different).toHaveBeenCalledTimes(2)
  const fail = jest.fn().mockRejectedValue(new Error('failed'))
  await expect(metadataGroup('1:db:labels', fail)).rejects.toThrow('failed')
  await metadataGroup('1:db:labels', different)
  expect(different).toHaveBeenCalledTimes(3)
})

test('old database and connection responses cannot publish, and queries keep captured context', () => {
  let state = { db: 'first', generation: 1 }
  const dispatch = jest.fn()
  const store = { getState: () => state, dispatch }
  const scoped = scopeMetadataStore(store, current => JSON.stringify(current))
  scoped.dispatch({ type: 'current' })
  state = { db: 'second', generation: 1 }
  scoped.dispatch({ type: 'old-db' })
  expect(scoped.getState().db).toBe('first')
  state = { db: 'first', generation: 2 }
  scoped.dispatch({ type: 'old-connection' })
  expect(dispatch).toHaveBeenCalledTimes(1)
})
