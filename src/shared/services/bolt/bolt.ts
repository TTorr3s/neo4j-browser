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
import neo4j, { QueryResult } from 'neo4j-driver'
import { v4 } from 'uuid'

import WorkPool, { WorkOutcome } from '../WorkPool'
import * as boltConnection from './boltConnection'
import { isBoltConnectionErrorCode } from './boltConnectionErrors'
import * as mappings from './boltMappings'
import {
  RunCypherPayload,
  cancelTransactionMessage,
  closeConnectionMessage,
  getWorkerPayloadForRunningCypherMessage
} from './boltWorkerMessages'
import { getGlobalDrivers } from './globalDrivers'
import { addTypesAsField, setupBoltWorker } from './setup-bolt-worker'
import { cancelTransaction as globalCancelTransaction } from './transactions'
import { backgroundTxMetadata } from './txMetadata'
import { NATIVE } from 'services/bolt/boltHelpers'
import { BoltConnectionError } from 'services/exceptions'
import {
  Connection,
  onLostConnection
} from 'shared/modules/connections/connectionsDuck'

let openingConnection: { key: string; promise: Promise<void> } | undefined
let generation = 0
let connectionProperties: {} | null = null
let _useDb: string | null = null
// Use a mock worker in test environment to avoid import.meta.url issues
const createWorker = () => {
  if (typeof jest !== 'undefined' || process.env.NODE_ENV === 'test') {
    // Mock worker for tests
    return {} as any
  }
  // @ts-ignore - import.meta.url not supported in ts-jest with commonjs module
  return new Worker(new URL('./boltWorker.ts', import.meta.url)) as any
}
const boltWorkPool = new WorkPool(createWorker, 10)

function openConnection(
  props: Connection,
  opts = {},
  onLostConnection?: (error: Error) => void
): Promise<void> {
  const key = JSON.stringify([props, opts])
  if (openingConnection?.key === key) return openingConnection.promise
  const epoch = ++generation
  boltWorkPool.cancelAllQueued()
  const promise = boltConnection
    .openConnection(props, opts, onLostConnection)
    .then(() => {
      if (epoch !== generation) throw new Error('Connection context replaced')
      connectionProperties = {
        authenticationMethod: props.authenticationMethod || NATIVE,
        username: props.username,
        password: props.password,
        host: props.host,
        opts
      }
    })
    .catch(error => {
      if (epoch === generation) connectionProperties = null
      throw error
    })
  openingConnection = { key, promise }
  promise
    .finally(() => {
      if (openingConnection?.promise === promise) openingConnection = undefined
    })
    .catch(() => undefined)
  return promise
}

function cancelTransaction(
  id: string,
  cb: (outcome: Partial<WorkOutcome>) => void
): void {
  const work = boltWorkPool.getWorkById(id)
  if (work && !work.executed) {
    const previous = work.onFinish
    work.onFinish = outcome => {
      previous?.(outcome)
      cb(outcome)
    }
    boltWorkPool.cancelQueued(id)
    return
  }
  const worker = boltWorkPool.getWorkerById(id)
  if (worker) {
    const previous = worker.work!.onFinish
    worker.work!.onFinish = outcome => {
      previous?.(outcome)
      cb(outcome)
    }
    worker.execute({ ...cancelTransactionMessage(id), generation })
  } else {
    globalCancelTransaction(id, error => cb({ canceled: !error, error }))
  }
}

interface QueryExecutionOptions {
  requestId?: string | null
  cancelable?: boolean
  onLostConnection?: (error: Error) => void
  txMetadata?: unknown
  autoCommit?: boolean
  useDb?: string | null
  background?: boolean
}

function scheduleQuery(
  input: string,
  parameters: unknown,
  connectionType: RunCypherPayload['connectionType'],
  options: QueryExecutionOptions
): [string, Promise<QueryResult>] {
  const id = options.requestId || v4()
  const payload = getWorkerPayloadForRunningCypherMessage(
    input,
    mappings.recursivelyTypeGraphItems(parameters),
    connectionType,
    id,
    options.cancelable ?? false,
    {
      ...connectionProperties,
      txMetadata: options.txMetadata,
      useDb: options.useDb || _useDb,
      autoCommit:
        connectionType === boltConnection.ROUTED_WRITE_CONNECTION &&
        !!options.autoCommit
    }
  )
  payload.generation = generation
  payload.background = !!options.background
  return [
    id,
    setupBoltWorker(
      boltWorkPool,
      id,
      payload,
      options.onLostConnection,
      () => payload.generation === generation
    )
  ]
}

