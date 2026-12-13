/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { create } from 'zustand'
import { mutative } from 'zustand-mutative'
import { BitMapZustand } from './bitmap.zustand.types'

export const useBitMapZustand = create<BitMapZustand, [['zustand/mutative', never]]>(
  mutative((set) => ({
    expandedRowId: null,

    toggleExpanded: (rowId): void =>
      set((state) => {
        state.expandedRowId = state.expandedRowId === rowId ? null : rowId
      }),

    detailHeight: 0,
    setDetailHeight: (height): void =>
      set((state) => {
        state.detailHeight = height
      })
  }))
)
