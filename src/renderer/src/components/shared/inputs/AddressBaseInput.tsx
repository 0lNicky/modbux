import { InputBaseComponentProps } from '@mui/material/InputBase'
import TextField from '@mui/material/TextField'
import { useClientZustand } from '@renderer/context/client.zustand'
import { MaskSetFn } from '@renderer/context/client.zustand.types'
import { ElementType, useCallback } from 'react'
import AddressBaseToggle from './AddressBaseToggle'
import { maskInputProps } from './types'
import UIntInput from './UintInput'
import { meme } from './meme'

interface AddressBaseInputProps {
  disabled?: boolean
  address: number
  setAddress: MaskSetFn
  testId: string
  baseTestId: string
}

const AddressBaseInput = meme(
  ({ disabled, address, setAddress, testId, baseTestId }: AddressBaseInputProps): JSX.Element => {
    const addressBase = useClientZustand((z) => z.registerConfig.addressBase)

    const base = Number(addressBase)
    const displayValue = String(address + base)

    const handleSetAddress = useCallback(
      (v: string) => setAddress(String(Math.max(0, Number(v) - base))),
      [setAddress, base]
    )

    return (
      <TextField
        disabled={disabled}
        label="Address"
        variant="outlined"
        size="small"
        sx={{ width: 110, '& .MuiInputBase-root': { pr: 0 } }}
        value={displayValue}
        data-testid={testId}
        slotProps={{
          input: {
            inputComponent: UIntInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
            inputProps: maskInputProps({ set: handleSetAddress, max: 65535 + base }),
            endAdornment: <AddressBaseToggle disabled={disabled} baseTestId={baseTestId} />
          }
        }}
      />
    )
  }
)

export default AddressBaseInput
