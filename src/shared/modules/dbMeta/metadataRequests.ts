interface MetadataStore<State, Action> {
  getState: () => State
  dispatch: (action: Action) => void
}

// Freeze the execution context for asynchronous metadata queries. A response
// can publish only while its database and connection generation are current.
export function scopeMetadataStore<State, Action>(
  store: MetadataStore<State, Action>,
  context: (state: State) => string
): MetadataStore<State, Action> {
  const snapshot = store.getState()
  const key = context(snapshot)
  return {
    getState: () => snapshot,
    dispatch: action => {
      if (context(store.getState()) === key) store.dispatch(action)
    }
  }
}

const inFlight = new Map<string, Promise<unknown>>()
export function metadataGroup(
  key: string,
  load: () => Promise<unknown>
): Promise<unknown> {
  const existing = inFlight.get(key)
  if (existing) return existing
  const promise = load().finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, promise)
  return promise
}
