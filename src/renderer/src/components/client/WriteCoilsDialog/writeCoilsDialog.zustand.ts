/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { create } from 'zustand'
import { mutative } from 'zustand-mutative'
import { addressRangeText } from '@renderer/components/client/ReadGroupList/readGroupText'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { MAX_WRITE_BITS, ReadGroup, RegisterConfig } from '@shared'

type CoilGroup = Pick<ReadGroup, 'id' | 'name' | 'address' | 'length'>

/** Undefined for a coil nobody read and nobody set. */
type Coil = boolean | undefined

interface Draft {
  group: CoilGroup
  /** The base `from` and `to` are written in, which stays put while the dialog is open. */
  addressBase: RegisterConfig['addressBase']
  /** The first and the last address to write, as typed. */
  from: string
  to: string
  /** One for each coil of the group, in and out of the range. */
  coils: Coil[]
}

interface WriteCoilsDialogZustand extends Draft {
  open: boolean
  /** What the group held when the dialog opened. A poll does not change it. */
  opened: Coil[]
  /** When that was read. */
  readAt: number | undefined
  openFor: (group: CoilGroup) => void
  close: () => void
  setFrom: (from: string) => void
  setTo: (to: string) => void
  toggle: (index: number) => void
  setRange: (on: boolean) => void
  reset: () => void
}

/** Where the range starts and ends in the group, its last coil included. An emptied field is `NaN`. */
export const draftIndexes = ({
  group,
  addressBase,
  from,
  to
}: Pick<Draft, 'group' | 'addressBase' | 'from' | 'to'>): [number, number] => {
  const indexOf = (shown: string): number =>
    shown === '' ? Number.NaN : Number(shown) - Number(addressBase) - group.address
  return [indexOf(from), indexOf(to)]
}

/** Why the two fields name no range to write, or undefined when they do. */
export const rangeProblem = (
  draft: Pick<Draft, 'group' | 'addressBase' | 'from' | 'to'>
): string | undefined => {
  const { group, addressBase } = draft
  const [first, last] = draftIndexes(draft)
  if (!(first >= 0 && last < group.length)) {
    return `The range has to stay within ${addressRangeText(group.address, group.address + group.length - 1, addressBase)}`
  }
  if (first > last) return 'From has to come before To'
  if (last - first >= MAX_WRITE_BITS) return `One request writes at most ${MAX_WRITE_BITS} coils`
  return undefined
}

/** The coils to send, or undefined while one of them is unknown. */
export const coilsToWrite = (draft: Draft): boolean[] | undefined => {
  const [first, last] = draftIndexes(draft)
  const coils = draft.coils.slice(first, last + 1)
  return coils.every((coil) => coil !== undefined) ? coils : undefined
}

export const useWriteCoilsDialogZustand = create<
  WriteCoilsDialogZustand,
  [['zustand/mutative', never]]
>(
  mutative((set) => ({
    open: false,
    group: { id: '', name: '', address: 0, length: 1 },
    addressBase: '0',
    from: '0',
    to: '0',
    coils: [],
    opened: [],
    readAt: undefined,
    openFor: ({ id, name, address, length }) => {
      const { addressBase } = useClientZustand.getState().registerConfig
      const { groupStatuses, groupRows } = useDataZustand.getState()
      const status = groupStatuses[id]
      const rows = status?.outcome === 'ok' ? (groupRows[id] ?? []) : []
      const bits = new Map(rows.map((row) => [row.id, row.bit]))
      const opened = Array.from({ length }, (_, index) => bits.get(address + index))

      set((state) => {
        state.open = true
        state.group = { id, name, address, length }
        state.addressBase = addressBase
        state.from = String(address + Number(addressBase))
        state.to = String(address + Math.min(length, MAX_WRITE_BITS) - 1 + Number(addressBase))
        state.opened = opened
        state.coils = [...opened]
        state.readAt = rows.length > 0 ? status?.attemptedAt : undefined
      })
    },
    close: () =>
      set((state) => {
        state.open = false
      }),
    setFrom: (from) =>
      set((state) => {
        state.from = from
      }),
    setTo: (to) =>
      set((state) => {
        state.to = to
      }),
    toggle: (index) =>
      set((state) => {
        state.coils[index] = !state.coils[index]
      }),
    setRange: (on) =>
      set((state) => {
        const [first, last] = draftIndexes(state)
        state.coils = state.coils.map((coil, index) =>
          index >= first && index <= last ? on : coil
        )
      }),
    reset: () =>
      set((state) => {
        state.coils = [...state.opened]
      })
  }))
)
