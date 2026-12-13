import Button from '@mui/material/Button'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useDataZustand } from '@renderer/context/data.zustand'

const ClearButton = meme((): JSX.Element => {
  const noData = useDataZustand(
    (z) =>
      Object.values(z.scanGroups).every((scanGroup) => scanGroup === undefined) &&
      Object.values(z.groupRows).every(({ length }) => length === 0)
  )
  const polling = useDataZustand((z) => z.clientState.polling)
  const disabled = noData || polling

  const clearRegisterData = useDataZustand.getState().clearRegisterData

  return (
    <Button
      data-testid="clear-data-btn"
      disabled={disabled}
      size="small"
      variant="outlined"
      onClick={clearRegisterData}
    >
      Clear
    </Button>
  )
})

export default ClearButton
