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
import { v4 as uuidv4 } from 'uuid'

import reducer, * as favorites from './favoritesDuck'

describe('favorites reducer', () => {
  test('should allow id to be injected when adding a favorite', () => {
    const nextState = reducer([], favorites.addFavorite('bar', 'foo'))
    expect(nextState.length).toBe(1)

    const actual = nextState[0]
    expect(actual.id).toEqual('foo')
    expect(actual.content).toEqual('bar')
  })
  test('should generate an id when adding a favorite and only passing cmd value', () => {
    const nextState = reducer([], favorites.addFavorite('bar'))
    expect(nextState.length).toBe(1)

    const actual = nextState[0]
    expect(actual.id).not.toBeFalsy()
    expect(actual.content).toEqual('bar')
  })

  test('should update state for favorites when favorite is removed and only one item is in the list', () => {
    const nextState = reducer(
      [{ id: 'a', content: 'foo' }],
      favorites.removeFavorites(['a'])
    )
    expect(nextState).toEqual([])
  })

  test('should update state for favorites when favorite is removed when there is more than one item in the list', () => {
    const favoriteScript1 = {
      id: uuidv4(),
      content: 'match (n) return n limit 1'
    }
    const favoriteScript2 = {
      id: uuidv4(),
      content: 'match (a) return a'
    }
    const favoriteScript3 = {
      id: uuidv4(),
      content: 'match (a) return a'
    }
    const initialState = [favoriteScript1, favoriteScript2, favoriteScript3]
    const nextState = reducer(
      initialState,
      favorites.removeFavorite(favoriteScript2.id)
    )
    expect(nextState).toEqual([favoriteScript1, favoriteScript3])
  })
  test('should return favorite by id', () => {
    const script = {
      id: uuidv4(),
      content: 'match (n) return n limit 1'
    }

    const nextState = reducer([script], favorites.addFavorite('foo', 'b'))
    expect(favorites.getFavorite(nextState, script.id)).toEqual(script)
    expect(favorites.getFavorite(nextState, 'b')).toEqual({
      id: 'b',
      content: 'foo'
    })
  })
  test('edits the name and content together, preserving folder and other favorites', () => {
    const first = {
      id: 'a',
      content: '// Legacy name\nRETURN 1',
      folder: 'reports'
    }
    const second = { id: 'b', content: 'RETURN 2' }
    const initialState = [first, second]
    const action = favorites.editFavorite(
      'a',
      'New name',
      '// A query comment\nRETURN 3'
    )
    const next = reducer(initialState, action)

    expect(next[0]).toEqual({
      ...first,
      name: 'New name',
      content: '// A query comment\nRETURN 3'
    })
    expect(next[1]).toBe(second)
    expect(reducer([second], action)).toEqual([second])
  })

  test('should update favorite by id', () => {
    const favoriteScript1 = {
      id: uuidv4(),
      content: 'match (n) return n limit 1'
    }
    const favoriteScript2 = {
      id: uuidv4(),
      content: 'match (a) return a'
    }
    const initialState = [favoriteScript1, favoriteScript2]
    const newContent = '//Foobar'
    const nextState = reducer(
      initialState,
      favorites.updateFavoriteContent(favoriteScript1.id, newContent)
    )
    expect(favorites.getFavorite(nextState, favoriteScript1.id)).toEqual({
      ...favoriteScript1,
      content: newContent
    })
    expect(favorites.getFavorite(nextState, favoriteScript2.id)).toEqual(
      favoriteScript2
    )
  })
})

describe('favorites actions', () => {
  test('should handle loading favorites', () => {
    const favs = [{ id: 'abc', content: 'abc' }]
    const expected = {
      type: favorites.LOAD_FAVORITES,
      favorites: favs
    }
    expect(favorites.loadFavorites(favs)).toEqual(expected)
  })
  test('should handle removing favorite', () => {
    const id = uuidv4()
    const expected = {
      type: favorites.REMOVE_FAVORITE,
      id
    }
    expect(favorites.removeFavorite(id)).toEqual(expected)
  })
})
