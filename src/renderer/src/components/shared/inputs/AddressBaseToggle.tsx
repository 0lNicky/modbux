import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useCallback } from 'react'
import { meme } from './meme'

interface AddressBaseToggleProps {
  disabled?: boolean
  baseTestId: string
}

/** Whether the first address is written as 0 or as 1, for the whole client. */
const AddressBaseToggle = meme(({ disabled, baseTestId }: AddressBaseToggleProps): JSX.Element => {
  const addressBase = useClientZustand((z) => z.registerConfig.addressBase)

  const handleBaseChange = useCallback((_event: unknown, value: '0' | '1' | null): void => {
    if (value === null) return
    const clientZustand = useClientZustand.getState()
    clientZustand.setAddressBase(value)
  }, [])

  return (
    <ToggleButtonGroup
      disabled={disabled}
      size="small"
      exclusive
      color="primary"
      value={addressBase}
      onChange={handleBaseChange}
    >
      <ToggleButton value={'0'} data-testid={`${baseTestId}-0-btn`} aria-label="Address base 0">
        0
      </ToggleButton>
      <ToggleButton value={'1'} data-testid={`${baseTestId}-1-btn`} aria-label="Address base 1">
        1
      </ToggleButton>
    </ToggleButtonGroup>
  )
})

export default AddressBaseToggle
