import Button from '@mui/material/Button'
import ButtonGroup from '@mui/material/ButtonGroup'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import { GridColDef } from '@mui/x-data-grid/models'
import { writeToGroup } from '@renderer/components/client/writeToGroup'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useCallback, useState } from 'react'
import { GridPointRow, SCAN_GROUP_ID } from '../gridRows'

interface CoilProps {
  groupId: string
  address: number
}

interface ConfirmProps extends CoilProps {
  on: boolean
  onClose: () => void
}

const ConfirmCoilWrite = meme(({ groupId, address, on, onClose }: ConfirmProps): JSX.Element => {
  const shown = useClientZustand((z) => address + Number(z.registerConfig.addressBase))
  const groupName = useClientZustand(
    (z) => z.readGroups.coils.find(({ id }) => id === groupId)?.name
  )
  const comment = useClientZustand((z) => z.registerMapping.coils[address]?.comment)
  const unitId = useClientZustand((z) => z.connectionConfig.unitId)
  const what = `${shown} = ${on ? 'ON' : 'OFF'}`

  const confirm = useCallback((): void => {
    onClose()
    void writeToGroup(groupId, `Write ${what}`, {
      address,
      type: 'coils',
      value: [on],
      single: true
    })
  }, [onClose, groupId, what, address, on])

  return (
    <Dialog open onClose={onClose} maxWidth="xs">
      <DialogTitle>Write coil {what}?</DialogTitle>
      <DialogContent>
        <DialogContentText variant="body2">
          {[groupName, comment, 'FC5', `unit ${unitId}`].filter(Boolean).join(' · ')}
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="text" onClick={onClose} data-testid="coil-cancel-btn">
          Cancel
        </Button>
        <Button onClick={confirm} data-testid="coil-confirm-btn">
          Write
        </Button>
      </DialogActions>
    </Dialog>
  )
})

/** Dimmer than the one that is the state of the coil. */
const INACTIVE = { py: 0, color: 'text.secondary', borderColor: 'divider' }

interface ControlProps extends CoilProps {
  /** Undefined while the group has no good read, which marks neither button. */
  bit: boolean | undefined
}

const Control = meme(({ groupId, address, bit }: ControlProps): JSX.Element => {
  const [asked, setAsked] = useState<boolean>()
  const disabled = useDataZustand((z) => z.clientState.connectState !== 'connected')

  const askOn = useCallback((): void => setAsked(true), [])
  const askOff = useCallback((): void => setAsked(false), [])
  const close = useCallback((): void => setAsked(undefined), [])

  return (
    <>
      <ButtonGroup size="small" disabled={disabled} color="inherit">
        <Button
          variant={bit === true ? 'contained' : 'outlined'}
          color={bit === true ? 'success' : 'inherit'}
          onClick={askOn}
          aria-label={`Write ON to coil ${address}`}
          data-active={bit === true}
          data-testid={`coil-on-${address}`}
          sx={bit === true ? { py: 0 } : INACTIVE}
        >
          ON
        </Button>
        <Button
          variant={bit === false ? 'contained' : 'outlined'}
          onClick={askOff}
          aria-label={`Write OFF to coil ${address}`}
          data-active={bit === false}
          data-testid={`coil-off-${address}`}
          sx={bit === false ? { py: 0 } : INACTIVE}
        >
          OFF
        </Button>
      </ButtonGroup>
      {asked !== undefined && (
        <ConfirmCoilWrite groupId={groupId} address={address} on={asked} onClose={close} />
      )}
    </>
  )
})

/** ON and OFF of a coil. A row a scan found is in no group to write from. */
export const controlColumn: GridColDef<GridPointRow> = {
  field: 'control',
  headerName: 'Control',
  width: 130,
  display: 'flex',
  filterable: false,
  renderCell: ({ row: { groupId, address, data } }) =>
    groupId === SCAN_GROUP_ID ? null : (
      <Control groupId={groupId} address={address} bit={data?.bit} />
    )
}
