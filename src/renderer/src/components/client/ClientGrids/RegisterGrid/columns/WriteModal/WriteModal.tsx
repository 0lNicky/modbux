import Publish from '@mui/icons-material/Publish'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonGroup from '@mui/material/ButtonGroup'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import Modal from '@mui/material/Modal'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import DataTypeSelectInput from '@renderer/components/shared/inputs/DataTypeSelectInput'
import { meme } from '@renderer/components/shared/inputs/meme'
import { maskInputProps, MaskInputProps } from '@renderer/components/shared/inputs/types'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useMinMaxInteger } from '@renderer/hooks'
import { MAX_WRITE_BITS, notEmpty, RegisterType, visibleReadGroupAt } from '@shared'
import { ElementType, forwardRef, RefObject, useCallback, useEffect, useMemo } from 'react'
import { decimalMask } from '@renderer/components/shared/inputs/decimalMask'
import { IMaskInput } from 'react-imask'
import { useSnackbar } from 'notistack'
import { seedCoils, useValueInputZustand, writeDataTypeFor } from './writeModal.zustand'

const ValueInputForward = forwardRef<HTMLInputElement, MaskInputProps>((props, ref) => {
  const { set, ...other } = props
  const dataType = useValueInputZustand((z) => z.dataType)
  const { min, max, integer } = useMinMaxInteger(dataType)

  return (
    <IMaskInput
      {...other}
      {...decimalMask(integer)}
      min={min}
      max={max}
      autofix
      inputRef={ref}
      onAccept={(value) => {
        set(value, notEmpty(value))
      }}
    />
  )
})

ValueInputForward.displayName = 'ValueInput'
const ValueInput = meme(ValueInputForward)

const ValueInputComponent = meme(({ address }: { address: number }) => {
  const value = useValueInputZustand((z) => z.value)
  const valid = useValueInputZustand((z) => z.valid)

  const setValue = useValueInputZustand.getState().setValue

  return (
    <TextField
      label={`Address ${address} value`}
      variant="outlined"
      size="small"
      sx={{ minWidth: 100 }}
      value={value}
      error={!valid}
      data-testid="write-value-input"
      slotProps={{
        input: {
          inputComponent: ValueInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setValue })
        }
      }}
    />
  )
})

export const DataTypeSelect = meme(({ address }: { address: number }) => {
  const dataType = useValueInputZustand((z) => z.dataType)

  const setDataType = useValueInputZustand.getState().setDataType

  // The type comes from the register mapping, and an address the mapping says
  // nothing about gets the default rather than the last address's type.
  useEffect(() => {
    const valueInputZustand = useValueInputZustand.getState()
    const {
      registerMapping,
      registerConfig: { type }
    } = useClientZustand.getState()

    valueInputZustand.setDataType(writeDataTypeFor(registerMapping[type][address]?.dataType))
  }, [address])

  return <DataTypeSelectInput dataType={dataType} setDataType={setDataType} />
})

export const WriteRegistersButton = meme(() => {
  const address = useValueInputZustand((z) => z.address)
  const dataType = useValueInputZustand((z) => z.dataType)
  const value = useValueInputZustand((z) => z.value)
  const valid = useValueInputZustand((z) => z.valid)

  const handleWrite = useCallback(
    (single: boolean) => {
      window.api.write({
        address,
        dataType,
        type: 'holding_registers',
        value: Number(value),
        single
      })
    },
    [address, dataType, value]
  )

  // An empty field is `Number('')`, which is 0, and 0 is a value the device
  // accepts without complaint. The mask says whether anything was typed, so the
  // buttons say what the red box already says.
  const singleDisabled = useMemo(() => {
    return !valid || !['int16', 'uint16'].includes(dataType)
  }, [valid, dataType])

  return (
    <ButtonGroup size="small">
      <Button
        title="FC6: Write single register"
        disabled={singleDisabled}
        variant="outlined"
        color="primary"
        onClick={() => handleWrite(true)}
        data-testid="write-fc6-btn"
      >
        6
      </Button>
      <Button
        title="FC16: Write multiple registers"
        disabled={!valid}
        variant="outlined"
        color="primary"
        onClick={() => handleWrite(false)}
        data-testid="write-fc16-btn"
      >
        16
      </Button>
    </ButtonGroup>
  )
})

