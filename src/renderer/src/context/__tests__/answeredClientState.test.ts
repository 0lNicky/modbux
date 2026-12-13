// @vitest-environment happy-dom
//
// Main pushes `client_state` on a change, so a window opened after the last
// push starts on the initial literal. `data.zustand` asks once at import time
// for what main holds now, and a push that lands while that answer is in
// flight is the newer of the two.
//
// The ask sits there rather than in `client.zustand`'s `init` because the two
// modules import each other: entered through `data.zustand`, `client.zustand`
// runs to the end of its tail while `data.zustand` is still evaluating, and a
// name reached back across the cycle at that moment is in its temporal dead
// zone. `init` named one and the throw went into its catch, so on macos the
// window that came back after the last one closed read Connect over a client
// that was connected and polling.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState } from '@shared'
import type { ClientState, ReadGroupState, ReadGroupStatus } from '@shared'

const disconnected: ClientState = { ...defaultClientState }

const connectedAndPolling: ClientState = {
  ...defaultClientState,
  connectState: 'connected',
  polling: true
}

const scanning: ClientState = {
  ...defaultClientState,
  connectState: 'connected',
  scanningRegisters: true
}

/** The listeners the stores registered, so a test can push. */
const pushed = new Map<string, (event: unknown, payload: unknown) => void>()

/** Resolves the answer to `get_client_state`, so a push can land first. */
let answer: (clientState: ClientState) => void
let refuse: (error: Error) => void

/** The same two for `get_read_group_state`. */
let answerGroups: (state: ReadGroupState) => void
let refuseGroups: (error: Error) => void

/**
 * The window both stores find at import time.
 *
 * `isServerWindow` is a boolean the preload exposes rather than a channel, and
 * a function in its place is truthy, which would leave both tails taking this
 * for the split out window.
 */
const stub = ({ isServerWindow = false }: { isServerWindow?: boolean } = {}): void => {
  pushed.clear()
  const w = window as unknown as { electron: unknown; api: unknown }
  w.electron = {
    ipcRenderer: {
      on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
        pushed.set(channel, listener)
        return (): void => {}
      },
      send: (): void => {}
    }
  }
  w.api = new Proxy(
    {},
    {
      get: (_target, method: string): unknown =>
        method === 'isServerWindow'
          ? isServerWindow
          : method === 'getClientState'
            ? (): Promise<ClientState> =>
                new Promise<ClientState>((resolve, reject) => {
                  answer = resolve
                  refuse = reject
                })
            : method === 'getReadGroupState'
              ? (): Promise<ReadGroupState> =>
                  new Promise<ReadGroupState>((resolve, reject) => {
                    answerGroups = resolve
                    refuseGroups = reject
                  })
              : (): Promise<undefined> => Promise.resolve(undefined)
    }
  )
}

const push = (channel: string, payload: unknown): void => {
  const listener = pushed.get(channel)
  if (!listener) throw new Error(`no ${channel} listener was registered`)
  listener(undefined, payload)
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  ;(globalThis as { window?: unknown }).window ??= globalThis
  stub()
})

describe('the client state main answers with', () => {
  // Both halves of the cycle, because which one a window enters through is the
  // bundler's to decide and the answer reached the store through only one.
  it.each(['../data.zustand', '../client.zustand'])(
    'reaches the store through %s',
    async (entry) => {
      await import(entry)
      const { useDataZustand } = await import('../data.zustand')

      answer(connectedAndPolling)

      await vi.waitFor(() =>
        expect(useDataZustand.getState().clientState).toEqual(connectedAndPolling)
      )
    }
  )

  it('loses to a push that landed while it was in flight', async () => {
    const { useDataZustand } = await import('../data.zustand')

    push('client_state', scanning)
    answer(connectedAndPolling)

    await vi.waitFor(() => expect(useDataZustand.getState().clientState).toEqual(scanning))
  })

  // The refusal is what this waits for, because the state it leaves behind is
  // the state it started on: waiting on that alone passes on the first attempt,
  // before the rejection has been handled at all.
  it('leaves the state alone when main does not answer', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { useDataZustand } = await import('../data.zustand')

    refuse(new Error('no handler registered'))

    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(
        'The client state main holds was not read:',
        expect.any(Error)
      )
    )
    expect(useDataZustand.getState().clientState).toEqual(disconnected)
    reported.mockRestore()
  })
})

// Main keeps the statuses over a reload of the window and pushes one only when
// it reads that group again.
describe('the read group state main answers with', () => {
  const status = (outcome: ReadGroupStatus['outcome']): ReadGroupStatus => ({
    outcome,
    attemptedAt: 1,
    durationMs: 1,
    consecutiveFailures: 0
  })
  const held: ReadGroupState = {
    statuses: { a: status('ok'), b: status('timeout') },
    health: { lastResponseAt: 50, reconnectAttempt: 2 }
  }

  it.each(['../data.zustand', '../client.zustand'])(
    'reaches the store through %s',
    async (entry) => {
      await import(entry)
      const { useDataZustand } = await import('../data.zustand')

      answerGroups(held)

      await vi.waitFor(() => expect(useDataZustand.getState().groupStatuses).toEqual(held.statuses))
      expect(useDataZustand.getState().connectionHealth).toEqual(held.health)
    }
  )

  it('loses to a result that landed while it was in flight, for that group alone', async () => {
    const { useDataZustand } = await import('../data.zustand')

    push('read_group_result', {
      groupId: 'a',
      type: 'coils',
      status: status('exception'),
      rows: []
    })
    answerGroups(held)

    await vi.waitFor(() =>
      expect(useDataZustand.getState().groupStatuses).toEqual({
        a: status('exception'),
        b: status('timeout')
      })
    )
  })

  it('loses to a health that was pushed while it was in flight', async () => {
    const { useDataZustand } = await import('../data.zustand')
    const newer = { lastResponseAt: 60, reconnectAttempt: 0 }

    push('connection_health', newer)
    answerGroups(held)

    await vi.waitFor(() => expect(useDataZustand.getState().groupStatuses).toEqual(held.statuses))
    expect(useDataZustand.getState().connectionHealth).toEqual(newer)
  })

  it('leaves every group unread when main does not answer', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { useDataZustand } = await import('../data.zustand')

    refuseGroups(new Error('no handler registered'))

    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(
        'The read group state main holds was not read:',
        expect.any(Error)
      )
    )
    expect(useDataZustand.getState().groupStatuses).toEqual({})
    reported.mockRestore()
  })
})

/**
 * Which window asks, recorded on the one property the tails read before they
 * decide.
 *
 * `isServerWindow` has to answer before the recording, because reading it is
 * what the guard does and a window that reads nothing else would look the same
 * as one that asked nothing.
 */
const methodsAsked = (isServerWindow: boolean): string[] => {
  stub({ isServerWindow })
  const asked: string[] = []
  const answers = window.api as unknown as Record<string, unknown>
  window.api = new Proxy(
    {},
    {
      get: (_target, method: string): unknown => {
        if (method === 'isServerWindow') return isServerWindow
        asked.push(method)
        return answers[method]
      }
    }
  ) as never
  return asked
}

describe('the window that asks main what the client is doing', () => {
  // `client_state` is about the one client main holds, and the split out server
  // window shows none of it. The guard is the one `init` carries.
  it.each([
    [false, true],
    [true, false]
  ])('is the server window: %s, so it asks: %s', async (isServerWindow, asks) => {
    const asked = methodsAsked(isServerWindow)

    await import('../data.zustand')

    expect(asked.includes('getClientState')).toBe(asks)
    expect(asked.includes('getReadGroupState')).toBe(asks)
  })
})
