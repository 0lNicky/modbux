import Delete from '@mui/icons-material/Delete'
import Edit from '@mui/icons-material/Edit'
import EditNote from '@mui/icons-material/EditNote'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import IconButton from '@mui/material/IconButton'
import Typography from '@mui/material/Typography'
import { useWriteCoilsDialogZustand } from '@renderer/components/client/WriteCoilsDialog/writeCoilsDialog.zustand'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { ReadGroup, RegisterType } from '@shared'
import { MouseEvent, useCallback } from 'react'
import { useReadGroupDialogZustand } from './readGroupDialog.zustand'
import ReadGroupStatusIcon, { ReadGroupMark } from './ReadGroupStatusIcon'
import { READ_GROUP_STATUS_COLORS, readGroupRangeText, readGroupStatusText } from './readGroupText'

interface ReadGroupRowProps {
  type: RegisterType
  group: ReadGroup
  index: number
}

//
//
// Write, show or hide, edit, delete
const RowActions = meme(({ type, group, index }: ReadGroupRowProps) => {
  const { id, name, hidden } = group
  const connected = useDataZustand((z) => z.clientState.connectState === 'connected')

  // The row itself takes a press as well.
  const keepFromRow = useCallback((event: MouseEvent): void => event.stopPropagation(), [])

  const writeMultiple = useCallback((): void => {
    useWriteCoilsDialogZustand.getState().openFor(group)
  }, [group])
  const toggleHidden = useCallback((): void => {
    void useClientZustand.getState().setReadGroupHidden(type, id, !hidden)
  }, [type, id, hidden])
  const edit = useCallback((): void => {
    useReadGroupDialogZustand.getState().openEdit(type, group)
  }, [type, group])
  const remove = useCallback((): void => {
    void useClientZustand.getState().removeReadGroup(type, id)
  }, [type, id])

  return (
    <Box sx={{ display: 'flex', flexShrink: 0 }} onClick={keepFromRow}>
      {type === 'coils' && (
        <IconButton
          size="small"
          title="Write multiple (FC15)"
          aria-label={`Write multiple coils of ${name}`}
          disabled={!connected}
          onClick={writeMultiple}
          data-testid={`group-write-multiple-${index}`}
        >
          <EditNote fontSize="inherit" />
        </IconButton>
      )}
      <IconButton
        size="small"
        title={hidden ? 'Show in the grid' : 'Hide from the grid'}
        aria-label={`${hidden ? 'Show' : 'Hide'} ${name}`}
        onClick={toggleHidden}
        data-testid={`group-hide-${index}`}
      >
        {hidden ? <VisibilityOff fontSize="inherit" /> : <Visibility fontSize="inherit" />}
      </IconButton>
      <IconButton
        size="small"
        title="Edit"
        aria-label={`Edit ${name}`}
        onClick={edit}
        data-testid={`group-edit-${index}`}
      >
        <Edit fontSize="inherit" />
      </IconButton>
      <IconButton
        size="small"
        title="Delete"
        aria-label={`Delete ${name}`}
        onClick={remove}
        data-testid={`group-delete-${index}`}
      >
        <Delete fontSize="inherit" />
      </IconButton>
    </Box>
  )
})

const ReadGroupRow = meme(({ type, group, index }: ReadGroupRowProps) => {
  const { id, name, hidden, byteOrder } = group
  const status = useDataZustand((z) => z.groupStatuses[id])
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const mark: ReadGroupMark = status?.outcome ?? 'unread'

  const showInGrid = useCallback(async (): Promise<void> => {
    const { setReadGroupHidden } = useClientZustand.getState()
    // The grid has no row to scroll to while main keeps the group hidden.
    if (hidden && !(await setReadGroupHidden(type, id, false))) return
    useLayoutZustand.getState().requestScrollToGroup(id)
  }, [type, id, hidden])

  return (
    <Box
      data-testid={`group-row-${index}`}
      data-outcome={mark}
      onClick={showInGrid}
      sx={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 1,
        px: 1.5,
        py: 1,
        cursor: 'pointer',
        '&:hover': { backgroundColor: 'action.hover' }
      }}
    >
      <ReadGroupStatusIcon mark={mark} />
      {/* The press of this button is the row's, which takes it as it bubbles. It
          is here for the keyboard. */}
      <ButtonBase
        disableRipple
        data-testid={`group-name-${index}`}
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'block',
          textAlign: 'left',
          '&.Mui-focusVisible': { outline: '1px solid', outlineColor: 'primary.main' }
        }}
      >
        <Box component="span" sx={{ display: 'block', opacity: hidden ? 0.5 : 1 }}>
          <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
            {name}
          </Typography>
          {byteOrder && (
            <Typography
              component="span"
              variant="caption"
              sx={{ ml: 1, fontFamily: 'monospace', color: 'text.secondary' }}
            >
              {byteOrder}
            </Typography>
          )}
          <Typography
            component="span"
            variant="caption"
            color="textSecondary"
            sx={{ display: 'block' }}
          >
            {readGroupRangeText(type, group, addressBase)}
            {hidden && ' · hidden'}
          </Typography>
        </Box>
        <Typography
          component="span"
          variant="caption"
          sx={{ display: 'block', color: READ_GROUP_STATUS_COLORS[mark] }}
          title={status?.message}
          data-testid={`group-status-${index}`}
        >
          {readGroupStatusText(status)}
        </Typography>
      </ButtonBase>
      <RowActions type={type} group={group} index={index} />
    </Box>
  )
})

export default ReadGroupRow
