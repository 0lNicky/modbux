import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonGroup from '@mui/material/ButtonGroup'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { addressRangeText } from '@renderer/components/client/ReadGroupList/readGroupText'
import { writeToGroup } from '@renderer/components/client/writeToGroup'
import DataTypeSelectInput from '@renderer/components/shared/inputs/DataTypeSelectInput'
import { decimalMask } from '@renderer/components/shared/inputs/decimalMask'
import { meme } from '@renderer/components/shared/inputs/meme'
import { maskInputProps, MaskInputProps } from '@renderer/components/shared/inputs/types'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { useMinMaxInteger } from '@renderer/hooks'
import { ByteOrder, notEmpty, registerWidth, scaleValue } from '@shared'
import { ElementType, forwardRef, useCallback, useEffect, useMemo } from 'react'
import { IMaskInput } from 'react-imask'
import {
  draftWrite,
  useValueInputZustand,
  ValueEntry,
  valueEntryFor,
  WriteDraft,
  writeDataTypeFor
} from './writeModal.zustand'

interface ValueInputProps extends MaskInputProps {
  entry: ValueEntry
}

const ValueInputForward = forwardRef<HTMLInputElement, ValueInputProps>((props, ref) => {
  const { set, entry, ...other } = props
  const dataType = useValueInputZustand((z) => z.dataType)
  const { min, max, integer } = useMinMaxInteger(dataType)

  // An engineering value has the range and the decimals its raw value leaves
  // it, so what is wrong with one is said under the field.
  const limits =
    entry === 'engineering'
      ? { ...decimalMask(false), min: -Infinity, max: Infinity }
      : { ...decimalMask(integer), min, max }

  return (
    <IMaskInput
      {...other}
      {...limits}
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

const VALUE_LABELS: Record<ValueEntry, string> = {
  plain: 'Value',
  engineering: 'Value',
  raw: 'Raw value',
  'no-inverse': 'Raw value'
}

const ValueField = meme(({ entry }: { entry: ValueEntry }) => {
  const value = useValueInputZustand((z) => z.value)
  const valid = useValueInputZustand((z) => z.valid)

  const setValue = useValueInputZustand.getState().setValue

  return (
    <TextField
      label={VALUE_LABELS[entry]}
      size="small"
      fullWidth
      value={value}
      error={!valid}
      data-testid="write-value-input"
      slotProps={{
        input: {
          inputComponent: ValueInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: { ...maskInputProps({ set: setValue }), entry }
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
    const { registerMapping } = useClientZustand.getState()
    useValueInputZustand
      .getState()
      .setDataType(writeDataTypeFor(registerMapping.holding_registers[address]?.dataType))
  }, [address])

  return <DataTypeSelectInput dataType={dataType} setDataType={setDataType} />
})

interface WriteRegisterProps {
  groupId: string
  address: number
  byteOrder: ByteOrder
}

interface DraftProps extends WriteRegisterProps {
  entry: ValueEntry
  draft: WriteDraft
}

/** What the fields make of the registers at an address. */
const useWriteDraft = (
  address: number,
  byteOrder: ByteOrder
): Pick<DraftProps, 'entry' | 'draft'> => {
  const dataType = useValueInputZustand((z) => z.dataType)
  const value = useValueInputZustand((z) => z.value)
  const valid = useValueInputZustand((z) => z.valid)
  const point = useClientZustand((z) => z.registerMapping.holding_registers[address])
  const showRaw = useLayoutZustand((z) => z.showClientRawValues)

  return useMemo(() => {
    const entry = valueEntryFor(dataType, point, showRaw)
    return {
      entry,
      draft: draftWrite({ dataType, value, valid, entry, point, address, byteOrder })
    }
  }, [dataType, value, valid, point, showRaw, address, byteOrder])
}

//
//
// What goes out, before it does
const RegisterPreview = meme(({ groupId, address, byteOrder, entry, draft }: DraftProps) => {
  const dataType = useValueInputZustand((z) => z.dataType)
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)
  const point = useClientZustand((z) => z.registerMapping.holding_registers[address])
  const groupName = useClientZustand(
    (z) => z.readGroups.holding_registers.find(({ id }) => id === groupId)?.name
  )

  const about = [
    point?.comment,
    dataType,
    ...(entry === 'plain'
      ? []
      : [`scaling ${point?.scalingFactor ?? 1}`, point?.interpolate && 'interpolated'])
  ]

  return (
    <Typography component="div" variant="body2" color="textSecondary">
      <div data-testid="write-register-scaling">{about.filter(Boolean).join(' · ')}</div>
      {entry === 'no-inverse' && (
        <div data-testid="write-register-no-inverse">
          This scaling gives different raw values the same value, so type the raw value
        </div>
      )}
      <div>
        Byte order{' '}
        <Box
          component="span"
          data-testid="write-register-byte-order"
          sx={{ fontFamily: 'monospace' }}
        >
          {byteOrder}
        </Box>
        {groupName !== undefined && `, from ${groupName}`}
      </div>
      {draft.ok ? (
        <>
          {entry !== 'plain' && (
            <div>
              Raw value <span data-testid="write-register-raw">{draft.raw}</span>, which stands for{' '}
              <span data-testid="write-register-engineering">
                {scaleValue(String(draft.raw), dataType, point)}
              </span>
            </div>
          )}
          <div>
            Sends{' '}
            <Box
              component="span"
              data-testid="write-register-hex"
              sx={{ fontFamily: 'monospace', color: 'text.primary' }}
            >
              {draft.hex}
            </Box>{' '}
            in {registerWidth(dataType) === 1 ? 'register' : 'registers'}{' '}
            {addressRangeText(address, address + registerWidth(dataType) - 1, addressBase)}
          </div>
        </>
      ) : (
        <Box data-testid="write-register-problem" sx={{ color: 'error.light' }}>
          {draft.problem}
        </Box>
      )}
    </Typography>
  )
})

interface WriteButtonsProps extends DraftProps {
  onWritten: () => void
}

const WriteRegisterButtons = meme(
  ({ groupId, address, byteOrder, entry, draft, onWritten }: WriteButtonsProps) => {
    const dataType = useValueInputZustand((z) => z.dataType)
    const value = useValueInputZustand((z) => z.value)
    const shown = useClientZustand((z) => address + Number(z.registerConfig.addressBase))

    const write = useCallback(
      (single: boolean): void => {
        if (!draft.ok) return
        const typed = entry === 'raw' || entry === 'no-inverse' ? `raw ${value}` : value
        void writeToGroup(groupId, `Write ${shown} = ${typed}`, {
          address,
          type: 'holding_registers',
          dataType,
          value: draft.raw,
          single,
          byteOrder
        })
        onWritten()
      },
      [draft, entry, value, groupId, shown, address, dataType, byteOrder, onWritten]
    )
    const writeSingle = useCallback((): void => write(true), [write])
    const writeMultiple = useCallback((): void => write(false), [write])

    return (
      <ButtonGroup>
        <Button
          title="FC6: Write single register"
          disabled={!draft.ok || !['int16', 'uint16'].includes(dataType)}
          onClick={writeSingle}
          data-testid="write-fc6-btn"
        >
          Write FC6
        </Button>
        <Button
          title="FC16: Write multiple registers"
          disabled={!draft.ok}
          onClick={writeMultiple}
          data-testid="write-fc16-btn"
        >
          Write FC16
        </Button>
      </ButtonGroup>
    )
  }
)

interface WriteModalProps extends WriteRegisterProps {
  onClose: () => void
}

/** Writes one holding register of a group, in the byte order of that group. */
const WriteModal = meme(({ onClose, ...register }: WriteModalProps) => {
  const { address, byteOrder } = register
  const { entry, draft } = useWriteDraft(address, byteOrder)
  const shown = useClientZustand((z) => address + Number(z.registerConfig.addressBase))

  const handleClose = useCallback(() => {
    useValueInputZustand.getState().resetValue()
    onClose()
  }, [onClose])

  return (
    <Dialog open onClose={handleClose} maxWidth="xs" fullWidth>
      <DialogTitle>Write register {shown}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* The outlined labels of the fields stand above their boxes. */}
        <Box sx={{ display: 'flex', gap: 1.5, pt: 1 }}>
          <Box sx={{ flexShrink: 0 }}>
            <DataTypeSelect address={address} />
          </Box>
          <ValueField entry={entry} />
        </Box>
        <RegisterPreview {...register} entry={entry} draft={draft} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="text" onClick={handleClose} data-testid="write-cancel-btn">
          Cancel
        </Button>
        <WriteRegisterButtons {...register} entry={entry} draft={draft} onWritten={handleClose} />
      </DialogActions>
    </Dialog>
  )
})

export default WriteModal
