import { meme } from '@renderer/components/shared/inputs/meme'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useClientZustand } from '@renderer/context/client.zustand'
import { getDummyRegisterData } from '@shared'
import { useCallback } from 'react'
import type { SetAnchorProps } from './MenuButton'
import Button from '@mui/material/Button'

const LoadDummyDataButton = meme(({ setAnchor }: SetAnchorProps) => {
  const disabled = useDataZustand((z) => z.clientState.connectState !== 'disconnected')

  // Load dummy data for the visible read groups of the type on screen so
  // columns can be edited without having to connect to the device or read it
  const loadDummy = useCallback(() => {
    const { readGroups, registerConfig } = useClientZustand.getState()
    const dataZustand = useDataZustand.getState()
    const dummyData = readGroups[registerConfig.type]
      .filter(({ hidden }) => !hidden)
      .flatMap(({ address, length }) =>
        Array.from({ length }, (_, index) => getDummyRegisterData(address + index))
      )

    dataZustand.setRegisterData(dummyData)
    setAnchor(null)
  }, [setAnchor])

  return (
    <Button
      sx={{ my: 1 }}
      variant="outlined"
      disabled={disabled}
      size="small"
      onClick={loadDummy}
      data-testid="load-dummy-data-btn"
    >
      Load Dummy Data
    </Button>
  )
})

export default LoadDummyDataButton
