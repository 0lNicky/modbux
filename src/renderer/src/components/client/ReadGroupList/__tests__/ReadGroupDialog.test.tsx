// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyReadGroups, type ReadGroup, type RegisterConfig, type RegisterType } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

const { enqueueSnackbar } = vi.hoisted(() => ({ enqueueSnackbar: vi.fn() }))
vi.mock('notistack', () => ({ enqueueSnackbar }))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useReadGroupDialogZustand } = await import('../readGroupDialog.zustand')
const { default: ReadGroupDialog } = await import('../ReadGroupDialog')

const meter: ReadGroup = {
  id: 'meter',
  name: 'Meter',
  address: 100,
  length: 20,
  byteOrder: 'CDAB'
}

const field = (testId: string): HTMLInputElement =>
  within(screen.getByTestId(testId)).getByRole('textbox')

const fill = async (testId: string, text: string): Promise<void> => {
  const user = userEvent.setup()
  await user.clear(field(testId))
  if (text) await user.type(field(testId), text)
}

const submit = (): Promise<void> => userEvent.setup().click(screen.getByTestId('group-submit-btn'))

const groupsOf = (type: RegisterType): ReadGroup[] => useClientZustand.getState().readGroups[type]

/** Puts the client on `type` and opens the dialog for a new group. */
const openAdd = (type: RegisterType, config: Partial<RegisterConfig> = {}): void => {
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, type, ...config }
  }))
  render(<ReadGroupDialog />)
  act(() => useReadGroupDialogZustand.getState().openAdd())
}

const openEdit = (config: Partial<RegisterConfig> = {}): void => {
  useClientZustand.setState((state) => ({
    registerConfig: { ...state.registerConfig, type: 'holding_registers', ...config },
    readGroups: { ...emptyReadGroups(), holding_registers: [meter] }
  }))
  render(<ReadGroupDialog />)
  act(() => useReadGroupDialogZustand.getState().openEdit('holding_registers', meter))
}

beforeEach(() => {
  useReadGroupDialogZustand.setState({ open: false })
  useClientZustand.setState((state) => ({
    ready: true,
    readGroups: emptyReadGroups(),
    registerConfig: {
      ...state.registerConfig,
      addressBase: '0',
      littleEndian: false,
      byteSwap: false
    }
  }))
})

describe('the name of a new group', () => {
  it('follows the range', async () => {
    openAdd('coils')
    expect(field('group-name-input')).toHaveValue('Coils 0–9')

    await fill('group-length-input', '2')
    expect(field('group-name-input')).toHaveValue('Coils 0–1')

    await fill('group-address-input', '5')
    expect(field('group-name-input')).toHaveValue('Coils 5–6')
  })

  it('stays once the user has written one', async () => {
    openAdd('coils')
    await fill('group-name-input', 'Breakers')

    await fill('group-length-input', '2')
    expect(field('group-name-input')).toHaveValue('Breakers')

    await submit()
    await waitFor(() => expect(groupsOf('coils')).toHaveLength(1))
    expect(groupsOf('coils')[0]).toMatchObject({ name: 'Breakers', address: 0, length: 2 })
  })

  it('is made from the range when it is left empty', async () => {
    openAdd('coils')
    await fill('group-address-input', '5')
    await fill('group-length-input', '2')
    await fill('group-name-input', '')

    await submit()

    await waitFor(() => expect(groupsOf('coils')).toHaveLength(1))
    expect(groupsOf('coils')[0]?.name).toBe('Coils 5–6')
  })
})

describe('editing a group', () => {
  it('opens on what the group holds and keeps its name', async () => {
    openEdit()
    expect(field('group-name-input')).toHaveValue('Meter')
    expect(field('group-address-input')).toHaveValue('100')
    expect(field('group-length-input')).toHaveValue('20')

    await fill('group-length-input', '30')
    expect(field('group-name-input')).toHaveValue('Meter')

    await submit()
    await waitFor(() => expect(groupsOf('holding_registers')[0]?.length).toBe(30))
    expect(groupsOf('holding_registers')).toEqual([{ ...meter, length: 30 }])
    expect(useReadGroupDialogZustand.getState().open).toBe(false)
  })

  it('makes the name from the range when it is emptied', async () => {
    openEdit()
    await fill('group-name-input', '')

    await submit()

    await waitFor(() =>
      expect(groupsOf('holding_registers')[0]?.name).toBe('Holding Registers 100–119')
    )
  })

  it('leaves the address where it is when it is saved in base 1', async () => {
    openEdit({ addressBase: '1' })
    expect(field('group-address-input')).toHaveValue('101')

    await fill('group-length-input', '30')
    await submit()

    await waitFor(() => expect(groupsOf('holding_registers')[0]?.length).toBe(30))
    expect(groupsOf('holding_registers')[0]?.address).toBe(100)
  })

  // An undo or an MCP client can take the group away under the dialog.
  it('says so when the group is gone, and saves nothing', () => {
    openEdit()

    act(() => useClientZustand.setState({ readGroups: emptyReadGroups() }))

    expect(screen.getByTestId('group-error')).toHaveTextContent('This group was deleted')
    expect(screen.getByTestId('group-submit-btn')).toBeDisabled()
  })

  it('changes nothing when it is cancelled', async () => {
    openEdit()
    await fill('group-length-input', '30')

    await userEvent.setup().click(screen.getByTestId('group-cancel-btn'))

    expect(useReadGroupDialogZustand.getState().open).toBe(false)
    expect(groupsOf('holding_registers')).toEqual([meter])
  })
})

