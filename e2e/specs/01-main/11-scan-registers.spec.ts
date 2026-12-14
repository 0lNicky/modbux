import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  loadServerConfig,
  navigateToClient,
  connectClient,
  disconnectClient,
  enableAdvancedMode,
  selectRegisterType,
  cleanServerState,
  clearData,
  fillScanDialog,
  openScanDialog,
  rowLocator,
  runScan,
  SCAN_ROWS,
  scanRange,
  scanRows
} from '../../fixtures/helpers'
import { resolve } from 'path'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const SERVER_CONFIG = resolve(CONFIG_DIR, 'server-integration.json')

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Scan Registers', () => {
  // ─── Setup ──────────────────────────────────────────────────────────

  test('clean server state', async ({ mainPage }) => {
    await cleanServerState(mainPage)
  })

  test('load server config', async ({ mainPage }) => {
    await loadServerConfig(mainPage, SERVER_CONFIG)
  })

  test('navigate to client and connect', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await enableAdvancedMode(mainPage)
    await connectClient(mainPage, '127.0.0.1', '502', '0')
  })

  // ─── Dialog open/close ──────────────────────────────────────────────

  test('scan registers button is visible in menu', async ({ mainPage }) => {
    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toBeVisible()
    await expect(mainPage.getByTestId('scan-registers-btn')).toBeEnabled()
  })

  test('button text says "Scan Registers" for holding registers', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan Registers')
    await mainPage.keyboard.press('Escape')
  })

  test('button text says "Scan TRUE Bits" for coils', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')
    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan TRUE Bits')
    await mainPage.keyboard.press('Escape')
    // Switch back to holding registers for remaining tests
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('button text says "Scan TRUE Bits" for discrete inputs', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Discrete Inputs')
    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan TRUE Bits')
    await mainPage.keyboard.press('Escape')
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('button text says "Scan Registers" for input registers', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Input Registers')
    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan Registers')
    await mainPage.keyboard.press('Escape')
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('open scan registers dialog', async ({ mainPage }) => {
    await mainPage.getByTestId('menu-btn').click()
    await mainPage.getByTestId('scan-registers-btn').click()
    // The dialog opens with form inputs visible
    await expect(mainPage.getByTestId('scan-unitid-input')).toBeVisible()
    await expect(mainPage.getByTestId('scan-address-input')).toBeVisible()
    await expect(mainPage.getByTestId('scan-length-input')).toBeVisible()
    await expect(mainPage.getByTestId('scan-chunk-size-input')).toBeVisible()
    await expect(mainPage.getByTestId('scan-timeout-input')).toBeVisible()
    await expect(mainPage.getByTestId('scan-start-stop-btn')).toBeVisible()
  })

  // ─── Default values ─────────────────────────────────────────────────

  test('default unit ID matches connection config', async ({ mainPage }) => {
    const input = mainPage.getByTestId('scan-unitid-input').locator('input')
    await expect(input).toHaveValue('0')
  })

  test('default address is 0', async ({ mainPage }) => {
    const input = mainPage.getByTestId('scan-address-input').locator('input')
    await expect(input).toHaveValue('0')
  })

  test('default length is 10000', async ({ mainPage }) => {
    const input = mainPage.getByTestId('scan-length-input').locator('input')
    await expect(input).toHaveValue('10000')
  })

  test('default chunk size is 100', async ({ mainPage }) => {
    const input = mainPage.getByTestId('scan-chunk-size-input').locator('input')
    await expect(input).toHaveValue('100')
  })

  test('default timeout is 500', async ({ mainPage }) => {
    const input = mainPage.getByTestId('scan-timeout-input').locator('input')
    await expect(input).toHaveValue('500')
  })

  test('start button text is "Start Scanning"', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('scan-start-stop-btn')).toContainText('Start Scanning')
  })

  // ─── Unit ID syncs with main view ──────────────────────────────────

  test('changing unit ID in scan dialog updates main connection config', async ({ mainPage }) => {
    const scanUnitId = mainPage.getByTestId('scan-unitid-input').locator('input')
    await scanUnitId.fill('5')
    await expect(scanUnitId).toHaveValue('5')

    // Close dialog and verify the main toolbar unit ID changed
    await mainPage.keyboard.press('Escape')
    const mainUnitId = mainPage.getByTestId('client-unitid-input').locator('input')
    await expect(mainUnitId).toHaveValue('5')

    // Reset back to 0 via main toolbar
    await mainUnitId.fill('0')
  })

  // ─── Address base toggle ───────────────────────────────────────────

  test('address base toggle switches between 0 and 1', async ({ mainPage }) => {
    await mainPage.getByTestId('menu-btn').click()
    await mainPage.getByTestId('scan-registers-btn').click()

    const addressInput = mainPage.getByTestId('scan-address-input').locator('input')

    // Default base is 0, address displays as 0
    await expect(addressInput).toHaveValue('0')

    // Switch to base 1 — displayed address shifts by +1
    await mainPage.getByTestId('scan-base-1-btn').click()
    await expect(addressInput).toHaveValue('1')

    // Switch back to base 0
    await mainPage.getByTestId('scan-base-0-btn').click()
    await expect(addressInput).toHaveValue('0')
  })

  // ─── Close and reopen ──────────────────────────────────────────────

  test('dialog can be closed with Escape', async ({ mainPage }) => {
    await mainPage.keyboard.press('Escape')
    await expect(mainPage.getByTestId('scan-address-input')).not.toBeVisible()
  })

  // ─── Scan execution: narrow range ──────────────────────────────────

  test('open dialog and configure narrow scan range', async ({ mainPage }) => {
    await openScanDialog(mainPage)
    await fillScanDialog(mainPage, { address: 0, length: 26, chunkSize: 1 })
  })

  test('start scan and wait for completion', async ({ mainPage }) => {
    await runScan(mainPage)
  })

  test('scan found registers in the expected range', async ({ mainPage }) => {
    // Server has holding registers at addresses 0,1,2,4,6,8,12,16,20,25 in range 0-25
    // Scan with chunkSize=1 probes each address individually
    await expect(scanRows(mainPage).first()).toBeVisible()
    expect(await scanRows(mainPage).count()).toBeGreaterThanOrEqual(9)
  })

  test('scan results include known addresses', async ({ mainPage }) => {
    // Verify specific known holding register addresses from server config
    for (const address of [0, 1, 6]) {
      await expect(rowLocator(mainPage, address, SCAN_ROWS)).toBeVisible()
    }
  })

  // ─── Scan with larger chunk size ────────────────────────────────────

  test('clear data takes the scan results away', async ({ mainPage }) => {
    await clearData(mainPage)
    await expect(mainPage.getByTestId('scan-group-row')).toHaveCount(0)
    await expect(mainPage.getByTestId('scan-group-header')).toHaveCount(0)
    await expect(scanRows(mainPage)).toHaveCount(0)
  })

  test('scan with chunkSize=10 completes and shows results', async ({ mainPage }) => {
    await scanRange(mainPage, { address: 0, length: 31, chunkSize: 10 })

    await expect(scanRows(mainPage).first()).toBeVisible()
    expect(await scanRows(mainPage).count()).toBeGreaterThanOrEqual(4)
  })

  // ─── Scan coils (TRUE Bits) ────────────────────────────────────────

  test('scan coils finds TRUE bits', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')
    await scanRange(mainPage, { address: 0, length: 16, chunkSize: 1 })

    // Server config has coil 5 = true, so scan should find at least that
    await expect(rowLocator(mainPage, 5, SCAN_ROWS)).toBeVisible()
  })

  // ─── Scan input registers ──────────────────────────────────────────

  test('scan input registers finds configured values', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Input Registers')
    await scanRange(mainPage, { address: 0, length: 6, chunkSize: 1 })

    // Server has input registers at 0, 1, 3
    for (const address of [0, 1, 3]) {
      await expect(rowLocator(mainPage, address, SCAN_ROWS)).toBeVisible()
    }
  })

  // ─── Fields disabled during scanning + stop mid-scan ─────────────

  test('fields are disabled while scanning and stop works', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await openScanDialog(mainPage)
    // A very large range, so scanning takes time
    await fillScanDialog(mainPage, { address: 0, length: 65535, chunkSize: 1 })

    await mainPage.getByTestId('scan-start-stop-btn').click()
    await expect(mainPage.getByTestId('scan-start-stop-btn')).toContainText('Stop Scanning')

    // While scanning, all config fields should be disabled
    await expect(mainPage.getByTestId('scan-unitid-input').locator('input')).toBeDisabled()
    await expect(mainPage.getByTestId('scan-address-input').locator('input')).toBeDisabled()
    await expect(mainPage.getByTestId('scan-length-input').locator('input')).toBeDisabled()
    await expect(mainPage.getByTestId('scan-chunk-size-input').locator('input')).toBeDisabled()
    await expect(mainPage.getByTestId('scan-timeout-input').locator('input')).toBeDisabled()
    for (const place of ['scan-group-row', 'scan-group-header']) {
      const group = mainPage.getByTestId(place)
      await expect(group.getByTestId('scan-group-convert-btn')).toBeDisabled()
      await expect(group.getByTestId('scan-group-clear-btn')).toBeDisabled()
    }

    // Stop scan
    await mainPage.getByTestId('scan-start-stop-btn').click()
    await expect(mainPage.getByTestId('scan-start-stop-btn')).toContainText('Start Scanning', {
      timeout: 10000
    })
    await mainPage.getByTestId('scan-registers-close-btn').click()
    await expect(mainPage.getByTestId('scan-start-stop-btn')).toHaveCount(0)

    // The scan reached something, and stopping stopped it.
    //
    // Nothing here asserts how far it got. The scan walks one address at a
    // time and waits 10 ms per chunk, so the 26 up to the last address this
    // server answers for take about a quarter of a second, which is about what
    // the five assertions above cost: an assertion that one of them had not
    // been reached is a guess about the machine, and the fastest runner gets
    // there first.
    //
    // What stopping means is that no more rows arrive, so that is what this
    // waits to see.
    const rows = scanRows(mainPage)
    await expect(rowLocator(mainPage, 0, SCAN_ROWS)).toBeVisible()

    const whenStopped = await rows.count()
    await mainPage.waitForTimeout(1000)
    expect(await rows.count()).toBe(whenStopped)
  })

  // ─── Cleanup ───────────────────────────────────────────────────────

  test('switch back to holding registers', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('disconnect', async ({ mainPage }) => {
    await disconnectClient(mainPage)
  })

  // ─── Scan button disabled when disconnected ────────────────────────

  test('scan button is disabled when disconnected', async ({ mainPage }) => {
    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toBeDisabled()
    await mainPage.keyboard.press('Escape')
  })
})
