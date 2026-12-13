import { groupAddressInfos } from './addressGrouping'
import {
  AddressGroup,
  ByteOrder,
  byteOrderOf,
  ClientState,
  ConnectionHealth,
  emptyReadGroups,
  isBooleanRegister,
  isNumberRegister,
  MAX_READ_BITS,
  MAX_READ_GROUPS_PER_TYPE,
  MAX_REGISTER_ADDRESS,
  maxReadQuantity,
  Protocol,
  ReadGroup,
  ReadGroups,
  readGroupSchemaOf,
  ReadGroupStatus,
  RegisterConfig,
  RegisterMapObject,
  registersFrom,
  RegisterType,
  RegisterTypeSchema
} from './types'

type AddressBase = RegisterConfig['addressBase']

/** What a register type is called on screen and in a group's name. */
export const REGISTER_TYPE_NAMES: Record<RegisterType, string> = {
  coils: 'Coils',
  discrete_inputs: 'Discrete Inputs',
  input_registers: 'Input Registers',
  holding_registers: 'Holding Registers'
}

/** The name a group gets until the user gives it one, such as `Coils 5–6`. */
export const readGroupName = (
  type: RegisterType,
  address: number,
  length: number,
  addressBase: AddressBase
): string => {
  const first = address + Number(addressBase)
  const range = length > 1 ? `${first}–${first + length - 1}` : `${first}`
  return `${REGISTER_TYPE_NAMES[type]} ${range}`
}

/** Why one read cannot ask for this range, or undefined when it can. */
export const readGroupProblem = (
  type: RegisterType,
  address: number,
  length: number
): string | undefined => {
  if (!Number.isInteger(address) || address < 0 || address > MAX_REGISTER_ADDRESS) {
    return 'The start address is not a Modbus address'
  }
  if (!Number.isInteger(length)) return 'The length has to be a whole number'
  if (length < 1) return 'The length has to be at least 1'

  const most = maxReadQuantity([type])
  if (length > most) return `One read of ${REGISTER_TYPE_NAMES[type]} takes at most ${most}`
  if (length > registersFrom(address)) return 'The range runs past the last Modbus address'
  return undefined
}

interface GroupingOptions {
  byteOrder: ByteOrder
  addressBase: AddressBase
  createId: () => string
}

const createReadGroup = (
  type: RegisterType,
  [address, length]: AddressGroup,
  { byteOrder, addressBase, createId }: GroupingOptions
): ReadGroup => ({
  id: createId(),
  name: readGroupName(type, address, length, addressBase),
  address,
  length,
  ...(isNumberRegister(type) && { byteOrder })
})

/**
 * The one group that sends the request the toolbar's range sent.
 *
 * The length is cut the way `_read` cut it. A length of 0, which an emptied
 * field leaves in the store, asks for nothing and makes no group.
 */
export const groupsFromToolbarRange = (
  range: {
    type: RegisterType
    address: number
    length: number
    littleEndian: boolean
    byteSwap: boolean
    addressBase: AddressBase
  },
  createId: () => string
): ReadGroups => {
  const { type, address, addressBase } = range
  const length = Math.min(range.length, maxReadQuantity([type]), registersFrom(address))
  const groups = emptyReadGroups()
  if (length < 1) return groups

  groups[type] = [
    createReadGroup(type, [address, length], {
      byteOrder: byteOrderOf(range),
      addressBase,
      createId
    })
  ]
  return groups
}

/**
 * The blocks `groupAddressInfos` answers, as groups.
 *
 * A block is cut at the last address. A 64 bit value mapped at 65534 runs past
 * it, and `ReadGroupsSchema` refuses every group over one that does.
 */
const groupsFromBlocks = (
  type: RegisterType,
  blocks: readonly AddressGroup[],
  options: GroupingOptions
): ReadGroup[] =>
  blocks.map(([address, length]) =>
    createReadGroup(type, [address, Math.min(length, registersFrom(address))], options)
  )

/** Groups over single addresses, merged as `groupAddressInfos` merges a mapping. */
export const groupsFromAddresses = (
  type: RegisterType,
  addresses: readonly number[],
  options: GroupingOptions
): ReadGroup[] => {
  // A 16 bit data type makes each address a point one wide, for a bit as well.
  const points: RegisterMapObject = Object.fromEntries(
    addresses.map((address) => [address, { dataType: 'uint16' as const }])
  )
  const maxLength = isBooleanRegister(type) ? MAX_READ_BITS : undefined
  return groupsFromBlocks(type, groupAddressInfos(points, maxLength), options)
}

