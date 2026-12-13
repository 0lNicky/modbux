// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_WRITE_BITS } from '@shared'

// WriteModal reaches both root stores, and each registers ipcRenderer listeners
// on import. This one reads the group the coil is in.
const { readGroups, groupRows } = vi.hoisted(() => ({
  readGroups: { coils: [] as { id: string; address: number; length: number }[] },
  groupRows: {} as Record<string, unknown[]>
}))
vi.mock('@renderer/context/client.zustand', () => ({
  useClientZustand: (selector: (state: { readGroups: typeof readGroups }) => unknown): unknown =>
    selector({ readGroups })
}))
vi.mock('@renderer/context/data.zustand', () => ({
  useDataZustand: (selector: (state: { groupRows: typeof groupRows }) => unknown): unknown =>
    selector({ groupRows })
}))

const { enqueueSnackbar } = vi.hoisted(() => ({ enqueueSnackbar: vi.fn() }))
vi.mock('notistack', () => ({
  useSnackbar: (): { enqueueSnackbar: typeof enqueueSnackbar } => ({ enqueueSnackbar })
}))

import { CoilFunctionSelect } from '../WriteModal'
import { useValueInputZustand } from '../writeModal.zustand'

const mockWrite = vi.fn()

// @ts-expect-error - Mocking window.api for tests
global.window.api = { write: mockWrite }

const written = (): boolean[] => {
  const payload = mockWrite.mock.calls[0]?.[0] as { value: boolean[] } | undefined
  return payload?.value ?? []
}

// A group takes the 2000 bits FC01 answers, and the dialog writes over the group
// the coil is in. FC15 carries the data as well as the address and the
// quantity, so it stops 32 bits short of that.
describe('the coil write', () => {
  beforeEach(() => {
    mockWrite.mockClear()
    enqueueSnackbar.mockClear()
    readGroups.coils = [{ id: 'a', address: 0, length: 2000 }]
    groupRows.a = [{}]
    useValueInputZustand.setState({
      address: 0,
      coilFunction: 15,
      coils: new Array<boolean>(2000).fill(true)
    })
  })

  it('sends what one FC15 carries', async () => {
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(written().length).toBe(MAX_WRITE_BITS)
  })

  // The grid goes on showing what the read left there, so a coil nothing was
  // written to reads the same as one that was.
  it('says what it left alone', async () => {
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(enqueueSnackbar).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'One request writes 1968 coils, so the last 32 were left alone'
      })
    )
  })

  // FC5 writes the first coil and leaves the other 1999, so the count the
  // message carries is about the request FC15 would have sent.
  it('says nothing about a tail when it writes one coil', async () => {
    useValueInputZustand.setState({ coilFunction: 5 })
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(enqueueSnackbar).not.toHaveBeenCalled()
  })

  it('sends a group that fits whole', async () => {
    useValueInputZustand.setState({ coils: new Array<boolean>(125).fill(true) })
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(written().length).toBe(125)
    expect(enqueueSnackbar).not.toHaveBeenCalled()
  })

  // The button you press is where the write starts, so the tail it can reach is
  // shorter the further in it sits.
  it('starts at the coil you pressed', async () => {
    useValueInputZustand.setState({ address: 40 })
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(written().length).toBe(1960)
  })

  // FC15 would send false for every coil of the group that nobody read. The
  // store still holds the choice of the dialog before.
  it.each([
    ['has no rows', undefined],
    ['failed', []]
  ])('writes the one coil alone where the group %s', async (_case, rows) => {
    if (rows) groupRows.a = rows
    else delete groupRows.a
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)
    expect(screen.getByTestId('write-fc15-btn')).toBeDisabled()

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ single: true }))
  })

  it('counts from the start of the group the coil is in', async () => {
    readGroups.coils = [
      { id: 'a', address: 0, length: 10 },
      { id: 'b', address: 100, length: 4 }
    ]
    groupRows.b = [{}]
    useValueInputZustand.setState({ address: 102, coils: [false, false, true, false] })
    const user = userEvent.setup()
    render(<CoilFunctionSelect />)

    await user.click(screen.getByTestId('write-submit-btn'))

    expect(mockWrite).toHaveBeenCalledWith({
      address: 102,
      type: 'coils',
      value: [true, false],
      single: false
    })
  })
})
