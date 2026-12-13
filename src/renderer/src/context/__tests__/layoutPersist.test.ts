// @vitest-environment happy-dom
//
// What the layout store writes to disk, and what it makes of what it finds.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stubRenderer } from './stubRenderer'

const KEY = 'layout.zustand'

type LayoutStore = (typeof import('../layout.zustand'))['useLayoutZustand']

const load = async (): Promise<LayoutStore> => (await import('../layout.zustand')).useLayoutZustand

const stored = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? '{}').state

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  stubRenderer()
})

describe('the layout on disk', () => {
  it('holds what the user set, and nothing of the session', async () => {
    const layout = await load()

    layout.getState().toggleGroupList()
    layout.getState().setStaleAfterSeconds(30)
    layout.getState().setAppType('client')
    layout.getState().requestScrollToGroup('a')

    expect(stored()).toEqual({ groupListCollapsed: true, staleAfterSeconds: 30 })
  })

  it('comes back on the next start', async () => {
    const before = await load()
    before.getState().toggleGroupList()
    before.getState().setStaleAfterSeconds(30)

    vi.resetModules()
    const after = await load()

    expect(after).not.toBe(before)
    expect(after.getState()).toMatchObject({ groupListCollapsed: true, staleAfterSeconds: 30 })
    expect(after.getState().appType).toBeUndefined()
  })

  it.each([
    ['one bad field', { groupListCollapsed: true, staleAfterSeconds: 0 }, true],
    ['a field of another type', { groupListCollapsed: true, staleAfterSeconds: '9' }, true],
    ['no field at all', {}, false],
    ['no object', 'nonsense', false]
  ])('takes the default for %s and keeps the rest', async (_what, state, collapsed) => {
    localStorage.setItem(KEY, JSON.stringify({ state, version: 0 }))

    const layout = await load()

    expect(layout.getState().staleAfterSeconds).toBe(10)
    expect(layout.getState().groupListCollapsed).toBe(collapsed)
  })

  // Both windows read one key, and persist writes every field on every `set`.
  it('is not written by the split out server window', async () => {
    const held = JSON.stringify({
      state: { groupListCollapsed: true, staleAfterSeconds: 30 },
      version: 0
    })
    localStorage.setItem(KEY, held)
    stubRenderer({ isServerWindow: true })
    const layout = await load()
    localStorage.setItem(KEY, 'what the main window wrote since')

    layout.getState().toggleShowLog()

    expect(layout.getState().staleAfterSeconds).toBe(30)
    expect(localStorage.getItem(KEY)).toBe('what the main window wrote since')
  })
})

it.each([
  [0, 10],
  [1, 1],
  [3600, 3600],
  [3601, 10],
  [Number.NaN, 10]
])('asked to call a connection stale after %d s, it holds %d', async (asked, held) => {
  const layout = await load()
  layout.getState().setStaleAfterSeconds(asked)
  expect(layout.getState().staleAfterSeconds).toBe(held)
})
