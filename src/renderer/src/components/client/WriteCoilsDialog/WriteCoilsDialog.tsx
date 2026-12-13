import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import {
  addressRangeText,
  clockText
} from '@renderer/components/client/ReadGroupList/readGroupText'
import { writeToGroup } from '@renderer/components/client/writeToGroup'
import { meme } from '@renderer/components/shared/inputs/meme'
import { maskInputProps } from '@renderer/components/shared/inputs/types'
import UIntInput from '@renderer/components/shared/inputs/UintInput'
import { useDataZustand } from '@renderer/context/data.zustand'
import { MAX_WRITE_BITS } from '@shared'
import { ElementType, useCallback } from 'react'
import {
  coilsToWrite,
  draftIndexes,
  rangeProblem,
  useWriteCoilsDialogZustand
} from './writeCoilsDialog.zustand'

/** Past the last address, so a field keeps what was typed and the dialog says what is wrong. */
const FIELD_MAX = 99999

//
//
// Range
const FromField = meme(() => {
  const from = useWriteCoilsDialogZustand((z) => z.from)
  const setFrom = useWriteCoilsDialogZustand.getState().setFrom

  return (
    <TextField
      label="From"
      size="small"
      fullWidth
      value={from}
      data-testid="write-coils-from-input"
      slotProps={{
        input: {
          inputComponent: UIntInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setFrom, max: FIELD_MAX })
        }
      }}
    />
  )
})

const ToField = meme(() => {
  const to = useWriteCoilsDialogZustand((z) => z.to)
  const setTo = useWriteCoilsDialogZustand.getState().setTo

  return (
    <TextField
      label="To"
      size="small"
      fullWidth
      value={to}
      data-testid="write-coils-to-input"
      slotProps={{
        input: {
          inputComponent: UIntInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setTo, max: FIELD_MAX })
        }
      }}
    />
  )
})

const Range = meme(() => {
  const { address, length } = useWriteCoilsDialogZustand((z) => z.group)
  const addressBase = useWriteCoilsDialogZustand((z) => z.addressBase)

  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1.5 }}>
        <FromField />
        <ToField />
      </Box>
      <Typography variant="caption" color="textSecondary">
        Group is {addressRangeText(address, address + length - 1, addressBase)} · at most{' '}
        {MAX_WRITE_BITS} per FC15
      </Typography>
    </Box>
  )
})

//
//
// Coils
const CELL_TEXT = { '1': 'ON', '0': 'OFF', '?': '?' } as const

const Cell = meme(({ index }: { index: number }) => {
  const address = useWriteCoilsDialogZustand((z) => z.group.address + index)
  const addressBase = useWriteCoilsDialogZustand((z) => z.addressBase)
  const coil = useWriteCoilsDialogZustand((z) => z.coils[index])
  const changed = useWriteCoilsDialogZustand((z) => z.coils[index] !== z.opened[index])
  const inRange = useWriteCoilsDialogZustand((z) => {
    const [first, last] = draftIndexes(z)
    return index >= first && index <= last
  })
  const value = coil === undefined ? '?' : coil ? '1' : '0'

  const toggle = useCallback(
    (): void => useWriteCoilsDialogZustand.getState().toggle(index),
    [index]
  )

  return (
    <button
      type="button"
      disabled={!inRange}
      onClick={toggle}
      data-value={value}
      data-changed={changed}
      data-testid={`write-coils-cell-${address}`}
    >
      <span>{address + Number(addressBase)}</span>
      {CELL_TEXT[value]}
    </button>
  )
})

/**
 * Every coil of the group, the ones out of the range dimmed.
 *
 * A group holds up to 2000, so a cell is a plain button and this one box
 * carries the style of them all.
 */
const Cells = meme(() => {
  const length = useWriteCoilsDialogZustand((z) => z.group.length)

  return (
    <Box
      sx={({ palette, shape, typography }) => ({
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))',
        gap: 0.5,
        maxHeight: 260,
        overflowY: 'auto',
        '& button': {
          ...typography.caption,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          cursor: 'pointer',
          color: palette.text.primary,
          background: 'none',
          border: `1px solid ${palette.divider}`,
          borderRadius: `${shape.borderRadius}px`
        },
        '& button > span': { color: palette.text.secondary },
        '& button[data-value="1"]': {
          background: palette.success.main,
          color: palette.success.contrastText
        },
        '& button[data-value="1"] > span': { color: 'inherit' },
        '& button[data-changed="true"]': { borderColor: palette.warning.main },
        '& button:focus-visible': { outline: `2px solid ${palette.primary.main}` },
        '& button:disabled': { opacity: palette.action.disabledOpacity, cursor: 'default' }
      })}
    >
      {Array.from({ length }, (_, index) => (
        <Cell key={index} index={index} />
      ))}
    </Box>
  )
})

