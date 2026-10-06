import neo4j from 'neo4j-driver'

import { setGlobalDrivers, unsetGlobalDrivers } from './globalDrivers'
import { cancelTransaction, routedWriteTransaction } from './transactions'

// A real driver session, with only query execution replaced: verifies close's
// Promise contract without opening sockets or requiring a server.
test('real session close acknowledges once and execution waits for close', async () => {
  const driver = neo4j.driver(
    'bolt://127.0.0.1:1',
    neo4j.auth.basic('unused', 'unused')
  )
  const session = driver.session()
  let finish!: (value: unknown) => void
  session.executeWrite = jest.fn(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  ) as any
  setGlobalDrivers({
    getRoutedDriver: () => ({ session: () => session }) as any,
    getDirectDriver: () => driver,
    close: () => driver.close()
  })
  try {
    const [, promise] = routedWriteTransaction(
      'RETURN 1',
      {},
      { requestId: 'real', cancelable: true }
    ) as [string, Promise<unknown>]
    const callback = jest.fn()
    await cancelTransaction('real', callback)
    expect(callback).toHaveBeenCalledTimes(1)
    finish({ records: [], summary: {} })
    await promise
    expect((session as any)._open).toBe(false)
  } finally {
    unsetGlobalDrivers()
    await session.close()
    await driver.close()
  }
})
