import { QueryResult } from 'neo4j-driver'
import { Bus } from 'suber'
import { v4 } from 'uuid'

import bolt from './bolt/bolt'
import { recursivelyTypeGraphItems } from './bolt/boltMappings'
import { NEO4J_BROWSER_BACKGROUND_QUERY } from './bolt/txMetadata'
import { applyParamGraphTypes } from 'shared/modules/commands/helpers/cypher'
import { CYPHER_REQUEST } from 'shared/modules/cypher/cypherDuck'

function startDiagnostics(
  bus: Bus,
  query: string,
  params: Parameters<typeof applyParamGraphTypes>[0],
  useDb: string | null | undefined,
  signal?: AbortSignal
): Promise<QueryResult> {
  const requestId = v4()
  return new Promise((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof setTimeout>
    const finish = (result?: QueryResult, error?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(result!)
    }
    const abort = () => {
      bolt.cancelTransaction(requestId, () => undefined)
      finish(undefined, new Error('Diagnostics canceled'))
    }
    if (signal?.aborted) {
      finish(undefined, new Error('Diagnostics canceled'))
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    timeout = setTimeout(abort, 30000)
    bus.self(
      CYPHER_REQUEST,
      {
        query,
        params: applyParamGraphTypes(params),
        useDb,
        requestId,
        background: true,
        queryType: NEO4J_BROWSER_BACKGROUND_QUERY
      },
      (response: {
        success: boolean
        result?: QueryResult
        error?: unknown
      }) => {
        finish(
          response.result,
          response.success
            ? undefined
            : response.error || new Error('Diagnostics failed')
        )
      }
    )
  })
}

interface DiagnosticsJob {
  promise: Promise<QueryResult>
  controller: AbortController
  consumers: number
  settled: boolean
}
const inFlight = new Map<string, DiagnosticsJob>()
const schemaIds = new WeakMap<object, number>()
let schemaSequence = 0
function schemaRevision(schema: unknown): unknown {
  if (schema && typeof schema === 'object') {
    if (!schemaIds.has(schema)) schemaIds.set(schema, ++schemaSequence)
    return schemaIds.get(schema)
  }
  return schema
}

function canonical(value: unknown): unknown {
  if (value === null) return ['null']
  if (Array.isArray(value)) return ['array', value.map(canonical)]
  if (typeof value === 'object')
    return [
      'object',
      Object.keys(value)
        .sort()
        .map(key => [key, canonical((value as Record<string, unknown>)[key])])
    ]
  return [
    typeof value,
    typeof value === 'number' && Object.is(value, -0) ? '-0' : String(value)
  ]
}

export function requestEditorDiagnostics(
  bus: Bus,
  query: string,
  params: Parameters<typeof applyParamGraphTypes>[0],
  useDb: string | null | undefined,
  signal?: AbortSignal,
  schema?: unknown
): Promise<QueryResult> {
  if (signal?.aborted) return Promise.reject(new Error('Diagnostics canceled'))
  const key = JSON.stringify(
    canonical([
      bolt.getConnectionGeneration(),
      useDb,
      query,
      recursivelyTypeGraphItems(applyParamGraphTypes(params)),
      schemaRevision(schema)
    ])
  )
  let job = inFlight.get(key)
  if (!job) {
    const controller = new AbortController()
    job = {
      controller,
      consumers: 0,
      settled: false,
      promise: startDiagnostics(bus, query, params, useDb, controller.signal)
    }
    inFlight.set(key, job)
    const current = job
    const finished = () => {
      current.settled = true
      if (inFlight.get(key) === current) inFlight.delete(key)
    }
    job.promise.then(finished, finished)
  }
  const current = job
  current.consumers++
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (result?: QueryResult, error?: unknown) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', abort)
      current.consumers--
      if (!current.consumers && !current.settled) {
        if (inFlight.get(key) === current) inFlight.delete(key)
        current.controller.abort()
      }
      if (error) reject(error)
      else resolve(result!)
    }
    const abort = () => finish(undefined, new Error('Diagnostics canceled'))
    signal?.addEventListener('abort', abort, { once: true })
    current.promise.then(
      result => finish(result),
      error => finish(undefined, error)
    )
  })
}
