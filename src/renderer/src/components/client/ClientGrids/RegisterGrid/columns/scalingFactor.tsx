import { GridColDef } from '@mui/x-data-grid/models'
import { RegisterMapObject, scalableDataTypes } from '@shared'
import { ReactNode } from 'react'
import { GridPointRow } from '../gridRows'

export const scalingFactorColumn = (registerMap: RegisterMapObject): GridColDef<GridPointRow> => ({
  field: 'scalingFactor',
  headerName: 'Scale',
  width: 60,
  type: 'number',
  editable: true,
  valueGetter: (_, { address }): number => {
    const register = registerMap[address]
    if (!register?.scalingFactor) return 1
    return register.scalingFactor
  },
  renderCell: ({ value, row }): ReactNode | undefined => {
    // `registerMap` is the map the column was built from, so the store read
    // this replaced answered the same thing one render later at best.
    const dataType = registerMap[row.address]?.dataType
    return dataType && scalableDataTypes.includes(dataType) ? value : ''
  }
})
