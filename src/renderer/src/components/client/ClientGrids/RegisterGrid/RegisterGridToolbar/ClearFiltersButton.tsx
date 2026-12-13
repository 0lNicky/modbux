import FilterAltOff from '@mui/icons-material/FilterAltOff'
import IconButton from '@mui/material/IconButton'
import { useGridApiContext } from '@mui/x-data-grid'
import {
  gridFilterActiveItemsSelector,
  gridFilterModelSelector,
  useGridSelector
} from '@mui/x-data-grid/hooks'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useCallback } from 'react'

const ClearFiltersButton = meme((): JSX.Element | null => {
  const apiRef = useGridApiContext()
  // Active items rather than the model: opening the filter panel already puts
  // an empty item in the model, and a form nobody has typed in yet is not a
  // filter the user would want a button to clear.
  const activeItems = useGridSelector(apiRef, gridFilterActiveItemsSelector)

  const handleClear = useCallback(() => {
    apiRef.current?.setFilterModel({ ...gridFilterModelSelector(apiRef), items: [] })
  }, [apiRef])

  if (activeItems.length === 0) return null

  return (
    <IconButton
      data-testid="clear-filters-btn"
      aria-label="Clear filters"
      title="Clear filters"
      size="small"
      color="warning"
      onClick={handleClear}
    >
      <FilterAltOff />
    </IconButton>
  )
})

export default ClearFiltersButton
