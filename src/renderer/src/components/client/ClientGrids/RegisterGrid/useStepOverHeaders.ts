import { useGridApiRef } from '@mui/x-data-grid'
import { gridExpandedSortedRowIdsSelector, gridPageSizeSelector } from '@mui/x-data-grid/hooks'
import { useEffect } from 'react'
import { GridRow } from './gridRows'

/**
 * Moves the focus on to the next point when a key brings it to a group's
 * header.
 *
 * A header draws no cell, so the grid has nothing to focus there and the keys
 * stop working. On the focus rather than on the keys, because the arrows, the
 * page keys and the Enter that ends an edit all get there.
 */
export const useStepOverHeaders = (apiRef: ReturnType<typeof useGridApiRef>): void => {
  useEffect(() => {
    const api = apiRef.current
    if (!api) return
    // The row the focus came from, undefined when it came from the column titles.
    let from: string | undefined

    const stopCells = api.subscribeEvent('cellFocusIn', ({ id, field }) => {
      if (api.getRow<GridRow>(id)?.kind !== 'header') {
        from = String(id)
        return
      }

      const ids = gridExpandedSortedRowIdsSelector(apiRef)
      const pageSize = gridPageSizeSelector(apiRef)
      const header = ids.indexOf(id)
      const firstOnPage = header - (header % pageSize)
      const isPoint = (rowId: (typeof ids)[number]): boolean =>
        api.getRow<GridRow>(rowId)?.kind === 'point'
      const above = ids.slice(firstOnPage, header).findLast(isPoint)
      const below = ids.slice(header, firstOnPage + pageSize).find(isPoint)

      const goingUp = from !== undefined && ids.indexOf(from) > header
      if (goingUp && above === undefined) {
        api.setColumnHeaderFocus(field)
        return
      }
      const next = goingUp ? above : (below ?? above)
      if (next === undefined) return
      api.scrollToIndexes({ rowIndex: ids.indexOf(next) })
      api.setCellFocus(next, field)
    })
    const stopTitles = api.subscribeEvent('columnHeaderFocus', () => {
      from = undefined
    })

    return (): void => {
      stopCells()
      stopTitles()
    }
  }, [apiRef])
}
