import { GridColDef } from '@mui/x-data-grid/models'
import { RegisterMapObject } from '@shared'
import { GridPointRow } from '../gridRows'

export const commentColumn = (registerMap: RegisterMapObject): GridColDef<GridPointRow> => ({
  field: 'comment',
  headerName: 'Comment',
  minWidth: 120,
  flex: 1,
  editable: true,
  valueGetter: (_, { address }): string | undefined => registerMap[address]?.comment
})
