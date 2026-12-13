import { useDataZustand } from '@renderer/context/data.zustand'
import { WriteOutcome, WriteParameters } from '@shared'

const CANNOT_WRITE = 'ModKit cannot write this value'

const REFUSALS: Record<Extract<WriteOutcome, { written: false }>['reason'], string> = {
  not_connected: 'not connected',
  busy: 'a scan, a read or another write is running',
  refused: CANNOT_WRITE
}

const failureOf = (outcome: WriteOutcome | undefined): string | undefined => {
  // Main answers nothing to a request its schema refuses.
  if (!outcome) return CANNOT_WRITE
  return outcome.written ? outcome.error : REFUSALS[outcome.reason]
}

/**
 * Sends a write, and has the header of the group say how it went.
 *
 * `what` names the write in that header, such as `Write 5 = ON`.
 */
export const writeToGroup = async (
  groupId: string,
  what: string,
  parameters: WriteParameters
): Promise<void> => {
  const failure = failureOf(await window.api.write(parameters))
  useDataZustand.getState().setWriteResult(groupId, {
    ok: failure === undefined,
    message: failure === undefined ? `${what} OK` : `${what} failed: ${failure}`
  })
}
