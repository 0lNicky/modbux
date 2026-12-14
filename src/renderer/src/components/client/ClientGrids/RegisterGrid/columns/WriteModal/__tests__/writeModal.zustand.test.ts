import { MAX_REGISTER_ADDRESS, type BaseDataType } from '@shared'
import { describe, expect, it } from 'vitest'
import {
  draftWrite,
  useValueInputZustand,
  valueEntryFor,
  writeDataTypeFor,
  type ValueEntry
} from '../writeModal.zustand'

describe('writeDataTypeFor', () => {
  it('takes the type the mapping gives the address', () => {
    expect(writeDataTypeFor('float')).toBe('float')
    expect(writeDataTypeFor('uint32')).toBe('uint32')
  })

  it('falls back to int16 for an address the mapping does not name', () => {
    expect(writeDataTypeFor(undefined)).toBe('int16')
  })

  it('reads none as a mapping without a type', () => {
    expect(writeDataTypeFor('none')).toBe('int16')
  })

  it('falls back for a type that is not one of ours', () => {
    // A hand-edited config is the way this arrives.
    expect(writeDataTypeFor('int24')).toBe('int16')
    expect(writeDataTypeFor(16)).toBe('int16')
  })
})

describe('what the field takes', () => {
  const line = { x1: '4', x2: '20', y1: '0', y2: '100' }

  it.each<[string, BaseDataType, Parameters<typeof valueEntryFor>[1], boolean, ValueEntry]>([
    ['no mapping', 'int16', undefined, false, 'plain'],
    ['no scaling', 'int16', { dataType: 'int16' }, false, 'plain'],
    ['no scaling while the grid shows raw', 'int16', { dataType: 'int16' }, true, 'plain'],
    ['a factor', 'int16', { dataType: 'int16', scalingFactor: 0.1 }, false, 'engineering'],
    ['a line', 'float', { dataType: 'float', interpolate: line }, false, 'engineering'],
    [
      'a factor while the grid shows raw',
      'int16',
      { dataType: 'int16', scalingFactor: 0.1 },
      true,
      'raw'
    ],
    ['a factor of 0', 'int16', { dataType: 'int16', scalingFactor: 0 }, false, 'no-inverse'],
    [
      'a line with one x',
      'int16',
      { dataType: 'int16', interpolate: { ...line, x2: '4' } },
      false,
      'no-inverse'
    ],
    [
      'a line with one y',
      'int16',
      { dataType: 'int16', interpolate: { ...line, y2: '0' } },
      false,
      'no-inverse'
    ],
    [
      'the scaling of another type',
      'int32',
      { dataType: 'int16', scalingFactor: 0.1 },
      false,
      'plain'
    ],
    ...(['unix', 'datetime', 'bitmap', 'utf8'] as const).map(
      (dataType) =>
        [
          `a factor on a ${dataType}`,
          dataType,
          { dataType, scalingFactor: 0.1 },
          false,
          'plain'
        ] as [string, BaseDataType, Parameters<typeof valueEntryFor>[1], boolean, ValueEntry]
    )
  ])('for %s', (_name, dataType, point, showRaw, entry) => {
    expect(valueEntryFor(dataType, point, showRaw)).toBe(entry)
  })
})

describe('what goes out', () => {
  const draft = (rest: Partial<Parameters<typeof draftWrite>[0]>): ReturnType<typeof draftWrite> =>
    draftWrite({
      dataType: 'int32',
      value: '-25.0',
      valid: true,
      entry: 'engineering',
      point: { dataType: 'int32', scalingFactor: 0.1 },
      address: 41,
      byteOrder: 'ABCD',
      ...rest
    })

  it('is the raw value of the engineering value typed', () => {
    expect(draft({})).toEqual({ ok: true, raw: -250, hex: 'FFFF FF06' })
  })

  it('is in the byte order asked for', () => {
    expect(draft({ byteOrder: 'CDAB' })).toMatchObject({ hex: 'FF06 FFFF' })
  })

  it.each<ValueEntry>(['plain', 'raw', 'no-inverse'])('is what was typed for %s', (entry) => {
    expect(draft({ entry, value: '-25' })).toEqual({ ok: true, raw: -25, hex: 'FFFF FFE7' })
  })

  it('is the nearest whole number of an integer type', () => {
    expect(draft({ value: '2.57' })).toMatchObject({ ok: true, raw: 26 })
  })

  it.each<[string, Partial<Parameters<typeof draftWrite>[0]>, string]>([
    [
      'a raw value past the type',
      { dataType: 'int16', value: '3276.8' },
      'The raw value is 32768. A int16 value has to be between -32768 and 32767'
    ],
    [
      'a raw value below an unsigned type',
      { dataType: 'uint16', value: '-1' },
      'The raw value is -10. A uint16 value has to be between 0 and 65535'
    ],
    [
      'a float32 that would be Infinity',
      { dataType: 'float', entry: 'plain', value: `4${'0'.repeat(38)}` },
      'A float cannot hold a number this large'
    ],
    [
      'a number no double holds',
      { dataType: 'double', entry: 'plain', value: '9'.repeat(400) },
      'A double cannot hold a number this large'
    ],
    ['an empty field', { value: '', valid: false }, 'Type a value'],
    ['a lone separator', { value: '.' }, 'Type a value'],
    ['a string', { dataType: 'utf8' }, 'ModKit cannot write a value of this type'],
    [
      'registers past the last address',
      { address: MAX_REGISTER_ADDRESS },
      'The registers of a int32 run past the last address'
    ]
  ])('is nothing for %s', (_name, rest, problem) => {
    expect(draft(rest)).toEqual({ ok: false, problem })
  })

  it('takes the largest float32 and the last address a type fits at', () => {
    expect(
      draft({ dataType: 'float', entry: 'plain', value: String(3.4028234663852886e38) })
    ).toMatchObject({ hex: '7F7F FFFF' })
    expect(draft({ address: MAX_REGISTER_ADDRESS - 1 }).ok).toBe(true)
  })
})

describe('resetValue', () => {
  it('leaves the field valid for the next address opened', () => {
    useValueInputZustand.getState().setValue('', false)

    useValueInputZustand.getState().resetValue()

    expect(useValueInputZustand.getState()).toMatchObject({ value: '0', valid: true })
  })
})
