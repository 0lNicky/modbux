// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadGroupStatus, WriteOutcome, WriteParameters } from '@shared'
import { stubRenderer } from './stubRenderer'

stubRenderer()
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { writeToGroup } = await import('@renderer/components/client/writeToGroup')

const COIL: WriteParameters = {
  address: 5,
  type: 'coils',
  value: [true],
  single: true,
  dataType: undefined
}

const answering = (outcome: WriteOutcome | undefined): void => {
  window.api = { write: () => Promise.resolve(outcome) } as never
}

const resultOf = (groupId: string): { ok: boolean; message: string } | undefined =>
  useDataZustand.getState().writeResults[groupId]

beforeEach(() => {
  vi.useFakeTimers()
  useDataZustand.setState({ writeResults: {}, groupStatuses: {} })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the result of a write', () => {
  it.each<[string, WriteOutcome | undefined, boolean, string]>([
    ['was taken', { written: true }, true, 'Write 5 = ON OK'],
    ['failed', { written: true, error: 'x' }, false, 'Write 5 = ON failed: x'],
    [
      'found no connection',
      { written: false, reason: 'not_connected' },
      false,
      'Write 5 = ON failed: not connected'
    ],
    [
      'found the client busy',
      { written: false, reason: 'busy' },
      false,
      'Write 5 = ON failed: a scan, a read or another write is running'
    ],
    [
      'was refused before it went out',
      { written: false, reason: 'refused' },
      false,
      'Write 5 = ON failed: ModKit cannot write this value'
    ],
    [
      'was refused by the schema',
      undefined,
      false,
      'Write 5 = ON failed: ModKit cannot write this value'
    ]
  ])('says it when the write %s', async (_case, outcome, ok, message) => {
    answering(outcome)

    await writeToGroup('a', 'Write 5 = ON', COIL)

    expect(resultOf('a')).toMatchObject({ ok, message })
  })

  it('leaves how the last read went alone', async () => {
    const status: ReadGroupStatus = {
      outcome: 'timeout',
      attemptedAt: 1,
      durationMs: 1,
      consecutiveFailures: 1
    }
    useDataZustand.setState({ groupStatuses: { a: status } })
    answering({ written: true })

    await writeToGroup('a', 'Write 5 = ON', COIL)

    expect(useDataZustand.getState().groupStatuses).toEqual({ a: status })
  })
})

describe('how long a result stays', () => {
  const { setWriteResult, dismissWriteResult } = useDataZustand.getState()

  it('is ten seconds', () => {
    setWriteResult('a', { ok: false, message: 'x' })

    vi.advanceTimersByTime(9_999)
    expect(resultOf('a')?.message).toBe('x')
    vi.advanceTimersByTime(1)
    expect(resultOf('a')).toBeUndefined()
  })

  it('counts from the last write of the group, and for each group apart', () => {
    setWriteResult('a', { ok: true, message: 'first' })
    setWriteResult('b', { ok: true, message: 'other' })
    vi.advanceTimersByTime(6_000)
    setWriteResult('a', { ok: true, message: 'second' })

    vi.advanceTimersByTime(6_000)
    expect(resultOf('a')?.message).toBe('second')
    expect(resultOf('b')).toBeUndefined()
  })

  it('ends at a press, and the next result gets its own ten seconds', () => {
    setWriteResult('a', { ok: true, message: 'first' })
    vi.advanceTimersByTime(6_000)
    dismissWriteResult('a')
    expect(resultOf('a')).toBeUndefined()

    setWriteResult('a', { ok: true, message: 'second' })
    vi.advanceTimersByTime(6_000)
    expect(resultOf('a')?.message).toBe('second')
  })
})