interface CoilRange {
  groupId: string | undefined
  start: number
  length: number
}

/**
 * The range an FC15 from `address` stays in: the read group the coil is in, or
 * the coil alone where no visible group holds it.
 */
const useCoilRange = (address: number): CoilRange => {
  const groups = useClientZustand((z) => z.readGroups.coils)
  return useMemo(() => {
    const group = visibleReadGroupAt(groups, address)
    return group
      ? { groupId: group.id, start: group.address, length: group.length }
      : { groupId: undefined, start: address, length: 1 }
  }, [groups, address])
}

/**
 * Whether the group was not read, so its coils are unknown.
 *
 * FC15 writes every coil to the end of the group, and one it knows nothing
 * about would go out as false.
 */
const useCoilsUnknown = (groupId: string | undefined): boolean =>
  useDataZustand((z) => groupId !== undefined && !z.groupRows[groupId]?.length)

export const CoilFunctionSelect = meme(() => {
  const { enqueueSnackbar } = useSnackbar()
  const address = useValueInputZustand((z) => z.address)
  const { groupId, start } = useCoilRange(address)
  const unknown = useCoilsUnknown(groupId)
  const coils = useValueInputZustand((z) => z.coils)
  const chosenFunction = useValueInputZustand((z) => z.coilFunction)
  const coilFunction = unknown ? 5 : chosenFunction

  const handleFunctionChange = useCallback((_event: unknown, value: 5 | 15 | null): void => {
    if (value === null) return
    const valueInputZustand = useValueInputZustand.getState()
    valueInputZustand.setCoilFunction(value)
  }, [])

  // FC15 writes from the button you pressed to the end of the read group, and a
  // group can be as wide as one FC01 answers, 2000 coils. FC15 stops 32 bits
  // short of it, because the request carries the data too. The tail is cut here
  // rather than refused by the boundary, and the grid goes on showing coils
  // nothing was written to, so the cut is worth saying.
  const handleWrite = useCallback(() => {
    const from = address - start
    const value = coils.slice(from, from + MAX_WRITE_BITS)
    const dropped = coils.length - from - value.length
    // FC5 writes the first coil and nothing else, so the tail it leaves is the
    // whole group rather than this remainder, and a count here would be a
    // lie. One button sends both function codes.
    if (dropped > 0 && coilFunction === 15) {
      enqueueSnackbar({
        message: `One request writes ${MAX_WRITE_BITS} coils, so the last ${dropped} were left alone`,
        variant: 'warning'
      })
    }
    window.api.write({
      address,
      type: 'coils',
      value,
      single: coilFunction === 5
    })
  }, [address, coilFunction, coils, start, enqueueSnackbar])

  return (
    <Box sx={{ display: 'flex' }}>
      <ToggleButtonGroup
        sx={{ flex: 1 }}
        size="small"
        exclusive
        color="primary"
        value={coilFunction}
        onChange={handleFunctionChange}
      >
        <ToggleButton
          sx={{ flex: 1, flexBasis: 0 }}
          title="FC5: Write single coils"
          value={5}
          data-testid="write-fc5-btn"
        >
          5
        </ToggleButton>
        <ToggleButton
          sx={{ flex: 1, flexBasis: 0 }}
          title={unknown ? 'FC15 needs a good read of the group' : 'FC15: Write multiple coils'}
          value={15}
          disabled={unknown}
          data-testid="write-fc15-btn"
        >
          15
        </ToggleButton>
      </ToggleButtonGroup>
      <Button
        variant="outlined"
        color="primary"
        onClick={handleWrite}
        data-testid="write-submit-btn"
        aria-label="Write coils"
      >
        <Publish />
      </Button>
    </Box>
  )
})

interface CoilButtonProps {
  address: number
  index: number
}

