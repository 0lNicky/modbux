import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import TextField from '@mui/material/TextField'
import AddressBaseInput from '@renderer/components/shared/inputs/AddressBaseInput'
import LengthInput from '@renderer/components/shared/inputs/LengthInput'
import { meme } from '@renderer/components/shared/inputs/meme'
import { maskInputProps } from '@renderer/components/shared/inputs/types'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useClientZustand } from '@renderer/context/client.zustand'
import { maxReadQuantity, registersFrom, RegisterType } from '@shared'
import { ElementType } from 'react'

// Protocol
const TypeSelect = meme(() => {
  const labelId = 'register-type-select'
  const type = useClientZustand((z) => z.registerConfig.type)

  // A register scan reads this field once, for the chunk size one response
  // carries, and `_scanRegister` reads it again for every chunk. Changing it
  // between the two asks a device for 2000 holding registers. The scan dialog
  // disables every field it owns while it runs; this one sits in the top bar,
  // and what kept it out of reach was the strip the dialog draws over it.
  const scanning = useDataZustand((z) => z.clientState.scanningRegisters)

  const setType = useClientZustand.getState().setType

  return (
    <FormControl size="small">
      <InputLabel id={labelId}>Type</InputLabel>
      <Select
        disabled={scanning}
        size="small"
        labelId={labelId}
        value={type}
        label="Type"
        onChange={(e) => setType(e.target.value as RegisterType)}
        data-testid="reg-type-select"
      >
        <MenuItem value={'coils'}>Coils</MenuItem>
        <MenuItem value={'discrete_inputs'}>Discrete Inputs</MenuItem>
        <MenuItem value={'input_registers'}>Input Registers</MenuItem>
        <MenuItem value={'holding_registers'}>Holding Registers</MenuItem>
      </Select>
    </FormControl>
  )
})

//
//
// Address
const Address = meme(() => {
  const address = useClientZustand((z) => z.registerConfig.address)

  const setAddress = useClientZustand.getState().setAddress

  return (
    <AddressBaseInput
      address={address}
      setAddress={setAddress}
      testId="reg-address-input"
      baseTestId="reg-base"
    />
  )
})

//
//
// Length
const Length = meme(() => {
  const length = useClientZustand((z) => String(z.registerConfig.length))
  const lengthValid = useClientZustand((z) => z.valid.length)
  const address = useClientZustand((z) => z.registerConfig.address)
  const type = useClientZustand((z) => z.registerConfig.type)

  const setLength = useClientZustand.getState().setLength

  // Both ceilings a read has: what one response carries, by register type, and
  // how many registers are left from the address. `LengthInput` held the first
  // at 125 whatever it was passed, so a coil read stopped at 125 of the 2000
  // FC01 answers.
  const max = Math.min(maxReadQuantity([type]), registersFrom(address))

  return (
    <TextField
      label="Length"
      variant="outlined"
      size="small"
      sx={{ width: 60 }}
      value={length}
      data-testid="reg-length-input"
      error={!lengthValid}
      slotProps={{
        input: {
          inputComponent: LengthInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: setLength, max })
        }
      }}
    />
  )
})

const RegisterConfig = meme(() => {
  return (
    <>
      <TypeSelect />
      <Box sx={{ display: 'flex', gap: 2, marginRight: 'auto' }}>
        <Address />
        <Length />
      </Box>
    </>
  )
})

export default RegisterConfig
