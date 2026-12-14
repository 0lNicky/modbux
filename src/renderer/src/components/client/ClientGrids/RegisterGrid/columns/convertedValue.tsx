import { GridColDef, GridRenderCellParams } from '@mui/x-data-grid/models'
import { engineeringValue, RegisterMapObject } from '@shared'
import { GridPointRow } from '../gridRows'
import { rangeOfRow } from './rangeOfGroup'

/**
 * What a value cell shows, error included. `bitmapValueColumn` renders the same
 * cell for every row it does not turn into an expand toggle, and calling this
 * is how it says so.
 *
 * A number is the ordinary answer here: `getConvertedValue` rounds one and
 * `valueFormatter` passes it through, and `formattedValue` is `any`, so the
 * return type is the only place that says so.
 */
export const renderConvertedValue = (
  params: GridRenderCellParams<GridPointRow>
): JSX.Element | string | number => {
  const error = params.row.data?.error
  if (error) {
    return (
      <span style={{ color: 'var(--mui-palette-error-main)' }} title={error}>
        {error}
      </span>
    )
  }
  return params.formattedValue
}

export const convertedValueColumn = (
  registerMap: RegisterMapObject,
  showRaw: boolean
): GridColDef<GridPointRow> => ({
  field: 'value',
  hideable: false,
  type: 'string',
  headerName: 'Value',
  width: 160,
  renderCell: renderConvertedValue,
  valueGetter: (_, row): number | string | undefined =>
    getConvertedValue(row, registerMap, showRaw),
  valueFormatter: (v) => (v !== undefined ? v : '')
})

/**
 * The value a cell reads, scaled and interpolated. `bitmapValueColumn` hands
 * every row that is not a bitmap back to this, and it takes the map and the
 * raw flag rather than reaching into the column it builds on.
 *
 * The conversion is `engineeringValue` in `@shared`, which main can call on the
 * rows of its own read. Only a utf8 string needs the range of its row.
 */
export const getConvertedValue = (
  row: GridPointRow,
  registerMap: RegisterMapObject,
  showRaw: boolean
): number | string | undefined => {
  const { address, data } = row
  if (!data) return undefined
  const range = registerMap[address]?.dataType === 'utf8' ? rangeOfRow(row) : undefined
  return engineeringValue(data, registerMap, range, showRaw)
}
