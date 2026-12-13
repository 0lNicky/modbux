import Close from '@mui/icons-material/Close'
import EditNote from '@mui/icons-material/EditNote'
import Search from '@mui/icons-material/Search'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Typography from '@mui/material/Typography'
import { alpha, Theme } from '@mui/material/styles'
import { GridRowProps } from '@mui/x-data-grid/components'
import ReadGroupStatusIcon, {
  ReadGroupMark
} from '@renderer/components/client/ReadGroupList/ReadGroupStatusIcon'
import {
  clockText,
  READ_GROUP_STATUS_COLORS,
  readGroupRangeText,
  readGroupStatusText,
  SCAN_BACKGROUND,
  SCAN_COLOR,
  scanGroupText
} from '@renderer/components/client/ReadGroupList/readGroupText'
import ScanGroupActions from '@renderer/components/client/ReadGroupList/ScanGroupActions'
import { useWriteCoilsDialogZustand } from '@renderer/components/client/WriteCoilsDialog/writeCoilsDialog.zustand'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { ReadGroup } from '@shared'
import { ReactNode, useCallback } from 'react'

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

const WriteMultipleButton = meme(({ group, index }: { group: ReadGroup; index: number }) => {
  const connected = useDataZustand((z) => z.clientState.connectState === 'connected')

  const open = useCallback((): void => {
    useWriteCoilsDialogZustand.getState().openFor(group)
  }, [group])

  return (
    <Button
      size="small"
      variant="text"
      disabled={!connected}
      startIcon={<EditNote />}
      onClick={open}
      data-testid={`group-header-write-multiple-${index}`}
      sx={{ py: 0 }}
    >
      Write multiple
    </Button>
  )
})

/** How the last write from the group went, apart from how its last read did. */
const WriteResult = meme(({ groupId, index }: { groupId: string; index: number }) => {
  const result = useDataZustand((z) => z.writeResults[groupId])

  const dismiss = useCallback((): void => {
    useDataZustand.getState().dismissWriteResult(groupId)
  }, [groupId])

  if (!result) return null

  return (
    <Box
      data-testid={`group-write-result-${index}`}
      data-ok={result.ok}
      sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
    >
      <Typography
        component="span"
        variant="caption"
        sx={{ color: result.ok ? 'success.light' : 'error.light' }}
      >
        {result.message} · {clockText(result.at)}
      </Typography>
      <IconButton
        size="small"
        title="Dismiss"
        aria-label="Dismiss the write result"
        onClick={dismiss}
        data-testid={`group-write-result-dismiss-${index}`}
        sx={{ p: 0 }}
      >
        <Close fontSize="inherit" />
      </IconButton>
    </Box>
  )
})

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
      {type === 'coils' && <WriteMultipleButton group={group} index={index} />}
      <WriteResult groupId={groupId} index={index} />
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
