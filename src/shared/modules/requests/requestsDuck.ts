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
import { AnyAction } from 'redux'
import { Epic, ofType } from 'redux-observable'
import { from } from 'rxjs'
import { mergeMap } from 'rxjs/operators'

import bolt from 'services/bolt/bolt'
import { BrowserError } from 'services/exceptions'
import { GlobalState } from 'shared/globalState'
import { APP_START, AppStartAction } from 'shared/modules/app/appDuck'
import {
  ADD,
  CLEAR_ALL,
  ENSURE_MAX_FRAMES,
  REMOVE
} from 'shared/modules/frames/framesDuck'

export const NAME = 'requests'
export const REQUESTS_RELEASED = 'requests/RELEASED'
export const REQUEST_SENT = 'requests/SENT'
export const CANCEL_REQUEST = 'requests/CANCEL'
export const REQUEST_CANCELED = 'requests/CANCELED'
export const REQUEST_UPDATED = 'requests/UPDATED'

export const REQUEST_STATUS_PENDING = 'pending'
export const REQUEST_STATUS_SUCCESS = 'success'
export const REQUEST_STATUS_ERROR = 'error'
export const REQUEST_STATUS_CANCELING = 'canceling'
export const REQUEST_STATUS_CANCELED = 'canceled'

export type RequestState = Record<string, BrowserRequest>
const initialState: RequestState = {}

export const getRequest = (state: GlobalState, id: string): BrowserRequest =>
  state[NAME][id]
export const getRequests = (state: GlobalState): RequestState => state[NAME]
export const isCancelStatus = (status: Status): boolean =>
  [REQUEST_STATUS_CANCELED, REQUEST_STATUS_CANCELING].includes(status)

export type Status =
  | 'ignored'
  | 'skipped'
  | 'pending'
  | 'success'
  | 'waiting'
  | 'error'
  | 'canceling'
  | 'canceled'

export type BrowserRequestResult = undefined | null | QueryResult | BrowserError

export type BrowserRequest = {
  result: BrowserRequestResult
  status: Status
  type: string
  id?: string
  updated?: number
}

export default function reducer(
  state: RequestState = initialState,
  action: RequestsActionsUnion
): RequestState {
  switch (action.type) {
    case APP_START:
      return { ...initialState, ...state }
    case REQUEST_SENT:
      return {
        ...state,

        [action.id]: {
          result: undefined,
          status: 'pending',
          type: 'cypher'
        }
      }
    case REQUESTS_RELEASED: {
      const next = { ...state }
      action.ids.forEach(id => {
        delete next[id]
      })
      return next
    }
    case CANCEL_REQUEST:
    case REQUEST_CANCELED:
    case REQUEST_UPDATED:
      // First terminal event wins. Stop is an intent until the worker finishes.
      if (
        !state[action.id] ||
        !['pending', 'waiting', 'canceling'].includes(state[action.id].status)
      )
        return state
      const newRequest: BrowserRequest = {
        ...state[action.id],
        result: action.result,
        status: action.status,
        updated: new Date().getTime()
      }
      return {
        ...state,
        [action.id]: newRequest
      }
    default:
      return state
  }
}

type RequestsActionsUnion =
  | { type: typeof REQUESTS_RELEASED; ids: string[] }
  | SendAction
  | UpdateAction
  | CancelAction
  | CanceledAction
  | AppStartAction

interface SendAction {
  type: typeof REQUEST_SENT
  id: string
}

export const send = (id: string): SendAction => ({
  type: REQUEST_SENT,
  id
})

interface UpdateAction {
  type: typeof REQUEST_UPDATED
  id: string
  result: BrowserRequestResult
  status: Status
}

export const update = (
  id: string,
  result: BrowserRequestResult,
  status: Status
): UpdateAction => ({
  type: REQUEST_UPDATED,
  id,
  result,
  status
})

interface CancelAction {
  type: typeof CANCEL_REQUEST
  status: typeof REQUEST_STATUS_CANCELING
  id: string
  result: undefined
}

export const cancel = (id: string): CancelAction => ({
  type: CANCEL_REQUEST,
  status: REQUEST_STATUS_CANCELING,
  id,
  result: undefined
})

interface CanceledAction {
  type: typeof REQUEST_CANCELED
  status: typeof REQUEST_STATUS_CANCELED
  result: null
  id: string
}

const canceled = (id: string): CanceledAction => ({
  type: REQUEST_CANCELED,
  status: REQUEST_STATUS_CANCELED,
  result: null,
  id
})

export const cancelRequestEpic: Epic<
  AnyAction,
  AnyAction,
  GlobalState
> = action$ =>
  action$.pipe(
    ofType(CANCEL_REQUEST),
    mergeMap((action: AnyAction) => {
      const cancelAction = action as CancelAction
      return from(
        new Promise<AnyAction>(resolve => {
          try {
            bolt.cancelTransaction(
              cancelAction.id,
              (outcome: { canceled?: boolean; error?: unknown } = {}) => {
                resolve(
                  outcome.error
                    ? update(
                        cancelAction.id,
                        outcome.error as BrowserError,
                        REQUEST_STATUS_ERROR
                      )
                    : outcome.canceled
                      ? canceled(cancelAction.id)
                      : { type: 'requests/CANCEL_NOT_CONFIRMED' }
                )
              }
            )
          } catch (error) {
            console.error('[Requests] cancelRequestEpic error:', error)
            resolve(
              update(
                cancelAction.id,
                error as BrowserError,
                REQUEST_STATUS_ERROR
              )
            )
          }
        })
      )
    })
  )

// Active jobs remain tracked; terminal orphan results can be reclaimed without
// canceling a transaction. Export callbacks retain their own records reference.
export const collectRequestsEpic: Epic<AnyAction, AnyAction, GlobalState> = (
  action$,
  state$
) =>
  action$.pipe(
    ofType(
      ADD,
      REMOVE,
      CLEAR_ALL,
      ENSURE_MAX_FRAMES,
      REQUEST_UPDATED,
      REQUEST_CANCELED
    ),
    mergeMap(() => {
      const state = state$.value
      const referenced = getReferencedRequests(state)
      const ids = Object.keys(state.requests).filter(
        id =>
          !referenced.has(id) &&
          !['pending', 'waiting', 'canceling'].includes(
            state.requests[id].status
          )
      )
      return ids.length ? [{ type: REQUESTS_RELEASED, ids }] : []
    })
  )

export function getReferencedRequests(
  state: Pick<GlobalState, 'frames'>
): Set<string> {
  const referenced = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string) => {
    if (visited.has(id)) return
    visited.add(id)
    state.frames?.byId[id]?.stack.forEach(frame => {
      if (frame.requestId) referenced.add(frame.requestId)
      frame.statements?.forEach(visit)
    })
  }
  state.frames?.allIds.forEach(visit)
  return referenced
}
