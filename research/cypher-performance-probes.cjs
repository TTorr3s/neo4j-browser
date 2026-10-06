/*
 * Diagnostic probes for the current query lifecycle, without a Neo4j server.
 * Run from any directory: node /absolute/path/research/cypher-performance-probes.cjs
 * These assert existing defects, not desired regression-test behavior.
 * Application modules are transpiled in memory; transport boundaries are mocked.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const { performance } = require('node:perf_hooks')

const root = path.resolve(__dirname, '..')
const repoRequire = createRequire(path.join(root, 'package.json'))
const swc = repoRequire('@swc/core')
const neo4j = repoRequire('neo4j-driver')
const findings = []

function load(relativePath, mocks = {}) {
  const filename = path.join(root, relativePath)
  // The worker URL is never used by these probes. Replace import.meta only in
  // the in-memory CommonJS compilation, which cannot parse import.meta.url.
  const source = fs.readFileSync(filename, 'utf8').replaceAll(
    'import.meta.url',
    JSON.stringify('file://' + filename)
  )
  const { code } = swc.transformSync(source, {
    filename,
    swcrc: false,
    configFile: false,
    jsc: { parser: { syntax: 'typescript', tsx: false }, target: 'es2022' },
    module: { type: 'commonjs' }
  })
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    process,
    console,
    jest: {},
    require: id => Object.hasOwn(mocks, id) ? mocks[id] : repoRequire(id)
  }, { filename })
  return module.exports
}

const WorkPool = load('src/shared/services/WorkPool.ts').default
const identityMappings = {
  applyGraphTypes: value => value,
  recursivelyTypeGraphItems: value => value
}
const messages = load('src/shared/services/bolt/boltWorkerMessages.ts', {
  './boltConnection': { ROUTED_WRITE_CONNECTION: 'WRITE' },
  './boltMappings': identityMappings
})
const { setupBoltWorker } = load('src/shared/services/bolt/setup-bolt-worker.ts', {
  './boltMappings': identityMappings,
  './boltWorkerMessages': messages,
  'services/WorkPool': { default: WorkPool, __esModule: true }
})

function poolFixture() {
  const worker = { posts: [], postMessage(data) { this.posts.push(data) } }
  return { worker, pool: new WorkPool(() => worker, 1) }
}

function boltFor(pool, globalCancelTransaction) {
  return load('src/shared/services/bolt/bolt.ts', {
    '../WorkPool': { default: function () { return pool }, __esModule: true },
    './boltConnection': {
      DIRECT_CONNECTION: 'DIRECT',
      ROUTED_WRITE_CONNECTION: 'WRITE',
      ROUTED_READ_CONNECTION: 'READ'
    },
    './boltMappings': identityMappings,
    './boltWorkerMessages': messages,
    './setup-bolt-worker': { setupBoltWorker },
    './transactions': { cancelTransaction: globalCancelTransaction },
    'services/bolt/boltHelpers': { NATIVE: 'NATIVE' },
    'shared/modules/connections/connectionsDuck': {},
    './txMetadata': {},
    './globalDrivers': {},
    'services/exceptions': {},
    './boltConnectionErrors': {}
  }).default
}

async function probeQueueCancellation() {
  const { pool, worker } = poolFixture()
  let cancellationCallback = 0
  let fallbackCalls = 0
  const bolt = boltFor(pool, () => { fallbackCalls++ })
  bolt.routedWriteTransaction('RETURN 1', {}, { requestId: 'running' })
  bolt.routedWriteTransaction('RETURN 2', {}, { requestId: 'queued' })
  bolt.cancelTransaction('queued', () => { cancellationCallback++ })
  assert.equal(pool.getQueueSize(), 1)
  assert.equal(cancellationCallback, 0)
  assert.equal(fallbackCalls, 1)
  pool.finishWork('running')
  assert.equal(worker.posts.at(-1).requestId, 'queued')
  findings.push({ probe: 'queued_cancel', queueAfterCancel: 1,
    callbackCalls: cancellationCallback, canceledJobWasStarted: true })
}

async function probeCancellationProtocol() {
  const { pool, worker } = poolFixture()
  let firstSettled = false
  const first = setupBoltWorker(pool, 'first', { requestId: 'first' })
  first.then(() => { firstSettled = true }, () => { firstSettled = true })
  const second = setupBoltWorker(pool, 'second', { requestId: 'second' })
  worker.onmessage({ data: { type: messages.POST_CANCEL_TRANSACTION_MESSAGE } })
  await Promise.resolve()
  assert.equal(firstSettled, false)
  assert.equal(worker.posts.at(-1).requestId, 'second')
  // Simulate an old completion after cancellation acknowledgment and reuse.
  worker.onmessage({ data: {
    type: messages.CYPHER_RESPONSE_MESSAGE,
    result: { records: [{ keys: ['origin'], _fields: ['first'],
      _fieldLookup: { origin: 0 } }], summary: {} }
  } })
  const secondResult = await second
  assert.equal(secondResult.records[0].get('origin'), 'first')
  assert.equal(firstSettled, false)
  findings.push({ probe: 'cancel_protocol', firstPromiseSettled: firstSettled,
    secondReceivedFirstResult: true, scenario: 'synthetic message ordering' })
}

async function probeFinishedWorkRetention() {
  const { pool } = poolFixture()
  const payload = { parameters: { marker: 'retained-payload' } }
  const work = pool.doWork({ id: 'finished', payload })
  let finishCalls = 0
  work.onFinish = () => { finishCalls++ }
  pool.finishWork('finished')
  assert.equal(pool.getWorkById('finished'), work)
  assert.equal(pool.getWorkerById('finished').work.payload, payload)
  // A duplicate terminal event still finds and finishes the same idle work.
  pool.finishWork('finished')
  assert.equal(finishCalls, 2)
  findings.push({ probe: 'finished_work', retainedAfterFinish: true,
    finishCallbackCallsAfterDuplicate: finishCalls })
}

async function probeRoutingDriverOwnership() {
  const drivers = []
  const globals = load('src/shared/services/bolt/globalDrivers.ts', {
    './driverFactory': { createDriverOrFailFn: () => {
      const driver = { closed: false, verifyConnectivity: async () => {},
        close() { this.closed = true } }
      drivers.push(driver)
      return driver
    } },
    'services/bolt/boltHelpers': { NATIVE: 'NATIVE' },
    'services/boltscheme.utils': {
      isNonRoutingScheme: () => false,
      isNonSupportedRoutingSchemeError: () => false,
      toNonRoutingScheme: host => host.replace('neo4j://', 'bolt://')
    },
    'shared/utils/typeguards': { isError: () => true, isBrowserError: () => true }
  })
  const owner = await globals.buildGlobalDriversObject({
    host: 'neo4j://unused', username: 'unused', password: 'unused'
  })
  owner.getRoutedDriver()
  owner.getDirectDriver()
  owner.close()
  assert.equal(drivers.length, 3)
  assert.equal(drivers.filter(driver => !driver.closed).length, 1)
  findings.push({ probe: 'routing_driver_ownership', driversCreated: 3,
    unclosedDriversAfterOwnerClose: 1 })
}

async function probeActualSessionCloseContract() {
  // Constructing a driver and opening an unused session performs no query.
  const driver = neo4j.driver('bolt://127.0.0.1:1', neo4j.auth.basic('unused', 'unused'))
  const session = driver.session({ database: 'unused' })
  let resolveExecution
  session.executeWrite = () => new Promise(resolve => { resolveExecution = resolve })
  const transactions = load('src/shared/services/bolt/transactions.ts', {
    '../exceptions': { BoltConnectionError: () => new Error('unused') },
    './boltHelpers': { buildTxFunctionByMode: s => s.executeWrite.bind(s) },
    './globalDrivers': { getGlobalDrivers: () => ({
      getRoutedDriver: () => ({ session: () => session })
    }) },
    './txMetadata': { defaultTxMetadata: { txMetadata: {} } }
  })
  let callbackCalls = 0
  try {
    const [, execution] = transactions.routedWriteTransaction('RETURN 1', {}, {
      cancelable: true, requestId: 'real-session'
    })
    transactions.cancelTransaction('real-session', () => { callbackCalls++ })
    await session.close()
    assert.equal(session._open, false)
    assert.equal(callbackCalls, 0)
    resolveExecution({ records: [], summary: {} })
    await execution
    findings.push({ probe: 'session_close_contract',
      driverVersion: repoRequire('neo4j-driver/package.json').version,
      sessionClosed: true, callbackCalls })
  } finally {
    await session.close()
    await driver.close()
  }
}

async function probeRequestRetentionAndRace() {
  const requests = load('src/shared/modules/requests/requestsDuck.ts', {
    'services/bolt/bolt': {},
    'shared/modules/app/appDuck': { APP_START: 'app/APP_START' }
  })
  const result = { records: [{ value: 'held-result' }], summary: {} }
  let state = requests.default(undefined, requests.send('first'))
  state = requests.default(state, requests.update('first', result, 'success'))
  state = requests.default(state, { type: 'frames/REMOVE', id: 'frame-first' })
  state = requests.default(state, { type: 'frames/CLEAR_ALL' })
  assert.equal(state.first.result, result)
  state = requests.default(state, requests.send('second'))
  state = requests.default(state, requests.cancel('second'))
  state = requests.default(state, requests.update('second', result, 'success'))
  assert.equal(state.second.status, 'success')
  findings.push({ probe: 'requests_lifecycle', retainedAfterFramesClear: true,
    lateSuccessAfterCancelStatus: state.second.status })
}

function benchmarkTransport() {
  const utils = load('src/shared/services/utils.ts', {
    'shared/modules/app/appDuck': { CLOUD: 'CLOUD', DESKTOP: 'DESKTOP', WEB: 'WEB' }
  })
  const formatting = load('src/shared/services/bolt/cypherTypesFormatting.ts')
  const mappings = load('src/shared/services/bolt/boltMappings.ts', {
    'neo4j-arc/common': { upperFirst: value => value },
    '../utils': utils,
    './updateStatisticsFields': load('src/shared/services/bolt/updateStatisticsFields.ts'),
    'services/bolt/cypherTypesFormatting': formatting
  })
  const { addTypesAsField } = load('src/shared/services/bolt/setup-bolt-worker.ts', {
    './boltMappings': mappings,
    './boltWorkerMessages': messages,
    'services/WorkPool': { default: WorkPool, __esModule: true }
  })
  const cases = []
  const median = values => [...values].sort((a, b) => a - b)[1]
  for (const kind of ['mixed_scalar', 'mixed_graph']) {
    for (const rowCount of [10_000, 50_000]) {
      const records = Array.from({ length: rowCount }, (_, index) => {
        const value = kind === 'mixed_scalar'
          ? { index: neo4j.int(index), label: `row-${index}`, tags: ['a', 'b'] }
          : new neo4j.types.Node(neo4j.int(index), ['Probe'], {
              amount: neo4j.int('9007199254740993'),
              location: new neo4j.types.Point(4326, 10.5, 20.5),
              date: new neo4j.types.Date(2026, 10, 6)
            }, `node-${index}`)
        return new neo4j.types.Record(['value'], [value])
      })
      const source = { records, summary: { notifications: [],
        resultAvailableAfter: neo4j.int(0), resultConsumedAfter: neo4j.int(0) } }
      const timings = []
      // Warm the conversion path on a small sample, outside measured runs.
      addTypesAsField(structuredClone(mappings.recursivelyTypeGraphItems({
        ...source, records: records.slice(0, 100)
      })))
      for (let iteration = 0; iteration < 3; iteration++) {
        global.gc?.()
        const start = performance.now()
        const encoded = mappings.recursivelyTypeGraphItems(source)
        const encodedAt = performance.now()
        const cloned = structuredClone(encoded)
        const clonedAt = performance.now()
        const decoded = addTypesAsField(cloned)
        const decodedAt = performance.now()
        assert.equal(decoded.records.length, rowCount)
        const last = decoded.records.at(-1).get('value')
        if (kind === 'mixed_graph') {
          assert.ok(last instanceof neo4j.types.Node)
          assert.ok(last.properties.location instanceof neo4j.types.Point)
          assert.ok(last.properties.date instanceof neo4j.types.Date)
          assert.equal(last.properties.amount.toString(), '9007199254740993')
        } else {
          assert.equal(last.index.toString(), String(rowCount - 1))
        }
        timings.push({ encode: encodedAt - start, clone: clonedAt - encodedAt,
          decode: decodedAt - clonedAt, total: decodedAt - start })
      }
      cases.push({ kind, rowCount, medianMs: Object.fromEntries(
        ['encode', 'clone', 'decode', 'total'].map(stage => [stage,
          Number(median(timings.map(run => run[stage])).toFixed(1))])
      ) })
    }
  }
  return { runtime: process.version, iterations: 3,
    scope: 'Node synthetic transport baseline; not browser, network or server latency', cases }
}

async function main() {
  await probeQueueCancellation()
  await probeCancellationProtocol()
  await probeFinishedWorkRetention()
  await probeRoutingDriverOwnership()
  await probeActualSessionCloseContract()
  await probeRequestRetentionAndRace()
  const benchmark = process.argv.includes('--benchmark') ? benchmarkTransport() : undefined
  console.log(JSON.stringify({ reproduced: findings.length, findings, benchmark }, null, 2))
}

main().catch(error => { console.error(error); process.exitCode = 1 })
