import Search from '@mui/icons-material/Search'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import { SCAN_GROUP_ID } from '@renderer/components/client/ClientGrids/RegisterGrid/gridRows'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { useCallback } from 'react'
import { SCAN_BACKGROUND, SCAN_COLOR, scanGroupText } from './readGroupText'
import ScanGroupActions from './ScanGroupActions'

/** What the last scan of the type on screen found, above its read groups. */
const ScanGroupRow = meme((): JSX.Element | null => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const scanGroup = useDataZustand((z) => z.scanGroups[type])

  const showInGrid = useCallback((): void => {
    useLayoutZustand.getState().requestScrollToGroup(SCAN_GROUP_ID)
  }, [])

  if (!scanGroup) return null

  return (
    <Box
      data-testid="scan-group-row"
      onClick={showInGrid}
      sx={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 1,
        px: 1.5,
        py: 1,
        cursor: 'pointer',
        backgroundColor: SCAN_BACKGROUND
      }}
    >
      <Search fontSize="small" sx={{ color: SCAN_COLOR }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {/* The press of this button is the row's, as in `ReadGroupRow`. */}
        <ButtonBase
          disableRipple
          data-testid="scan-group-name"
          sx={{
            width: '100%',
            display: 'block',
            textAlign: 'left',
            '&.Mui-focusVisible': { outline: '1px solid', outlineColor: SCAN_COLOR }
          }}
        >
          <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
            Scan results
          </Typography>
          <Typography
            component="span"
            variant="caption"
            sx={{ display: 'block', color: SCAN_COLOR }}
          >
            {scanGroupText(scanGroup, addressBase)}
          </Typography>
        </ButtonBase>
        <ScanGroupActions type={type} />
      </Box>
    </Box>
  )
})

export default ScanGroupRow
