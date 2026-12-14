import Box from '@mui/material/Box'
import { GridColDef } from '@mui/x-data-grid/models'
import { useDataZustand } from '@renderer/context/data.zustand'
import { RegisterMapObject, registerWidth, utf8Width } from '@shared'
import { GridPointRow } from '../gridRows'
import { rangeOfGroup } from './rangeOfGroup'

/** How many registers of its group the value at a row takes. */
const widthOf = ({ groupId, address }: GridPointRow, registerMap: RegisterMapObject): number => {
  const dataType = registerMap[address]?.dataType ?? 'none'
  if (dataType !== 'utf8') return registerWidth(dataType)
  const range = rangeOfGroup(groupId)
  return range ? utf8Width(address, registerMap, range) : 1
}

/**
 * The registers of a point as they came in, such as `3F80 0000`. A value the
 * group cuts short shows the registers the group has.
 *
 * They are read from the store, because `mappedPointsOnly` leaves the registers
 * after the first out of the grid. A scan keeps no register that reads zero, so
 * a row it found shows its own register alone.
 */
const pointHex = (row: GridPointRow, registerMap: RegisterMapObject): string | undefined => {
  const { groupId, address, data } = row
  if (!data) return undefined
  const width = data.isScanned ? 1 : widthOf(row, registerMap)
  if (width === 1) return data.hex.toUpperCase()

  return (useDataZustand.getState().groupRows[groupId] ?? [])
    .filter(({ id }) => id >= address && id < address + width)
    .map(({ hex }) => hex.toUpperCase())
    .join(' ')
}

export const hexColumn = (
  registerMap: RegisterMapObject
): GridColDef<GridPointRow, string | undefined> => ({
  field: 'hex',
  headerName: 'HEX',
  width: 90,
  valueGetter: (_, row) => pointHex(row, registerMap),
  renderCell: ({ value }) => (
    <Box
      component="span"
      title={value}
      sx={(theme) => ({
        fontFamily: 'monospace',
        color: theme.palette.primary.light
      })}
    >
      {value}
    </Box>
  )
})
