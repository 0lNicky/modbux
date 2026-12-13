import Search from '@mui/icons-material/Search'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { alpha, Theme } from '@mui/material/styles'
import { GridRowProps } from '@mui/x-data-grid/components'
import ReadGroupStatusIcon, {
  ReadGroupMark
} from '@renderer/components/client/ReadGroupList/ReadGroupStatusIcon'
import {
  READ_GROUP_STATUS_COLORS,
  readGroupRangeText,
  readGroupStatusText,
  SCAN_BACKGROUND,
  SCAN_COLOR,
  scanGroupText
} from '@renderer/components/client/ReadGroupList/readGroupText'
import ScanGroupActions from '@renderer/components/client/ReadGroupList/ScanGroupActions'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { ReactNode } from 'react'

const background = (mark: ReadGroupMark, { palette }: Theme): string => {
  if (mark === 'exception' || mark === 'error') return alpha(palette.error.main, 0.2)
  if (mark === 'timeout') return alpha(palette.warning.main, 0.2)
  return alpha(palette.primary.main, 0.1)
}

type HeaderPlace = Pick<GridRowProps, 'rowId' | 'index' | 'rowHeight' | 'columnsTotalWidth'>

interface HeaderBarProps extends HeaderPlace {
  testId: string
  outcome?: ReadGroupMark
  background: (theme: Theme) => string
  children: ReactNode
}

/**
 * A row across all columns.
 *
 * Not a `GridRow`, so it has no `MuiDataGrid-row` class and the grid's own row
 * handlers do not see it.
 */
const HeaderBar = meme(
  ({
    rowId,
    index,
    rowHeight,
    columnsTotalWidth,
    testId,
    outcome,
    background: backgroundOf,
    children
  }: HeaderBarProps): JSX.Element => (
    <Box
      role="row"
      data-id={rowId}
      data-rowindex={index}
      data-testid={testId}
      data-outcome={outcome}
      sx={(theme) => ({
        flexShrink: 0,
        height: rowHeight,
        minWidth: '100%',
        width: columnsTotalWidth,
        background: backgroundOf(theme)
      })}
    >
      {/* Stays in view while the columns scroll sideways. */}
      <Box
        role="gridcell"
        sx={{
          position: 'sticky',
          left: 0,
          width: 'fit-content',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1,
          whiteSpace: 'nowrap'
        }}
      >
        {children}
      </Box>
    </Box>
  )
)

interface GroupHeaderRowProps extends HeaderPlace {
  groupId: string
}

/** The row above a group's points: which group it is, and how its last read went. */
const GroupHeaderRow = meme(({ groupId, ...place }: GroupHeaderRowProps): JSX.Element | null => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const index = useClientZustand((z) =>
    z.readGroups[z.registerConfig.type].findIndex(({ id }) => id === groupId)
  )
  const group = useClientZustand((z) => z.readGroups[z.registerConfig.type][index])
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const status = useDataZustand((z) => z.groupStatuses[groupId])
  const mark: ReadGroupMark = status?.outcome ?? 'unread'

  // The grid draws its old rows once more after a group is deleted.
  if (!group) return null

  return (
    <HeaderBar
      {...place}
      testId={`group-header-${index}`}
      outcome={mark}
      background={(theme) => background(mark, theme)}
    >
      <ReadGroupStatusIcon mark={mark} />
      <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
        {group.name}
      </Typography>
      <Typography component="span" variant="caption" color="textSecondary">
        {readGroupRangeText(type, group, addressBase)}
      </Typography>
      {group.byteOrder && (
        <Typography
          component="span"
          variant="caption"
          color="textSecondary"
          sx={{ fontFamily: 'monospace' }}
        >
          {group.byteOrder}
        </Typography>
      )}
      <Typography
        component="span"
        variant="caption"
        sx={{ color: READ_GROUP_STATUS_COLORS[mark] }}
        title={status?.message}
        data-testid={`group-header-status-${index}`}
      >
        {readGroupStatusText(status)}
      </Typography>
    </HeaderBar>
  )
})

/** The row above what the last scan of the type on screen found. */
export const ScanGroupHeaderRow = meme((place: HeaderPlace): JSX.Element | null => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const scanGroup = useDataZustand((z) => z.scanGroups[type])

  // The grid draws its old rows once more after the scan is cleared.
  if (!scanGroup) return null

  return (
    <HeaderBar {...place} testId="scan-group-header" background={() => SCAN_BACKGROUND}>
      <Search fontSize="small" sx={{ color: SCAN_COLOR }} />
      <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
        Scan results
      </Typography>
      <Typography component="span" variant="caption" sx={{ color: SCAN_COLOR }}>
        {scanGroupText(scanGroup, addressBase)} · not polled
      </Typography>
      <ScanGroupActions type={type} />
    </HeaderBar>
  )
})

export default GroupHeaderRow
