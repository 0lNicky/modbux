import z from 'zod'
import { RegisterMapConfigSchema, RegisterMapConfig, RegisterMapping } from '../../types/client'
import { emptyRegisterMapping } from '../../default'
import { groupsFromToolbarRange } from '../../readGroups'
import { repairPersisted } from '../../repairPersisted'
import { ConfigByteSwapSchema } from '../../types/byteOrder'
import { MigrationResult, Migration } from '../types'
import {
  dropUnreadableConfigMapping,
  dropUnreadableGroupsIn,
  formatZodError,
  parseConfigFile,
  refuseOtherSidesConfig,
  renameLegacyRegisterTypeKeys,
  ToolbarRangeSchema
} from '../shared'

/**
 * The version the Save button writes into a client config file.
 *
 * A migration step keeps its own target as a literal rather than reading this:
 * the loop below counts the steps and this number only says where to stop, so
 * v1 to v2 writes 2 whatever this becomes.
 */
export const CURRENT_CLIENT_CONFIG_VERSION = 4

interface V1ClientConfig {
  name?: string
  registerMapping?: RegisterMapping
}

const CLIENT_CONFIG_MIGRATIONS: Record<number, Migration<RegisterMapConfig>> = {
  1: migrateClientV1toV2,
  2: migrateClientV2toV3,
  3: migrateClientV3toV4
  // Future: 4: migrateClientV4toV5
}

/**
 * Migrate client config from v1 to v2.
 * - Renames the camelCase register type keys
 * - Adds version and modkitVersion fields
 */
function migrateClientV1toV2(v1Config: unknown): RegisterMapConfig {
  renameLegacyRegisterTypeKeys(v1Config)
  const config = v1Config as V1ClientConfig
  return {
    version: 2,
    modkitVersion: '2.0.0',
    name: config.name,
    littleEndian: false,
    registerMapping: config.registerMapping ?? (v1Config as RegisterMapping)
  }
}

/**
 * Migrate client config from v2 to v3: a file may carry connection and read
 * settings, and `byteSwap`.
 *
 * A v2 file has none of them, and the step names the v2 fields one by one
 * rather than spreading the file, so a hand-edited v2 file carrying a
 * `connectionConfig` does not apply it. Opening the result keeps the
 * connection and read settings the client holds.
 */
function migrateClientV2toV3(v2Config: unknown): RegisterMapConfig {
  const config = v2Config as RegisterMapConfig
  return {
    version: 3,
    modkitVersion: config.modkitVersion,
    name: config.name,
    littleEndian: config.littleEndian,
    registerMapping: config.registerMapping
  }
}

const V3RangeSchema = z.object({
  littleEndian: z.boolean(),
  byteSwap: ConfigByteSwapSchema,
  registerConfig: ToolbarRangeSchema.optional()
})

/**
 * Migrate client config from v3 to v4: the toolbar's range becomes one read
 * group, in the byte order the file names.
 *
 * The range is checked here, because `RegisterMapConfigSchema` no longer names
 * it and strips it off `registerConfig`. A file without `registerConfig` gets
 * no `readGroups`, and opening it keeps the groups the client holds.
 */
function migrateClientV3toV4(v3Config: unknown): RegisterMapConfig {
  const range = V3RangeSchema.safeParse(v3Config)
  if (!range.success) throw new Error(`Invalid client config v3: ${formatZodError(range.error)}`)

  const config: RegisterMapConfig = { ...(v3Config as RegisterMapConfig), version: 4 }
  // v3 never wrote this field, so one in a hand-edited file is not applied.
  delete config.readGroups

  const { registerConfig, littleEndian, byteSwap = false } = range.data
  if (registerConfig) {
    config.readGroups = groupsFromToolbarRange({ ...registerConfig, littleEndian, byteSwap }, () =>
      crypto.randomUUID()
    )
  }
  return config
}

/**
 * Migrate client config to current version
 */
export function migrateClientConfig(raw: string): MigrationResult<RegisterMapConfig> {
  const { parsed, detectedVersion } = parseConfigFile(raw)
  refuseOtherSidesConfig(parsed, 'client')

  // Current version - no migration needed
  if (detectedVersion === CURRENT_CLIENT_CONFIG_VERSION) {
    dropUnreadableGroupsIn(parsed)
    const result = RegisterMapConfigSchema.safeParse(parsed)
    if (!result.success) {
      throw new Error(
        `Invalid client config v${CURRENT_CLIENT_CONFIG_VERSION}: ${formatZodError(result.error)}`
      )
    }
    return {
      config: result.data,
      migrated: false,
      fromVersion: CURRENT_CLIENT_CONFIG_VERSION
    }
  }

  // A config from a newer ModKit keeps the fields it still shares with this
  // one. It is repaired rather than cast: `LoadButton` calls
  // `replaceRegisterMapping(config.registerMapping)` with no gate at all, so
  // `{ version: 9, registerMapping: 'nope' }` would reach the persisted store
  // and main. The same answer a persisted store gets, and `reset` is what the
  // warning says.
  if (detectedVersion > CURRENT_CLIENT_CONFIG_VERSION) {
    // Entry by entry first. `registerMapping` is one field, and it is the one
    // thing in the client store built by hand, so one address this version
    // cannot read would cost the whole mapping.
    dropUnreadableConfigMapping(parsed)
    dropUnreadableGroupsIn(parsed)

    const repair = repairPersisted(
      RegisterMapConfigSchema,
      parsed,
      {
        version: detectedVersion,
        modkitVersion: '',
        name: undefined,
        littleEndian: false,
        registerMapping: emptyRegisterMapping()
      } satisfies RegisterMapConfig,
      true
    )

    return {
      config: repair.state,
      migrated: false,
      fromVersion: detectedVersion,
      futureVersion: repair.reset
    }
  }

  // Old version - apply sequential migrations
  let config = parsed
  let version = detectedVersion

  while (version < CURRENT_CLIENT_CONFIG_VERSION) {
    const migrate = CLIENT_CONFIG_MIGRATIONS[version]
    if (!migrate) {
      throw new Error(`No migration path from v${version} to v${CURRENT_CLIENT_CONFIG_VERSION}`)
    }
    config = migrate(config)
    version++
  }

  // Validate final result
  const result = RegisterMapConfigSchema.safeParse(config)
  if (!result.success) {
    throw new Error(`Migration produced invalid config: ${formatZodError(result.error)}`)
  }

  return {
    config: result.data,
    migrated: true,
    fromVersion: detectedVersion
  }
}
