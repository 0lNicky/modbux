import {
  changedReadGroupIds,
  ConnectionConfig,
  RegisterConfig,
  DeepPartial,
  defaultConnectionConfig,
  defaultRegisterConfig,
  emptyReadGroups,
  ReadGroup,
  ReadGroups,
  RegisterMapping
} from '@shared'
import merge from 'deepmerge'

/**
 * The same value without the keys whose value is `undefined`.
 *
 * `deepPartial()` keeps a key the payload set to `undefined` and `deepmerge`
 * copies it over the stored one, so one explicit `undefined` leaves the config
 * holding a value its own schema refuses. Electron's structured clone carries
 * such a key across the IPC hop, so the schema cannot be the thing that stops
 * it.
 *
 * Neither config holds an array today. An array is handed back whole anyway,
 * because recursing into one would return its indices as an object and
 * deepmerge would never see an array again.
 */
export const withoutUndefined = <T>(value: T): T => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value

  const kept: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue
    kept[key] = withoutUndefined(item)
  }
  return kept as T
}

/** What a group's request asks for, and how its answer is decoded. */
const REQUEST_FIELDS: readonly (keyof ReadGroup)[] = ['address', 'length', 'byteOrder']

/** Whether a read of `after` asks for anything else than a read of `before`. */
const asksForAnother = (before: ReadGroups, after: ReadGroups): boolean =>
  changedReadGroupIds(before, after, REQUEST_FIELDS).length > 0 ||
  // The other way round, which is what names a group that was added.
  changedReadGroupIds(after, before, REQUEST_FIELDS).length > 0

type ReadGroupsWatcher = (before: ReadGroups, after: ReadGroups) => void

/**
 * Who a read reaches: the unit id, and the endpoint it is asked through. The
 * serial options are left out, because they reach the same device or none.
 */
const addresseeOf = ({ protocol, unitId, tcp, rtu }: ConnectionConfig): string =>
  JSON.stringify([protocol, unitId, tcp.host, tcp.options.port, rtu.com])

export class AppState {
  // Copies, because a field initialiser that names an export makes main's state
  // that export, until the first update replaces the tree.
  private _connectionConfig = structuredClone(defaultConnectionConfig)
  private _registerConfig = structuredClone(defaultRegisterConfig)
  private _registerMapping?: RegisterMapping
  private _readGroups = emptyReadGroups()
  private _readGroupsWatcher?: ReadGroupsWatcher
  private _addresseeWatcher?: () => void
  private _readGeneration = 0

  /**
   * How often what a read is addressed to has changed.
   *
   * A read asks one unit id at one endpoint for the groups this state held when
   * it started. Change any of them while a request is out and the reply
   * describes the old one, so `_read` takes this number before its first
   * request and drops what comes back once it has moved. A new name and hiding a
   * group change no request, so they leave the number alone.
   */
  get readGeneration(): number {
    return this._readGeneration
  }

  public updateConnectionConfig(config: DeepPartial<ConnectionConfig>): void {
    const addressee = addresseeOf(this._connectionConfig)
    this._connectionConfig = merge<ConnectionConfig, DeepPartial<ConnectionConfig>>(
      this._connectionConfig,
      withoutUndefined(config)
    )
    const moved = addresseeOf(this._connectionConfig) !== addressee
    if (config.unitId !== undefined || moved) this._readGeneration++
    if (moved) this._addresseeWatcher?.()
  }

  public updateRegisterConfig(config: DeepPartial<RegisterConfig>): void {
    this._registerConfig = merge<RegisterConfig, DeepPartial<RegisterConfig>>(
      this._registerConfig,
      withoutUndefined(config)
    )
  }

  public setRegisterMapping(mapping: RegisterMapping): void {
    this._registerMapping = mapping
  }

  get connectionConfig(): ConnectionConfig {
    return this._connectionConfig
  }

  get registerConfig(): RegisterConfig {
    return this._registerConfig
  }

  get registerMapping(): RegisterMapping | undefined {
    return this._registerMapping
  }

  public setReadGroups(groups: ReadGroups): void {
    const before = this._readGroups
    if (asksForAnother(before, groups)) this._readGeneration++
    this._readGroups = groups
    this._readGroupsWatcher?.(before, groups)
  }

  get readGroups(): ReadGroups {
    return this._readGroups
  }

  /** Calls `watcher` with every change of the groups. There is one watcher. */
  public watchReadGroups(watcher: ReadGroupsWatcher): void {
    this._readGroupsWatcher = watcher
  }

  /**
   * Calls `watcher` when the unit id, the protocol, the host, the TCP port or
   * the COM port becomes another one. There is one watcher.
   */
  public watchAddressee(watcher: () => void): void {
    this._addresseeWatcher = watcher
  }
}
