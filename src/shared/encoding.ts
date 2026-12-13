// `types/server.ts` imports `getAddressFitError`, `getValueRangeError` and
// `MAX_UTF8_LENGTH` from here, so this reads the barrel no longer: it would be a
// cycle through `types/index.ts`. `import type` says which names the compiler
// erases, and the cycle back through `types/server.ts` is one of them.
// `DataTypeSchema` is the one value below, out of a module that imports zod and
// nothing else.
import { DataTypeSchema, type DataType, type EncodableDataType } from './types/datatype'
import type { RegisterParams } from './types/server'
import type { ByteOrderFlags } from './types/byteOrder'

/**
 * Whether bit `bit` of `word` is set.
 *
 * `&` is a 32 bit signed operation, so `word & (2 ** bit)` answered false for
 * bit 31 of 2 ** 31 and for every bit above it. Both callers ask for bits 0 to
 * 15 of a one register bitmap, which `BitMapConfigSchema` and `registerWidth`
 * hold them to, so the arithmetic answers a question nothing asks yet.
 */
export const getBit = (word: number, bit: number): boolean => Math.floor(word / 2 ** bit) % 2 === 1

/** The width the add dialog offers for a string when the field is left alone. */
export const DEFAULT_UTF8_LENGTH = 10

/**
 * The widest string a register map holds, which is the add dialog's own mask.
 *
 * The protocol puts a ceiling under it either way: FC3 and FC4 answer at most
 * 125 registers, so a string wider than that cannot be read in one request.
 * The number here is the one `RegisterLengthInput` has always masked to, and
 * `RegisterParamsBasePartSchema` states it too, because a config file is the
 * other door and the map is the only thing that bounded it there: one string of
 * 65536 made `addRegister` send 65536 `register_value` messages in one
 * synchronous loop.
 */
export const MAX_UTF8_LENGTH = 124

/**
 * How many registers a value of this type occupies.
 *
 * One answer, because this was stated seven times and the copies disagreed on
 * `utf8`, so deleting a string erased registers belonging to its neighbours.
 * The switch is exhaustive: a new DataType is a type error here.
 */
export const registerWidth = (dataType: DataType, length?: number): number => {
  switch (dataType) {
    case 'utf8':
      return length ?? DEFAULT_UTF8_LENGTH

    case 'int32':
    case 'uint32':
    case 'float':
    case 'unix':
      return 2

    case 'int64':
    case 'uint64':
    case 'double':
    case 'datetime':
      return 4

    case 'none':
    case 'int16':
    case 'uint16':
    case 'bitmap':
      return 1
  }
}

/**
 * The most registers a number spans. A word belongs to a register starting at
 * its own address or at one of the `MAX_NUMBER_REGISTER_WIDTH - 1` before it.
 *
 * Read off the table above rather than written again, so a wider type is one
 * edit. `utf8` is left out because its width is the length the user chose, and
 * a string composes no value out of the words around it.
 */
export const MAX_NUMBER_REGISTER_WIDTH = Math.max(
  ...DataTypeSchema.options
    .filter((dataType) => dataType !== 'utf8')
    .map((dataType) => registerWidth(dataType))
)

/**
 * A value's bytes in the order its registers hold them, from the big endian
 * ABCD it is written in, or back again.
 *
 * `littleEndian` reverses the words and `byteSwap` swaps the two bytes inside
 * each word. Each undoes itself, and the two commute because one moves only
 * the word a byte sits in and the other only its half, so the one permutation
 * goes both ways: `createRegisters` calls it to lay a value out,
 * `convertRegisterData` to read one back, and `foldWordIntoComposite` for
 * both. `littleBigEndian.md`, beside this file, puts 0x12345678 through all
 * four orders.
 *
 * A value one register wide comes back as it went in, so `int16`, `uint16` and
 * `bitmap` read the same in every order.
 */
export const reorderBytes = (
  bytes: Uint8Array,
  { littleEndian, byteSwap }: ByteOrderFlags
): Uint8Array<ArrayBuffer> => {
  const reordered = new Uint8Array(bytes.length)
  const words = bytes.length / 2
  const swapsBytes = byteSwap && words > 1
  for (const [index, byte] of bytes.entries()) {
    const word = Math.floor(index / 2)
    const half = index % 2
    const targetWord = littleEndian ? words - 1 - word : word
    const targetHalf = swapsBytes ? 1 - half : half
    reordered[targetWord * 2 + targetHalf] = byte
  }
  return reordered
}

/**
 * Throws on a value outside the range, which `DataView` would wrap into another
 * one. NaN passes, and `DataView` writes it as 0.
 */
