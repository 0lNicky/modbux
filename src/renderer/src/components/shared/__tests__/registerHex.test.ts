import { afterEach, describe, expect, it, vi } from 'vitest'
import { byteOrderFlags, ByteOrderSchema, createRegisters } from '@shared'
import { floatInHex, registersInHex } from '../registerHex'

afterEach(() => {
  vi.unstubAllGlobals()
})

// Vitest runs in Node, which has `Buffer`. The renderer has not, so a helper
// that reaches for it passes every other test and throws in the app.
it('works where there is no Buffer', () => {
  vi.stubGlobal('Buffer', undefined)

  expect(ByteOrderSchema.options.map((order) => floatInHex(1, order))).toEqual([
    '3F80 0000',
    '0000 3F80',
    '803F 0000',
    '0000 803F'
  ])
})

describe('the registers it shows', () => {
  it.each(ByteOrderSchema.options)('are the ones createRegisters sends in %s', (order) => {
    const sent = createRegisters('float', -12.375, byteOrderFlags(order))
      .map((register) => register.toString(16).toUpperCase().padStart(4, '0'))
      .join(' ')

    expect(floatInHex(-12.375, order)).toBe(sent)
  })

  it.each([
    [[0x00, 0x0a], '000A'],
    [[1, 2, 3, 4, 5, 6, 7, 8], '0102 0304 0506 0708']
  ])('are four digits each for %j', (bytes, hex) => {
    expect(registersInHex(new Uint8Array(bytes), 'ABCD')).toBe(hex)
  })
})