/**
 * Groups over the points of a mapping: an address with a data type, and for a
 * bit, which has no data type, one with a comment.
 */
export const groupsFromMapping = (
  type: RegisterType,
  mapping: RegisterMapObject,
  options: GroupingOptions
): ReadGroup[] => {
  if (isNumberRegister(type)) return groupsFromBlocks(type, groupAddressInfos(mapping), options)

  const commented = Object.entries(mapping)
    .filter(([, entry]) => entry?.comment?.trim())
    .map(([address]) => Number(address))
  return groupsFromAddresses(type, commented, options)
}

/**
 * The groups in a persisted or opened blob that can be read.
 *
 * Group by group, because `ReadGroupsSchema` refuses all four types over one
 * bad group. Of two groups with one id the first stays.
 */
export const dropUnreadableReadGroups = (groups: unknown): ReadGroups => {
  const readable = emptyReadGroups()
  if (typeof groups !== 'object' || groups === null) return readable

  const byType = groups as Record<string, unknown>
  const seen = new Set<string>()
  for (const type of RegisterTypeSchema.options) {
    const candidates = byType[type]
    if (!Array.isArray(candidates)) continue

    const schema = readGroupSchemaOf(type)
    for (const candidate of candidates) {
      if (readable[type].length === MAX_READ_GROUPS_PER_TYPE) break
      const parsed = schema.safeParse(candidate)
      if (!parsed.success || seen.has(parsed.data.id)) continue
      seen.add(parsed.data.id)
      readable[type].push(parsed.data)
    }
  }
  return readable
}

/** The first visible group that holds `address`. */
export const visibleReadGroupAt = (
  groups: readonly ReadGroup[],
  address: number
): ReadGroup | undefined =>
  groups.find(
    ({ hidden, address: start, length }) => !hidden && address >= start && address < start + length
  )

/**
 * The ids `after` has no unchanged group for: the group is gone, or its
 * register type or one of `fields` differs.
 */
export const changedReadGroupIds = (
  before: ReadGroups,
  after: ReadGroups,
  fields: readonly (keyof ReadGroup)[]
): string[] =>
  RegisterTypeSchema.options.flatMap((type) => {
    const kept = new Map(after[type].map((group) => [group.id, group]))
    return before[type]
      .filter((group) => {
        const now = kept.get(group.id)
        return !now || fields.some((field) => now[field] !== group[field])
      })
      .map(({ id }) => id)
  })

export interface ReadGroupTally {
  ok: number
  /** An `error` counts here. */
  exception: number
  timeout: number
  unread: number
}

/** How many groups stand at each status, the hidden ones included. */
export const tallyReadGroups = (
  groups: readonly ReadGroup[],
  statuses: Record<string, ReadGroupStatus | undefined>
): ReadGroupTally => {
  const tally: ReadGroupTally = { ok: 0, exception: 0, timeout: 0, unread: 0 }
  for (const { id } of groups) {
    const outcome = statuses[id]?.outcome ?? 'unread'
    tally[outcome === 'error' ? 'exception' : outcome]++
  }
  return tally
}

export type ConnectionIndicatorState =
  | 'hidden'
  | 'connected'
  | 'stale'
  | 'reconnecting'
  | 'disconnected'

/**
 * What the TCP connection indicator shows.
 *
 * A connection nothing has answered on yet counts as connected: it has no last
 * response to measure the silence from.
 */
export const connectionIndicatorState = ({
  protocol,
  connectState,
  health,
  now,
  staleAfterMs
}: {
  protocol: Protocol
  connectState: ClientState['connectState']
  health: ConnectionHealth
  now: number
  staleAfterMs: number
}): ConnectionIndicatorState => {
  if (protocol === 'ModbusRtu') return 'hidden'
  if (connectState === 'connected') {
    const { lastResponseAt } = health
    return lastResponseAt !== undefined && now - lastResponseAt >= staleAfterMs
      ? 'stale'
      : 'connected'
  }
  return health.reconnectAttempt > 0 ? 'reconnecting' : 'disconnected'
}
