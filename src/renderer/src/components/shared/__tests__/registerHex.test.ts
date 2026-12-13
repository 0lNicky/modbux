import { afterEach, expect, it, vi } from 'vitest'
import { ByteOrderSchema } from '@shared'
import { valueInHex } from '../registerHex'

afterEach(() => {
  vi.unstubAllGlobals()
})

// Vitest runs in Node, which has `Buffer`. The renderer has not, so a helper
// that reaches for it passes every other test and throws in the app.
it('works where there is no Buffer', () => {
  vi.stubGlobal('Buffer', undefined)

  expect(ByteOrderSchema.options.map((order) => valueInHex('float', 1, order))).toEqual([
    '3F80 0000',
    '0000 3F80',
    '803F 0000',
    '0000 803F'
  ])
})

it.each([
  ['int16', 10, '000A'],
  ['int32', -250, 'FFFF FF06'],
  ['uint64', 0x0001_0002_0003, '0000 0001 0002 0003']
] as const)('shows an %s of %d as four digits a register', (dataType, value, hex) => {
  expect(valueInHex(dataType, value, 'ABCD')).toBe(hex)
})
