import { AnyAction } from 'redux'

import {
  DIRECT_CONNECTION,
  ROUTED_READ_CONNECTION,
  ROUTED_WRITE_CONNECTION,
  closeGlobalConnection,
  ensureConnection
} from './boltConnection'
import { isBoltConnectionErrorCode } from './boltConnectionErrors'
import {
  BOLT_CONNECTION_ERROR_MESSAGE,
  CANCEL_TRANSACTION_MESSAGE,
  CLOSE_CONNECTION_MESSAGE,
  RESULT_BATCH_ACK_MESSAGE,
  RESULT_BATCH_MESSAGE,
  RUN_CYPHER_MESSAGE,
  boltConnectionErrorMessage,
  cypherErrorMessage,
  cypherResponseMessage,
  postCancelTransactionMessage
} from './boltWorkerMessages'
import { BatchConsumer } from './resultBatches'
import {
  cancelTransaction,
  directTransaction,
  routedReadTransaction,
  routedWriteTransaction
} from './transactions'
import {
  applyGraphTypes,
  recursivelyTypeGraphItems
} from 'services/bolt/boltMappings'

type WorkerMessage = {
  data: {
    attempt: number
    sequence: number
    generation: number
    cancelable: boolean
    connectionProperties: {
      txMetadata: unknown
      useDb: string
      autoCommit: boolean
      opts: Record<string, unknown>
      host: string
      username: string
      password: string
    }
    connectionType:
      | typeof DIRECT_CONNECTION
      | typeof ROUTED_READ_CONNECTION
      | typeof ROUTED_WRITE_CONNECTION
    id: string
    input: string
    parameters: unknown
    requestId: string
    type: string
  }
}

const connectionTypeMap = {
  [ROUTED_WRITE_CONNECTION]: routedWriteTransaction,
  [ROUTED_READ_CONNECTION]: routedReadTransaction,
  [DIRECT_CONNECTION]: directTransaction
}

let runningCypherQuery = false
let pendingAck:
  | {
      requestId: string
      generation: number
      attempt: number
      sequence: number
      resolve: () => void
    }
  | undefined
let active:
  | {
      requestId: string
      generation: number
      canceled: boolean
      closing?: Promise<void>
    }
  | undefined
const closeConnectionQueue: Array<() => void> = []

const maybeCypherErrorMessage = (error: any): AnyAction | undefined => {
  if (isBoltConnectionErrorCode(error.code)) {
    return boltConnectionErrorMessage({
      ...error,
      type: BOLT_CONNECTION_ERROR_MESSAGE
    })
  } else {
    return cypherErrorMessage(error)
  }
}

const runCypherMessage = async (
  data: WorkerMessage['data'],
  acceptBatch: BatchConsumer
) => {
  const { input, parameters, connectionType, requestId, connectionProperties } =
    data

  const { txMetadata, useDb, autoCommit } = connectionProperties
  const onLostConnection = () => undefined

  await ensureConnection(
    connectionProperties as any,
    connectionProperties.opts,
    onLostConnection
  )

  if (active?.canceled) return undefined

  const transactionType = connectionTypeMap[connectionType]
  const res: any = transactionType(input, applyGraphTypes(parameters), {
    requestId,
    cancelable: true,
    acceptBatch,
    txMetadata,
    useDb,
    autoCommit
  })

  if (Array.isArray(res)) {
    return res[1]
  }

  return res
}

const execCloseConnectionQueue = (): void => {
  while (!runningCypherQuery && closeConnectionQueue.length) {
    const workFn = closeConnectionQueue.shift()
    if (workFn) {
      Promise.resolve(workFn()).catch(error =>
        console.error('Worker connection close failed', error)
      )
    }
  }
}

export const handleBoltWorkerMessage =
  (postMessage: (msg: any, options?: any) => void) =>
  ({ data }: WorkerMessage) => {
    const messageType = data.type

    if (messageType === RUN_CYPHER_MESSAGE) {
      runningCypherQuery = true
      const execution = {
        requestId: data.requestId,
        generation: data.generation,
        canceled: false
      } as NonNullable<typeof active>
      active = execution
      const identified = (message: AnyAction) => ({
        ...message,
        requestId: data.requestId,
        generation: data.generation
      })
      ;(async () => {
        let terminal: AnyAction
        try {
          const result = await runCypherMessage(
            data,
            batch =>
              new Promise<void>(resolve => {
                pendingAck = {
                  ...batch,
                  requestId: data.requestId,
                  generation: data.generation,
                  resolve
                }
                postMessage(
                  identified({
                    type: RESULT_BATCH_MESSAGE,
                    version: 1,
                    attempt: batch.attempt,
                    sequence: batch.sequence,
                    records: recursivelyTypeGraphItems(batch.records)
                  })
                )
              })
          )
          await execution.closing
          terminal = execution.canceled
            ? postCancelTransactionMessage()
            : cypherResponseMessage(result)
        } catch (error) {
          try {
            await execution.closing
            terminal = execution.canceled
              ? postCancelTransactionMessage()
              : maybeCypherErrorMessage(error)!
          } catch (closeError) {
            terminal = maybeCypherErrorMessage(closeError)!
          }
        }
        pendingAck = undefined
        active = undefined
        runningCypherQuery = false
        execCloseConnectionQueue()
        postMessage(identified(terminal))
      })()
    } else if (messageType === RESULT_BATCH_ACK_MESSAGE) {
      if (
        pendingAck &&
        pendingAck.requestId === data.requestId &&
        pendingAck.generation === data.generation &&
        pendingAck.attempt === data.attempt &&
        pendingAck.sequence === data.sequence
      ) {
        const ack = pendingAck
        pendingAck = undefined
        ack.resolve()
      }
    } else if (messageType === CANCEL_TRANSACTION_MESSAGE) {
      if (
        active?.requestId === data.id &&
        active.generation === data.generation &&
        !active.canceled
      ) {
        active.canceled = true
        active.closing = cancelTransaction(data.id)
        // Observe immediately while the execution is still connecting/running.
        active.closing.catch(() => undefined)
      }
    } else if (messageType === CLOSE_CONNECTION_MESSAGE) {
      closeConnectionQueue.push(closeGlobalConnection)
      execCloseConnectionQueue()
    } else {
      postMessage(
        cypherErrorMessage({
          code: -1,
          message: `Unknown message to Bolt Worker: ${messageType}`,
          gqlStatus: null,
          gqlStatusDescription: null,
          cause: null
        })
      )
    }
  }
