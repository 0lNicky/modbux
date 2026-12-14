import { cyan } from '@mui/material/colors'
import { alpha } from '@mui/material/styles'
import type { ScanGroup } from '@renderer/context/data.zustand.types'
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

/** What a scan found, apart from the green, orange and red of a read group. */
export const SCAN_COLOR = cyan[300]
export const SCAN_BACKGROUND = alpha(cyan[500], 0.16)

export const clockText = (at: number): string => DateTime.fromMillis(at).toFormat('HH:mm:ss')

/** A range of addresses as the user counts them, such as `0 to 10`. */
export const addressRangeText = (
  first: number,
  last: number,
  addressBase: RegisterConfig['addressBase']
): string => {
  const shown = (address: number): number => address + Number(addressBase)
  return last > first ? `${shown(first)} to ${shown(last)}` : `${shown(first)}`
}

/** The addresses a group covers, such as `0 to 10 · 11 bits`. */
export const readGroupRangeText = (
  type: RegisterType,
  { address, length }: Pick<ReadGroup, 'address' | 'length'>,
  addressBase: RegisterConfig['addressBase']
): string => {
  const unit = isNumberRegister(type) ? 'register' : 'bit'
  return `${addressRangeText(address, address + length - 1, addressBase)} · ${length} ${unit}${length === 1 ? '' : 's'}`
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
  if (outcome === 'ok') return `${durationMs} ms · ${clockText(attemptedAt)}`

  return [
    failureText(status),
    ...(consecutiveFailures > 1 ? [`failed ${consecutiveFailures} times in a row`] : []),
    ...(lastSuccessAt !== undefined ? [`last OK ${clockText(lastSuccessAt)}`] : [])
  ].join(' · ')
}

/** What a scan walked, what it found and when, such as `0 to 999 · 5 found · 12:10:22`. */
export const scanGroupText = (
  { range: [first, last], rows, scannedAt }: ScanGroup,
  addressBase: RegisterConfig['addressBase']
): string =>
  `${addressRangeText(first, last, addressBase)} · ${rows.length} found · ${clockText(scannedAt)}`
