import Add from '@mui/icons-material/Add'
import CallSplit from '@mui/icons-material/CallSplit'
import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ChevronRight from '@mui/icons-material/ChevronRight'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Box from '@mui/material/Box'
import Button, { ButtonProps } from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { isNumberRegister, REGISTER_TYPE_NAMES } from '@shared'
import { useCallback, useMemo, useState } from 'react'
import AutoGroupDialog from './AutoGroupDialog'
import ReadGroupDialog from './ReadGroupDialog'
import { useReadGroupDialogZustand } from './readGroupDialog.zustand'
import ReadGroupRow from './ReadGroupRow'
import ScanGroupRow from './ScanGroupRow'

//
//
// The two ways to make a group
const AddGroupButton = meme(({ variant }: Pick<ButtonProps, 'variant'>) => {
  const openAdd = useReadGroupDialogZustand.getState().openAdd

  return (
    <Button
      size="small"
      variant={variant}
      startIcon={<Add />}
      onClick={openAdd}
      data-testid="group-add-btn"
    >
      Add group
    </Button>
  )
})

const AutoGroupButton = meme(({ variant }: Pick<ButtonProps, 'variant'>) => {
  const [asking, setAsking] = useState(false)
  const ask = useCallback(() => setAsking(true), [])
  const stopAsking = useCallback(() => setAsking(false), [])

  return (
    <>
      <Button
        size="small"
        variant={variant}
        startIcon={<CallSplit />}
        onClick={ask}
        data-testid="group-auto-btn"
      >
        Group from mapping
      </Button>
      {asking && <AutoGroupDialog onClose={stopAsking} />}
    </>
  )
})

//
//
// Which groups the grid shows
const HideFailedButton = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const groups = useClientZustand((z) => z.readGroups[z.registerConfig.type])
  const statuses = useDataZustand((z) => z.groupStatuses)

  const anyFailed = useMemo(
    () =>
      groups.some(({ id, hidden }) => {
        const outcome = statuses[id]?.outcome
        return !hidden && outcome !== undefined && outcome !== 'ok'
      }),
    [groups, statuses]
  )

  const hideFailed = useCallback((): void => {
    void useClientZustand.getState().hideFailedReadGroups(type)
  }, [type])

  return (
    <Button
      size="small"
      variant="text"
      disabled={!anyFailed}
      startIcon={<VisibilityOff />}
      onClick={hideFailed}
      data-testid="group-hide-failed-btn"
    >
      Hide failed
    </Button>
  )
})

const ShowAllButton = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const hiddenCount = useClientZustand(
    (z) => z.readGroups[z.registerConfig.type].filter(({ hidden }) => hidden).length
  )

  const showAll = useCallback((): void => {
    void useClientZustand.getState().showAllReadGroups(type)
  }, [type])

  if (hiddenCount === 0) return null

  return (
    <Button
      size="small"
      variant="text"
      startIcon={<Visibility />}
      onClick={showAll}
      data-testid="group-show-all-btn"
    >
      Show all ({hiddenCount})
    </Button>
  )
})

//
//
// What stands in for the list while the type has no group
const NoGroups = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const name = REGISTER_TYPE_NAMES[type].toLowerCase()
  const point = isNumberRegister(type) ? 'a data type' : 'a comment'

  return (
    <Box
      sx={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1.5,
        p: 2,
        textAlign: 'center'
      }}
    >
      <Typography variant="subtitle2">No {name} groups yet</Typography>
      <Typography variant="body2" color="text.secondary">
        A group is one read request. Add one to read {name}, or make them from the addresses that
        have {point}.
      </Typography>
      <AddGroupButton variant="contained" />
      <AutoGroupButton variant="outlined" />
    </Box>
  )
})

const Groups = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const groups = useClientZustand((z) => z.readGroups[z.registerConfig.type])

  if (groups.length === 0) return <NoGroups />

  return (
    <>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {groups.map((group, index) => (
          <ReadGroupRow key={group.id} type={type} group={group} index={index} />
        ))}
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 0.5,
          p: 1,
          borderTop: '1px solid',
          borderColor: 'divider'
        }}
      >
        <AddGroupButton variant="outlined" />
        <HideFailedButton />
        <ShowAllButton />
        <AutoGroupButton variant="text" />
      </Box>
    </>
  )
})

/** The read groups of the type on screen, beside the grid they fill. */
const ReadGroupList = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const collapsed = useLayoutZustand((z) => z.groupListCollapsed)

  // An edit of the groups draws the grid again, over the rows a scan is filling
  // it with, so the list goes quiet with the grid's toolbar.
  const scanning = useDataZustand((z) => z.clientState.scanningRegisters)

  const toggle = useLayoutZustand.getState().toggleGroupList
  const label = collapsed ? 'Show the read groups' : 'Hide the read groups'

  return (
    <Paper
      sx={{
        width: collapsed ? 36 : 300,
        flexShrink: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {!collapsed && (
          <Typography variant="overline" color="text.secondary" noWrap sx={{ pl: 1.5 }}>
            {REGISTER_TYPE_NAMES[type]} groups
          </Typography>
        )}
        <IconButton
          size="small"
          title={label}
          aria-label={label}
          aria-expanded={!collapsed}
          onClick={toggle}
          data-testid="group-list-toggle"
        >
          {collapsed ? <ChevronRight /> : <ChevronLeft />}
        </IconButton>
      </Box>
      {!collapsed && (
        <Box
          data-testid="group-list"
          sx={(theme) => ({
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            ...(scanning && {
              pointerEvents: 'none',
              opacity: theme.palette.action.disabledOpacity
            })
          })}
        >
          <ScanGroupRow />
          <Groups />
        </Box>
      )}
      <ReadGroupDialog />
    </Paper>
  )
})

export default ReadGroupList
