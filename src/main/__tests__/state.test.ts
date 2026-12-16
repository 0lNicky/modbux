import { describe, it, expect, beforeEach, vi } from 'vitest'
import { AppState, withoutUndefined } from '../state'
import {
  type ConnectionConfig,
  ConnectionConfigSchema,
  type DeepPartial,
  defaultConnectionConfig,
  defaultRegisterConfig,
  emptyReadGroups,
  emptyRegisterMapping,
  type ReadGroups
} from '@shared'

describe('withoutUndefined', () => {
  it('drops a key set to undefined and keeps the rest', () => {
    expect(withoutUndefined({ a: 1, b: undefined })).toEqual({ a: 1 })
  })

  it('drops one nested two deep', () => {
    expect(withoutUndefined({ a: { b: { c: undefined, d: 2 } } })).toEqual({ a: { b: { d: 2 } } })
  })

  it('hands an array back as an array', () => {
    // Recursing would return the indices as an object, and deepmerge would
    // never see an array again.
    expect(withoutUndefined({ a: [1, 2] }).a).toEqual([1, 2])
    expect(Array.isArray(withoutUndefined({ a: [1, 2] }).a)).toBe(true)
  })

  it('leaves null alone', () => {
    expect(withoutUndefined({ a: null })).toEqual({ a: null })
  })
})

