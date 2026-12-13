import CallSplit from '@mui/icons-material/CallSplit'
import Clear from '@mui/icons-material/Clear'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { RegisterType } from '@shared'
import { MouseEvent, useCallback } from 'react'
import { SCAN_COLOR } from './readGroupText'

/** What can be done with what a scan found, in the list and above its rows in the grid. */
const ScanGroupActions = meme(({ type }: { type: RegisterType }): JSX.Element => {
  const foundNothing = useDataZustand((z) => !z.scanGroups[type]?.rows.length)
  const scanning = useDataZustand((z) => z.clientState.scanningRegisters)

  // The row in the list takes a press as well.
  const keepFromRow = useCallback((event: MouseEvent): void => event.stopPropagation(), [])

  const convert = useCallback((): void => {
    void useClientZustand.getState().convertScanGroup(type)
  }, [type])
  const clear = useCallback((): void => {
    useDataZustand.getState().clearScanGroup(type)
  }, [type])

  return (
    <Box sx={{ display: 'flex', gap: 0.5 }} onClick={keepFromRow}>
      <Button
        size="small"
        variant="text"
        disabled={scanning || foundNothing}
        startIcon={<CallSplit />}
        onClick={convert}
        title="Make read groups of the addresses found"
        data-testid="scan-group-convert-btn"
        sx={{ py: 0, color: SCAN_COLOR }}
      >
        To groups
      </Button>
      <Button
        size="small"
        variant="text"
        disabled={scanning}
        startIcon={<Clear />}
        onClick={clear}
        title="Clear the scan results"
        data-testid="scan-group-clear-btn"
        sx={{ py: 0, color: SCAN_COLOR }}
      >
        Clear
      </Button>
    </Box>
  )
})

export default ScanGroupActions
