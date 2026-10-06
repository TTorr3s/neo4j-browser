import {
  closeGlobalConnection,
  ensureConnection,
  openConnection
} from './boltConnection'
import { createDriverOrFailFn } from './driverFactory'
import { getGlobalDrivers } from './globalDrivers'

jest.mock('./driverFactory', () => ({ createDriverOrFailFn: jest.fn() }))
const props = {
  host: 'neo4j://localhost',
  username: 'test',
  password: 'test'
} as any
const driver = () => ({
  verifyConnectivity: jest.fn().mockResolvedValue(undefined),
  close: jest.fn().mockResolvedValue(undefined),
  session: jest.fn()
})
afterEach(async () => {
  await closeGlobalConnection()
  jest.clearAllMocks()
})

test('concurrent opens share an operation; ensure uses ownership without creating sessions/direct driver', async () => {
  const owned = driver()
  ;(createDriverOrFailFn as jest.Mock).mockReturnValue(owned)
  const first = openConnection(props)
  const second = openConnection(props)
  expect(first).toBe(second)
  await first
  await ensureConnection(props, {}, jest.fn())
  expect(createDriverOrFailFn).toHaveBeenCalledTimes(1)
  expect(owned.session).not.toHaveBeenCalled()
})

test('disconnect while opening closes discarded driver and never publishes old ownership', async () => {
  const old = driver()
  let verified!: () => void
  old.verifyConnectivity.mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        verified = resolve
      })
  )
  ;(createDriverOrFailFn as jest.Mock).mockReturnValue(old)
  const opening = openConnection(props)
  const rejected = expect(opening).rejects.toThrow('replaced')
  await Promise.resolve()
  await closeGlobalConnection()
  verified()
  await rejected
  expect(old.close).toHaveBeenCalledTimes(1)
  expect(getGlobalDrivers()).toBeNull()
})
