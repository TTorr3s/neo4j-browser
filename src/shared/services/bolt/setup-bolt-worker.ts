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
import { QueryResult, types } from 'neo4j-driver'

import { applyGraphTypes } from './boltMappings'
import {
  BOLT_CONNECTION_ERROR_MESSAGE,
  CYPHER_ERROR_MESSAGE,
  CYPHER_RESPONSE_MESSAGE,
  POST_CANCEL_TRANSACTION_MESSAGE,
  RESULT_BATCH_ACK_MESSAGE,
  RESULT_BATCH_MESSAGE,
  RunCypherPayload
} from './boltWorkerMessages'
import WorkPool from 'services/WorkPool'

export const setupBoltWorker = (
  boltWorkPool: WorkPool,
  id: string,
  payload: Pick<RunCypherPayload, 'requestId' | 'generation'> &
    Partial<RunCypherPayload>,
  onLostConnection: (error: Error) => void = (): void => undefined,
  isCurrentContext: () => boolean = () => true
): Promise<QueryResult> => {
  const workerPromise = new Promise<QueryResult>((resolve, reject) => {
    let records: QueryResult['records'] = []
    let attempt = 0
    let sequence = 0
    const work = boltWorkPool.doWork({
      id,
      payload,
      onmessage: ({ data }) => {
        if (data.requestId !== id || data.generation !== payload.generation)
          return
        switch (data.type) {
          case RESULT_BATCH_MESSAGE:
            try {
              if (data.attempt! < attempt) return
              if (data.attempt! > attempt) {
                attempt = data.attempt!
                sequence = 0
                records = []
              }
              if (data.sequence === sequence) {
                const decoded = addTypesAsField({
                  records: data.records!,
                  summary: {} as QueryResult['summary']
                })
                for (const record of decoded.records) records.push(record)
                sequence++
              } else if (data.sequence! > sequence)
                throw new Error('Out of order result batch')
              boltWorkPool.getWorkerById(id)?.execute({
                type: RESULT_BATCH_ACK_MESSAGE,
                requestId: id,
                generation: payload.generation,
                attempt,
                sequence: data.sequence
              })
            } catch (error) {
              work.onError?.(error as Error)
            }
            break
          case BOLT_CONNECTION_ERROR_MESSAGE:
            records = []
            boltWorkPool.finishWork(work.id, { error: data.error })
            if (isCurrentContext()) onLostConnection(data.error)
            reject(data.error)
            break
          case CYPHER_ERROR_MESSAGE:
            records = []
            boltWorkPool.finishWork(work.id, { error: data.error })
            reject(data.error)
            break
          case CYPHER_RESPONSE_MESSAGE:
            let failure: unknown
            try {
              if (!isCurrentContext())
                throw new Error('Connection context replaced')
              const result = addTypesAsField(data.result)
              resolve({
                ...result,
                records: attempt ? records : result.records
              })
            } catch (error) {
              failure = error
              reject(error)
            } finally {
              boltWorkPool.finishWork(id, { error: failure })
            }
            break
          case POST_CANCEL_TRANSACTION_MESSAGE:
            records = []
            reject(new Error('Query canceled'))
            boltWorkPool.finishWork(id, { canceled: true })
            break
          default:
            return
        }
      }
    })
    work.onCancel = () => reject(new Error('Query canceled'))
    work.onError = error => {
      records = []
      reject(error)
      boltWorkPool.retireWorker(id, error)
    }
    const worker = boltWorkPool.getWorkerById(id)?.worker
    if (worker) {
      worker.onerror = event =>
        work.onError?.(new Error(event.message || 'Worker failed'))
      worker.onmessageerror = () =>
        work.onError?.(new Error('Worker message could not be decoded'))
    }
  })
  return workerPromise
}

export const addTypesAsField = (result: QueryResult): QueryResult => {
  const records = result.records.map((record: any) => {
    const typedRecord = new (types.Record as any)(
      record.keys,
      record._fields,
      record._fieldLookup
    )
    if (typedRecord._fields) {
      typedRecord._fields = applyGraphTypes(typedRecord._fields)
    }
    return typedRecord
  })
  const summary = applyGraphTypes(result.summary)
  return { summary, records }
}
