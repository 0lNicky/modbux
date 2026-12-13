// @vitest-environment happy-dom
//
// Main holds the copy of the register mapping the renderer last sent it.
// `setRegisterMapping` sends one per edit, and replacing or clearing the whole
// mapping has to send one too, or main keeps the mapping the renderer has
// thrown away.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RegisterMapping } from '@shared'
import { ApiCall, recordApiCalls, stubRenderer } from './stubRenderer'

const calls: ApiCall[] = []

const methods = (): string[] => calls.map((call) => call.method)

/** What main was last handed, or a failure naming the channel that never fired. */
const lastPayload = (method: string): unknown => {
  const call = calls.findLast((candidate) => candidate.method === method)
  if (!call) throw new Error(`${method} was never called`)
  return call.payload
}

/**
 * The store, with the calls `init` makes at import time already dropped.
 *
 * Every test here reads the calls a later action makes.
 */
const loadStore = async (): Promise<typeof import('../client.zustand')> => {
  const store = await import('../client.zustand')
  calls.length = 0
  return store
}

const loaded: RegisterMapping = {
  coils: { 7: { dataType: 'int16' } },
  discrete_inputs: {},
  holding_registers: { 65535: { dataType: 'uint16', comment: 'the last one' } },
  input_registers: {}
}

beforeEach(() => {
  vi.resetModules()
  vi.useRealTimers()
  localStorage.clear()
  calls.length = 0
  stubRenderer()
  recordApiCalls(calls)
})

describe('a mapping that replaces the whole of the previous one', () => {
  it('reaches main, types the current one included and not', async () => {
    const { useClientZustand } = await loadStore()

    await useClientZustand.getState().replaceRegisterMapping(loaded)

    expect(lastPayload('setRegisterMapping')).toEqual(loaded)
  })

  it('reaches main before the debounce a cell edit is on', async () => {
    vi.useFakeTimers()
    const { useClientZustand } = await loadStore()

    await useClientZustand.getState().replaceRegisterMapping(loaded)

    expect(methods()).toContain('setRegisterMapping')
  })

  it('is what the store holds', async () => {
    const { useClientZustand } = await loadStore()

    await useClientZustand.getState().replaceRegisterMapping(loaded)

    expect(useClientZustand.getState().registerMapping).toEqual(loaded)
  })
})

describe('a cleared mapping', () => {
  it('reaches main empty, for all four types', async () => {
    const { useClientZustand } = await loadStore()
    await useClientZustand.getState().replaceRegisterMapping(loaded)
    calls.length = 0

    await useClientZustand.getState().clearRegisterMapping()

    expect(lastPayload('setRegisterMapping')).toEqual({
      coils: {},
      discrete_inputs: {},
      holding_registers: {},
      input_registers: {}
    })
  })

  it('leaves the store holding four empty records', async () => {
    const { useClientZustand } = await loadStore()
    await useClientZustand.getState().replaceRegisterMapping(loaded)

    await useClientZustand.getState().clearRegisterMapping()

    expect(useClientZustand.getState().registerMapping).toEqual({
      coils: {},
      discrete_inputs: {},
      holding_registers: {},
      input_registers: {}
    })
  })
})

describe('a single cell edit', () => {
  it('still reaches main, and waits the debounce out first', async () => {
    vi.useFakeTimers()
    const { useClientZustand } = await loadStore()

    useClientZustand.getState().setRegisterMapping(42, 'dataType', 'int16')

    expect(methods()).not.toContain('setRegisterMapping')

    vi.advanceTimersByTime(150)

    expect(lastPayload('setRegisterMapping')).toEqual({
      coils: {},
      discrete_inputs: {},
      holding_registers: { 42: { dataType: 'int16' } },
      input_registers: {}
    })
  })
})
