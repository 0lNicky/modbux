/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { create } from 'zustand'
import { mutative } from 'zustand-mutative'
import {
  ByteOrder,
  byteOrderOf,
  isNumberRegister,
  MAX_REGISTER_ADDRESS,
  ReadGroup,
  readGroupName,
  RegisterConfig,
  RegisterType
} from '@shared'
import { useClientZustand } from '@renderer/context/client.zustand'

/** What the fields hold. The numbers are text, because an emptied field is none. */
interface Draft {
  name: string
  /** The user wrote the name, so it stops following the range. */
  nameEdited: boolean
  /** In `addressBase`, as the user reads it. */
  address: string
  length: string
  byteOrder: ByteOrder
}

interface ReadGroupDialogZustand extends Draft {
  open: boolean
  type: RegisterType
  /** The base `address` is written in, which stays put while the dialog is open. */
  addressBase: RegisterConfig['addressBase']
  /** Undefined for a group that is not there yet. */
  editingId: string | undefined
  /** The group is on its way to main, and a second press would send it again. */
  submitting: boolean
  openAdd: () => void
  openEdit: (type: RegisterType, group: ReadGroup) => void
  close: () => void
  setName: (name: string) => void
  setAddress: (address: string) => void
  setLength: (length: string) => void
  setByteOrder: (byteOrder: ByteOrder) => void
  submit: () => Promise<void>
}

/** The length a new group starts with. */
const NEW_GROUP_LENGTH = 10

/**
 * The range the two fields name, from address 0. An empty address is `NaN`, so
 * it is refused as no address instead of being read as the first one.
 */
export const draftRange = ({
  address,
  length,
  addressBase
}: Pick<ReadGroupDialogZustand, 'address' | 'length' | 'addressBase'>): {
  address: number
  length: number
} => ({
  address: address === '' ? Number.NaN : Number(address) - Number(addressBase),
  length: Number(length)
})

/** The name made from the range, or undefined while the fields name none. */
const nameOfRange = (draft: ReadGroupDialogZustand): string | undefined => {
  const { address, length } = draftRange(draft)
  if (!(address >= 0 && address <= MAX_REGISTER_ADDRESS && length >= 1)) return undefined
  return readGroupName(draft.type, address, length, draft.addressBase)
}

export const useReadGroupDialogZustand = create<
  ReadGroupDialogZustand,
  [['zustand/mutative', never]]
>(
  mutative((set, get) => {
    const setRangeField = (field: 'address' | 'length', value: string) =>
      set((state) => {
        state[field] = value
        if (!state.nameEdited) state.name = nameOfRange(state) ?? state.name
      })

    return {
      open: false,
      type: 'holding_registers',
      addressBase: '0',
      editingId: undefined,
      submitting: false,
      name: '',
      nameEdited: false,
      address: '',
      length: '',
      byteOrder: 'ABCD',
      openAdd: () => {
        const { registerConfig } = useClientZustand.getState()
        const { type, addressBase } = registerConfig
        set((state) => {
          state.open = true
          state.type = type
          state.addressBase = addressBase
          state.editingId = undefined
          state.nameEdited = false
          state.address = addressBase
          state.length = String(NEW_GROUP_LENGTH)
          state.byteOrder = byteOrderOf(registerConfig)
          state.name = nameOfRange(state) ?? ''
        })
      },
      openEdit: (type, group) => {
        const { registerConfig } = useClientZustand.getState()
        const { addressBase } = registerConfig
        set((state) => {
          state.open = true
          state.type = type
          state.addressBase = addressBase
          state.editingId = group.id
          state.nameEdited = true
          state.address = String(group.address + Number(addressBase))
          state.length = String(group.length)
          state.byteOrder = group.byteOrder ?? byteOrderOf(registerConfig)
          state.name = group.name
        })
      },
      close: () =>
        set((state) => {
          if (!state.submitting) state.open = false
        }),
      setName: (name) =>
        set((state) => {
          state.name = name
          state.nameEdited = true
        }),
      setAddress: (address) => setRangeField('address', address),
      setLength: (length) => setRangeField('length', length),
      setByteOrder: (byteOrder) =>
        set((state) => {
          state.byteOrder = byteOrder
        }),
      submit: async () => {
        const draft = get()
        if (draft.submitting) return
        const { type, editingId, name, byteOrder } = draft
        const group = {
          ...draftRange(draft),
          name: name.trim() ? name : (nameOfRange(draft) ?? name),
          ...(isNumberRegister(type) && { byteOrder })
        }
        set((state) => {
          state.submitting = true
        })
        const { addReadGroup, updateReadGroup } = useClientZustand.getState()
        // A refusal reports itself, and the dialog keeps what was typed.
        const taken = await (
          editingId === undefined
            ? addReadGroup(type, group)
            : updateReadGroup(type, editingId, group)
        ).finally(() =>
          set((state) => {
            state.submitting = false
          })
        )
        if (taken) get().close()
      }
    }
  })
)
