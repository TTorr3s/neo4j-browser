/*
 * Real local Neo4j validation; expects the disposable test server on port 17687.
 * Run: node --expose-gc research/cypher-real-server-validation.cjs
 * Application modules are transpiled in memory; ACK/clone are simulated in Node.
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
    performance,
    AbortController,
    setImmediate,
    jest: {},
    require: id => Object.hasOwn(mocks, id) ? mocks[id] : repoRequire(id)
  }, { filename })
  return module.exports
}


const utils = load('src/shared/services/utils.ts', { 'shared/modules/app/appDuck': { CLOUD:'CLOUD', DESKTOP:'DESKTOP', WEB:'WEB' } })
const mappings = load('src/shared/services/bolt/boltMappings.ts', {
  'neo4j-arc/common': { upperFirst: value => value }, '../utils': utils,
  './updateStatisticsFields': load('src/shared/services/bolt/updateStatisticsFields.ts'),
  'services/bolt/cypherTypesFormatting': load('src/shared/services/bolt/cypherTypesFormatting.ts')
})
const { addTypesAsField } = load('src/shared/services/bolt/setup-bolt-worker.ts', { './boltMappings': mappings, './boltWorkerMessages': {}, 'services/WorkPool': {} })
const { consumeResult } = load('src/shared/services/bolt/resultBatches.ts')
const query = "UNWIND range(1, $rows) AS i RETURN i AS index, 9007199254740993 AS precise, point({x:10,y:20}) AS location, date('2026-10-06') AS date, {text:toString(i), xs:[i,i+1]} AS nested"
const report = { scope: 'Real Neo4j 4.4 server and Node driver; batch ACK/structuredClone simulated in one Node process, not browser-worker latency', scenarios: [], assertions: [] }
const p = (values, q) => [...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]
async function main() {
  for (const scheme of ['bolt', 'neo4j']) {
    const driver = neo4j.driver(`${scheme}://127.0.0.1:17687`, neo4j.auth.basic('neo4j','cypher-performance-test'))
    try {
      await driver.verifyConnectivity()
      for (const rows of [1,1000,10000,100000]) {
        for (const mode of ['whole', 'batch256']) {
          const runs = []
          const iterations = rows === 1000 || rows === 10000 ? 31 : 1
          for (let iteration=0; iteration<iterations; iteration++) {
            global.gc?.()
            const session = driver.session({ database:'neo4j', defaultAccessMode:neo4j.session.READ })
            const start = performance.now()
            const records = []
            let peak = process.memoryUsage().heapUsed
            let maxDecode = 0
            let summary
            try {
              const result = await session.executeRead(async tx => {
                const raw = tx.run(query, {rows})
                if (mode === 'whole') {
                  const eager = await raw
                  const encoded = structuredClone(mappings.recursivelyTypeGraphItems(eager))
                  const at = performance.now()
                  const decoded = addTypesAsField(encoded)
                  maxDecode = performance.now()-at
                  records.push(...decoded.records.slice(0,1))
                  // Avoid spreading a large array onto the argument stack.
                  for (let i=1; i<decoded.records.length;i++) records.push(decoded.records[i])
                  peak = Math.max(peak,process.memoryUsage().heapUsed)
                  return {summary:decoded.summary}
                }
                return consumeResult(raw, 1, async batch => {
                  const encoded = structuredClone(mappings.recursivelyTypeGraphItems({records:batch.records,summary:{}}))
                  const at = performance.now()
                  const decoded = addTypesAsField(encoded)
                  maxDecode = Math.max(maxDecode,performance.now()-at)
                  for (const record of decoded.records) records.push(record)
                  peak = Math.max(peak,process.memoryUsage().heapUsed)
                  await new Promise(resolve => setImmediate(resolve))
                })
              })
              summary = result.summary
              assert.equal(records.length,rows)
              assert.equal(records.at(-1).get('index').toString(), String(rows))
              assert.equal(records.at(-1).get('precise').toString(),'9007199254740993')
              assert.ok(records.at(-1).get('location') instanceof neo4j.types.Point)
              assert.ok(records.at(-1).get('date') instanceof neo4j.types.Date)
              assert.equal(summary.queryType,'r')
              const run = {ms:performance.now()-start,maxDecode,peak:peak/1024/1024}
              if (iterations===1 || iteration>0) runs.push(run)
            } finally { await session.close() }
          }
          report.scenarios.push({scheme,rows,mode,iterations:runs.length,p50Ms:+p(runs.map(r=>r.ms),.5).toFixed(1),p95Ms:+p(runs.map(r=>r.ms),.95).toFixed(1),p95MaxDecodeMs:+p(runs.map(r=>r.maxDecode),.95).toFixed(1),p95SampledProcessHeapMiB:+p(runs.map(r=>r.peak),.95).toFixed(1)})
        }
      }
      const transactions = load('src/shared/services/bolt/transactions.ts', {
        '../exceptions': { BoltConnectionError:()=>new Error('Connection unavailable') },
        './boltHelpers': { buildTxFunctionByMode: session => session._mode === 'READ' ? session.executeRead.bind(session) : session.executeWrite.bind(session) },
        './globalDrivers': { getGlobalDrivers: () => ({getRoutedDriver:()=>driver,getDirectDriver:()=>driver}) },
        './txMetadata': {defaultTxMetadata:{txMetadata:{}}},
        './resultBatches': {consumeResult}
      })
      for (const autoCommit of [false,true]) {
        const records = []
        const [, execution] = transactions.routedWriteTransaction('CREATE (n:PerformanceValidation {value: 9007199254740993}) RETURN n', {}, {cancelable:true,requestId:`write-${scheme}-${autoCommit}`,autoCommit,acceptBatch:async batch=>{ records.push(...batch.records) }})
        const result = await execution
        assert.equal(records.length,1)
        assert.equal(records[0].get('n').properties.value.toString(),'9007199254740993')
        assert.ok(result.summary.counters.containsUpdates())
      }
      const [, bad] = transactions.routedWriteTransaction('INVALID CYPHER', {}, {cancelable:true,requestId:`bad-${scheme}`,acceptBatch:async()=>{}})
      await assert.rejects(bad, error=>error.code==='Neo.ClientError.Statement.SyntaxError')
      let canceling
      let closed = false
      const [, running] = transactions.routedReadTransaction('UNWIND range(1,10000000) AS i RETURN i', {}, {cancelable:true,requestId:`cancel-${scheme}`,acceptBatch: async batch=>{
        if (batch.records.length && !canceling) {
          canceling = transactions.cancelTransaction(`cancel-${scheme}`).then(()=>{closed=true})
          canceling.catch(()=>{})
        }
        await new Promise(resolve=>setImmediate(resolve))
      }})
      await assert.rejects(running)
      await canceling
      assert.equal(closed,true)
      report.assertions.push(`${scheme}: row counts and final-row order/types, managed and auto-commit writes, summary/counters, syntax errors and active session cancellation`)
    } finally { await driver.close() }
  }
  console.log(JSON.stringify(report,null,2))
}
main().catch(error=>{console.error(error);process.exitCode=1})
