import Box from '@mui/material/Box'
import { GridColDef } from '@mui/x-data-grid/models'
import { RegisterConfig } from '@shared'
import { GridPointRow } from '../gridRows'

export const addressColumn = (
  addressBase: RegisterConfig['addressBase']
): GridColDef<GridPointRow, number> => ({
  field: 'id',
  filterable: false,
  hideable: false,
  headerName: `Address (${addressBase}-based)`,
  width: 130,
  valueGetter: (_, { address }) => address + Number(addressBase),
  renderCell: ({ value }) => <Box sx={{ fontWeight: 'bold', fontFamily: 'monospace' }}>{value}</Box>
})
