/*
 * Copyright (c) "Neo4j"
 * Neo4j Sweden AB [http://neo4j.com]
 *
 * This file is part of Neo4j.
 *
 * Neo4j is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
import neo4j, { Result, Session } from 'neo4j-driver'
import { v4 } from 'uuid'

import { BoltConnectionError } from '../exceptions'
import { buildTxFunctionByMode } from './boltHelpers'
import { getGlobalDrivers } from './globalDrivers'
import { BatchConsumer, consumeResult } from './resultBatches'
import { defaultTxMetadata } from './txMetadata'

const runningQueryRegister: Record<string, () => Promise<void>> = {}

function _trackedTransaction(
  input: string,
  parameters = {},
  session?: Session,
  requestId = null,
  txMetadata = defaultTxMetadata.txMetadata,
  autoCommit = false,
  acceptBatch?: BatchConsumer
): [string, Promise<unknown>] {
  const id = requestId || v4()
  if (!session) {
    return [id, Promise.reject(BoltConnectionError())]
  }
  const consumption = new AbortController()
  let closing: Promise<void> | undefined
  const closeFn = (): Promise<void> => {
    if (!closing) {
      closing = session.close().finally(() => {
        delete runningQueryRegister[id]
      })
    }
    return closing
  }
  runningQueryRegister[id] = () => {
    consumption.abort()
    return closeFn()
  }

  const metadata = txMetadata ? { metadata: txMetadata } : undefined

  // Declare variable to store tx function in
  // so we can use same promise chain further down
  // for both types of tx functions
  let runFn
  let attempt = 0

  // Transaction functions are the norm
  if (!autoCommit) {
    const txFn = buildTxFunctionByMode(session)
    // Use same fn signature as session.run
    runFn = (
      input: string,
      parameters: unknown,
      metadata: unknown
    ): Promise<unknown> =>
      txFn!((tx: { run: (input: string, parameters: unknown) => Result }) => {
        const result = tx.run(input, parameters)
        return acceptBatch
          ? consumeResult(result, ++attempt, acceptBatch, consumption.signal)
          : result
      }, metadata as any)
  } else {
    // Auto-Commit transaction, only used for PERIODIC COMMIT etc.
    runFn = (query: string, params: any, config: any) => {
      const result = session.run(query, params, config)
      return acceptBatch
        ? consumeResult(result, ++attempt, acceptBatch, consumption.signal)
        : result
    }
  }

  const queryPromise = runFn(input, parameters, metadata)
    .then(async (result: unknown) => {
      await closeFn()
      return result
    })
    .catch(async (e: Error) => {
      await closeFn()
      throw e
    })
  return [id, queryPromise]
}

function _transaction(
  input: string,
  parameters: unknown,
  session: any,
  txMetadata = defaultTxMetadata.txMetadata
): Promise<unknown> {
  if (!session) return Promise.reject(BoltConnectionError())

  const metadata = txMetadata ? { metadata: txMetadata } : undefined
  const txFn = buildTxFunctionByMode(session)

  return txFn!((tx: any) => tx.run(input, parameters), metadata)
    .then(async (r: any) => {
      await session.close()
      return r
    })
    .catch(async (e: any) => {
      await session.close()
      throw e
    })
}

export function cancelTransaction(
  id: string,
  cb?: (error?: Error) => void
): Promise<void> {
  const closing = runningQueryRegister[id]?.() ?? Promise.resolve()
  if (cb)
    closing.then(
      () => cb(),
      error => cb(error)
    )
  return closing
}

export function directTransaction(
  input: string,
  parameters: any,
  opts: any = {}
): Promise<any> | any[] {
  const {
    requestId = null,
    cancelable = false,
    txMetadata = undefined,
    useDb = undefined,
    acceptBatch = undefined
  } = opts
  const session = getGlobalDrivers()
    ?.getDirectDriver()
    ?.session({ defaultAccessMode: neo4j.session.WRITE, database: useDb })
  if (!cancelable) return _transaction(input, parameters, session, txMetadata)
  return _trackedTransaction(
    input,
    parameters,
    session,
    requestId,
    txMetadata,
    false,
    acceptBatch
  )
}

export function routedReadTransaction(
  input: string,
  parameters: any,
  opts: any = {}
): Promise<any> | any[] {
  const {
    requestId = null,
    cancelable = false,
    txMetadata = undefined,
    useDb = undefined,
    acceptBatch = undefined
  } = opts
  const session = getGlobalDrivers()
    ?.getRoutedDriver()
    ?.session({ defaultAccessMode: neo4j.session.READ, database: useDb })
  if (!cancelable) return _transaction(input, parameters, session, txMetadata)
  return _trackedTransaction(
    input,
    parameters,
    session,
    requestId,
    txMetadata,
    false,
    acceptBatch
  )
}

export function routedWriteTransaction(
  input: string,
  parameters: any,
  opts: any = {}
): Promise<any> | any[] {
  const {
    requestId = null,
    cancelable = false,
    txMetadata = undefined,
    useDb = undefined,
    autoCommit = false,
    acceptBatch = undefined
  } = opts
  const session = getGlobalDrivers()
    ?.getRoutedDriver()
    ?.session({ defaultAccessMode: neo4j.session.WRITE, database: useDb })
  if (!cancelable) return _transaction(input, parameters, session, txMetadata)
  return _trackedTransaction(
    input,
    parameters,
    session,
    requestId,
    txMetadata,
    autoCommit,
    acceptBatch
  )
}
