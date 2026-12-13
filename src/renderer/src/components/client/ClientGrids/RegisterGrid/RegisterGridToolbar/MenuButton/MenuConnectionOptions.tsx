import Checkbox from '@mui/material/Checkbox'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { MAX_STALE_AFTER_SECONDS } from '@renderer/context/layout.zustand.types'
import { maskInputProps } from '@renderer/components/shared/inputs/types'
import UIntInput from '@renderer/components/shared/inputs/UintInput'
import { InputBaseComponentProps } from '@mui/material/InputBase'
import TextField from '@mui/material/TextField'
import { ChangeEvent, ElementType, useCallback, useState } from 'react'

/**
 * How long nothing may answer before the connection indicator says so.
 *
 * The field holds its own text, because an emptied field is no number the store
 * takes, and leaving it puts back the one the store has.
 */
const StaleAfterField = meme((): JSX.Element => {
  const [text, setText] = useState(() => String(useLayoutZustand.getState().staleAfterSeconds))

  const handleText = useCallback((value: string): void => {
    const layoutZustand = useLayoutZustand.getState()
    setText(value)
    layoutZustand.setStaleAfterSeconds(Number(value))
  }, [])

  const handleBlur = useCallback((): void => {
    const layoutZustand = useLayoutZustand.getState()
    setText(String(layoutZustand.staleAfterSeconds))
  }, [])

  return (
    <TextField
      label="Warn after no reply for (s)"
      variant="outlined"
      size="small"
      sx={{ mt: 1 }}
      value={text}
      onBlur={handleBlur}
      data-testid="stale-after-input"
      slotProps={{
        input: {
          inputComponent: UIntInput as unknown as ElementType<InputBaseComponentProps, 'input'>,
          inputProps: maskInputProps({ set: handleText, max: MAX_STALE_AFTER_SECONDS })
        }
      }}
    />
  )
})

// RTU over TCP (encapsulated RTU) is a niche, TCP-family transport, so it lives
// here in the options menu rather than as a third connection toggle. Only shown
// when TCP is selected; serial RTU has no use for it.
const MenuConnectionOptions = meme((): JSX.Element | null => {
  const protocol = useClientZustand((z) => z.connectionConfig.protocol)
  const disabled = useDataZustand((z) => z.clientState.connectState !== 'disconnected')

  const handleChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    const clientZustand = useClientZustand.getState()
    clientZustand.setProtocol(event.target.checked ? 'ModbusRtuOverTcp' : 'ModbusTcp')
  }, [])

  if (protocol === 'ModbusRtu') return null

  const rtuOverTcp = protocol === 'ModbusRtuOverTcp'

  return (
    <>
      <FormControlLabel
        disabled={disabled}
        control={
          <Checkbox
            size="small"
            // Warning colour here and on the TCP button, so ticking the box
            // shows you straight away which control out on the toolbar is
            // going to change.
            color="warning"
            checked={rtuOverTcp}
            onChange={handleChange}
            data-testid="rtu-over-tcp-checkbox"
          />
        }
        label="RTU over TCP"
      />
      <StaleAfterField />
      <Divider sx={{ my: 1 }} />
    </>
  )
})

export default MenuConnectionOptions
