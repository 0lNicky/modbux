import { GridColDef } from '@mui/x-data-grid/models'
import { DataType, DataTypeSchema, RegisterMapObject } from '@shared'
import { GridPointRow } from '../gridRows'

export const dataTypeColumn = (registerMap: RegisterMapObject): GridColDef<GridPointRow> => ({
  field: 'dataType',
  headerName: 'Data Type',
  width: 80,
  type: 'singleSelect',
  editable: true,
  valueGetter: (_, { address }): DataType | undefined => {
    const register = registerMap[address]
    if (!register) return 'none'
    return register.dataType
  },
  valueOptions: DataTypeSchema.options.map((value) => ({ value, label: value.toUpperCase() })),
  renderCell: ({ value }) => (value === 'none' ? '' : value ? value.toUpperCase() : undefined)
})