function routedWriteTransaction(
  input: string,
  parameters: unknown,
  options: QueryExecutionOptions = {}
): [string, Promise<QueryResult>] {
  return scheduleQuery(
    input,
    parameters,
    boltConnection.ROUTED_WRITE_CONNECTION,
    options
  )
}
function routedReadTransaction(
  input: string,
  parameters: unknown,
  options: QueryExecutionOptions = {}
): Promise<QueryResult> {
  return scheduleQuery(
    input,
    parameters,
    boltConnection.ROUTED_READ_CONNECTION,
    options
  )[1]
}
function directTransaction(
  input: string,
  parameters: unknown,
  options: QueryExecutionOptions = {}
): Promise<QueryResult> {
  return scheduleQuery(
    input,
    parameters,
    boltConnection.DIRECT_CONNECTION,
    options
  )[1]
}

async function backgroundWorkerlessRoutedRead(
  input: string,
  { useDb }: { useDb?: string },
  store: any
): Promise<QueryResult> {
  const session = getGlobalDrivers()
    ?.getRoutedDriver()
    ?.session({
      defaultAccessMode: neo4j.session.READ,
      database: useDb ?? undefined
    })

  if (!session) return Promise.reject(BoltConnectionError())

  return session
    .executeRead(tx => tx.run(input), {
      metadata: backgroundTxMetadata.txMetadata
    })
    .catch(e => {
      if (!e.code || isBoltConnectionErrorCode(e.code)) {
        onLostConnection(store.dispatch)(e)
      }
      throw e
    })
    .finally(() => session.close())
}

const closeConnectionInWorkers = (): void => {
  boltWorkPool.messageAllWorkers(closeConnectionMessage())
}

export default {
  getConnectionGeneration: () => generation,
  backgroundWorkerlessRoutedRead,
  quickVerifyConnectivity: boltConnection.quickVerifyConnectivity,
  hasMultiDbSupport: boltConnection.hasMultiDbSupport,
  useDb: (db: any) => (_useDb = db),
  directConnect: boltConnection.directConnect,
  openConnection,
  closeConnection: () => {
    generation++
    openingConnection = undefined
    boltWorkPool.cancelAllQueued()
    connectionProperties = null
    const closing = boltConnection.closeGlobalConnection()
    closeConnectionInWorkers()
    return closing
  },
  directTransaction,
  routedReadTransaction,
  routedWriteTransaction,
  cancelTransaction,
  recordsToTableArray: (records: any, convertInts = true) => {
    const intChecker = convertInts ? neo4j.isInt : () => true
    const intConverter = convertInts
      ? (item: any) =>
          mappings.itemIntToString(item, {
            intChecker: neo4j.isInt,
            intConverter: (val: any) => val.toNumber()
          })
      : (val: any) => val
    return mappings.recordsToTableArray(records, {
      intChecker,
      intConverter,
      objectConverter: mappings.extractFromNeoObjects
    })
  },
  extractNodesAndRelationshipsFromRecords: (
    records: any,
    maxFieldItems: any
  ) => {
    return mappings.extractNodesAndRelationshipsFromRecords(
      records,
      neo4j.types,
      maxFieldItems
    )
  },
  extractNodesAndRelationshipsFromRecordsForOldVis: (
    records: any,
    filterRels = true,
    maxFieldItems: any
  ) => {
    const intChecker = neo4j.isInt
    const intConverter = (val: any): string => val.toString()

    return mappings.extractNodesAndRelationshipsFromRecordsForOldVis(
      records,
      neo4j.types,
      filterRels,
      {
        intChecker,
        intConverter,
        objectConverter: mappings.extractFromNeoObjects
      },
      maxFieldItems
    )
  },
  extractPlan: (result: any, calculateTotalDbHits?: boolean) => {
    return mappings.extractPlan(result, calculateTotalDbHits)
  },
  retrieveFormattedUpdateStatistics: mappings.retrieveFormattedUpdateStatistics,
  itemIntToNumber: (item: any) =>
    mappings.itemIntToString(item, {
      intChecker: neo4j.isInt,
      intConverter: (val: any) => val.toNumber(),
      objectConverter: mappings.extractFromNeoObjects
    }),
  addTypesAsField
}
