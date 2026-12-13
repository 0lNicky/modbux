/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Page } from '@playwright/test'
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  navigateToClient,
  connectClient,
  disconnectClient,
  readRegisters,
  selectRegisterType,
  enableAdvancedMode,
  cleanServerState,
  loadServerConfig,
  cell,
  cellLocator,
  closeViewMenu,
  expectCell,
  expectColumn,
  expectNothingToGroup,
  groupFromMapping,
  groupRows,
  openColumnMenu,
  openViewMenu,
  clearClientConfig,
  loadClientConfig,
  setMappedPointsOnly,
  setOnlyReadGroup,
  setViewOption
} from '../../fixtures/helpers'
import { resolve } from 'path'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const SERVER_CONFIG = resolve(CONFIG_DIR, 'server-integration.json')
const CLIENT_CONFIG = resolve(CONFIG_DIR, 'client-basic.json')

/** The rows of addresses, the headers of the groups left out. */
const POINT_ROWS = '.register-grid .MuiDataGrid-row'

/** Give address 0 of the first group a data type through its cell, as a user does. */
const setDataType = async (p: Page, name: string): Promise<void> => {
  await cellLocator(p, 0, 'dataType').dblclick()
  await p.getByRole('option', { name, exact: true }).click()
  await p.keyboard.press('Enter')
}

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Client toolbar — display options and utilities', () => {
  // ─── Setup ──────────────────────────────────────────────────────────

  test('clean and load server config', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
  })

  test('navigate to client, load a mapping and connect', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await loadClientConfig(mainPage, CLIENT_CONFIG)
    await connectClient(mainPage, '127.0.0.1', '502', '0')
  })

  test('read registers', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await readRegisters(mainPage, '0', '40')
  })

  // ─── Advanced mode & 64-bit toggle ────────────────────────────────

  test('disable advanced mode — no value columns visible', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-advanced-mode', false)

    // 64-bit checkbox should be disabled when advanced mode is off
    await expect(mainPage.getByTestId('view-64bit').locator('input')).toBeDisabled()
    await closeViewMenu(mainPage)

    await expectColumn(mainPage, 'word_int16', false)
    await expectColumn(mainPage, 'word_uint16', false)
    await expectColumn(mainPage, 'word_float', false)
  })

  test('enabling advanced mode shows value columns', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-advanced-mode', true)
    await setViewOption(mainPage, 'view-64bit', false)
    await closeViewMenu(mainPage)

    await expectColumn(mainPage, 'word_int16', true)
    await expectColumn(mainPage, 'word_uint16', true)
    await expectColumn(mainPage, 'word_int32', true)
    await expectColumn(mainPage, 'word_uint32', true)
    await expectColumn(mainPage, 'word_float', true)

    // 64-bit columns should not be there (explicitly disabled above)
    await expectColumn(mainPage, 'word_int64', false)
  })

  test('enabling 64-bit shows int64, uint64, double columns', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-64bit', true)
    await closeViewMenu(mainPage)

    await expectColumn(mainPage, 'word_int64', true)
    await expectColumn(mainPage, 'word_uint64', true)
    await expectColumn(mainPage, 'word_double', true)
  })

  test('disabling advanced mode hides all value columns', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-advanced-mode', false)
    await closeViewMenu(mainPage)

    await expectColumn(mainPage, 'word_int16', false)
    await expectColumn(mainPage, 'word_float', false)
    await expectColumn(mainPage, 'word_int64', false)
  })

  test('re-enable advanced mode with 64-bit for remaining tests', async ({ mainPage }) => {
    await enableAdvancedMode(mainPage)
  })

  // ─── Address base ───────────────────────────────────────────────────

  const pickAddressBase = async (p: Page, base: 0 | 1): Promise<void> => {
    await openViewMenu(p)
    const button = p.getByTestId(`view-address-base-${base}-btn`)
    await button.click()
    await expect(button).toHaveClass(/Mui-selected/)
    await closeViewMenu(p)
  }

  /** The start address the dialog of the first group opens with. */
  const startAddressInDialog = async (p: Page): Promise<string> => {
    await p.getByTestId('group-edit-0').click()
    const address = await p.getByTestId('group-address-input').locator('input').inputValue()
    await p.getByTestId('group-cancel-btn').click()
    await expect(p.getByTestId('group-cancel-btn')).toHaveCount(0)
    return address
  }

  test('address base 0 is selected by default', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await expect(mainPage.getByTestId('view-address-base-0-btn')).toHaveClass(/Mui-selected/)
    await closeViewMenu(mainPage)

    // First row address should show "0"
    await expectCell(mainPage, 0, 'id', '0')
  })

  test('address base 1 shifts grid addresses and the dialog by 1', async ({ mainPage }) => {
    expect(await startAddressInDialog(mainPage)).toBe('0')

    await pickAddressBase(mainPage, 1)
    await expectCell(mainPage, 0, 'id', '1')
    expect(await startAddressInDialog(mainPage)).toBe('1')

    await pickAddressBase(mainPage, 0)
    await expectCell(mainPage, 0, 'id', '0')
    expect(await startAddressInDialog(mainPage)).toBe('0')
  })

  // ─── What keeps the values and what drops them ─────────────────────

  // The grid renders only the rows on screen, so a count of DOM rows varies
  // with scrolling and timing. The first and the last row read say whether
  // the data is still there.
  test('base change does not clear the values', async ({ mainPage }) => {
    const first = await cell(mainPage, 0, 'hex')
    const last = await cell(mainPage, 39, 'hex')
    expect(first).not.toBe('')
    expect(last).not.toBe('')

    await pickAddressBase(mainPage, 1)
    await expectCell(mainPage, 0, 'id', '1')
    await expectCell(mainPage, 0, 'hex', first)
    await expectCell(mainPage, 39, 'id', '40')
    await expectCell(mainPage, 39, 'hex', last)

    await pickAddressBase(mainPage, 0)
    await expectCell(mainPage, 0, 'id', '0')
    await expectCell(mainPage, 0, 'hex', first)
    await expectCell(mainPage, 39, 'id', '39')
    await expectCell(mainPage, 39, 'hex', last)
  })

  for (const { field, value } of [
    { field: 'address', value: '1' },
    { field: 'length', value: '20' }
  ]) {
    test(`a new ${field} drops the values of the group until the next read`, async ({
      mainPage
    }) => {
      // Address 1 is in the group before the change and after it.
      await expectCell(mainPage, 1, 'hex', '01F4')

      await mainPage.getByTestId('group-edit-0').click()
      await mainPage.getByTestId(`group-${field}-input`).locator('input').fill(value)
      await mainPage.getByTestId('group-submit-btn').click()

      await expect(mainPage.getByTestId('group-row-0')).toHaveAttribute('data-outcome', 'unread')
      await expectCell(mainPage, 1, 'hex', '')

      // Re-read to restore data for subsequent tests
      await readRegisters(mainPage, '0', '40')
      await expectCell(mainPage, 1, 'hex', '01F4')
    })
  }

  // ─── Raw values ─────────────────────────────────────────────────────

  // 500 in the register, scaled by 0.1 in client-basic.json.
  test('raw values drop the scaling, and the View button says so', async ({ mainPage }) => {
    const viewButton = mainPage.getByTestId('view-menu-btn')
    await expect(viewButton).not.toHaveClass(/MuiButton-colorWarning/)
    await expectCell(mainPage, 1, 'value', '50')

    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-raw-values', true)
    await closeViewMenu(mainPage)
    await expect(viewButton).toHaveClass(/MuiButton-contained/)
    await expect(viewButton).toHaveClass(/MuiButton-colorWarning/)
    await expectCell(mainPage, 1, 'value', '500')

    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-raw-values', false)
    await closeViewMenu(mainPage)
    await expect(viewButton).not.toHaveClass(/MuiButton-colorWarning/)
    await expectCell(mainPage, 1, 'value', '50')
  })

  // ─── Transaction log ────────────────────────────────────────────────

  test('show log button reveals log panel', async ({ mainPage }) => {
    const logBtn = mainPage.getByTestId('show-log-btn')
    const logPanel = mainPage.getByTestId('transaction-log-panel')

    // Click show log
    await logBtn.click()

    await expect(logBtn).toContainText('Hide Log')
    await expect(logPanel).toBeVisible()

    // Click again to hide
    await logBtn.click()
    await expect(logBtn).toContainText('Show Log')
    await expect(logPanel).not.toBeVisible()
  })

  // modbus-serial files `nextDataAddress` on two of its twelve transaction
  // records, so FC3, FC4 and FC6 carried an address and FC1, FC2, FC5, FC15 and
  // FC16 did not: the Addr cell was blank for every coil read, every discrete
  // input read and every write ModKit sends.
  test('the log shows the address of a coil read, which FC1 files none for', async ({
    mainPage
  }) => {
    await selectRegisterType(mainPage, 'Coils')
    await mainPage.getByTestId('show-log-btn').click()

    await readRegisters(mainPage, '4', '2')

    const logPanel = mainPage.getByTestId('transaction-log-panel')
    // The same press reads the holding registers after the coils, so the
    // newest request is not the one this is about.
    const coilRead = logPanel
      .locator('.MuiDataGrid-row')
      .filter({ has: mainPage.locator('[data-field="code"]').getByText('1', { exact: true }) })
    await expect(coilRead).toHaveCount(1)
    await expect(coilRead.locator('[data-field="address"]')).toHaveText('4')

    await mainPage.getByTestId('show-log-btn').click()
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  // ─── Group from mapping ───────────────────────────────────────────

  for (const regType of ['Holding Registers', 'Input Registers']) {
    test(`[${regType}] group from mapping: clear config → nothing to group`, async ({
      mainPage
    }) => {
      await selectRegisterType(mainPage, regType)

      // The first pass of this loop runs against the mapping the setup
      // loaded, and the second against what the first cleared. Keep it
      // leaves that mapping where it was, which the dialog coming up a second
      // time is what says.
      const asks = regType === 'Holding Registers'

      if (asks) {
        await mainPage.getByTestId('clear-config-btn').click()
        await mainPage.getByTestId('clear-config-cancel-btn').click()
        await expect(mainPage.getByTestId('clear-config-confirm-btn')).toHaveCount(0)
      }

      await clearClientConfig(mainPage, asks)

      await expectNothingToGroup(mainPage)
    })

    test(`[${regType}] group from mapping: set data type → one group`, async ({ mainPage }) => {
      await readRegisters(mainPage, '0', '10')
      await setDataType(mainPage, 'INT16')

      await groupFromMapping(mainPage)
      await expect(groupRows(mainPage)).toHaveCount(1)
      await expect(mainPage.getByTestId('group-row-0')).toContainText('0 · 1 register')
    })

    test(`[${regType}] group from mapping: remove data type → nothing to group`, async ({
      mainPage
    }) => {
      await setDataType(mainPage, 'NONE')

      await expectNothingToGroup(mainPage)
    })
  }

  // ─── Coils & Discrete Inputs — toolbar differences ─────────────────

  for (const regType of ['Coils', 'Discrete Inputs']) {
    test(`[${regType}] no byte order, decoded columns or raw values in the View menu`, async ({
      mainPage
    }) => {
      await selectRegisterType(mainPage, regType)
      await openViewMenu(mainPage)

      for (const testId of [
        'view-default-byte-order-select',
        'view-advanced-mode',
        'view-64bit',
        'view-raw-values'
      ]) {
        await expect(mainPage.getByTestId(testId)).toHaveCount(0)
      }
      await closeViewMenu(mainPage)
    })

    test(`[${regType}] no byte order in the group dialog`, async ({ mainPage }) => {
      await mainPage.getByTestId('group-add-btn').click()
      await expect(mainPage.getByTestId('group-length-input')).toBeVisible()
      await expect(mainPage.getByTestId('group-byte-order-select')).toHaveCount(0)
      await mainPage.getByTestId('group-cancel-btn').click()
      await expect(mainPage.getByTestId('group-cancel-btn')).toHaveCount(0)
    })

    test(`[${regType}] scan button says "Scan TRUE Bits"`, async ({ mainPage }) => {
      await mainPage.getByTestId('menu-btn').click()

      await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan TRUE Bits')

      await mainPage.keyboard.press('Escape')
    })

    test(`[${regType}] grid shows bit column, no dataType column`, async ({ mainPage }) => {
      await readRegisters(mainPage, '0', '8')

      await expectColumn(mainPage, 'bit', true)
      await expectColumn(mainPage, 'dataType', false)
      await expectColumn(mainPage, 'hex', false)
    })
  }

  test('[Coils] control column is visible', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')
    await readRegisters(mainPage, '0', '8')

    await expectColumn(mainPage, 'control', true)
  })

  test('[Discrete Inputs] no control or write column (read-only)', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Discrete Inputs')
    await readRegisters(mainPage, '0', '8')

    await expectColumn(mainPage, 'control', false)
    await expectColumn(mainPage, 'actions', false)
  })

  // Verify 16-bit register features are back after switching
  test('[Holding Registers] byte order and advanced mode return', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')

    await openViewMenu(mainPage)
    await expect(mainPage.getByTestId('view-default-byte-order-select')).toBeVisible()
    await expect(mainPage.getByTestId('view-advanced-mode')).toBeVisible()
    await closeViewMenu(mainPage)

    await mainPage.getByTestId('menu-btn').click()
    await expect(mainPage.getByTestId('scan-registers-btn')).toContainText('Scan Registers')
    await mainPage.keyboard.press('Escape')
  })

  // ─── Disconnect ─────────────────────────────────────────────────────

  test('disconnect leaves the rows and takes their values', async ({ mainPage }) => {
    await readRegisters(mainPage, '0', '10')
    await expectCell(mainPage, 1, 'hex', '01F4')

    await disconnectClient(mainPage)

    await expectCell(mainPage, 1, 'id', '1')
    await expectCell(mainPage, 1, 'hex', '')
  })

  // ─── Column filters ─────────────────────────────────────────────────

  test('clear filters button is hidden while nothing is filtered', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('clear-filters-btn')).not.toBeVisible()
  })

  test('filtering on hex reveals the clear filters button', async ({ mainPage }) => {
    const rowsBefore = await mainPage.locator(POINT_ROWS).count()
    expect(rowsBefore).toBeGreaterThan(1)

    await openColumnMenu(mainPage, 'hex')
    await mainPage
      .locator('.MuiDataGrid-menuList')
      .getByRole('menuitem', { name: 'Filter' })
      .click()

    const valueInput = mainPage.locator('.MuiDataGrid-filterFormValueInput input')
    await expect(valueInput).toBeVisible()

    // An empty filter form is not a filter yet.
    await expect(mainPage.getByTestId('clear-filters-btn')).not.toBeVisible()

    // Nothing was read since the disconnect, so this matches no row and only
    // the header of the group stays: the filter reached the rows, not only the
    // toolbar.
    await valueInput.fill('ffff')
    await expect(mainPage.getByTestId('clear-filters-btn')).toBeVisible()

    await mainPage.keyboard.press('Escape')
    await expect(mainPage.locator(POINT_ROWS)).toHaveCount(0)
    await expect(mainPage.getByTestId('group-header-0')).toBeVisible()
  })

  test('clearing filters restores every row', async ({ mainPage }) => {
    await mainPage.getByTestId('clear-filters-btn').click()

    await expect(mainPage.getByTestId('clear-filters-btn')).not.toBeVisible()
    expect(await mainPage.locator(POINT_ROWS).count()).toBeGreaterThan(1)
  })

  // Neither column has a menu, which is where a filter is made.
  test('address and binary columns offer no filter', async ({ mainPage }) => {
    for (const field of ['id', 'bin']) {
      const header = mainPage.locator(
        `.register-grid .MuiDataGrid-columnHeader[data-field="${field}"]`
      )
      await header.hover()
      await expect(header.locator('.MuiDataGrid-menuIconButton')).toHaveCount(0)
    }
  })

  test('mapped points only stays when a filter on top of it is cleared', async ({ mainPage }) => {
    await setOnlyReadGroup(mainPage, 0, 10)
    await setDataType(mainPage, 'INT16')
    await setMappedPointsOnly(mainPage, true)
    await expect(mainPage.locator(POINT_ROWS)).toHaveCount(1)
    // It is no filter of the user's to clear.
    await expect(mainPage.getByTestId('clear-filters-btn')).not.toBeVisible()

    await openColumnMenu(mainPage, 'hex')
    await mainPage
      .locator('.MuiDataGrid-menuList')
      .getByRole('menuitem', { name: 'Filter' })
      .click()
    await mainPage.locator('.MuiDataGrid-filterFormValueInput input').fill('ffff')
    await expect(mainPage.getByTestId('clear-filters-btn')).toBeVisible()
    await mainPage.keyboard.press('Escape')
    await expect(mainPage.locator(POINT_ROWS)).toHaveCount(0)

    await mainPage.getByTestId('clear-filters-btn').click()
    await expect(mainPage.locator(POINT_ROWS)).toHaveCount(1)
    await setMappedPointsOnly(mainPage, false)
    await expect(mainPage.locator(POINT_ROWS)).toHaveCount(10)
  })

  // ─── Time settings ──────────────────────────────────────────────────

  test('time settings opens popover', async ({ mainPage }) => {
    await mainPage.getByTestId('time-settings-btn').click()

    const popover = mainPage.getByTestId('time-settings-popover')
    await expect(popover).toBeVisible()

    // Close popover
    await mainPage.keyboard.press('Escape')
    await expect(popover).not.toBeVisible()
  })
})
