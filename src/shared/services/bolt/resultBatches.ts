import { Record as Neo4jRecord, QueryResult, Result } from 'neo4j-driver'

export interface ResultBatch {
  attempt: number
  sequence: number
  records: Neo4jRecord[]
}
export type BatchConsumer = (batch: ResultBatch) => Promise<void>

// Keep consumption inside the managed transaction callback. Each retry starts
// a new attempt, including empty attempts, so provisional rows never survive it.
export async function consumeResult(
  result: Result,
  attempt: number,
  accept: BatchConsumer,
  signal?: AbortSignal
): Promise<QueryResult> {
  const wait = async <T>(operation: Promise<T>): Promise<T> => {
    if (!signal) return operation
    if (signal.aborted) throw new Error('Query canceled')
    let abort!: () => void
    const canceled = new Promise<never>((_, reject) => {
      abort = () => reject(new Error('Query canceled'))
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([operation, canceled])
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }
  let sequence = 0
  await wait(accept({ attempt, sequence: sequence++, records: [] }))
  const iterator = result[Symbol.asyncIterator]()
  let records: Neo4jRecord[] = []
  let started = performance.now()
  while (true) {
    const next = await wait(iterator.next())
    if (next.done) {
      if (records.length)
        await wait(accept({ attempt, sequence: sequence++, records }))
      return { records: [], summary: next.value }
    }
    records.push(next.value)
    if (records.length >= 256 || performance.now() - started >= 8) {
      await wait(accept({ attempt, sequence: sequence++, records }))
      records = []
      started = performance.now()
    }
  }
}
