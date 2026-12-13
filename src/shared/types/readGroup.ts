import z from 'zod'
import { ByteOrderSchema } from './byteOrder'
import type { RegisterData } from './client'
import { maxReadQuantity, RegisterAddressSchema, registersFrom } from './ranges'
import { isNumberRegister, RegisterType, RegisterTypeSchema } from './register'

/** How many read groups one register type holds. */
export const MAX_READ_GROUPS_PER_TYPE = 256

/**
 * One request the client sends: a range of one register type, under a name.
 *
 * What the register type decides, the ceiling on `length` and whether there is
 * a `byteOrder`, is in `readGroupSchemaOf`, because a group does not carry its
 * type.
 */
export const ReadGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  address: RegisterAddressSchema,
  length: z.number().int().min(1),
  /** Left out of the grid, and read all the same. */
  hidden: z.boolean().optional(),
  byteOrder: ByteOrderSchema.optional()
})
export type ReadGroup = z.infer<typeof ReadGroupSchema>

/** A read group as a group of `type`. */
export const readGroupSchemaOf = (type: RegisterType): z.ZodType<ReadGroup> =>
  ReadGroupSchema.superRefine((group, ctx) => {
    const ceiling = Math.min(maxReadQuantity([type]), registersFrom(group.address))
    if (group.length > ceiling) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['length'],
        message: `One read from ${group.address} takes at most ${ceiling}`
      })
    }
    if (isNumberRegister(type) === (group.byteOrder !== undefined)) return
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['byteOrder'],
      message: isNumberRegister(type)
        ? 'A register group needs a byte order'
        : 'A bit group has no byte order'
    })
  })

const readGroupsOf = (type: RegisterType): z.ZodType<ReadGroup[]> =>
  z.array(readGroupSchemaOf(type)).max(MAX_READ_GROUPS_PER_TYPE)

/**
 * The groups of every register type, in the order they are read and shown.
 *
 * An id is unique over all four types, because a status is filed under the id
 * alone.
 */
export const ReadGroupsSchema = z
  .object({
    coils: readGroupsOf('coils'),
    discrete_inputs: readGroupsOf('discrete_inputs'),
    input_registers: readGroupsOf('input_registers'),
    holding_registers: readGroupsOf('holding_registers')
  } satisfies Record<RegisterType, z.ZodType<ReadGroup[]>>)
  .superRefine((groups, ctx) => {
    const seen = new Set<string>()
    for (const type of RegisterTypeSchema.options) {
      for (const [index, { id }] of groups[type].entries()) {
        if (seen.has(id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [type, index, 'id'],
            message: `The id ${id} is used by another group`
          })
        }
        seen.add(id)
      }
    }
  })
export type ReadGroups = z.infer<typeof ReadGroupsSchema>

/** Built fresh at each call, because the store writes into it. */
export const emptyReadGroups = (): ReadGroups => ({
  coils: [],
  discrete_inputs: [],
  input_registers: [],
  holding_registers: []
})

/** `error` is a failure that is neither an exception response nor a timeout. */
export type ReadGroupOutcome = 'ok' | 'exception' | 'timeout' | 'error'

export interface ReadGroupStatus {
  outcome: ReadGroupOutcome
  exceptionCode?: number
  message?: string
  attemptedAt: number
  durationMs: number
  lastSuccessAt?: number
  consecutiveFailures: number
}

export interface ReadGroupResult {
  groupId: string
  type: RegisterType
  status: ReadGroupStatus
  /** Empty for every outcome but `ok`, so a failed group shows no value. */
  rows: RegisterData[]
}

export interface ConnectionHealth {
  /** When anything last came back, an exception response included. */
  lastResponseAt: number | undefined
  /** 0 while no reconnect is under way. */
  reconnectAttempt: number
}

/** What main knows about the groups it has read and the connection they used. */
export interface ReadGroupState {
  /** By group id. A group not read yet has none. */
  statuses: Record<string, ReadGroupStatus>
  health: ConnectionHealth
}
