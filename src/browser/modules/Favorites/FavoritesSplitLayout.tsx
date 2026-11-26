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
import { type ReactNode, useLayoutEffect, useRef } from 'react'

import { FAVORITES_MOBILE_QUERY, SplitLayout } from './favorites-dialog.styled'

interface FavoritesSplitLayoutProps {
  showDetail: boolean
  children: ReactNode
}

export default function FavoritesSplitLayout({
  showDetail,
  children
}: FavoritesSplitLayoutProps) {
  const ref = useRef<HTMLDivElement>(null)
  const previousDetail = useRef(showDetail)

  useLayoutEffect(() => {
    if (
      previousDetail.current !== showDetail &&
      window.matchMedia(FAVORITES_MOBILE_QUERY).matches
    ) {
      const pane = showDetail
        ? ref.current?.lastElementChild
        : ref.current?.firstElementChild
      pane
        ?.querySelector<HTMLElement>('[data-pane-focus]')
        ?.focus({ preventScroll: true })
    }
    previousDetail.current = showDetail
  }, [showDetail])

  return (
    <SplitLayout ref={ref} $showDetail={showDetail}>
      {children}
    </SplitLayout>
  )
}