//
//
// What is wrong, what will happen, and the buttons
const Summary = meme(() => {
  const problem = useWriteCoilsDialogZustand(rangeProblem)
  const readAt = useWriteCoilsDialogZustand((z) => z.readAt)
  const changed = useWriteCoilsDialogZustand((z) => {
    const [first, last] = draftIndexes(z)
    return z.coils.filter(
      (coil, index) => index >= first && index <= last && coil !== z.opened[index]
    ).length
  })

  if (problem !== undefined) {
    return (
      <Typography variant="body2" sx={{ color: 'error.light' }} data-testid="write-coils-problem">
        {problem}
      </Typography>
    )
  }
  return (
    <Typography variant="caption" color="textSecondary">
      {changed} changed
      {readAt !== undefined && ` · values from read at ${clockText(readAt)}`}
    </Typography>
  )
})

const Foot = meme(() => {
  const problem = useWriteCoilsDialogZustand(rangeProblem)
  const unknown = useWriteCoilsDialogZustand((z) => coilsToWrite(z) === undefined)
  const count = useWriteCoilsDialogZustand((z) => {
    const [first, last] = draftIndexes(z)
    return last - first + 1
  })
  const connected = useDataZustand((z) => z.clientState.connectState === 'connected')

  const { close, reset } = useWriteCoilsDialogZustand.getState()
  const setAllOn = useCallback((): void => useWriteCoilsDialogZustand.getState().setRange(true), [])
  const setAllOff = useCallback(
    (): void => useWriteCoilsDialogZustand.getState().setRange(false),
    []
  )

  const submit = useCallback((): void => {
    const draft = useWriteCoilsDialogZustand.getState()
    const value = coilsToWrite(draft)
    if (!value) return
    const { group, addressBase } = draft
    const address = group.address + draftIndexes(draft)[0]
    draft.close()
    void writeToGroup(
      group.id,
      `Write ${addressRangeText(address, address + value.length - 1, addressBase)}`,
      { address, type: 'coils', value, single: false }
    )
  }, [])

  const invalid = problem !== undefined
  return (
    <DialogActions sx={{ px: 3, pb: 2 }}>
      <Button
        variant="text"
        size="small"
        disabled={invalid}
        onClick={setAllOn}
        data-testid="write-coils-all-on-btn"
      >
        Set all ON
      </Button>
      <Button
        variant="text"
        size="small"
        disabled={invalid}
        onClick={setAllOff}
        data-testid="write-coils-all-off-btn"
      >
        Set all OFF
      </Button>
      <Button variant="text" size="small" onClick={reset} data-testid="write-coils-reset-btn">
        Reset
      </Button>
      <Box sx={{ flex: 1 }} />
      <Button variant="text" onClick={close} data-testid="write-coils-cancel-btn">
        Cancel
      </Button>
      <Button
        disabled={invalid || unknown || !connected}
        onClick={submit}
        data-testid="write-coils-submit-btn"
      >
        {invalid ? 'Write' : `Write ${count} coil${count === 1 ? '' : 's'}`}
      </Button>
    </DialogActions>
  )
})

/** Writes a range of one coil group with a single FC15. */
const WriteCoilsDialog = meme(() => {
  const open = useWriteCoilsDialogZustand((z) => z.open)
  const name = useWriteCoilsDialogZustand((z) => z.group.name)
  const length = useWriteCoilsDialogZustand((z) => z.group.length)
  const unread = useWriteCoilsDialogZustand((z) => z.opened.includes(undefined))

  const close = useWriteCoilsDialogZustand.getState().close

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth>
      <DialogTitle>Write multiple coils · {name}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {unread && (
          <Alert severity="warning" data-testid="write-coils-unknown">
            There are no read values for this group, so the state of its coils is unknown. Set every
            coil in the range before writing.
          </Alert>
        )}
        {length > MAX_WRITE_BITS && (
          <Alert severity="info" data-testid="write-coils-truncated">
            The group has {length} coils and one request writes {MAX_WRITE_BITS}. Change From and To
            to reach the others.
          </Alert>
        )}
        {/* The outlined labels of the fields stand above their boxes. */}
        <Box sx={{ pt: 1 }}>
          <Range />
        </Box>
        <Cells />
        <Summary />
      </DialogContent>
      <Foot />
    </Dialog>
  )
})

export default WriteCoilsDialog