const assertInRange = <T extends number | bigint>(value: T, min: T, max: T): void => {
  if (value >= min && value <= max) return
  if (Number.isNaN(value)) return
  throw new RangeError(
    `The value is out of range. It must be >= ${min} and <= ${max}. Received ${value}`
  )
}

/**
 * A number as the 64 bit integer it goes out as. The range is the type's own,
 * where `getMinMaxValues` stops at the safe integers.
 */
const toWholeNumber = (value: number, min: bigint, max: bigint): bigint => {
  if (!Number.isInteger(value)) throw new RangeError(`${value} is not a whole number`)
  const whole = BigInt(value)
  assertInRange(whole, min, max)
  return whole
}

/**
 * The registers a value goes out as.
 *
 * Without `Buffer`, because the renderer has none and the write dialog shows
 * what this answers before main sends it.
 */
export const createRegisters = (
  dataType: EncodableDataType,
  value: number,
  order: ByteOrderFlags
): [number, ...number[]] => {
  let bytes = new Uint8Array(registerWidth(dataType) * 2)
  const view = new DataView(bytes.buffer)

  switch (dataType) {
    case 'int16':
      assertInRange(value, -(2 ** 15), 2 ** 15 - 1)
      view.setInt16(0, value)
      break
    case 'uint16':
    case 'bitmap':
      assertInRange(value, 0, 2 ** 16 - 1)
      view.setUint16(0, value)
      break
    case 'int32':
      assertInRange(value, -(2 ** 31), 2 ** 31 - 1)
      view.setInt32(0, value)
      break
    case 'uint32':
      assertInRange(value, 0, 2 ** 32 - 1)
      view.setUint32(0, value)
      break
    case 'float':
      view.setFloat32(0, value)
      break
    case 'int64':
      view.setBigInt64(0, toWholeNumber(value, -(2n ** 63n), 2n ** 63n - 1n))
      break
    case 'uint64':
      view.setBigUint64(0, toWholeNumber(value, 0n, 2n ** 64n - 1n))
      break
    case 'double':
      view.setFloat64(0, value)
      break
    case 'unix':
      view.setUint32(0, value)
      break
    case 'datetime':
      bytes = encodeIEC870DateTime(value)
      break
  }

  // Convert bytes to array of 16-bit words. `registerWidth` is one at its
  // smallest over this type, so the first word is always there and the return
  // type says so: `_writeRegister` sends registers[0] to FC6.
  const ordered = new DataView(reorderBytes(bytes, order).buffer)
  const registers: [number, ...number[]] = [ordered.getUint16(0)]
  for (let i = 2; i < ordered.byteLength; i += 2) {
    registers.push(ordered.getUint16(i))
  }

  return registers
}

/**
 * The window an IEC 870-5 datetime can carry, in milliseconds.
 *
 * The format holds the year as a seven bit offset from 2000, so 2000 through
 * 2127 is the whole of it and a year outside has no encoding at all.
 * `parseIEC870DateTime` cannot say so, because the same seven bits mask a wrong
 * year into a right-looking one on the way back, which is why this is the
 * encoder's question. Both ends are stated once: `getMinMaxValues` hands them to
 * the mask and `encodeIEC870DateTime` clamps to them, and a mask wider than the
 * clamp accepts a date the register does not get.
 */
const IEC870_MIN_MS = Date.UTC(2000, 0, 1)
const IEC870_MAX_MS = Date.UTC(2127, 11, 31, 23, 59, 59, 999)

/**
 * Encode a timestamp (milliseconds) to IEC 870-5 datetime format (8 bytes / 4 registers).
 *
 * Only the low end clamped, and the decoder masks the year to seven bits, so
 * 2200 came back as 2072 with nothing to say it had moved.
 */
export const encodeIEC870DateTime = (timestampMs: number): Uint8Array<ArrayBuffer> => {
  const dt = new Date(Math.min(Math.max(timestampMs, IEC870_MIN_MS), IEC870_MAX_MS))
  const bytes = new Uint8Array(8)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, dt.getUTCFullYear() - 2000)
  view.setUint16(2, ((dt.getUTCMonth() + 1) << 8) | dt.getUTCDate())
  view.setUint16(4, (dt.getUTCHours() << 8) | dt.getUTCMinutes())
  view.setUint16(6, dt.getUTCSeconds() * 1000 + dt.getUTCMilliseconds())
  return bytes
}

/**
 * Encode a UTF-8 string to Modbus registers (null-padded).
 */
