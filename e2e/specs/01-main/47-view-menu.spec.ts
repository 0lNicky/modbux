/**
 * The View menu: each setting seen where it shows, in the grid and in the list,
 * and the column choices after a restart.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  addReadGroup,
  cellLocator,
  closeViewMenu,
  expectCell,
  expectColumn,
  navigateToClient,
  openColumnMenu,
  openViewMenu,
  rowLocator,
  selectRegisterType,
  setViewOption
} from '../../fixtures/helpers'
import { evaluateMain, launchElectron, mainWindow, ownProfileDir } from '../../fixtures/launch'

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('The View menu', () => {
  test('add a group of holding registers', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await addReadGroup(mainPage, { address: 10, length: 6, name: 'Meter' })
    await expect(rowLocator(mainPage, 10)).toBeVisible()
  })

  test('the address base reaches the column, its title, the header and the list', async ({
    mainPage
  }) => {
    const title = mainPage.locator('.register-grid .MuiDataGrid-columnHeader[data-field="id"]')
    await expect(title).toContainText('Address (0-based)')
    await expectCell(mainPage, 10, 'id', '10')

    await openViewMenu(mainPage)
    await mainPage.getByTestId('view-address-base-1-btn').click()
    await closeViewMenu(mainPage)

    await expect(title).toContainText('Address (1-based)')
    await expectCell(mainPage, 10, 'id', '11')
    await expect(mainPage.getByTestId('group-header-0')).toContainText('11 to 16')
    await expect(mainPage.getByTestId('group-row-0')).toContainText('11 to 16')

    await openViewMenu(mainPage)
    await mainPage.getByTestId('view-address-base-0-btn').click()
    await closeViewMenu(mainPage)
    await expect(title).toContainText('Address (0-based)')
  })

  test('a new group takes the default byte order', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await mainPage.getByTestId('view-default-byte-order-select').click()
    await mainPage.getByRole('option', { name: 'CDAB' }).click()
    await closeViewMenu(mainPage)

    await addReadGroup(mainPage, { address: 200, length: 2, name: 'Swapped' })

    await expect(mainPage.getByTestId('group-row-0')).toContainText('ABCD')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('CDAB')
  })

  test('mapped points only leaves the rows with a data type, and every header', async ({
    mainPage
  }) => {
    await cellLocator(mainPage, 12, 'dataType').dblclick()
    await mainPage.getByRole('option', { name: 'FLOAT', exact: true }).click()
    await mainPage.keyboard.press('Enter')
    await expect(cellLocator(mainPage, 12, 'dataType')).toHaveText('FLOAT')

    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-mapped-only', true)
    await closeViewMenu(mainPage)

    await expect(mainPage.locator('.register-grid .MuiDataGrid-row')).toHaveCount(1)
    await expect(rowLocator(mainPage, 12)).toBeVisible()
    await expect(mainPage.getByTestId('group-header-0')).toBeVisible()
    await expect(mainPage.getByTestId('group-header-1')).toBeVisible()

    await openViewMenu(mainPage)
    await setViewOption(mainPage, 'view-mapped-only', false)
    await closeViewMenu(mainPage)
    await expect(rowLocator(mainPage, 11)).toBeVisible()
  })

  test('a filter keeps the headers of the groups', async ({ mainPage }) => {
    await openColumnMenu(mainPage, 'dataType')
    const menu = mainPage.locator('.MuiDataGrid-menuList')
    // Columns come and go in the View menu alone.
    await expect(menu.getByRole('menuitem', { name: /hide|manage/i })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Filter' }).click()
    await mainPage.locator('.MuiDataGrid-filterFormValueInput [role="combobox"]').click()
    await mainPage.getByRole('option', { name: 'FLOAT', exact: true }).click()
    await mainPage.keyboard.press('Escape')

    await expect(mainPage.locator('.register-grid .MuiDataGrid-row')).toHaveCount(1)
    await expect(mainPage.getByTestId('group-header-0')).toBeVisible()
    await expect(mainPage.getByTestId('group-header-1')).toBeVisible()

    await mainPage.getByTestId('clear-filters-btn').click()
    await expect(rowLocator(mainPage, 11)).toBeVisible()
  })

  test('the arrow keys step over the header between two groups', async ({ mainPage }) => {
    await cellLocator(mainPage, 15, 'hex').click()
    await mainPage.keyboard.press('ArrowDown')
    await expect(cellLocator(mainPage, 200, 'hex', 1)).toBeFocused()

    await mainPage.keyboard.press('ArrowUp')
    await expect(cellLocator(mainPage, 15, 'hex')).toBeFocused()

    // Above the first header are the column titles, and the way back down.
    await cellLocator(mainPage, 10, 'hex').click()
    await mainPage.keyboard.press('ArrowUp')
    await expect(
      mainPage.locator('.register-grid .MuiDataGrid-columnHeader[data-field="hex"]')
    ).toBeFocused()
    await mainPage.keyboard.press('ArrowDown')
    await expect(cellLocator(mainPage, 10, 'hex')).toBeFocused()
  })

  test('coils have no byte order, decoded columns or raw values', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')
    await openViewMenu(mainPage)

    await expect(mainPage.getByTestId('view-column-comment')).toBeVisible()
    await expect(mainPage.getByTestId('view-column-control')).toBeVisible()
    for (const testId of [
      'view-default-byte-order-select',
      'view-advanced-mode',
      'view-64bit',
      'view-raw-values',
      'view-column-hex'
    ]) {
      await expect(mainPage.getByTestId(testId)).toHaveCount(0)
    }
    await closeViewMenu(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  // A page of the grid is 100 rows, so the last group is on another one.
  test('a press in the list brings a group to the top, from another page as well', async ({
    mainPage
  }) => {
    await addReadGroup(mainPage, { address: 300, length: 120, name: 'Long' })
    await addReadGroup(mainPage, { address: 500, length: 60, name: 'Last' })
    await expect(mainPage.getByTestId('group-header-3')).toHaveCount(0)

    const atTop = async (index: number): Promise<void> => {
      await mainPage.getByTestId(`group-row-${index}`).click()
      const header = mainPage.getByTestId(`group-header-${index}`)
      await expect(header).toBeVisible()
      await expect(async () => {
        const columns = await mainPage
          .locator('.register-grid .MuiDataGrid-columnHeaders')
          .boundingBox()
        const box = await header.boundingBox()
        expect((box?.y ?? 0) - ((columns?.y ?? 0) + (columns?.height ?? 0))).toBeCloseTo(0, -1)
      }).toPass({ timeout: 5000 })
    }
    await atTop(3)
    await atTop(0)
    await atTop(2)
  })
})

// The app the specs share stays up, so this one starts its own, on a profile
// of its own.
test('a column that was taken away is gone after a restart, for its type alone', async () => {
  const profile = ownProfileDir()
  const first = await launchElectron(profile)
  try {
    const page = await mainWindow(first)
    await expect(page.getByTestId('home-client-btn')).toBeVisible()
    await navigateToClient(page)
    await selectRegisterType(page, 'Coils')
    await addReadGroup(page, { address: 0, length: 2 })
    await selectRegisterType(page, 'Holding Registers')
    await addReadGroup(page, { address: 0, length: 2 })
    await expectColumn(page, 'hex', true)

    await openViewMenu(page)
    await setViewOption(page, 'view-column-hex', false)
    await setViewOption(page, 'view-column-comment', false)
    await closeViewMenu(page)
    await expectColumn(page, 'hex', false)
    await expectColumn(page, 'comment', false)
    // Chromium writes localStorage to disk on its own clock.
    await evaluateMain(() =>
      first.evaluate(({ session }) => session.defaultSession.flushStorageData())
    )
    await page.waitForTimeout(500)
  } finally {
    await first.close()
  }

  const second = await launchElectron(profile)
  try {
    const page = await mainWindow(second)
    await expect(page.getByTestId('home-client-btn')).toBeVisible()
    await navigateToClient(page)
    await selectRegisterType(page, 'Holding Registers')
    await expect(rowLocator(page, 0)).toBeVisible()
    await expectColumn(page, 'hex', false)
    await expectColumn(page, 'bin', true)

    await selectRegisterType(page, 'Coils')
    await expect(rowLocator(page, 0)).toBeVisible()
    await expectColumn(page, 'comment', true)
    await expectColumn(page, 'control', true)
  } finally {
    await second.close()
  }
})
