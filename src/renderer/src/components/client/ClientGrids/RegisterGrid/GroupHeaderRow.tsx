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
  readGroupStatusText
} from '@renderer/components/client/ReadGroupList/readGroupText'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'

const background = (mark: ReadGroupMark, { palette }: Theme): string => {
  if (mark === 'exception' || mark === 'error') return alpha(palette.error.main, 0.2)
  if (mark === 'timeout') return alpha(palette.warning.main, 0.2)
  return alpha(palette.primary.main, 0.1)
}

interface GroupHeaderRowProps extends Pick<
  GridRowProps,
  'rowId' | 'index' | 'rowHeight' | 'columnsTotalWidth'
> {
  groupId: string
}

/**
 * The row above a group's points: which group it is, and how its last read
 * went.
 *
 * Not a `GridRow`, so it has no `MuiDataGrid-row` class and the grid's own row
 * handlers do not see it.
 */
const GroupHeaderRow = meme(
  ({
    groupId,
    rowId,
    index: rowIndex,
    rowHeight,
    columnsTotalWidth
  }: GroupHeaderRowProps): JSX.Element | null => {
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
      <Box
        role="row"
        data-id={rowId}
        data-rowindex={rowIndex}
        data-testid={`group-header-${index}`}
        data-outcome={mark}
        sx={(theme) => ({
          flexShrink: 0,
          height: rowHeight,
          minWidth: '100%',
          width: columnsTotalWidth,
          background: background(mark, theme)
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
        </Box>
      </Box>
    )
  }
)

export default GroupHeaderRow
