import Box from '@mui/material/Box'
import { GridColDef } from '@mui/x-data-grid/models'
import { DataType } from '@shared'
import { GridPointRow } from '../gridRows'

const registerValueToString = (
  value: number | bigint
): { numberString: string; irrelevant: boolean } => {
  const numberString = value.toString(10)

  return { numberString, irrelevant: numberString === '0' }
}

export const valueColumn = (
  key: Exclude<DataType, 'none' | 'utf8' | 'bitmap' | 'unix' | 'datetime'>,
  width: number
): GridColDef<GridPointRow> => ({
  type: 'number',
  field: `word_${key}`,
  headerName: key.toUpperCase(),
  width,
  renderCell: ({ row }): JSX.Element | null => {
    const value = row.data?.words?.[key]
    if (value === undefined) return null

    const { numberString, irrelevant } = registerValueToString(value)

    return (
      <Box
        title={String(value)}
        sx={{
          opacity: irrelevant ? 0.25 : undefined,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis'
        }}
      >
        {numberString}
      </Box>
    )
  }
})
