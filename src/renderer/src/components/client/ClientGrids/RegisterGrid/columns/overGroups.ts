import {
  getGridNumericOperators,
  getGridSingleSelectOperators,
  getGridStringOperators
} from '@mui/x-data-grid/colDef'
import { GridColDef, GridFilterOperator } from '@mui/x-data-grid/models'
import { GridPointRow, GridRow } from '../gridRows'

/** What the grid filters a column with, by column type, when it names nothing. */
const operatorsOf = ({ type }: GridColDef<GridPointRow>): readonly GridFilterOperator[] => {
  if (type === 'number') return getGridNumericOperators()
  if (type === 'singleSelect') return getGridSingleSelectOperators()
  return getGridStringOperators()
}

const passingHeaders = (operator: GridFilterOperator): GridFilterOperator => ({
  ...operator,
  getApplyFilterFn: (item, column): ReturnType<GridFilterOperator['getApplyFilterFn']> => {
    const passes = operator.getApplyFilterFn(item, column)
    if (!passes) return null
    return (value, row: GridRow, ...rest) => row.kind === 'header' || passes(value, row, ...rest)
  }
})

/**
 * A column written for points, for a grid that holds header rows as well.
 *
 * A header draws no cell, but the grid still asks each column for its value
 * when it filters. Headers pass every filter, because the points that are left
 * would otherwise not say which group they are in, or that it failed.
 */
export const overGroups = (column: GridColDef<GridPointRow>): GridColDef<GridRow> => {
  const { valueGetter } = column
  return {
    ...column,
    ...(valueGetter && {
      valueGetter: (value, row, ...rest) =>
        row.kind === 'header'
          ? undefined
          : valueGetter(value as never, row, ...(rest as [never, never]))
    }),
    ...(column.filterable !== false &&
      column.type !== 'actions' && { filterOperators: operatorsOf(column).map(passingHeaders) })
  } as GridColDef<GridRow>
}
