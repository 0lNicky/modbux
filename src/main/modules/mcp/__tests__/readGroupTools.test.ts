/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, expect, it } from 'vitest'
import { MAX_READ_GROUPS_PER_TYPE, ReadGroup, ReadGroupStatus } from '@shared'
import { WRITES_NOT_ALLOWED } from '../registry'
import { connectInMemory, FakeContext, fakeContext, jsonOf, textOf } from './fakeContext'

const holding = (id: string, address: number, length = 1): ReadGroup => ({
  id,
  name: id,
  address,
  length,
  byteOrder: 'ABCD'
})

const coil: ReadGroup = { id: 'c', name: 'c', address: 0, length: 1 }

const status = (overrides: Partial<ReadGroupStatus>): ReadGroupStatus => ({
  outcome: 'ok',
  attemptedAt: 0,
  durationMs: 1,
  consecutiveFailures: 0,
  ...overrides
})

/** Renderer commands that take every edit. */
const accepting = (): FakeContext =>
  fakeContext({
    client_add_read_group: async () => ({ outcome: 'done', group: holding('new', 0) }),
    client_update_read_group: async () => ({ outcome: 'done', group: holding('a', 0) }),
    client_remove_read_group: async () => ({ outcome: 'done' })
  })

const call = async (context: FakeContext, name: string, args: Record<string, unknown>) => {
  const client = await connectInMemory(context)
  return client.callTool({ name, arguments: args })
}

const addArgs = { registerType: 'holding_registers', address: 0, length: 1 }

describe('the read group tools in the tool list', () => {
  it('lists them with their annotations', async () => {
    const client = await connectInMemory(fakeContext())

    const { tools } = await client.listTools()

    expect(
      tools
        .filter((tool) => tool.name.includes('read_group'))
        .map((tool) => [
          tool.name,
          tool.annotations?.readOnlyHint ?? false,
          tool.annotations?.destructiveHint ?? false
        ])
    ).toEqual([
      ['client_list_read_groups', true, false],
      ['client_add_read_group', false, false],
      ['client_update_read_group', false, false],
      ['client_remove_read_group', false, true]
    ])
  })
})

describe('client_list_read_groups', () => {
  it('answers each group with its status, and null for one not read', async () => {
    const context = fakeContext()
    context.setReadGroups({
      holding_registers: [holding('a', 0), holding('b', 10)],
      coils: [coil]
    })
    context.setGroupStatuses({
      a: status({}),
      b: status({ outcome: 'timeout', message: 'Timed out', consecutiveFailures: 2 })
    })

    const result = await call(context, 'client_list_read_groups', {})

    expect(jsonOf(result).readGroups).toEqual({
      coils: [{ ...coil, status: null }],
      discrete_inputs: [],
      input_registers: [],
      holding_registers: [
        { ...holding('a', 0), status: status({}) },
        {
          ...holding('b', 10),
          status: status({ outcome: 'timeout', message: 'Timed out', consecutiveFailures: 2 })
        }
      ]
    })
  })
})

describe('client_add_read_group', () => {
  it('sends the group and answers the one made', async () => {
    const context = accepting()

    const result = await call(context, 'client_add_read_group', {
      ...addArgs,
      length: 2,
      name: 'Power',
      byteOrder: 'CDAB'
    })

    expect(context.send).toHaveBeenCalledWith('client_add_read_group', {
      registerType: 'holding_registers',
      address: 0,
      length: 2,
      name: 'Power',
      byteOrder: 'CDAB'
    })
    expect(jsonOf(result)).toEqual({
      registerType: 'holding_registers',
      group: holding('new', 0)
    })
  })

  it('turns a modicon address into its PDU address', async () => {
    const context = accepting()

    await call(context, 'client_add_read_group', {
      ...addArgs,
      address: 40011,
      notation: 'modicon'
    })

    expect(context.send).toHaveBeenCalledWith(
      'client_add_read_group',
      expect.objectContaining({ address: 10 })
    )
  })

  it.each([
    [{ ...addArgs, length: 126 }, 'One read of Holding Registers takes at most 125'],
    [{ ...addArgs, address: 65535, length: 2 }, 'The range runs past the last Modbus address'],
    [{ ...addArgs, registerType: 'coils', byteOrder: 'CDAB' }, 'A coils group has no byte order'],
    [
      { ...addArgs, address: 40001, notation: 'modicon', registerType: 'coils' },
      'is holding_registers, and the point says coils'
    ]
  ])('refuses %j with the reason, and sends nothing', async (args, reason) => {
    const context = accepting()

    const result = await call(context, 'client_add_read_group', args)

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain(reason)
    expect(context.send).not.toHaveBeenCalled()
  })

  it('names the limit of a type that is full, and sends nothing', async () => {
    const context = accepting()
    context.setReadGroups({
      holding_registers: Array.from({ length: MAX_READ_GROUPS_PER_TYPE }, (_, i) =>
        holding(`${i}`, i)
      )
    })

    const result = await call(context, 'client_add_read_group', addArgs)

    expect(textOf(result)).toBe(
      `One register type holds at most ${MAX_READ_GROUPS_PER_TYPE} read groups`
    )
    expect(context.send).not.toHaveBeenCalled()
  })

  it('answers a refusal from the window as an error', async () => {
    const context = fakeContext({ client_add_read_group: async () => ({ outcome: 'refused' }) })

    const result = await call(context, 'client_add_read_group', addArgs)

    expect(textOf(result)).toBe(
      'ModKit refused the read group, so the groups are kept as they were.'
    )
  })
})

