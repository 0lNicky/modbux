// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_WRITE_BITS, type ReadGroup } from '@shared'

// The picker draws over the read group the coil is in.
const { readGroups } = vi.hoisted(() => ({ readGroups: { coils: [] as ReadGroup[] } }))
vi.mock('@renderer/context/client.zustand', () => ({
  useClientZustand: (selector: (state: { readGroups: typeof readGroups }) => unknown): unknown =>
    selector({ readGroups })
}))
vi.mock('@renderer/context/data.zustand', () => ({
  useDataZustand: Object.assign(() => undefined, { getState: () => ({ registerData: [] }) })
}))

import { Coils } from '../WriteModal'
import { useValueInputZustand } from '../writeModal.zustand'

const aGroup = (address: number, length: number, hidden = false): ReadGroup => ({
  id: `${address}`,
  name: `${address}`,
  address,
  length,
  hidden
})

const drawn = (): number => screen.getAllByTestId(/^write-coil-\d+-select-btn$/).length

beforeEach(() => {
  readGroups.coils = [aGroup(0, 2000)]
  useValueInputZustand.setState({
    address: 0,
    coilFunction: 15,
    coils: new Array<boolean>(2000).fill(false)
  })
})

// A group takes the 2000 bits FC01 answers, and every coil drawn is an MUI
// Button with a store subscription of its own. One FC15 writes 1968 of them, so
// the ones past that could be pressed and went nowhere.
describe('the coil picker', () => {
  it('draws no more coils than one request writes', () => {
    render(<Coils />)

    expect(drawn()).toBe(MAX_WRITE_BITS)
  })

  it('draws a group that fits whole', () => {
    readGroups.coils = [aGroup(0, 125)]
    useValueInputZustand.setState({ coils: new Array<boolean>(125).fill(false) })

    render(<Coils />)

    expect(drawn()).toBe(125)
  })

  // The picker starts at the coil the action cell was on, so what is left of
  // the group is what it draws.
  it('draws from the coil the dialog opened on', () => {
    useValueInputZustand.setState({ address: 1500 })

    render(<Coils />)

    expect(drawn()).toBe(500)
  })

  it('stays in the group the coil is in, which is not the first', () => {
    readGroups.coils = [aGroup(0, 10), aGroup(100, 8)]
    useValueInputZustand.setState({ address: 102 })

    render(<Coils />)

    expect(drawn()).toBe(6)
    expect(screen.getByTestId('write-coil-107-select-btn')).toBeInTheDocument()
    expect(useValueInputZustand.getState().coils).toHaveLength(8)
  })

  // The row on screen is not the hidden group's. Dummy rows are in no group.
  it.each([
    ['only a hidden group holds', [aGroup(0, 10, true)]],
    ['no group holds', []]
  ])('draws the one coil that %s', (_case, coils) => {
    readGroups.coils = coils
    useValueInputZustand.setState({ address: 5 })

    render(<Coils />)

    expect(drawn()).toBe(1)
    expect(screen.getByTestId('write-coil-5-select-btn')).toBeInTheDocument()
  })
})
