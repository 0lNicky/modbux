import { GridColDef } from '@mui/x-data-grid/models'
import { useClientZustand } from '@renderer/context/client.zustand'
import { isNumberRegister } from '@shared'
import { useMemo } from 'react'
import { addressColumn } from './address'
import { bitColumn } from './bit'
import { dataTypeColumn } from './dataType'
import { scalingFactorColumn } from './scalingFactor'
import { hexColumn } from './hex'
import { binaryColumn } from './binary'
import { valueColumn } from './value'
import { commentColumn } from './comment'
import { controlColumn } from './control'
import { writeActionColumn } from './write'
import { interpolationColumn } from './interpolation'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { bitmapValueColumn } from './bitmapValueColumn'
import { GridPointRow, GridRow } from '../gridRows'
import { ClientColumn } from './clientColumns'
import { overGroups } from './overGroups'

//
//
// COLUMNS
const useRegisterGridColumns = (): GridColDef<GridRow>[] => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const registerMap = useClientZustand((z) => z.registerMapping[type])

  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const advanced = useClientZustand((z) => z.registerConfig.advancedMode)
  const show64Bit = useClientZustand((z) => z.registerConfig.show64BitValues)

  const showRaw = useLayoutZustand((z) => z.showClientRawValues)
  const choices = useLayoutZustand((z) => z.clientColumns[type])

  return useMemo(() => {
    const registers16Bit = isNumberRegister(type)

    /** The column, unless the View menu took it away. */
    const chosen = (
      name: ClientColumn,
      column: GridColDef<GridPointRow>
    ): GridColDef<GridPointRow>[] => (choices[name] === false ? [] : [column])

    const columns: GridColDef<GridPointRow>[] = [addressColumn(addressBase)]

    if (!registers16Bit) {
      columns.push(bitColumn)
    }

    if (registers16Bit) {
      columns.push(
        ...chosen('dataType', dataTypeColumn(registerMap)),
        bitmapValueColumn(registerMap, showRaw),
        ...chosen('scalingFactor', scalingFactorColumn(registerMap)),
        ...chosen('interpolation', interpolationColumn(type)),
        ...chosen('hex', hexColumn(registerMap)),
        ...chosen('binary', binaryColumn)
      )
    }

    // Advanced mode columns
    if (advanced && registers16Bit) {
      columns.push(
        valueColumn('int16', 70),
        valueColumn('uint16', 70),
        valueColumn('int32', 100),
        valueColumn('uint32', 100),
        valueColumn('float', 100)
      )
    }

    // Show 64 bit columns only in advanced mode, these are not very common, but they are there
    if (advanced && show64Bit && registers16Bit) {
      columns.push(
        valueColumn('int64', 160),
        valueColumn('uint64', 160),
        valueColumn('double', 160)
      )
    }

    columns.push(...chosen('comment', commentColumn(registerMap)))

    if (type === 'holding_registers') columns.push(...chosen('write', writeActionColumn))
    if (type === 'coils') columns.push(...chosen('control', controlColumn))

    return columns.map(overGroups)
  }, [type, addressBase, advanced, show64Bit, registerMap, showRaw, choices])
}

export default useRegisterGridColumns
