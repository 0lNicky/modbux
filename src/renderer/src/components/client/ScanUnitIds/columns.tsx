import { GridColDef } from '@mui/x-data-grid/models'
import { RegisterType, ScanUnitIDResult } from '@shared'
import { useMemo } from 'react'
import { useScanUnitIdZustand } from './scanUnitIds.zustand'
import Box from '@mui/material/Box'

type ScanOutcome = 'answered' | 'refused' | 'gateway' | 'silent' | 'unasked'

const outcomeOf = (row: ScanUnitIDResult, type: RegisterType): ScanOutcome => {
  if (row.registerTypes.includes(type)) return 'answered'
  if (row.refusedRegisterTypes.includes(type)) return 'refused'
  if (row.gatewayErrors?.some((error) => error.registerType === type)) return 'gateway'
  return row.requestedRegisterTypes.includes(type) ? 'silent' : 'unasked'
}

const OUTCOME_LABEL: Record<ScanOutcome, string> = {
  answered: 'OK',
  refused: 'EXCEPTION',
  gateway: 'GATEWAY',
  silent: 'NO REPLY',
  unasked: ''
}

/** The class the grid paints the cell with. Styled where the grid is built. */
const outcomeClass = (outcome: ScanOutcome): string =>
  outcome === 'unasked' ? '' : `scan-${outcome}`

const unitIdColumn: GridColDef<ScanUnitIDResult, number, number> = {
  field: 'id',
  headerName: 'Unit ID',
  hideable: false,
  width: 60,
  disableColumnMenu: true
}

const typeColumn = (registerType: RegisterType, name: string): GridColDef<ScanUnitIDResult> => ({
  field: registerType,
  headerName: name,
  disableColumnMenu: false,
  width: 100,
  type: 'singleSelect',
  valueOptions: [
    { value: 'answered', label: OUTCOME_LABEL.answered },
    { value: 'refused', label: OUTCOME_LABEL.refused },
    { value: 'gateway', label: OUTCOME_LABEL.gateway },
    { value: 'silent', label: OUTCOME_LABEL.silent }
  ],
  valueGetter: (_, row): ScanOutcome | null => {
    const outcome = outcomeOf(row, registerType)
    return outcome === 'unasked' ? null : outcome
  },
  cellClassName: ({ row }) => outcomeClass(outcomeOf(row, registerType))
})

const FUNCTION_CODE: Record<string, string> = {
  coils: 'FC1',
  discrete_inputs: 'FC2',
  holding_registers: 'FC3',
  input_registers: 'FC4'
}

const errorColumn: GridColDef<ScanUnitIDResult> = {
  field: 'errorMessage',
  headerName: 'Error',
  flex: 1,
  minWidth: 150,
  disableColumnMenu: true,
  renderCell: ({ value, row }) =>
    value === null ? null : (
      <Box sx={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        {Object.entries(value).map(([type, message]) =>
          String(message).length === 0 ? null : (
            <Box
              key={type}
              sx={(theme) => ({
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                color:
                  outcomeOf(row, type as RegisterType) === 'refused'
                    ? theme.palette.warning.main
                    : theme.palette.error.main
              })}
            >
              <span>{FUNCTION_CODE[type]}:</span>
              <span>{String(message)}</span>
            </Box>
          )
        )}
      </Box>
    )
}

const useScanUnitIdColumns = (): GridColDef<ScanUnitIDResult>[] => {
  const registerTypes = useScanUnitIdZustand((z) => z.registerTypes)

  return useMemo(() => {
    const newColumns = [unitIdColumn]

    if (registerTypes.includes('coils')) newColumns.push(typeColumn('coils', 'Coils'))
    if (registerTypes.includes('discrete_inputs'))
      newColumns.push(typeColumn('discrete_inputs', 'Inputs'))
    if (registerTypes.includes('input_registers'))
      newColumns.push(typeColumn('input_registers', 'Input Reg.'))
    if (registerTypes.includes('holding_registers'))
      newColumns.push(typeColumn('holding_registers', 'Holding'))

    newColumns.push(errorColumn)

    return newColumns
  }, [registerTypes])
}

export default useScanUnitIdColumns
