/**
 * What a register scan found, as a group of its own above the read groups: what
 * it shows, that a poll leaves it alone, and the two ways it goes away.
 *
 * `server-integration.json` holds at unit id 0 of port 502 a value in each of
 * the holding registers 0 to 7, and coil 5 set.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { Locator, Page } from '@playwright/test'
import {
  addReadGroup,
  cleanServerState,
  closeViewMenu,
  connectClient,
  disconnectClient,
  expectCell,
  groupRows,
  loadServerConfig,
  navigateToClient,
  openViewMenu,
  rowLocator,
  SCAN_ROWS,
  scanRange,
  scanRows,
  selectRegisterType
} from '../../fixtures/helpers'
import { resolve } from 'path'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')

const listRow = (p: Page): Locator => p.getByTestId('scan-group-row')
const header = (p: Page): Locator => p.getByTestId('scan-group-header')

/** The requests in the open transaction log that start at `address`. */
const requestsAt = (p: Page, address: number): Locator =>
  p
    .getByTestId('transaction-log-panel')
    .locator('.MuiDataGrid-row [data-field="address"]')
    .getByText(String(address), { exact: true })

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.afterAll(async ({ mainPage }) => {
  await disconnectClient(mainPage).catch(() => undefined)
})

test.describe.serial('The scan group', () => {
  test('connect, with one read group', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await addReadGroup(mainPage, { address: 20, length: 5, name: 'Meter' })
    await connectClient(mainPage, '127.0.0.1', '502', '0')
  })

  test('a scan shows its range and count above the read groups', async ({ mainPage }) => {
    await scanRange(mainPage, { address: 0, length: 8, chunkSize: 8 })

    for (const place of [listRow(mainPage), header(mainPage)]) {
      await expect(place).toContainText('Scan results')
      await expect(place).toContainText('0 to 7 · 8 found · ')
    }
    await expect(scanRows(mainPage)).toHaveCount(8)
    await expectCell(mainPage, 1, 'hex', '01F4', SCAN_ROWS)

    const top = async (place: Locator): Promise<number> => (await place.boundingBox())?.y ?? NaN
    expect(await top(listRow(mainPage))).toBeLessThan(
      await top(mainPage.getByTestId('group-row-0'))
    )
    expect(await top(header(mainPage))).toBeLessThan(
      await top(mainPage.getByTestId('group-header-0'))
    )
  })

  test('the range follows the address base', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await mainPage.getByTestId('view-address-base-1-btn').click()
    await expect(listRow(mainPage)).toContainText('1 to 8 · 8 found')
    await expect(header(mainPage)).toContainText('1 to 8 · 8 found')
    await mainPage.getByTestId('view-address-base-0-btn').click()
    await closeViewMenu(mainPage)
  })

  test('a poll reads the read group and not the range scanned', async ({ mainPage }) => {
    await mainPage.getByTestId('show-log-btn').click()
    await expect(requestsAt(mainPage, 0)).toHaveCount(1)

    await mainPage.getByTestId('poll-btn').click()
    await expect(requestsAt(mainPage, 20).nth(2)).toBeVisible({ timeout: 15_000 })
    await mainPage.getByTestId('poll-btn').click()

    await expect(requestsAt(mainPage, 0)).toHaveCount(1)
    await mainPage.getByTestId('show-log-btn').click()
    await expect(mainPage.getByTestId('group-header-0')).toHaveAttribute('data-outcome', 'ok')
    await expect(listRow(mainPage)).toContainText('8 found')
    await expect(rowLocator(mainPage, 7, SCAN_ROWS)).toHaveCount(1)
  })

  // `client_scan_registers` over MCP reaches main without the dialog, and names
  // a register type of its own.
  test('a scan of a type that is not on screen lands under that type', async ({ mainPage }) => {
    await mainPage.evaluate(() =>
      window.api.scanRegisters({
        addressRange: [0, 15],
        length: 16,
        timeout: 500,
        registerType: 'coils'
      })
    )
    await expect(listRow(mainPage)).toContainText('0 to 7 · 8 found')

    await selectRegisterType(mainPage, 'Coils')
    await expect(listRow(mainPage)).toContainText('0 to 15 · ')
    await expect(rowLocator(mainPage, 5, SCAN_ROWS)).toBeVisible()
    await expect(mainPage.getByTestId('group-add-btn')).toBeVisible()

    await selectRegisterType(mainPage, 'Holding Registers')
    await expect(listRow(mainPage)).toContainText('0 to 7 · 8 found')
  })

  test('a disconnect keeps it', async ({ mainPage }) => {
    await disconnectClient(mainPage)
    await expect(scanRows(mainPage)).toHaveCount(8)
  })

  test('To groups makes a read group of it, after the one there is', async ({ mainPage }) => {
    await listRow(mainPage).getByTestId('scan-group-convert-btn').click()

    await expect(listRow(mainPage)).toHaveCount(0)
    await expect(header(mainPage)).toHaveCount(0)
    await expect(scanRows(mainPage)).toHaveCount(0)
    await expect(groupRows(mainPage)).toHaveCount(2)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Meter')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('Holding Registers 0–7')
    await expect(rowLocator(mainPage, 7, 1)).toHaveCount(1)
  })

  test('Clear takes the one of its type away', async ({ mainPage }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await scanRange(mainPage, { address: 0, length: 4, chunkSize: 4 })
    await expect(header(mainPage)).toContainText('0 to 3 · 4 found')

    await header(mainPage).getByTestId('scan-group-clear-btn').click()

    await expect(listRow(mainPage)).toHaveCount(0)
    await expect(header(mainPage)).toHaveCount(0)
    await expect(groupRows(mainPage)).toHaveCount(2)
    await selectRegisterType(mainPage, 'Coils')
    await expect(listRow(mainPage)).toContainText('0 to 15 · ')
  })
})