const CoilButton = meme(({ address, index }: CoilButtonProps) => {
  const state = useValueInputZustand((z) => z.coils[index])

  const handleClick = useCallback((): void => {
    const valueInputZustand = useValueInputZustand.getState()
    valueInputZustand.setCoils(!state, index)
  }, [state, index])

  return (
    <Button
      size="small"
      data-testid={`write-coil-${address}-select-btn`}
      aria-pressed={state}
      variant={state ? 'contained' : 'outlined'}
      color="primary"
      onClick={handleClick}
      sx={{ flex: 1, flexBasis: 0 }}
    >
      {address}
    </Button>
  )
})

export const Coils = meme(() => {
  const address = useValueInputZustand((z) => z.address)
  const { groupId, start, length } = useCoilRange(address)
  const unknown = useCoilsUnknown(groupId)
  const coils = useValueInputZustand((z) => z.coils)
  const chosenFunction = useValueInputZustand((z) => z.coilFunction)
  const coilFunction = unknown ? 5 : chosenFunction

  useEffect(() => {
    const valueInputZustand = useValueInputZustand.getState()
    const { groupRows } = useDataZustand.getState()
    const rows = groupId === undefined ? undefined : groupRows[groupId]
    valueInputZustand.initCoils(seedCoils(rows ?? [], start, length))
  }, [groupId, length, start])

  // What the picker draws is what one FC15 can write: from the coil pressed to
  // the end of the read group, and at most `MAX_WRITE_BITS` of them. A group
  // of 2000 coils drew 2000 buttons, each an MUI Button with a store
  // subscription of its own, and the 32 past the request could be pressed and
  // went nowhere.
  const drawn = useMemo(
    () => Math.min(start + length - address, MAX_WRITE_BITS),
    [address, length, start]
  )

  const rows = useMemo(() => new Array(Math.ceil(drawn / 8)).fill(null), [drawn])

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column' }}>
      {coilFunction === 5 ? (
        <CoilButton address={address} index={address - start} />
      ) : (
        rows.map((_, ri) => {
          return (
            <Box
              sx={{ display: 'flex', flexDirection: 'row-reverse', flexWrap: 'wrap' }}
              key={`coil_row_${ri}`}
            >
              {coils.slice(ri * 8, ri * 8 + 8).map((_, ci) => {
                const index = ci + ri * 8
                const coilAddress = address + index

                return index < drawn ? (
                  <CoilButton
                    key={`coil_${coilAddress}`}
                    address={coilAddress}
                    index={coilAddress - start}
                  />
                ) : null
              })}
            </Box>
          )
        })
      )}
    </Box>
  )
})

interface WriteModalProps {
  address: number
  open: boolean
  onClose: () => void
  actionCellRef: RefObject<HTMLButtonElement>
  type: RegisterType
}

const WriteModal = meme(({ open, onClose, address, actionCellRef, type }: WriteModalProps) => {
  const rect = actionCellRef.current?.getBoundingClientRect()
  const right = (rect?.right ? window.innerWidth - rect.right : 0) + 38

  const handleClose = useCallback(() => {
    const valueInputZustand = useValueInputZustand.getState()
    valueInputZustand.resetValue()
    onClose()
  }, [onClose])

  useEffect(() => {
    const valueInputZustand = useValueInputZustand.getState()
    valueInputZustand.setAddress(address)
    // ! deliberate only once when the component mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <Modal
      open={open}
      onClose={handleClose}
      slotProps={{ backdrop: { sx: { background: 'transparent' } } }}
    >
      <Paper
        elevation={5}
        sx={{ position: 'absolute', right, top: rect?.top ?? 0, display: 'flex' }}
      >
        {type === 'holding_registers' ? (
          <>
            <DataTypeSelect address={address} />
            <ValueInputComponent address={address} />
            <WriteRegistersButton />
          </>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column' }}>
            <CoilFunctionSelect />
            <Coils />
          </Box>
        )}
      </Paper>
    </Modal>
  )
})

export default WriteModal
