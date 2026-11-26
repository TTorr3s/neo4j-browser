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
import {
  ClientSettings,
  initialClientSettings
} from '../modules/dbMeta/dbMetaDuck'
import { BEARDED_OLED_THEME } from '../modules/settings/settingsDuck'
import { HistoryEntry, HistoryState } from './historyStorage'
import * as ls from './localstorage'

describe('localstorage', () => {
  test('getItem return items', () => {
    // Given
    const givenKey = 'myKey' as ls.LocalStorageKey
    const givenVal = 'myVal'
    const storage = {
      getItem: (key: string) => {
        expect(key).toEqual(ls.keyPrefix + givenKey)
        return JSON.stringify(givenVal)
      }
    } as Storage
    ls.setStorage(storage)

    // When
    const response = ls.getItem(givenKey)

    // Then
    expect(response).toEqual(givenVal)
  })

  test('setItem sets items', () => {
    // Given
    const givenKey = 'myKey'
    const givenVal = 'myVal'
    const storage = {
      setItem: (key, val) => {
        expect(key).toEqual(ls.keyPrefix + givenKey)
        expect(val).toEqual(JSON.stringify(givenVal))
      }
    } as Storage
    ls.setStorage(storage)

    // When
    const response = ls.setItem(givenKey, givenVal)

    // Then
    expect(response).toBeTruthy()
  })

  test('should fetch items from storage based on key input', () => {
    // Given
    const keys = ['key1', 'key2', 'key3'] as unknown as ls.LocalStorageKey[]
    const vals = {
      key1: 'hello',
      key2: [1, 2, 3]
    }
    const storage = {
      getItem: key => {
        return JSON.stringify(
          vals[key.substring(ls.keyPrefix.length) as 'key1' | 'key2']
        )
      }
    } as Storage
    ls.applyKeys(...keys)
    ls.setStorage(storage)

    // When
    const response = ls.getAll()

    // Then
    expect(response).toEqual(vals)
  })

  it('returns "settings" with the playImplicitInitCommands flag set true', () => {
    ls.applyKeys('settings')
    ls.setStorage({
      getItem: () => JSON.stringify({})
    } as Partial<Storage> as Storage)

    expect(ls.getAll()).toEqual(
      expect.objectContaining({
        settings: { playImplicitInitCommands: true }
      })
    )
  })

  it('restores previously stored folders if saving an import exceeds storage quota', () => {
    const previous = {
      folders: [{ id: 'old-folder', name: 'Existing' }],
      documents: [{ id: 'old-favorite', content: 'RETURN 1' }]
    }
    const persisted = new Map([
      ['neo4j.folders', JSON.stringify(previous.folders)],
      ['neo4j.documents', JSON.stringify(previous.documents)]
    ])
    ls.setStorage({
      getItem: key => persisted.get(key) ?? null,
      setItem: (key, value) => {
        if (key === 'neo4j.documents') {
          throw new DOMException('Storage is full', 'QuotaExceededError')
        }
        persisted.set(key, value)
      }
    } as Storage)

    expect(
      ls.persistFavoriteChanges(previous, {
        folders: [...previous.folders, { id: 'new-folder', name: 'New' }],
        documents: [
          ...previous.documents,
          { id: 'new-favorite', content: 'RETURN 2' }
        ]
      })
    ).toBe(false)
    expect(persisted.get('neo4j.folders')).toBe(
      JSON.stringify(previous.folders)
    )
    expect(persisted.get('neo4j.documents')).toBe(
      JSON.stringify(previous.documents)
    )
  })

  describe('localstorage redux middleware', () => {
    beforeEach(() => {
      jest.useFakeTimers()
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('persists selected theme presets in settings', () => {
      const setItemMock = jest.fn()
      ls.applyKeys('settings')
      ls.setStorage({
        setItem: setItemMock
      } as Partial<Storage> as Storage)

      const store = {
        getState: () => ({ settings: { theme: BEARDED_OLED_THEME } }),
        dispatch: jest.fn()
      }
      const next = jest.fn(action => action)

      ls.createReduxMiddleware()(store)(next)({ type: 'settings updated' })
      jest.runAllTimers()

      expect(setItemMock).toHaveBeenCalledWith(
        'neo4j.settings',
        JSON.stringify({ theme: BEARDED_OLED_THEME })
      )
    })

    const createAndInvokeMiddlewareWithRetainConnectionFlag = (
      retain: boolean,
      edition = 'enterprise'
    ) => {
      const setItemMock = jest.fn()
      ls.applyKeys('connections')
      ls.setStorage({
        setItem: setItemMock
      } as Partial<Storage> as Storage)

      const metaSettings: ClientSettings = {
        ...initialClientSettings,
        retainConnectionCredentials: retain
      }
      const state = {
        connections: {
          connectionsById: { $$discovery: { password: 'secret password' } }
        },
        meta: {
          server: {
            edition
          },
          settings: metaSettings
        }
      }

      const store = {
        getState: () => state,
        dispatch: jest.fn()
      }
      const next = jest.fn(action => action)
      const action = { type: 'some action' }

      ls.createReduxMiddleware()(store)(next)(action)
      jest.runAllTimers()

      return setItemMock
    }

    it('removes passwords from connection data if browser.retain_connection_credentials is false', () => {
      const setItemMock =
        createAndInvokeMiddlewareWithRetainConnectionFlag(false)

      expect(setItemMock).toHaveBeenCalledWith(
        'neo4j.connections',
        JSON.stringify({
          connectionsById: { $$discovery: { password: '' } }
        })
      )
    })

    it('retains passwords in connection data if browser.retain_connection_credentials is true', () => {
      const setItemMock =
        createAndInvokeMiddlewareWithRetainConnectionFlag(true)

      expect(setItemMock).toHaveBeenCalledWith(
        'neo4j.connections',
        JSON.stringify({
          connectionsById: { $$discovery: { password: 'secret password' } }
        })
      )
    })

    // Helper to create a HistoryState
    const createHistoryState = (
      queries: string[],
      storageMode: 'indexeddb' | 'localstorage' = 'indexeddb'
    ): HistoryState => ({
      cache: queries.map((query, index) => ({
        id: index,
        query,
        timestamp: Date.now()
      })),
      totalCount: queries.length,
      storageMode,
      isLoading: false,
      error: null
    })

    const existingHistory = ['history item']

    const createAndInvokeMiddlewareWithRetainHistoryFlag = ({
      retain = false,
      edition = 'enterprise',
      version = '4.3.0',
      storageMode = 'localstorage' as 'indexeddb' | 'localstorage'
    }: {
      retain?: boolean
      edition?: string
      version?: string
      storageMode?: 'indexeddb' | 'localstorage'
    }) => {
      const setItemMock = jest.fn()
      ls.applyKeys('history')
      ls.setStorage({
        setItem: setItemMock
      } as Partial<Storage> as Storage)

      const metaSettings: ClientSettings = {
        ...initialClientSettings,
        retainEditorHistory: retain
      }
      const state = {
        history: createHistoryState(existingHistory, storageMode),
        meta: {
          server: {
            version,
            edition
          },
          settings: metaSettings
        },
        connections: {
          connectionsById: { $$discovery: { password: 'secret password' } }
        }
      }

      const store = {
        getState: () => state,
        dispatch: jest.fn()
      }
      const next = jest.fn(action => action)
      const action = { type: 'some action' }

      ls.createReduxMiddleware()(store)(next)(action)
      jest.runAllTimers()

      return setItemMock
    }

    describe('when in localStorage mode', () => {
      it('removes history from data if browser.retain_editor_history is false', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          retain: false,
          storageMode: 'localstorage'
        })

        expect(setItemMock).toHaveBeenCalledWith(
          'neo4j.history',
          JSON.stringify([])
        )
      })

      it('retains history from data if browser.retain_editor_history is true', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          retain: true,
          storageMode: 'localstorage'
        })

        expect(setItemMock).toHaveBeenCalledWith(
          'neo4j.history',
          JSON.stringify(existingHistory)
        )
      })

      it('removes history from data if browser.retain_editor_history is undefined and server version is >= 4.3.0', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          storageMode: 'localstorage'
        })

        expect(setItemMock).toHaveBeenCalledWith(
          'neo4j.history',
          JSON.stringify([])
        )
      })

      it('retains history from data if browser.retain_editor_history is undefined and server version is < 4.3.0', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          version: '4.2.0',
          storageMode: 'localstorage'
        })

        expect(setItemMock).toHaveBeenCalledWith(
          'neo4j.history',
          JSON.stringify(existingHistory)
        )
      })

      it('retains history from data if browser.retain_editor_history is undefined and server edition is not enterprise', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          edition: 'community',
          storageMode: 'localstorage'
        })

        expect(setItemMock).toHaveBeenCalledWith(
          'neo4j.history',
          JSON.stringify(existingHistory)
        )
      })
    })

    describe('when in IndexedDB mode', () => {
      it('does not sync history to localStorage (IndexedDB handles it)', () => {
        const setItemMock = createAndInvokeMiddlewareWithRetainHistoryFlag({
          retain: true,
          storageMode: 'indexeddb'
        })

        // Should not have called setItem with 'neo4j.history'
        const historyCall = setItemMock.mock.calls.find(
          (call: [string, string]) => call[0] === 'neo4j.history'
        )
        expect(historyCall).toBeUndefined()
      })
    })
  })
})