describe('client_update_read_group', () => {
  const withGroups = () => {
    const context = accepting()
    context.setReadGroups({ holding_registers: [holding('a', 65500, 10)], coils: [coil] })
    return context
  }

  it('sends the register type the id belongs to and only the fields given', async () => {
    const context = withGroups()

    const result = await call(context, 'client_update_read_group', { id: 'c', hidden: true })

    expect(context.send).toHaveBeenCalledWith('client_update_read_group', {
      registerType: 'coils',
      id: 'c',
      changes: { hidden: true }
    })
    expect(result.isError).toBeUndefined()
  })

  it.each([
    [{ id: 'gone', hidden: true }, 'No read group has id gone'],
    [{ id: 'a', length: 126 }, 'One read of Holding Registers takes at most 125'],
    // The address the group keeps makes the new length run past the end.
    [{ id: 'a', length: 40 }, 'The range runs past the last Modbus address'],
    // And the length it keeps does the same for a new address.
    [{ id: 'a', address: 65530 }, 'The range runs past the last Modbus address'],
    [{ id: 'c', byteOrder: 'CDAB' }, 'A coils group has no byte order']
  ])('refuses %j with the reason, and sends nothing', async (args, reason) => {
    const context = withGroups()

    const result = await call(context, 'client_update_read_group', args)

    expect(textOf(result)).toContain(reason)
    expect(context.send).not.toHaveBeenCalled()
  })
})

describe('client_remove_read_group', () => {
  it('sends the register type the id belongs to', async () => {
    const context = accepting()
    context.setReadGroups({ coils: [coil] })

    await call(context, 'client_remove_read_group', { id: 'c' })

    expect(context.send).toHaveBeenCalledWith('client_remove_read_group', {
      registerType: 'coils',
      id: 'c'
    })
  })

  it('names an id no group has, and sends nothing', async () => {
    const context = accepting()

    const result = await call(context, 'client_remove_read_group', { id: 'gone' })

    expect(textOf(result)).toBe('No read group has id gone')
    expect(context.send).not.toHaveBeenCalled()
  })
})

describe('with writes to devices off', () => {
  it('edits read groups, and still refuses client_write', async () => {
    const context = accepting()
    context.setReadGroups({ holding_registers: [holding('a', 0)] })
    context.setClientState({ connectState: 'connected' })
    const client = await connectInMemory(context)

    for (const [name, args] of [
      ['client_add_read_group', addArgs],
      ['client_update_read_group', { id: 'a', hidden: true }],
      ['client_remove_read_group', { id: 'a' }]
    ] as const) {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError, textOf(result)).toBeUndefined()
    }
    const write = await client.callTool({
      name: 'client_write',
      arguments: { address: 0, registerType: 'holding_registers', words: [1] }
    })

    expect(textOf(write)).toBe(WRITES_NOT_ALLOWED)
  })
})

describe('the tool descriptions', () => {
  it.each([
    ['client_get_config', 'read groups'],
    ['client_write', 'the ModKit write dialog rounds'],
    ['client_export_config', 'the read groups'],
    ['client_import_config', 'the read groups']
  ])('%s says %s', async (name, words) => {
    const client = await connectInMemory(fakeContext())

    const { tools } = await client.listTools()

    expect(tools.find((tool) => tool.name === name)?.description).toContain(words)
  })
})
