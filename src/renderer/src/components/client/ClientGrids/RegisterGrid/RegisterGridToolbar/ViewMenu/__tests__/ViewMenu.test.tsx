// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { defaultRegisterConfig, RegisterTypeSchema, type RegisterType } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { defaultPersistedLayout } = await import('@renderer/context/layout.zustand.types')
const { default: ViewMenu } = await import('../ViewMenu')

const open = async (type: RegisterType): Promise<ReturnType<typeof userEvent.setup>> => {
  useClientZustand.setState({ registerConfig: { ...defaultRegisterConfig, type } })
  render(<ViewMenu />)
  const user = userEvent.setup()
  await user.click(screen.getByTestId('view-menu-btn'))
  return user
}

const config = (): typeof defaultRegisterConfig => useClientZustand.getState().registerConfig

beforeEach(() => {
  useClientZustand.setState({ ready: true })
  useLayoutZustand.setState({ ...defaultPersistedLayout(), showClientRawValues: false })
})

const ANY_TYPE = ['view-address-base-0-btn', 'view-address-base-1-btn', 'view-mapped-only']
const REGISTERS_ONLY = [
  'view-default-byte-order-select',
  'view-advanced-mode',
  'view-64bit',
  'view-raw-values'
]
const REGISTER_COLUMNS = [
  'view-column-dataType',
  'view-column-scalingFactor',
  'view-column-interpolation',
  'view-column-hex',
  'view-column-binary',
  'view-column-comment'
]
const CONTENTS: Record<RegisterType, string[]> = {
  coils: [...ANY_TYPE, 'view-column-comment', 'view-column-control'],
  discrete_inputs: [...ANY_TYPE, 'view-column-comment'],
  input_registers: [...ANY_TYPE, ...REGISTERS_ONLY, ...REGISTER_COLUMNS],
  holding_registers: [...ANY_TYPE, ...REGISTERS_ONLY, ...REGISTER_COLUMNS, 'view-column-write']
}

describe('the View menu', () => {
  it.each(RegisterTypeSchema.options)('has what %s can use and nothing else', async (type) => {
    await open(type)

    const held = screen.getAllByTestId(/^view-(?!menu-btn)/).map((el) => el.dataset.testid)
    expect(held.sort()).toEqual([...CONTENTS[type]].sort())
  })

  it('sets the address base', async () => {
    const user = await open('coils')
    expect(screen.getByTestId('view-address-base-0-btn')).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByTestId('view-address-base-1-btn'))

    await waitFor(() => expect(config().addressBase).toBe('1'))
    expect(screen.getByTestId('view-address-base-1-btn')).toHaveAttribute('aria-pressed', 'true')
  })

  it('sets the byte order a new group starts with', async () => {
    const user = await open('input_registers')

    await user.click(
      within(screen.getByTestId('view-default-byte-order-select')).getByRole('combobox')
    )
    await user.click(screen.getByRole('option', { name: /^CDAB/ }))

    await waitFor(() => expect(config()).toMatchObject({ littleEndian: true, byteSwap: false }))
  })

  it('takes a column away and brings it back, for the type on screen', async () => {
    const user = await open('holding_registers')
    const hex = within(screen.getByTestId('view-column-hex')).getByRole('checkbox')
    expect(hex).toBeChecked()

    await user.click(hex)
    expect(hex).not.toBeChecked()
    expect(useLayoutZustand.getState().clientColumns).toEqual({
      ...defaultPersistedLayout().clientColumns,
      holding_registers: { hex: false }
    })

    await user.click(hex)
    expect(useLayoutZustand.getState().clientColumns.holding_registers).toEqual({ hex: true })
  })

  it('offers the 64 bit types once the decoded columns are on', async () => {
    const user = await open('holding_registers')
    const box = (testId: string): HTMLElement =>
      within(screen.getByTestId(testId)).getByRole('checkbox')
    expect(box('view-64bit')).toBeDisabled()

    await user.click(box('view-advanced-mode'))
    await waitFor(() => expect(box('view-64bit')).toBeEnabled())
    await user.click(box('view-64bit'))

    await waitFor(() =>
      expect(config()).toMatchObject({ advancedMode: true, show64BitValues: true })
    )
  })

  it('leaves the mapped points alone', async () => {
    const user = await open('coils')

    await user.click(within(screen.getByTestId('view-mapped-only')).getByRole('checkbox'))

    expect(useLayoutZustand.getState().mappedPointsOnly).toBe(true)
  })

  // The write dialog switches raw values on and leaves them on.
  it('says on its button that raw values are on, where there is anything to scale', async () => {
    const user = await open('holding_registers')
    const button = screen.getByTestId('view-menu-btn')
    expect(button).toHaveAttribute('title', 'View')

    await user.click(within(screen.getByTestId('view-raw-values')).getByRole('checkbox'))
    expect(button).toHaveAttribute('title', 'View: raw values are on')

    useClientZustand.setState({ registerConfig: { ...defaultRegisterConfig, type: 'coils' } })
    await waitFor(() => expect(button).toHaveAttribute('title', 'View'))
  })
})
