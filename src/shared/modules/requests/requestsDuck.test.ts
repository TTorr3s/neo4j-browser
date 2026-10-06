import { BehaviorSubject, Subject } from 'rxjs'

import reducer, {
  REQUESTS_RELEASED,
  cancel,
  collectRequestsEpic,
  send,
  update
} from './requestsDuck'
import { GlobalState } from 'shared/globalState'
import { CLEAR_ALL } from 'shared/modules/frames/framesDuck'

test('completion and confirmed cancellation are terminal; late events cannot recreate collected requests', () => {
  let state = reducer(undefined, send('A'))
  state = reducer(state, cancel('A'))
  state = reducer(state, update('A', null, 'success'))
  expect(reducer(state, cancel('A'))).toBe(state)
  state = reducer(state, { type: REQUESTS_RELEASED, ids: ['A'] })
  expect(reducer(state, update('A', null, 'success'))).toBe(state)
  let other = reducer(undefined, send('B'))
  other = reducer(other, update('B', null, 'canceled'))
  expect(reducer(other, update('B', null, 'success'))).toBe(other)
})

test('collection keeps active jobs, pinned stacks and script children', () => {
  const actions = new Subject<any>()
  const state = new BehaviorSubject({
    requests: {
      orphan: { status: 'success' },
      active: { status: 'pending' },
      past: { status: 'success' },
      child: { status: 'success' }
    },
    frames: {
      allIds: ['pinned'],
      byId: {
        pinned: {
          isPinned: true,
          stack: [{ requestId: 'past', statements: ['childFrame'] }]
        },
        childFrame: { stack: [{ requestId: 'child' }] }
      }
    }
  } as unknown as GlobalState)
  const results: any[] = []
  const subscription = collectRequestsEpic(
    actions as any,
    state as any,
    undefined as any
  ).subscribe(action => results.push(action))
  actions.next({ type: CLEAR_ALL })
  expect(results).toEqual([{ type: REQUESTS_RELEASED, ids: ['orphan'] }])
  subscription.unsubscribe()
})
