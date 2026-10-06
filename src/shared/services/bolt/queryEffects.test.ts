import { shouldRefreshMetadata } from './queryEffects'

test('read-only summaries skip query-triggered polling, writes and unknown outcomes refresh conservatively', () => {
  expect(
    shouldRefreshMetadata({
      queryType: 'r',
      counters: { _stats: { nodesCreated: 0 }, _systemUpdates: 0 }
    } as any)
  ).toBe(false)
  expect(
    shouldRefreshMetadata({
      queryType: 'r',
      counters: { _stats: { nodesCreated: 1 } }
    } as any)
  ).toBe(true)
  expect(shouldRefreshMetadata({ queryType: 'rw' } as any)).toBe(true)
  expect(shouldRefreshMetadata()).toBe(true)
})
