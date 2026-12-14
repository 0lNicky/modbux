// The toolbar's one range becomes one read group, in a config file and in the
// persisted store alike, and a group that cannot be read costs itself alone.
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import {
  CURRENT_CLIENT_CONFIG_VERSION,
  CURRENT_CLIENT_ZUSTAND_VERSION,
  defaultConnectionConfig,
  defaultRegisterConfig,
  emptyReadGroups,
  emptyRegisterMapping,
  migrateClientConfig,
  migrateClientState,
  type ReadGroup,
  ReadGroupsSchema
} from '@shared'

const fixture = (name: string): string =>
  readFileSync(resolve(__dirname, '../../__tests__/__fixtures__', name), 'utf8')

const registerMapping = {
  ...emptyRegisterMapping(),
  input_registers: { '100': { dataType: 'int16', comment: 'pump' } }
}

/** The range a v3 file and a v4 store carry, with every other read setting. */
const readSettings = {
  type: 'input_registers',
  address: 100,
  length: 50,
  pollRate: 3000,
  timeout: 2000,
  advancedMode: true,
  show64BitValues: false,
  addressBase: '1'
}

const v3File = (changes: Record<string, unknown> = {}): string =>
  JSON.stringify({
    version: 3,
    modkitVersion: '2.3.0',
    name: 'boiler',
    littleEndian: false,
    byteSwap: true,
    connectionConfig: defaultConnectionConfig,
    registerConfig: readSettings,
    registerMapping,
    ...changes
  })

const good: ReadGroup = { id: 'good', name: 'Pumps', address: 5, length: 2 }
const withBadGroups = {
  ...emptyReadGroups(),
  coils: [{ ...good, id: 'bad', length: 0 }, good],
  holding_registers: [{ ...good, id: 'no-byte-order' }]
}
const withoutBadGroups = { ...emptyReadGroups(), coils: [good] }

const migratedGroup = {
  id: expect.any(String),
  name: 'Input Registers 101–150',
  address: 100,
  length: 50,
  byteOrder: 'BADC'
}

describe('a client config file from v3', () => {
  it('turns its range into one group and keeps everything else', () => {
    const { config, migrated, fromVersion } = migrateClientConfig(v3File())

    expect({ migrated, fromVersion }).toEqual({ migrated: true, fromVersion: 3 })
    expect(config.version).toBe(4)
    expect(config.readGroups).toEqual({ ...emptyReadGroups(), input_registers: [migratedGroup] })
    expect(config.registerConfig).toEqual({
      type: 'input_registers',
      pollRate: 3000,
      timeout: 2000,
      advancedMode: true,
      show64BitValues: false,
      addressBase: '1'
    })
    expect(config).toMatchObject({ name: 'boiler', littleEndian: false, byteSwap: true })
    expect(config.connectionConfig).toEqual(defaultConnectionConfig)
    expect(config.registerMapping).toEqual(registerMapping)
  })

  it('carries no groups without read settings, so the client keeps its own', () => {
    const { config } = migrateClientConfig(
      v3File({ registerConfig: undefined, readGroups: withBadGroups })
    )

    expect(config.version).toBe(4)
    expect(config.readGroups).toBeUndefined()
    expect(config.registerMapping).toEqual(registerMapping)
  })

  it('reads a file without a byte swap as one with it off', () => {
    const { config } = migrateClientConfig(v3File({ byteSwap: undefined, littleEndian: true }))

    expect(config.readGroups?.input_registers[0]?.byteOrder).toBe('CDAB')
  })

  it.each([
    ['address', { address: 70000 }],
    ['length', { length: -1 }]
  ])('is refused by name for an %s that is out of range', (field, changes) => {
    expect(() =>
      migrateClientConfig(v3File({ registerConfig: { ...readSettings, ...changes } }))
    ).toThrow(`registerConfig.${field}`)
  })
})

