/* Synthetic scheduler comparison; no browser, network, query or server timings. */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { performance } = require('node:perf_hooks')
const root = path.resolve(__dirname, '..')
const repoRequire = createRequire(path.join(root, 'package.json'))
const swc = repoRequire('@swc/core')
function compile(source) {
  const { code } = swc.transformSync(source, { swcrc: false, configFile: false, jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' } })
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, require: repoRequire, queueMicrotask })
  return module.exports.default
}
const previous = compile(execFileSync('git', ['show', 'c05ce06ea5d374f1d90f513945637ef80cb63444:src/shared/services/WorkPool.ts'], { cwd: root, encoding: 'utf8' }))
const current = compile(fs.readFileSync(path.join(root, 'src/shared/services/WorkPool.ts'), 'utf8'))
async function measure(Pool) {
  let enqueuedAt, userStarted, completed = 0
  let done
  const all = new Promise(resolve => { done = resolve })
  const pool = new Pool(() => ({ postMessage(payload) {
    if (payload.id === 'user') userStarted = performance.now() - enqueuedAt
    setTimeout(() => {
      pool.finishWork(payload.id)
      if (++completed === 101) done()
    }, 2)
  } }), 10)
  for (let i = 0; i < 100; i++) pool.doWork({ id: `hint-${i}`, payload: { id: `hint-${i}`, background: true } })
  enqueuedAt = performance.now()
  pool.doWork({ id: 'user', payload: { id: 'user' } })
  await all
  return userStarted
}
;(async () => {
  const results = []
  for (const [name, Pool] of [['baseline c05ce06 FIFO', previous], ['current prioritized', current]]) {
    const runs = []
    for (let i = 0; i < 31; i++) { const wait = await measure(Pool); if(i) runs.push(wait) }
    runs.sort((a,b)=>a-b)
    results.push({ name, iterations:30, p50QueueMs:+runs[14].toFixed(2), p95QueueMs:+runs[28].toFixed(2) })
  }
  console.log(JSON.stringify({scope:'Synthetic Node timers, 100 hints lasting nominally 2 ms; one user, pool 10; excludes server and browser', results},null,2))
})().catch(error => { console.error(error); process.exitCode=1 })
