import z from 'zod'
import {
  AddressNotationSchema,
  ByteOrderSchema,
  isNumberRegister,
  MAX_READ_GROUPS_PER_TYPE,
  PointAddressSchema,
  ReadGroup,
  ReadGroupSchema,
  readGroupProblem,
  RegisterType,
  RegisterTypeSchema,
  resolveAddress
} from '@shared'
import { commandFailure } from './commandFailure'
import { defineTool, McpTool, McpToolContext, toolError, toolResult } from '../registry'

/**
 * The read group tools: the requests the client's read and poll send.
 *
 * The store answers an edit with true or false, so each tool asks beforehand
 * what it can name: the range, the limit and the id. An edit changes ModKit's
 * configuration and nothing on a device, so no tool here is `writesToDevice`.
 */

const REFUSED = 'ModKit refused the read group, so the groups are kept as they were.'

const noSuchGroup = (id: string): string => `No read group has id ${id}`

/** Why a group of `type` cannot be this, or undefined when it can. */
const groupProblem = (
  type: RegisterType,
  { address, length, byteOrder }: Pick<ReadGroup, 'address' | 'length' | 'byteOrder'>
): string | undefined =>
  byteOrder && !isNumberRegister(type)
    ? `A ${type} group has no byte order`
    : readGroupProblem(type, address, length)

const findGroup = (
  context: McpToolContext,
  id: string
): { registerType: RegisterType; group: ReadGroup } | undefined => {
  for (const registerType of RegisterTypeSchema.options) {
    const group = context.appState.readGroups[registerType].find((held) => held.id === id)
    if (group) return { registerType, group }
  }
  return undefined
}

const clientListReadGroups = defineTool({
  name: 'client_list_read_groups',
  title: 'List the read groups',
  description:
    "The read groups of each register type, in the order they are read, with each one's id, name, start PDU address, length, byte order (register types), hidden flag and `status`: how its last read went, or null for a group not read yet. A hidden group is read all the same.",
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async (_input, context) => {
    const { groupStatuses } = context.client
    const readGroups = Object.fromEntries(
      RegisterTypeSchema.options.map((type) => [
        type,
        context.appState.readGroups[type].map((group) => ({
          ...group,
          status: groupStatuses[group.id] ?? null
        }))
      ])
    )
    return toolResult({ readGroups })
  }
})

const clientAddReadGroup = defineTool({
  name: 'client_add_read_group',
  title: 'Add a read group',
  description: `Add a read group: one request the client's read and poll send, of \`length\` from \`address\` in \`registerType\`. The address is in pdu0 (default), one_based or modicon notation. Without a name it gets one made from the range. \`byteOrder\` is for input and holding registers, default the client's. Coils and discrete inputs take at most 2000 per group, registers 125, and a register type at most ${MAX_READ_GROUPS_PER_TYPE} groups. One undo step in ModKit.`,
  inputSchema: {
    registerType: RegisterTypeSchema,
    address: PointAddressSchema,
    length: z.number().int().min(1),
    name: z.string().optional(),
    byteOrder: ByteOrderSchema.optional(),
    notation: AddressNotationSchema.default('pdu0')
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false
  },
  run: async ({ registerType, address, length, name, byteOrder, notation }, context) => {
    const resolved = resolveAddress(address, notation, registerType)
    if (!resolved.ok) return toolError(resolved.reason)
    const problem = groupProblem(registerType, { address: resolved.address, length, byteOrder })
    if (problem) return toolError(problem)
    if (context.appState.readGroups[registerType].length >= MAX_READ_GROUPS_PER_TYPE) {
      return toolError(`One register type holds at most ${MAX_READ_GROUPS_PER_TYPE} read groups`)
    }

    try {
      const { outcome, group } = await context.rendererCommands.send('client_add_read_group', {
        registerType,
        address: resolved.address,
        length,
        name: name ?? '',
        byteOrder
      })
      if (outcome !== 'done') return toolError(REFUSED)
      return toolResult({ registerType, group })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

const clientUpdateReadGroup = defineTool({
  name: 'client_update_read_group',
  title: 'Change a read group',
  description:
    'Change the read group with `id`: its name, start PDU address, length, byte order or hidden flag. Fields left out keep their value, the name included when the range moves. A group whose address or length changes has no status until it is read again. One undo step in ModKit.',
  inputSchema: {
    id: ReadGroupSchema.shape.id,
    name: z.string().trim().min(1).optional(),
    address: ReadGroupSchema.shape.address.optional(),
    length: ReadGroupSchema.shape.length.optional(),
    byteOrder: ByteOrderSchema.optional(),
    hidden: z.boolean().optional()
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  },
  run: async ({ id, ...changes }, context) => {
    const found = findGroup(context, id)
    if (!found) return toolError(noSuchGroup(id))
    const { registerType } = found
    const next = { ...found.group, ...changes }
    const problem = groupProblem(registerType, {
      address: next.address,
      length: next.length,
      byteOrder: next.byteOrder
    })
    if (problem) return toolError(problem)

    try {
      const { outcome, group } = await context.rendererCommands.send('client_update_read_group', {
        registerType,
        id,
        changes
      })
      if (outcome !== 'done') return toolError(REFUSED)
      return toolResult({ registerType, group })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

const clientRemoveReadGroup = defineTool({
  name: 'client_remove_read_group',
  title: 'Remove a read group',
  description: 'Remove the read group with `id`. One undo step in ModKit.',
  inputSchema: { id: ReadGroupSchema.shape.id },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false
  },
  run: async ({ id }, context) => {
    const found = findGroup(context, id)
    if (!found) return toolError(noSuchGroup(id))
    const { registerType } = found

    try {
      const { outcome } = await context.rendererCommands.send('client_remove_read_group', {
        registerType,
        id
      })
      if (outcome !== 'done') return toolError(REFUSED)
      return toolResult({ registerType, removed: id })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

/** The read group tools, in the order a client lists them. */
export const readGroupTools: readonly McpTool[] = [
  clientListReadGroups,
  clientAddReadGroup,
  clientUpdateReadGroup,
  clientRemoveReadGroup
]
