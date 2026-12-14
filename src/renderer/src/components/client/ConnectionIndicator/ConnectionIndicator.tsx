import Lan from '@mui/icons-material/Lan'
import Chip, { ChipProps } from '@mui/material/Chip'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { connectionIndicatorState, ConnectionIndicatorState } from '@shared'
import { useEffect, useReducer } from 'react'

const COLORS: Record<Exclude<ConnectionIndicatorState, 'hidden'>, ChipProps['color']> = {
  connected: 'success',
  stale: 'warning',
  reconnecting: 'error',
  disconnected: 'error'
}

/**
 * Whether the TCP connection stands, and how long ago anything last answered on
 * it, an exception response included.
 */
const ConnectionIndicator = meme((): JSX.Element | null => {
  const protocol = useClientZustand((z) => z.connectionConfig.protocol)
  const connectState = useDataZustand((z) => z.clientState.connectState)
  const health = useDataZustand((z) => z.connectionHealth)
  const staleAfterSeconds = useLayoutZustand((z) => z.staleAfterSeconds)
  const [, drawAgain] = useReducer((count: number) => count + 1, 0)

  const now = Date.now()
  const state = connectionIndicatorState({
    protocol,
    connectState,
    health,
    now,
    staleAfterMs: staleAfterSeconds * 1000
  })

  // Silence sends no event, so a clock draws the seconds it has lasted.
  const ticking = state === 'connected' || state === 'stale'
  useEffect(() => {
    if (!ticking) return undefined
    const interval = setInterval(drawAgain, 1000)
    return (): void => clearInterval(interval)
  }, [ticking])

  if (state === 'hidden') return null

  const { lastResponseAt, reconnectAttempt } = health
  const seconds =
    lastResponseAt === undefined ? undefined : Math.floor(Math.max(0, now - lastResponseAt) / 1000)

  const text = {
    connected: `TCP connected · ${seconds === undefined ? 'no reply yet' : `last reply ${seconds} s ago`}`,
    stale: `TCP connected · no reply for ${seconds} s`,
    reconnecting: `TCP disconnected · reconnecting, attempt ${reconnectAttempt}`,
    disconnected: connectState === 'connecting' ? 'TCP connecting' : 'TCP disconnected'
  }[state]

  return (
    <Chip
      data-testid="connection-indicator"
      data-state={state}
      variant="outlined"
      color={COLORS[state]}
      icon={<Lan fontSize="small" />}
      label={text}
      sx={{ fontVariantNumeric: 'tabular-nums' }}
    />
  )
})

export default ConnectionIndicator
