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
import { QueryResult } from 'neo4j-driver'
import { v4 as uuid } from 'uuid'

export type WorkerMessageHandler = (message: {
  data: {
    type: string
    attempt?: number
    sequence?: number
    records?: import('neo4j-driver').Record[]
    requestId?: string
    generation?: number
    error: Error
    result: QueryResult
  }
}) => void

export enum WORKER_STATE {
  BUSY = 'busy',
  FREE = 'free'
}

export interface WorkPayload {
  background?: boolean
  [key: string]: unknown
}
export interface WorkOutcome {
  executed: boolean
  id: string
  canceled?: boolean
  error?: unknown
}

class Work {
  public executed = false
  public onCancel?: () => void
  public onError?: (error: Error) => void
  public onFinish?: (payload: WorkOutcome) => void = undefined

  constructor(
    public readonly id: string,
    public readonly payload: WorkPayload | undefined,
    public readonly onmessage?: WorkerMessageHandler
  ) {}
}

class WorkerWrapper {
  public work?: Work
  public state = WORKER_STATE.BUSY

  constructor(public readonly worker: Worker) {}

  executeInitial = () => {
    if (!this.work) {
      return
    }

    if (this.work.onmessage) {
      this.worker.onmessage = this.work.onmessage
    }

    const work = this.work
    this.worker.onerror = event =>
      work.onError?.(new Error(event.message || 'Worker failed'))
    this.worker.onmessageerror = () =>
      work.onError?.(new Error('Worker message could not be decoded'))
    this.work.executed = true
    this.execute(this.work.payload)
  }

  execute = (payload: unknown) => {
    if (payload) {
      try {
        this.worker.postMessage(payload)
      } catch (error) {
        const work = this.work
        queueMicrotask(() =>
          work?.onError?.(
            error instanceof Error ? error : new Error(String(error))
          )
        )
      }
    }
  }

  assignWork = (work: Work) => {
    this.state = WORKER_STATE.BUSY
    this.work = work
  }
}

class WorkPool {
  private userDispatches = 0
  private readonly queue: Array<Work> = []
  private readonly register: Array<WorkerWrapper> = []

  constructor(
    private readonly createWorker: () => Worker,
    private readonly maxPoolSize = 15
  ) {}

  getPoolSize(state?: WORKER_STATE) {
    if (!state) {
      return this.register.length
    }
    return this.register.filter(w => w.state === state).length
  }

  getQueueSize() {
    return this.queue.length
  }

  getWorkerById(workId: string) {
    return this.register.find(worker => worker.work?.id === workId) ?? null
  }

  getWorkById(id: string) {
    return (
      // search through undone work
      this.queue.find(work => work.id === id) ??
      // search through work in progress
      this.register.find(worker => worker.work?.id === id)?.work ??
      null
    )
  }

  doWork({
    id,
    payload,
    onmessage
  }: {
    id: string
    payload?: WorkPayload
    onmessage?: WorkerMessageHandler
  }) {
    const work = new Work(id || uuid(), payload, onmessage)
    this.addToQueue(work)
    this.next()
    return work
  }

  messageAllWorkers(msg: unknown) {
    this.register.forEach(worker => worker.execute(msg))
  }

  finishWork(
    workId: string,
    outcome: { canceled?: boolean; error?: unknown } = {}
  ) {
    const worker = this.getWorkerById(workId)
    const work = this.getWorkById(workId)

    if (!work) {
      return
    }

    if (!work.executed) {
      this.removeFromQueue(work.id)
    }

    if (worker) {
      this.unregisterWorker(workId)
    }

    const onFinish = work.onFinish
    work.onFinish = undefined
    onFinish?.({ executed: work.executed, id: workId, ...outcome })
  }

  cancelAllQueued() {
    for (const work of [...this.queue]) this.cancelQueued(work.id)
  }

  cancelQueued(workId: string): boolean {
    const work = this.queue.find(work => work.id === workId)
    if (!work) return false
    this.removeFromQueue(workId)
    work.onCancel?.()
    const onFinish = work.onFinish
    work.onFinish = undefined
    onFinish?.({ executed: false, id: workId, canceled: true })
    return true
  }

  retireWorker(workId: string, error?: unknown) {
    const worker = this.getWorkerById(workId)
    if (!worker) return
    worker.worker.onmessage = null
    worker.worker.onerror = null
    worker.worker.onmessageerror = null
    worker.worker.terminate?.()
    this.register.splice(this.register.indexOf(worker), 1)
    const onFinish = worker.work?.onFinish
    worker.work = undefined
    onFinish?.({ executed: true, id: workId, error })
    this.next()
  }

  private getFreeWorker() {
    const freeWorker = this.register.find(
      worker => worker.state === WORKER_STATE.FREE
    )
    if (freeWorker) {
      return freeWorker
    }

    const poolSize = this.getPoolSize()
    if (poolSize < this.maxPoolSize) {
      const workerObj = new WorkerWrapper(this.createWorker())
      this.register.push(workerObj)
      return workerObj
    }

    return null
  }

  private next() {
    if (!this.getQueueSize()) {
      return
    }
    const backgroundRunning = this.register.filter(
      worker => worker.work?.payload?.background
    ).length
    const userIndex = this.queue.findIndex(work => !work.payload?.background)
    const hintIndex =
      backgroundRunning < 2
        ? this.queue.findIndex(work => work.payload?.background)
        : -1
    const index =
      hintIndex >= 0 && this.userDispatches >= 8
        ? hintIndex
        : userIndex >= 0
          ? userIndex
          : hintIndex
    if (index < 0) return
    let worker: WorkerWrapper | null
    try {
      worker = this.getFreeWorker()
    } catch (error) {
      const [failed] = this.queue.splice(index, 1)
      queueMicrotask(() =>
        failed.onError?.(
          error instanceof Error ? error : new Error(String(error))
        )
      )
      return
    }
    if (!worker) {
      return
    }
    const [work] = this.queue.splice(index, 1)
    if (!work) {
      return
    }

    this.userDispatches = work.payload?.background ? 0 : this.userDispatches + 1
    worker.assignWork(work)
    worker.executeInitial()
  }

  private addToQueue(work: Work) {
    this.queue.push(work)
  }

  private removeFromQueue(workId: string) {
    const workIndex = this.queue.findIndex(el => el.id === workId)
    if (workIndex === -1) {
      return
    }
    this.queue.splice(workIndex, 1)
  }

  private unregisterWorker = (workId: string) => {
    const worker = this.register.find(worker => worker.work?.id === workId)
    if (!worker) {
      return
    }
    worker.work = undefined
    worker.worker.onmessage = null
    worker.worker.onerror = null
    worker.worker.onmessageerror = null
    worker.state = WORKER_STATE.FREE
    this.next()
  }
}

export default WorkPool