export const createStringRegisters = (text: string, registerCount: number): number[] => {
  const byteLength = registerCount * 2
  const buf = Buffer.alloc(byteLength, 0)
  buf.write(text, 'utf-8')
  const registers: number[] = []
  for (let i = 0; i < byteLength; i += 2) {
    registers.push(buf.readUInt16BE(i))
  }
  return registers
}

export const getMinMaxValues = (dataType: DataType): { min: number; max: number } => {
  switch (dataType) {
    case 'int16':
      return { min: -32768, max: 32767 }
    case 'uint16':
    case 'bitmap':
      return { min: 0, max: 65535 }
    case 'int32':
      return { min: -2147483648, max: 2147483647 }
    case 'uint32':
      return { min: 0, max: 4294967295 }
    case 'int64':
      return { min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER } // JavaScript safe integer range
    case 'uint64':
      return { min: 0, max: Number.MAX_SAFE_INTEGER } // Max safe integer in JavaScript for unsigned 64-bit
    case 'float':
      return { min: Number.NEGATIVE_INFINITY, max: Number.POSITIVE_INFINITY } // Closest approximation for float
    case 'double':
      return { min: Number.NEGATIVE_INFINITY, max: Number.POSITIVE_INFINITY } // Double in JS is the same as float
    case 'unix':
      return { min: 0, max: 4294967295 } // uint32 range (seconds since epoch)
    case 'datetime':
      // Milliseconds, which is the unit `createRegisters` hands the encoder.
      // Stated in seconds, the whole range encoded to the clamp floor.
      return { min: IEC870_MIN_MS, max: IEC870_MAX_MS }
    case 'none':
    case 'utf8':
      return { min: 0, max: 0 } // Neither holds a number
  }
}

/**
 * What a server register entry holds, which is not always a number.
 *
 * A decimal string for the three types whose composite fills 64 bits as an
 * integer. It was `z.number()` for all of them: `applyRegisterValue` read the
 * composite back with `getBigUint64` and stored `Number(...)`, so four words of
 * 0xFFFF came out 18446744073709552000 rather than 18446744073709551615, and
 * `setBigUint64` takes its argument modulo 2 ** 64 rather than throwing, so the
 * next single word write on that entry collapsed it to the low word alone.
 * Measured: one more word after the flush left the entry holding 1.
 *
 * A string rather than a `bigint` because the store is persisted through
 * `JSON.stringify`, which refuses a bigint outright.
 */
export type ServerRegisterValue = number | string

/**
 * The types whose composite fills 64 bits as an integer.
 *
 * `applyRegisterValue` reads these three back with `getBigInt64` or
 * `getBigUint64`. `double` is the fourth type four registers wide and is not
 * here: its composite is a float64, which is exactly what a JS number is.
 */
export const holdsExact64Bits = (dataType: DataType): boolean =>
  dataType === 'int64' || dataType === 'uint64' || dataType === 'datetime'

/**
 * The exact composite a stored value stands for, or nothing when it stands for
 * none.
 *
 * Takes a `bigint` as well, because `ServerDelayedSetter` holds the composite
 * it last folded and that is the value the next word write reads first.
 *
 * `undefined` rather than `0n`, so a caller merging one word into a composite
 * aborts rather than rebuilding it from zero: the other three registers are
 * what zero would cost. `BigInt` throws on a fraction and on anything that is
 * not digits, and `ServerRegisterEntrySchema` takes a fractional number for a
 * 64 bit type, so a hand-edited config reaches this.
 */
export const toExact64Bits = (value: ServerRegisterValue | bigint): bigint | undefined => {
  try {
    return BigInt(value)
  } catch {
    return undefined
  }
}

/**
 * The types `createRegisters` throws on for a value outside their range.
 *
 * The others take anything: a `float` past its range becomes Infinity, `unix`
 * wraps at 32 bits and `datetime` goes through `encodeIEC870DateTime`, which
 * clamps to the format's own window. `none` and `utf8` are not
 * `EncodableDataType` and never reach the encoder at all.
 */
const RANGE_CHECKED_TYPES: readonly DataType[] = [
  'int16',
  'uint16',
  'bitmap',
  'int32',
  'uint32',
  'int64',
  'uint64'
]

/**
 * Whether `dataType` holds whole numbers only: the seven types
 * `useMinMaxInteger` masks to integers, which are the ones range checked above.
 */
export const isIntegerDataType = (dataType: DataType): boolean =>
  RANGE_CHECKED_TYPES.includes(dataType)

