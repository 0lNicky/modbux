import { isNumberRegister, ReadGroup, ReadGroupStatus, RegisterConfig, RegisterType } from '@shared'
import { DateTime } from 'luxon'
import type { ReadGroupMark } from './ReadGroupStatusIcon'

/** The colour of a status text, as `sx` takes it. The `color` prop knows no such path. */
export const READ_GROUP_STATUS_COLORS: Record<ReadGroupMark, string> = {
  ok: 'text.secondary',
  unread: 'text.secondary',
  timeout: 'warning.main',
  exception: 'error.light',
  error: 'error.light'
}

const clock = (at: number): string => DateTime.fromMillis(at).toFormat('HH:mm:ss')

/** The addresses a group covers, such as `0 to 10 · 11 bits`. */
export const readGroupRangeText = (
  type: RegisterType,
  { address, length }: Pick<ReadGroup, 'address' | 'length'>,
  addressBase: RegisterConfig['addressBase']
): string => {
  const first = address + Number(addressBase)
  const range = length > 1 ? `${first} to ${first + length - 1}` : `${first}`
  const unit = isNumberRegister(type) ? 'register' : 'bit'
  return `${range} · ${length} ${unit}${length === 1 ? '' : 's'}`
}

const failureText = ({ outcome, exceptionCode, message, durationMs }: ReadGroupStatus): string => {
  if (outcome === 'exception') return `Exception ${exceptionCode}`
  if (outcome === 'timeout') return `Timeout ${durationMs} ms`
  return message ?? 'Failed'
}

/** How a group's last read went, and for a failed one how it went before that. */
export const readGroupStatusText = (status: ReadGroupStatus | undefined): string => {
  if (!status) return 'Not read yet'
  const { outcome, durationMs, attemptedAt, consecutiveFailures, lastSuccessAt } = status
  if (outcome === 'ok') return `${durationMs} ms · ${clock(attemptedAt)}`

  return [
    failureText(status),
    ...(consecutiveFailures > 1 ? [`failed ${consecutiveFailures} times in a row`] : []),
    ...(lastSuccessAt !== undefined ? [`last OK ${clock(lastSuccessAt)}`] : [])
  ].join(' · ')
}