describe('a client config file from before v3', () => {
  it.each([
    ['client-config-v1.json', 1],
    ['client-config-v2.json', 2]
  ])('%s keeps its mapping and carries no groups', (name, version) => {
    const { config, fromVersion } = migrateClientConfig(fixture(name))

    expect(fromVersion).toBe(version)
    expect(config.version).toBe(CURRENT_CLIENT_CONFIG_VERSION)
    expect(config.readGroups).toBeUndefined()
    const entries = Object.values(config.registerMapping).flatMap((map) => Object.values(map))
    const written = Object.values(JSON.parse(fixture(name)).registerMapping).flatMap((map) =>
      Object.values(map as object)
    )
    expect(written.length).toBeGreaterThan(0)
    expect(entries).toEqual(expect.arrayContaining(written))
    expect(entries).toHaveLength(written.length)
  })
})

describe('a client config file holding a group that cannot be read', () => {
  it('loses that group and keeps the rest, at the version Save writes', () => {
    const { config, migrated } = migrateClientConfig(
      v3File({ version: CURRENT_CLIENT_CONFIG_VERSION, readGroups: withBadGroups })
    )

    expect(migrated).toBe(false)
    expect(config.readGroups).toEqual(withoutBadGroups)
  })

  it('loses that group and keeps the rest, from a newer ModKit', () => {
    const { config, futureVersion } = migrateClientConfig(
      v3File({ version: 9, readGroups: withBadGroups })
    )

    expect(futureVersion).toEqual({ fields: [], savedByNewerVersion: true })
    expect(config.readGroups).toEqual(withoutBadGroups)
    expect(config.registerMapping).toEqual(registerMapping)
  })

  it.each([CURRENT_CLIENT_CONFIG_VERSION, 9])(
    'carries no groups where a v%i file names none',
    (version) => {
      expect(migrateClientConfig(v3File({ version })).config.readGroups).toBeUndefined()
    }
  )
})

describe('the client store step to v5', () => {
  const registerConfig = { ...readSettings, littleEndian: false, byteSwap: true }

  it('is the current version', () => {
    expect(CURRENT_CLIENT_ZUSTAND_VERSION).toBe(5)
  })

  it('turns the range into one group and keeps the rest of the register config', () => {
    const state = migrateClientState({ registerConfig: { ...registerConfig }, registerMapping }, 4)

    expect(state.readGroups).toEqual({ ...emptyReadGroups(), input_registers: [migratedGroup] })
    expect(ReadGroupsSchema.safeParse(state.readGroups).success).toBe(true)
    expect(state.registerConfig).toEqual({
      type: 'input_registers',
      pollRate: 3000,
      timeout: 2000,
      advancedMode: true,
      show64BitValues: false,
      addressBase: '1',
      littleEndian: false,
      byteSwap: true
    })
    expect(state.registerMapping).toEqual(registerMapping)
  })

  it('cuts the length as a read does', () => {
    const state = migrateClientState(
      { registerConfig: { ...registerConfig, type: 'coils', address: 65500, length: 2000 } },
      4
    )

    expect(state.readGroups).toMatchObject({ coils: [{ address: 65500, length: 36 }] })
  })

  it('reaches a v3 store, whose byte order has no byte swap yet', () => {
    const v3RegisterConfig: Record<string, unknown> = { ...defaultRegisterConfig }
    delete v3RegisterConfig.byteSwap
    Object.assign(v3RegisterConfig, { address: 0, length: 10 })
    const state = migrateClientState({ registerConfig: v3RegisterConfig }, 3)

    expect(state.readGroups).toMatchObject({
      holding_registers: [{ address: 0, length: 10, byteOrder: 'ABCD' }]
    })
  })

  it('makes no groups from a range it cannot read, for the repair to report', () => {
    const state = migrateClientState(
      { registerConfig: { ...registerConfig, address: 70000 }, readGroups: withBadGroups },
      4
    )

    expect(state).not.toHaveProperty('readGroups')
    expect(state.registerConfig).not.toHaveProperty('address')
    expect(state.registerConfig).toMatchObject({ type: 'input_registers', pollRate: 3000 })
  })

  it.each([undefined, null, 'x'])('takes a register config that is %s', (broken) => {
    expect(migrateClientState({ registerConfig: broken }, 4)).toEqual({ registerConfig: broken })
  })

  it.each([5, 9])('drops only the bad groups of a v%i store', (version) => {
    const state = migrateClientState({ registerConfig, readGroups: withBadGroups }, version)

    expect(state.readGroups).toEqual(withoutBadGroups)
  })
})
