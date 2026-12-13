import InfoOutlined from '@mui/icons-material/InfoOutlined'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControl from '@mui/material/FormControl'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select, { SelectChangeEvent } from '@mui/material/Select'
import TextField from '@mui/material/TextField'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { BYTE_ORDER_OPTIONS } from '@renderer/components/shared/inputs/byteOrderOptions'
import EndianTable from '@renderer/components/shared/inputs/EndianTable'
import LengthInput from '@renderer/components/shared/inputs/LengthInput'
import { meme } from '@renderer/components/shared/inputs/meme'
import { maskInputProps } from '@renderer/components/shared/inputs/types'
import UIntInput from '@renderer/components/shared/inputs/UintInput'
import { valueInHex } from '@renderer/components/shared/registerHex'
import { useClientZustand } from '@renderer/context/client.zustand'
import {
  ByteOrder,
  isNumberRegister,
  maxReadQuantity,
  readGroupProblem,
  REGISTER_TYPE_NAMES
} from '@shared'
import { ChangeEvent, ElementType, FormEvent, useCallback } from 'react'
import { draftRange, useReadGroupDialogZustand } from './readGroupDialog.zustand'

/**
 * The most either number field takes, which is past every limit there is. A
 * field that stopped at the limit would change what was typed, and this dialog
 * says what is wrong with it instead.
 */
const FIELD_MAX = 99999

//
//
// Name
const NameField = meme(() => {
  const name = useReadGroupDialogZustand((z) => z.name)
  const nameEdited = useReadGroupDialogZustand((z) => z.nameEdited)

  const handleChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    useReadGroupDialogZustand.getState().setName(event.target.value)
  }, [])

  return (
    <TextField
      label="Name"
      size="small"
      fullWidth
      value={name}
      onChange={handleChange}
      helperText={nameEdited ? undefined : 'Follows the range until you edit it'}
      data-testid="group-name-input"
    />
  )
})

//
//
// Range
const AddressField = meme(() => {
  const address = useReadGroupDialogZustand((z) => z.address)
  const addressBase = useReadGroupDialogZustand((z) => z.addressBase)

  const setAddress = useReadGroupDialogZustand.getState().setAddress

  return (
    <TextField
      label="Start address"
      size="small"
      fullWidth
      value={address}
      helperText={`${addressBase}-based`}
      data-testid="group-address-input"
      slotProps={{
        input: {
          inputComponent: UIntInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setAddress, max: FIELD_MAX })
        }
      }}
    />
  )
})

const LengthField = meme(() => {
  const length = useReadGroupDialogZustand((z) => z.length)
  const type = useReadGroupDialogZustand((z) => z.type)

  const setLength = useReadGroupDialogZustand.getState().setLength

  return (
    <TextField
      label="Length"
      size="small"
      fullWidth
      value={length}
      helperText={`At most ${maxReadQuantity([type])}`}
      data-testid="group-length-input"
      slotProps={{
        input: {
          inputComponent: LengthInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setLength, max: FIELD_MAX })
        }
      }}
    />
  )
})

//
//
// Byte order
const ByteOrderField = meme(() => {
  const labelId = 'group-byte-order-label'
  const byteOrder = useReadGroupDialogZustand((z) => z.byteOrder)

  const handleChange = useCallback((event: SelectChangeEvent<ByteOrder>): void => {
    useReadGroupDialogZustand.getState().setByteOrder(event.target.value as ByteOrder)
  }, [])

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <FormControl size="small" fullWidth>
        <InputLabel id={labelId}>Byte order (float32 1.0)</InputLabel>
        <Select
          labelId={labelId}
          label="Byte order (float32 1.0)"
          value={byteOrder}
          onChange={handleChange}
          data-testid="group-byte-order-select"
        >
          {BYTE_ORDER_OPTIONS.map(({ order, title }) => (
            <MenuItem key={order} value={order} title={title} sx={{ fontFamily: 'monospace' }}>
              {order}
              <Box component="span" sx={{ ml: 2, color: 'text.secondary' }}>
                {valueInHex('float', 1, order)}
              </Box>
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <Tooltip
        slotProps={{ tooltip: { sx: { background: 'transparent', maxWidth: 'none' } } }}
        title={<EndianTable />}
      >
        <InfoOutlined fontSize="small" color="action" />
      </Tooltip>
    </Box>
  )
})

//
//
// What is wrong, and the two buttons
const DialogFoot = meme(() => {
  const type = useReadGroupDialogZustand((z) => z.type)
  const editingId = useReadGroupDialogZustand((z) => z.editingId)
  const addressText = useReadGroupDialogZustand((z) => z.address)
  const lengthText = useReadGroupDialogZustand((z) => z.length)
  const addressBase = useReadGroupDialogZustand((z) => z.addressBase)
  const submitting = useReadGroupDialogZustand((z) => z.submitting)

  // An undo or an MCP client can delete the group while the dialog is open.
  const gone = useClientZustand(
    (z) => editingId !== undefined && !z.readGroups[type].some(({ id }) => id === editingId)
  )

  const { address, length } = draftRange({ address: addressText, length: lengthText, addressBase })
  const problem = gone ? 'This group was deleted' : readGroupProblem(type, address, length)

  const close = useReadGroupDialogZustand.getState().close

  return (
    <>
      {problem !== undefined && (
        <Typography data-testid="group-error" color="error.light" variant="body2" sx={{ px: 3 }}>
          {problem}
        </Typography>
      )}
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="text" onClick={close} data-testid="group-cancel-btn">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={problem !== undefined || submitting}
          data-testid="group-submit-btn"
        >
          {editingId === undefined ? 'Add' : 'Save'}
        </Button>
      </DialogActions>
    </>
  )
})

/** Adds a group of the type on screen, or changes one. The type is not asked. */
const ReadGroupDialog = meme(() => {
  const open = useReadGroupDialogZustand((z) => z.open)
  const type = useReadGroupDialogZustand((z) => z.type)
  const editing = useReadGroupDialogZustand((z) => z.editingId !== undefined)

  const close = useReadGroupDialogZustand.getState().close

  const handleSubmit = useCallback((event: FormEvent): void => {
    event.preventDefault()
    void useReadGroupDialogZustand.getState().submit()
  }, [])

  return (
    <Dialog open={open} onClose={close} maxWidth="xs" fullWidth>
      <form onSubmit={handleSubmit} noValidate>
        <DialogTitle>
          {editing ? 'Edit' : 'Add'} {REGISTER_TYPE_NAMES[type].toLowerCase()} group
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {/* The outlined label of the first field stands above its box. */}
          <Box sx={{ pt: 1 }}>
            <NameField />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <AddressField />
            <LengthField />
          </Box>
          {isNumberRegister(type) && <ByteOrderField />}
        </DialogContent>
        <DialogFoot />
      </form>
    </Dialog>
  )
})

export default ReadGroupDialog
