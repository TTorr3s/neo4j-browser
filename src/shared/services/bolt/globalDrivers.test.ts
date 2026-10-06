import { createDriverOrFailFn } from './driverFactory'
import { buildGlobalDriversObject } from './globalDrivers'

jest.mock('./driverFactory', () => ({ createDriverOrFailFn: jest.fn() }))

test('verified routing driver is owned, reused, and closed once', async () => {
  const drivers: any[] = []
  ;(createDriverOrFailFn as jest.Mock).mockImplementation(() => {
    const driver = {
      verifyConnectivity: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined)
    }
    drivers.push(driver)
    return driver
  })
  const owner = await buildGlobalDriversObject({
    host: 'neo4j://localhost',
    username: 'test',
    password: 'test'
  } as any)
  expect(owner.getRoutedDriver()).toBe(drivers[0])
  owner.getDirectDriver()
  expect(drivers).toHaveLength(2)
  await owner.close()
  await owner.close()
  expect(drivers.every(driver => driver.close.mock.calls.length === 1)).toBe(
    true
  )
  expect(owner.getRoutedDriver()).toBeNull()
})

test('unsupported routing closes verification driver and preserves direct fallback ownership', async () => {
  const error = Object.assign(
    new Error('Could not perform discovery: routing'),
    { code: 'ServiceUnavailable' }
  )
  const routed = {
    verifyConnectivity: jest.fn().mockRejectedValue(error),
    close: jest.fn().mockResolvedValue(undefined)
  }
  const direct = { close: jest.fn().mockResolvedValue(undefined) }
  ;(createDriverOrFailFn as jest.Mock)
    .mockReset()
    .mockReturnValueOnce(routed)
    .mockReturnValueOnce(direct)
  const owner = await buildGlobalDriversObject({
    host: 'neo4j://localhost',
    username: 'test',
    password: 'test'
  } as any)
  expect(routed.close).toHaveBeenCalledTimes(1)
  expect(owner.getRoutedDriver()).toBe(direct)
  expect(owner.getDirectDriver()).toBe(direct)
  await owner.close()
  expect(direct.close).toHaveBeenCalledTimes(1)
})
