import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useClientZustand } from '@renderer/context/client.zustand'
import { RegisterType } from '@shared'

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

const RegisterConfig = meme(() => (
  // Keeps the buttons after it at the far end of the bar.
  <Box sx={{ marginRight: 'auto' }}>
    <TypeSelect />
  </Box>
))

export default RegisterConfig