/**
 * Why `createRegisters` cannot encode `value` as `dataType`, or nothing.
 *
 * `RegisterParamsSchema` bounded the address and left the value bare, so a
 * config file carrying `{ dataType: 'uint16', value: 70000 }` threw out of
 * `addRegister`. The ranges are
 * `getMinMaxValues`, which the add dialog's mask already reads, so the file and
 * the field now answer the same question.
 *
 * A 64 bit value also has to be a whole number: `createRegisters` refuses a
 * fraction for one, and cuts it off for the narrower types.
 */
export const getValueRangeError = (dataType: DataType, value: number): string | undefined => {
  if (!RANGE_CHECKED_TYPES.includes(dataType)) return undefined

  if ((dataType === 'int64' || dataType === 'uint64') && !Number.isInteger(value)) {
    return `A ${dataType} value has to be a whole number`
  }

  const { min, max } = getMinMaxValues(dataType)
  if (value < min || value > max) {
    return `A ${dataType} value has to be between ${min} and ${max}`
  }

  return undefined
}

/** The largest finite float32. `createRegisters` writes anything above it as Infinity. */
export const FLOAT32_MAX = 3.4028234663852886e38

/** The decimals a float or double ramp holds, and its fields in the add dialog keep. */
export const RAMP_DECIMALS = 7

/**
 * The largest step a ramp on `dataType` takes, either way.
 *
 * An integer type takes its own span, which is what the Step field masks to.
 * A float or double takes `Number.MAX_SAFE_INTEGER`, below which the Step
 * field writes the number without an exponent and loses no whole digit.
 */
export const rampStepLimit = (dataType: DataType): number => {
  if (isIntegerDataType(dataType)) {
    const { min, max } = getMinMaxValues(dataType)
    return max - min
  }
  return Number.MAX_SAFE_INTEGER
}

/** `value` rounded to the `RAMP_DECIMALS` decimals a float or double ramp holds. */
export const toRampDecimals = (value: number): number => Number(value.toFixed(RAMP_DECIMALS))

/**
 * Why `step` is not a ramp step on `dataType` that the add dialog shows as it
 * is, or nothing. A step the Step field cannot show comes back from an edit
 * as the number the field made of it.
 */
export const getRampStepError = (dataType: DataType, step: number): string | undefined => {
  const limit = rampStepLimit(dataType)
  if (!(Math.abs(step) <= limit)) {
    return `A ${dataType} ramp step has to be between -${limit} and ${limit}`
  }
  if (!isIntegerDataType(dataType) && toRampDecimals(step) !== step) {
    return `A ${dataType} ramp step has at most ${RAMP_DECIMALS} decimals`
  }
  return undefined
}

/**
 * Why `value` is not a ramp start, min or max on `dataType` that the add
 * dialog shows as it is and the register can hold, or nothing.
 *
 * `createRegisters` writes a float past `FLOAT32_MAX` as Infinity, and the
 * fields keep `RAMP_DECIMALS` decimals. A whole number of any size is shown
 * in full by `formatRampValue`.
 */
export const getRampValueError = (
  dataType: DataType,
  field: 'start' | 'min' | 'max',
  value: number
): string | undefined => {
  if (!Number.isFinite(value)) return `A ramp ${field} has to be a finite number`
  if (dataType === 'float' && Math.abs(value) > FLOAT32_MAX) {
    return `A float ramp ${field} has to be between -${FLOAT32_MAX} and ${FLOAT32_MAX}`
  }
  if (!isIntegerDataType(dataType) && toRampDecimals(value) !== value) {
    return `A ${dataType} ramp ${field} has at most ${RAMP_DECIMALS} decimals`
  }
  return undefined
}

/**
 * A ramp field's number as the add dialog shows it: no exponent, and no
 * trailing zeros. `String(1e-7)` is `1e-7` and `String(3.4e38)` is `3.4e+38`,
 * which the masks read as 17 and 3.438. From 1e21 up, `toFixed` writes an
 * exponent too, and every double that large is a whole number `BigInt` writes
 * out in full.
 */
export const formatRampValue = (value: number): string =>
  Math.abs(value) < 1e21
    ? value.toFixed(RAMP_DECIMALS).replace(/\.?0+$/, '')
    : BigInt(value).toString()

export const getUsedAddresses = (registers: RegisterParams[]): number[] => {
  const addressSet = new Set<number>()
  registers.forEach((p) => {
    const size = registerWidth(p.dataType, p.length)

    for (let i = 0; i < size; i++) {
      addressSet.add(p.address + i)
    }
  })
  return Array.from(addressSet)
}

export function getAddressFitError(dataType: DataType, address: number, length?: number): boolean {
  return address + registerWidth(dataType, length) - 1 > 65535
}
