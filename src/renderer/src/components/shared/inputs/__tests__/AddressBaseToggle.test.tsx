// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { DataGrid } from '@mui/x-data-grid/DataGrid'
import { render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { defaultClientState } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

vi.mock('notistack', () => ({
  useSnackbar: (): { enqueueSnackbar: () => void } => ({ enqueueSnackbar: vi.fn() }),
  enqueueSnackbar: vi.fn()
}))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { default: RegisterGridToolbar } =
  await import('@renderer/components/client/ClientGrids/RegisterGrid/RegisterGridToolbar/RegisterGridToolbar')

it('sets the address base from the grid toolbar', async () => {
  useClientZustand.setState({ ready: true })
  useDataZustand.setState({ clientState: { ...defaultClientState } })
  render(<DataGrid rows={[]} columns={[]} showToolbar slots={{ toolbar: RegisterGridToolbar }} />)
  expect(screen.getByTestId('reg-base-0-btn')).toHaveAttribute('aria-pressed', 'true')

  await userEvent.setup().click(screen.getByTestId('reg-base-1-btn'))

  await waitFor(() => expect(useClientZustand.getState().registerConfig.addressBase).toBe('1'))
  expect(screen.getByTestId('reg-base-1-btn')).toHaveAttribute('aria-pressed', 'true')
})