describe('AppState', () => {
  let state: AppState

  beforeEach(() => {
    state = new AppState()
  })

  describe('initial state', () => {
    it('has default connection config', () => {
      expect(state.connectionConfig).toEqual(defaultConnectionConfig)
    })

    it('has default register config', () => {
      expect(state.registerConfig).toEqual(defaultRegisterConfig)
    })

    it('has no register mapping initially', () => {
      expect(state.registerMapping).toBeUndefined()
    })

    // Every nested object, because a spread would copy the top level and leave
    // `tcp.options` shared. What writing into a shared one costs is in
    // `modbusClient.test.ts`, where modbus-serial does it.
    it('does not share the exported defaults', () => {
      expect(state.connectionConfig).not.toBe(defaultConnectionConfig)
      expect(state.connectionConfig.tcp).not.toBe(defaultConnectionConfig.tcp)
      expect(state.connectionConfig.tcp.options).not.toBe(defaultConnectionConfig.tcp.options)
      expect(state.connectionConfig.rtu.options).not.toBe(defaultConnectionConfig.rtu.options)
      expect(state.registerConfig).not.toBe(defaultRegisterConfig)
    })
  })

  describe('updateConnectionConfig', () => {
    it('deep merges partial TCP config', () => {
      state.updateConnectionConfig({ tcp: { host: '10.0.0.1' } })
      expect(state.connectionConfig.tcp.host).toBe('10.0.0.1')
      // Port should still be the default
      expect(state.connectionConfig.tcp.options.port).toBe(502)
    })

    it('deep merges partial RTU config', () => {
      state.updateConnectionConfig({ rtu: { options: { baudRate: '19200' } } })
      expect(state.connectionConfig.rtu.options.baudRate).toBe('19200')
      // COM port should still be the default
      expect(state.connectionConfig.rtu.com).toBe('COM3')
    })

    it('updates unitId', () => {
      state.updateConnectionConfig({ unitId: 42 })
      expect(state.connectionConfig.unitId).toBe(42)
    })

    it('updates protocol', () => {
      state.updateConnectionConfig({ protocol: 'ModbusRtu' })
      expect(state.connectionConfig.protocol).toBe('ModbusRtu')
    })

    it('preserves unmodified fields after multiple updates', () => {
      state.updateConnectionConfig({ unitId: 5 })
      state.updateConnectionConfig({ tcp: { host: '192.168.0.1' } })
      expect(state.connectionConfig.unitId).toBe(5)
      expect(state.connectionConfig.tcp.host).toBe('192.168.0.1')
      expect(state.connectionConfig.protocol).toBe('ModbusTcp')
    })
  })

  // What a payload carrying an explicit `undefined` does. Zod's deepPartial
  // keeps the key and structured clone carries it over IPC, so the merge is
  // what has to drop it rather than copy it over the stored value. The last
  // case separates dropping the key from dropping the whole update.
  describe('updateConnectionConfig with an undefined field', () => {
    it('keeps the stored host', () => {
      state.updateConnectionConfig({ tcp: { host: '10.0.0.1' } })
      state.updateConnectionConfig({ tcp: { host: undefined } })

      expect(state.connectionConfig.tcp.host).toBe('10.0.0.1')
    })

    it('leaves a config the schema still accepts', () => {
      state.updateConnectionConfig({ tcp: { host: undefined } })

      expect(ConnectionConfigSchema.safeParse(state.connectionConfig).success).toBe(true)
    })

    it('keeps a nested option the payload leaves undefined', () => {
      state.updateConnectionConfig({ rtu: { options: { parity: undefined } } })

      expect(state.connectionConfig.rtu.options.parity).toBe(
        defaultConnectionConfig.rtu.options.parity
      )
    })

    it('still writes the fields that carry a value', () => {
      state.updateConnectionConfig({ unitId: undefined, tcp: { host: '10.0.0.2' } })

      expect(state.connectionConfig.tcp.host).toBe('10.0.0.2')
      expect(state.connectionConfig.unitId).toBe(defaultConnectionConfig.unitId)
    })
  })

  describe('updateRegisterConfig', () => {
    it('deep merges partial register config', () => {
      state.updateRegisterConfig({ timeout: 2000 })
      expect(state.registerConfig).toEqual({ ...defaultRegisterConfig, timeout: 2000 })
    })

    it('updates register type', () => {
      state.updateRegisterConfig({ type: 'input_registers' })
      expect(state.registerConfig.type).toBe('input_registers')
    })

    it('updates poll rate', () => {
      state.updateRegisterConfig({ pollRate: 5000 })
      expect(state.registerConfig.pollRate).toBe(5000)
    })

    it('toggles littleEndian', () => {
      state.updateRegisterConfig({ littleEndian: true })
      expect(state.registerConfig.littleEndian).toBe(true)
    })
  })

  describe('setReadGroups', () => {
    const oneGroup = {
      ...emptyReadGroups(),
      coils: [{ id: 'a', name: 'Coils 5', address: 5, length: 1 }]
    }

    it('starts with no group of any type', () => {
      expect(state.readGroups).toEqual(emptyReadGroups())
    })

    it('holds the groups it was given', () => {
      state.setReadGroups(oneGroup)
      expect(state.readGroups).toEqual(oneGroup)
    })

    it('hands its watcher the groups before and after', () => {
      const watcher = vi.fn()
      state.watchReadGroups(watcher)

      state.setReadGroups(oneGroup)

      expect(watcher.mock.calls).toEqual([[emptyReadGroups(), oneGroup]])
    })
  })

  /** Each field that names who a read reaches, set to another value. */
  const ADDRESSEE_CHANGES = [
    ['the unit id', { unitId: 3 }],
    ['the protocol', { protocol: 'ModbusRtuOverTcp' }],
    ['the host', { tcp: { host: '10.0.0.1' } }],
    ['the TCP port', { tcp: { options: { port: 1502 } } }],
    ['the COM port', { rtu: { com: '/dev/ttyUSB9' } }]
  ] as const

  describe('the addressee watcher', () => {
    it.each(ADDRESSEE_CHANGES)('hears %s become another one', (_what, config) => {
      const watcher = vi.fn()
      state.watchAddressee(watcher)

      state.updateConnectionConfig(config)

      expect(watcher).toHaveBeenCalledTimes(1)
    })

    // A window that reloads sends main the whole config it holds already.
    it.each<[string, DeepPartial<ConnectionConfig>]>([
      ['the config it has', structuredClone(defaultConnectionConfig)],
      ['a serial option', { rtu: { options: { baudRate: '19200' } } }]
    ])('hears nothing for %s', (_what, config) => {
      const watcher = vi.fn()
      state.watchAddressee(watcher)

      state.updateConnectionConfig(config)

      expect(watcher).not.toHaveBeenCalled()
    })
  })

  describe('the read generation', () => {
    it.each(ADDRESSEE_CHANGES)('moves with %s', (_what, config) => {
      const before = state.readGeneration
      state.updateConnectionConfig(config)
      expect(state.readGeneration).toBe(before + 1)
    })

    it.each<[string, (state: AppState) => void]>([
      [
        'the host it has',
        (held): void =>
          held.updateConnectionConfig({ tcp: { host: held.connectionConfig.tcp.host } })
      ],
      [
        'a serial option',
        (held): void => held.updateConnectionConfig({ rtu: { options: { baudRate: '19200' } } })
      ],
      ['the type on screen', (held): void => held.updateRegisterConfig({ type: 'coils' })],
      ['the mapping', (held): void => held.setRegisterMapping(emptyRegisterMapping())]
    ])('stays with %s', (_what, change) => {
      const before = state.readGeneration
      change(state)
      expect(state.readGeneration).toBe(before)
    })
  })

  describe('the read generation and the read groups', () => {
    const held = { id: 'a', name: 'Meter', address: 5, length: 2, byteOrder: 'ABCD' as const }
    const other = { ...held, id: 'b' }

    beforeEach(() => {
      state.setReadGroups({ ...emptyReadGroups(), holding_registers: [held] })
    })

    it.each<[string, Partial<ReadGroups>]>([
      ['an address', { holding_registers: [{ ...held, address: 6 }] }],
      ['a length', { holding_registers: [{ ...held, length: 1 }] }],
      ['a byte order', { holding_registers: [{ ...held, byteOrder: 'CDAB' }] }],
      ['a group that is added', { holding_registers: [held, other] }],
      ['a group that is removed', {}],
      ['a group that takes the place of another', { holding_registers: [other] }],
      ['a group that goes to another type', { input_registers: [held] }]
    ])('moves with %s', (_what, groups) => {
      const before = state.readGeneration

      state.setReadGroups({ ...emptyReadGroups(), ...groups })

      expect(state.readGeneration).toBe(before + 1)
    })

    it.each<[string, Partial<ReadGroups>]>([
      ['a name', { holding_registers: [{ ...held, name: 'Pump' }] }],
      ['a group that is hidden', { holding_registers: [{ ...held, hidden: true }] }],
      ['the groups it holds already', { holding_registers: [{ ...held }] }]
    ])('stays with %s', (_what, groups) => {
      const before = state.readGeneration

      state.setReadGroups({ ...emptyReadGroups(), ...groups })

      expect(state.readGeneration).toBe(before)
      expect(state.readGroups).toEqual({ ...emptyReadGroups(), ...groups })
    })
  })

  describe('setRegisterMapping', () => {
    it('sets register mapping', () => {
      const mapping = {
        coils: {},
        discrete_inputs: {},
        input_registers: {},
        holding_registers: {
          0: { dataType: 'int16' as const, scalingFactor: 1 }
        }
      }
      state.setRegisterMapping(mapping)
      expect(state.registerMapping).toEqual(mapping)
    })

    it('overwrites previous mapping', () => {
      const mapping1 = {
        coils: {},
        discrete_inputs: {},
        input_registers: {},
        holding_registers: { 0: { dataType: 'int16' as const } }
      }
      const mapping2 = {
        coils: {},
        discrete_inputs: {},
        input_registers: { 10: { dataType: 'float' as const } },
        holding_registers: {}
      }
      state.setRegisterMapping(mapping1)
      state.setRegisterMapping(mapping2)
      expect(state.registerMapping).toEqual(mapping2)
    })
  })
})
