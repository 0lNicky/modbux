// @vitest-environment happy-dom
/// <reference types="@testing-library/jest-dom/vitest" />
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultClientState, emptyReadGroups, getDummyRegisterData } from '@shared'
import { stubRenderer } from '@renderer/context/__tests__/stubRenderer'

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }))

stubRenderer()
const { useClientZustand } = await import('@renderer/context/client.zustand')
const { useDataZustand } = await import('@renderer/context/data.zustand')
const { useLayoutZustand } = await import('@renderer/context/layout.zustand')
const { default: ReadGroupList } = await import('../ReadGroupList')
const { ScanGroupHeaderRow } =
  await import('@renderer/components/client/ClientGrids/RegisterGrid/GroupHeaderRow')
const { default: ClearButton } =
  await import('@renderer/components/client/ClientGrids/RegisterGrid/RegisterGridToolbar/ClearButton')

const data = useDataZustand.getState
const press = (testId: string): Promise<void> => userEvent.setup().click(screen.getByTestId(testId))

const scan = (addresses: number[], range: [number, number] = [0, 999]): void => {
  data().startScanGroup({ type: 'holding_registers', range })
  data().addScanRows('holding_registers', addresses.map(getDummyRegisterData))
}

const HeaderInGrid = (): JSX.Element => (
  <ScanGroupHeaderRow rowId="header:scan" index={0} rowHeight={28} columnsTotalWidth={500} />
)

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 14, 12, 10, 22).getTime())
  useClientZustand.setState((state) => ({
    ready: true,
    readGroups: emptyReadGroups(),
    registerConfig: { ...state.registerConfig, type: 'holding_registers', addressBase: '0' }
  }))
  data().clearRegisterData()
  useDataZustand.setState({ clientState: { ...defaultClientState } })
  useLayoutZustand.setState({ groupListCollapsed: false, scrollToGroupId: undefined })
})

describe.each([
  ['the list', 'scan-group-row', ReadGroupList],
  ['the grid', 'scan-group-header', HeaderInGrid]
])('the scan group in %s', (_place, testId, Place) => {
  it('shows what was scanned, how much was found and when', () => {
    scan([3, 4, 12])
    useClientZustand.setState((state) => {
      state.registerConfig.addressBase = '1'
    })

    render(<Place />)

    expect(screen.getByTestId(testId)).toHaveTextContent('Scan results')
    expect(screen.getByTestId(testId)).toHaveTextContent('1 to 1000 · 3 found · 12:10:22')
  })

  it('names one address when one was scanned', () => {
    scan([3], [3, 3])

    render(<Place />)

    expect(screen.getByTestId(testId)).toHaveTextContent('Scan results3 · 1 found')
  })

  it('is not there without a scan of the type on screen', () => {
    data().startScanGroup({ type: 'coils', range: [0, 9] })

    render(<Place />)

    expect(screen.queryByTestId(testId)).toBeNull()
  })

  it('goes on Clear', async () => {
    scan([3])
    render(<Place />)

    await press('scan-group-clear-btn')

    expect(data().scanGroups.holding_registers).toBeUndefined()
    expect(screen.queryByTestId(testId)).toBeNull()
  })

  it('becomes read groups on To groups', async () => {
    scan([3, 4])
    render(<Place />)

    await press('scan-group-convert-btn')

    expect(useClientZustand.getState().readGroups.holding_registers).toMatchObject([
      { address: 3, length: 2 }
    ])
    expect(data().scanGroups.holding_registers).toBeUndefined()
    expect(useLayoutZustand.getState().scrollToGroupId).toBeUndefined()
  })

  it('can be cleared and not converted when it found nothing', () => {
    scan([])
    render(<Place />)

    expect(screen.getByTestId('scan-group-convert-btn')).toBeDisabled()
    expect(screen.getByTestId('scan-group-clear-btn')).toBeEnabled()
  })

  it('takes neither press while a scan runs', () => {
    scan([3])
    useDataZustand.setState({ clientState: { ...defaultClientState, scanningRegisters: true } })
    render(<Place />)

    expect(screen.getByTestId('scan-group-convert-btn')).toBeDisabled()
    expect(screen.getByTestId('scan-group-clear-btn')).toBeDisabled()
  })
})

it('a press on the row in the list scrolls the grid to it', async () => {
  scan([3])
  render(<ReadGroupList />)

  await press('scan-group-name')

  expect(useLayoutZustand.getState().scrollToGroupId).toBe('scan')
})

describe('the Clear button of the toolbar', () => {
  it('takes a press with a scan group of any type, and clears it', async () => {
    data().startScanGroup({ type: 'coils', range: [0, 9] })
    render(<ClearButton />)

    await press('clear-data-btn')

    expect(data().scanGroups.coils).toBeUndefined()
    expect(screen.getByTestId('clear-data-btn')).toBeDisabled()
  })
})
