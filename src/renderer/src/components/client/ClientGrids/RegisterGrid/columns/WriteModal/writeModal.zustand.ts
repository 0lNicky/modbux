/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { valueInHex } from '@renderer/components/shared/registerHex'
import { MaskSetFn } from '@renderer/context/client.zustand.types'
import {
  BaseDataType,
  BaseDataTypeSchema,
  ByteOrder,
  FLOAT32_MAX,
  getAddressFitError,
  getValueRangeError,
  isScaled,
  nearestRawValue,
  RegisterMapValue,
  scalableDataTypes,
  scalingHasInverse
} from '@shared'
import { create } from 'zustand'
import { mutative } from 'zustand-mutative'

/** What the dialog writes with when the address does not name a type. */
const DEFAULT_WRITE_DATA_TYPE: BaseDataType = 'int16'

/**
 * The data type the dialog opens with for an address.
 *
 * This store outlives the dialog, so an address the mapping says nothing about
 * would otherwise be written with whatever the address before it used. `none`
 * is a mapping without a type rather than a type to write with.
 */
export const writeDataTypeFor = (mapped: unknown): BaseDataType => {
  const result = BaseDataTypeSchema.safeParse(mapped)
  if (!result.success || result.data === 'none') return DEFAULT_WRITE_DATA_TYPE
  return result.data
}

/**
 * What the field takes.
 *
 * - `plain`: the grid does not scale the value, so there is one number for it.
 * - `engineering`: the number the grid shows.
 * - `raw`: the number in the registers, because the View menu shows raw values.
 * - `no-inverse`: that number as well, because the scaling cannot be undone.
 */
export type ValueEntry = 'plain' | 'engineering' | 'raw' | 'no-inverse'

/**
 * The mapping's scaling is about its own data type, so a value written as
 * another one is not scaled.
 */
export const valueEntryFor = (
  dataType: BaseDataType,
  point: RegisterMapValue | undefined,
  showRaw: boolean
): ValueEntry => {
  const scaled =
    point?.dataType === dataType && scalableDataTypes.includes(dataType) && isScaled(point)
  if (!scaled) return 'plain'
  if (showRaw) return 'raw'
  return scalingHasInverse(point) ? 'engineering' : 'no-inverse'
}

/** What goes out, or why nothing can. */
export type WriteDraft = { ok: true; raw: number; hex: string } | { ok: false; problem: string }

export const draftWrite = ({
  dataType,
  value,
  valid,
  entry,
  point,
  address,
  byteOrder
}: {
  dataType: BaseDataType
  value: string
  valid: boolean
  entry: ValueEntry
  point: RegisterMapValue | undefined
  address: number
  byteOrder: ByteOrder
}): WriteDraft => {
  const refuse = (problem: string): WriteDraft => ({ ok: false, problem })

  if (dataType === 'none' || dataType === 'utf8') {
    return refuse('ModKit cannot write a value of this type')
  }
  // An empty field is `Number('')`, which is 0, and 0 is a value the device
  // accepts without complaint. The mask says whether anything was typed, and it
  // lets a lone separator through.
  const typed = Number(value)
  if (!valid || Number.isNaN(typed)) return refuse('Type a value')
  if (getAddressFitError(dataType, address)) {
    return refuse(`The registers of a ${dataType} run past the last address`)
  }

  const raw = entry === 'engineering' ? nearestRawValue(typed, dataType, point) : typed
  const problem =
    Math.abs(raw) > (dataType === 'float' ? FLOAT32_MAX : Number.MAX_VALUE)
      ? `A ${dataType} cannot hold a number this large`
      : getValueRangeError(dataType, raw)
  if (problem)
    return refuse(entry === 'engineering' ? `The raw value is ${raw}. ${problem}` : problem)

  return { ok: true, raw, hex: valueInHex(dataType, raw, byteOrder) }
}

interface ValueInputZustand {
  dataType: BaseDataType
  setDataType: (dataType: BaseDataType) => void
  value: string
  valid: boolean
  setValue: MaskSetFn
  resetValue: () => void
}

export const useValueInputZustand = create<ValueInputZustand, [['zustand/mutative', never]]>(
  mutative((set) => ({
    dataType: DEFAULT_WRITE_DATA_TYPE,
    setDataType: (dataType) =>
      set((state) => {
        state.dataType = dataType
      }),
    value: '0',
    valid: true,
    setValue: (value, valid) =>
      set((state) => {
        state.value = value
        state.valid = !!valid
      }),
    // The dialog closes on a value nobody typed, so it closes on a valid one.
    // `setValue` reads its second argument as the verdict, and a reset that
    // leaves it out marks a plain 0 as invalid for the next address opened.
    resetValue: () =>
      set((state) => {
        state.value = '0'
        state.valid = true
      })
  }))
)
