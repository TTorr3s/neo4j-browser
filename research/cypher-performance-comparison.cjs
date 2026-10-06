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


const utils = load('src/shared/services/utils.ts', { 'shared/modules/app/appDuck': { CLOUD: 'CLOUD', DESKTOP: 'DESKTOP', WEB: 'WEB' } })
const mappings = load('src/shared/services/bolt/boltMappings.ts', {
  'neo4j-arc/common': { upperFirst: value => value }, '../utils': utils,
  './updateStatisticsFields': load('src/shared/services/bolt/updateStatisticsFields.ts'),
  'services/bolt/cypherTypesFormatting': load('src/shared/services/bolt/cypherTypesFormatting.ts')
})
const { addTypesAsField } = load('src/shared/services/bolt/setup-bolt-worker.ts', {
  './boltMappings': mappings, './boltWorkerMessages': {}, 'services/WorkPool': {}
})
const percentile = (items, p) => [...items].sort((a,b) => a-b)[Math.ceil(items.length * p)-1]
const results = []
for (const kind of ['scalar', 'graph']) {
  const records = Array.from({length: 50000}, (_, i) => new neo4j.types.Record(['value'], [kind === 'scalar'
    ? { index: neo4j.int(i), text: `row-${i}`, tags: ['a','b'] }
    : new neo4j.types.Node(neo4j.int(i), ['Probe'], { large: neo4j.int('9007199254740993'), location: new neo4j.types.Point(4326, 10.5, 20.5), date: new neo4j.types.Date(2026,10,6) }, `node-${i}`)]))
  for (const mode of ['whole', 'batch256']) {
    const runs = []
    for (let iteration = 0; iteration < 31; iteration++) {
      global.gc?.()
      const initialHeap = process.memoryUsage().heapUsed
      let peakHeap = initialHeap
      let maxDecode = 0
      const start = performance.now()
      const decoded = []
      const size = mode === 'whole' ? records.length : 256
      for (let offset = 0; offset < records.length; offset += size) {
        const encoded = mappings.recursivelyTypeGraphItems({ records: records.slice(offset, offset + size), summary: {} })
        const cloned = structuredClone(encoded)
        peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)
        const decodingAt = performance.now()
        const batch = addTypesAsField(cloned)
        maxDecode = Math.max(maxDecode, performance.now() - decodingAt)
        for (const record of batch.records) decoded.push(record)
        peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)
      }
      assert.equal(decoded.length, records.length)
      if (kind === 'graph') assert.equal(decoded.at(-1).get('value').properties.large.toString(), '9007199254740993')
      if (iteration) runs.push({ total: performance.now() - start, maxDecode, heap: (peakHeap - initialHeap) / 1024 / 1024 })
    }
    results.push({kind, mode, iterations: 30, p50Ms: +percentile(runs.map(r=>r.total), .5).toFixed(1), p95Ms: +percentile(runs.map(r=>r.total), .95).toFixed(1), p95MaxDecodeMs: +percentile(runs.map(r=>r.maxDecode), .95).toFixed(1), p95SampledHeapDeltaMiB: +percentile(runs.map(r=>r.heap), .95).toFixed(1)})
  }
}
console.log(JSON.stringify({scope: 'Synthetic Node codecs with source fixture retained; heap delta over initial fixture heap includes encoded, cloned and decoded values; not browser/workers/RSS or actual peak; excludes ACK scheduling, server and network', runtime: process.version, results}, null, 2))