describe('a range one read cannot ask for', () => {
  it.each([
    ['holding_registers', '0', '126', 'takes at most 125'],
    ['coils', '0', '2001', 'takes at most 2000'],
    ['coils', '65535', '2', 'past the last Modbus address'],
    ['coils', '70000', '1', 'not a Modbus address'],
    ['coils', '', '1', 'not a Modbus address'],
    ['coils', '0', '', 'at least 1']
  ] as const)('is refused: %s from %j, %j long', async (type, address, length, why) => {
    openAdd(type)
    expect(screen.queryByTestId('group-error')).not.toBeInTheDocument()

    await fill('group-address-input', address)
    await fill('group-length-input', length)

    expect(screen.getByTestId('group-error')).toHaveTextContent(why)
    expect(screen.getByTestId('group-submit-btn')).toBeDisabled()
  })

  it.each([
    ['holding_registers', '0', '125'],
    ['coils', '65535', '1']
  ] as const)(
    'starts past the edge: %s from %s, %s long is taken',
    async (type, address, length) => {
      openAdd(type)

      await fill('group-address-input', address)
      await fill('group-length-input', length)

      expect(screen.queryByTestId('group-error')).not.toBeInTheDocument()
      await submit()
      await waitFor(() => expect(groupsOf(type)).toHaveLength(1))
      expect(groupsOf(type)[0]).toMatchObject({ address: Number(address), length: Number(length) })
    }
  )
})

describe('the address base', () => {
  it('is the one the address is shown and read in', async () => {
    openAdd('coils', { addressBase: '1' })
    expect(field('group-address-input')).toHaveValue('1')
    expect(field('group-name-input')).toHaveValue('Coils 1–10')
    expect(screen.getByText('1-based')).toBeInTheDocument()

    await fill('group-address-input', '6')
    await submit()

    await waitFor(() => expect(groupsOf('coils')).toHaveLength(1))
    expect(groupsOf('coils')[0]).toMatchObject({ address: 5, name: 'Coils 6–15' })
  })

  it('has no address 0 when it is 1', async () => {
    openAdd('coils', { addressBase: '1' })

    await fill('group-address-input', '0')

    expect(screen.getByTestId('group-error')).toHaveTextContent('not a Modbus address')
  })

  it('takes the last address when it is 1', async () => {
    openAdd('coils', { addressBase: '1' })

    await fill('group-address-input', '65536')
    await fill('group-length-input', '1')
    await submit()

    await waitFor(() => expect(groupsOf('coils')[0]?.address).toBe(65535))
  })
})

describe('the byte order', () => {
  it.each(['coils', 'discrete_inputs'] as const)('is not asked for %s', async (type) => {
    openAdd(type)
    expect(screen.queryByTestId('group-byte-order-select')).not.toBeInTheDocument()

    await submit()

    await waitFor(() => expect(groupsOf(type)).toHaveLength(1))
    expect(groupsOf(type)[0]).not.toHaveProperty('byteOrder')
  })

  it('starts on the default and shows the bytes of each order', async () => {
    openAdd('input_registers', { littleEndian: true, byteSwap: false })
    const select = within(screen.getByTestId('group-byte-order-select')).getByRole('combobox')
    expect(select).toHaveTextContent('CDAB')

    await userEvent.setup().click(select)

    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'ABCD3F80 0000',
      'CDAB0000 3F80',
      'BADC803F 0000',
      'DCBA0000 803F'
    ])
  })

  it('is the one picked', async () => {
    openAdd('holding_registers')
    const user = userEvent.setup()
    await user.click(within(screen.getByTestId('group-byte-order-select')).getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: /^DCBA/ }))

    await submit()

    await waitFor(() => expect(groupsOf('holding_registers')[0]?.byteOrder).toBe('DCBA'))
  })
})

it('stays open with what was typed when main refuses the group', async () => {
  openAdd('coils')
  await fill('group-length-input', '3')
  const answering = window.api
  window.api = { setReadGroups: () => Promise.resolve(undefined) } as never

  await submit()
  window.api = answering

  expect(groupsOf('coils')).toEqual([])
  expect(useReadGroupDialogZustand.getState().open).toBe(true)
  expect(field('group-length-input')).toHaveValue('3')
  await waitFor(() => expect(screen.getByTestId('group-submit-btn')).toBeEnabled())
})

it('sends one group for two presses', async () => {
  openAdd('coils')
  const answering = window.api
  const setReadGroups = vi.fn(() => Promise.resolve(true))
  window.api = { setReadGroups } as never

  await act(async () => {
    const { submit: press } = useReadGroupDialogZustand.getState()
    await Promise.all([press(), press()])
  })
  window.api = answering

  expect(setReadGroups).toHaveBeenCalledTimes(1)
  expect(groupsOf('coils')).toHaveLength(1)
})
