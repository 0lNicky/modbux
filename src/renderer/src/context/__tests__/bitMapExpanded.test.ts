// @vitest-environment happy-dom
//
// One row at a time carries the expanded panel, and the row that is already
// expanded is what the toggle closes. The store reads its own field from inside
// the recipe, where the draft holds it.
import { beforeEach, describe, expect, it } from 'vitest'
import { useBitMapZustand } from '../bitmap.zustand'

const expandedRowId = (): string | null => useBitMapZustand.getState().expandedRowId

beforeEach(() => {
  useBitMapZustand.setState({ expandedRowId: null, detailHeight: 0 })
})

describe('the row holding the expanded bitmap', () => {
  it('is the one last asked for', () => {
    useBitMapZustand.getState().toggleExpanded('a:12')

    expect(expandedRowId()).toBe('a:12')
  })

  it('closes when it is asked for again', () => {
    useBitMapZustand.getState().toggleExpanded('a:12')
    useBitMapZustand.getState().toggleExpanded('a:12')

    expect(expandedRowId()).toBe(null)
  })

  it('moves rather than closing when another row is asked for', () => {
    useBitMapZustand.getState().toggleExpanded('a:12')
    useBitMapZustand.getState().toggleExpanded('b:12')

    expect(expandedRowId()).toBe('b:12')
  })
})

// The grid's row positions come from `getRowHeight`, so the panel measures
// itself and writes what it found here.
describe('how tall the panel rendered', () => {
  it('is what was measured', () => {
    useBitMapZustand.getState().setDetailHeight(184)

    expect(useBitMapZustand.getState().detailHeight).toBe(184)
  })
})
