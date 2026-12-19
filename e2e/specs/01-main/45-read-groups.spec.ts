import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  addReadGroup,
  cleanServerState,
  closeViewMenu,
  connectClient,
  disconnectClient,
  groupRows,
  loadServerConfig,
  navigateToClient,
  openViewMenu,
  rowLocator,
  selectRegisterType
} from '../../fixtures/helpers'
import { evaluateMain, launchElectron, mainWindow, ownProfileDir } from '../../fixtures/launch'
import { resolve } from 'path'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Read groups: the list, the tabs and the connection indicator', () => {
  test('load a server to read from', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('a type with no group offers both ways to make one', async ({ mainPage }) => {
    await expect(groupRows(mainPage)).toHaveCount(0)
    await expect(mainPage.getByTestId('group-add-btn')).toBeVisible()
    await expect(mainPage.getByTestId('group-auto-btn')).toBeVisible()
    await expect(mainPage.getByTestId('type-tab-holding_registers-unread')).toHaveCount(0)
  })

  test('add three groups', async ({ mainPage }) => {
    await addReadGroup(mainPage, { address: 0, length: 10 })
    await addReadGroup(mainPage, { address: 10, length: 5, name: 'Meter', byteOrder: 'CDAB' })
    await addReadGroup(mainPage, { address: 20, length: 5, name: 'Spare' })

    await expect(groupRows(mainPage)).toHaveCount(3)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Holding Registers 0–9')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('Meter')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('CDAB')
    await expect(mainPage.getByTestId('group-row-2')).toContainText('20 to 24')
    await expect(mainPage.getByTestId('group-row-0')).toHaveAttribute('data-outcome', 'unread')
    await expect(mainPage.getByTestId('type-tab-holding_registers-unread')).toHaveText('3')
  })

  test('a range one read cannot ask for is not added', async ({ mainPage }) => {
    await mainPage.getByTestId('group-add-btn').click()
    await mainPage.getByTestId('group-length-input').locator('input').fill('126')

    await expect(mainPage.getByTestId('group-error')).toContainText('at most 125')
    await expect(mainPage.getByTestId('group-submit-btn')).toBeDisabled()

    await mainPage.getByTestId('group-cancel-btn').click()
    await expect(mainPage.getByTestId('group-submit-btn')).toHaveCount(0)
    await expect(groupRows(mainPage)).toHaveCount(3)
  })

  test('change the length of the second', async ({ mainPage }) => {
    await mainPage.getByTestId('group-edit-1').click()
    await expect(mainPage.getByTestId('group-address-input').locator('input')).toHaveValue('10')
    await mainPage.getByTestId('group-length-input').locator('input').fill('8')
    await mainPage.getByTestId('group-submit-btn').click()

    await expect(mainPage.getByTestId('group-row-1')).toContainText('10 to 17 · 8 registers')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('Meter')
  })

  test('delete the third', async ({ mainPage }) => {
    await mainPage.getByTestId('group-delete-2').click()

    await expect(groupRows(mainPage)).toHaveCount(2)
    await expect(mainPage.getByTestId('group-list')).not.toContainText('Spare')
  })

  test('hide the first, and a press on it shows it again', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('group-show-all-btn')).toHaveCount(0)

    await mainPage.getByTestId('group-hide-0').click()
    await expect(mainPage.getByTestId('group-show-all-btn')).toBeVisible()

    await mainPage.getByTestId('group-row-0').click()
    await expect(mainPage.getByTestId('group-show-all-btn')).toHaveCount(0)
  })

  test('the address base of the View menu is the one the list counts in', async ({ mainPage }) => {
    await openViewMenu(mainPage)
    await mainPage.getByTestId('view-address-base-1-btn').click()
    await expect(mainPage.getByTestId('group-row-1')).toContainText('11 to 18')

    await mainPage.getByTestId('view-address-base-0-btn').click()
    await expect(mainPage.getByTestId('group-row-1')).toContainText('10 to 17')
    await closeViewMenu(mainPage)
  })

  test('another tab has its own list, which is empty', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')

    await expect(groupRows(mainPage)).toHaveCount(0)
    await expect(mainPage.getByTestId('group-add-btn')).toBeVisible()
    await expect(mainPage.getByTestId('group-auto-btn')).toBeVisible()

    await selectRegisterType(mainPage, 'Holding Registers')
    await expect(groupRows(mainPage)).toHaveCount(2)
  })

  test('the list folds away and comes back', async ({ mainPage }) => {
    await mainPage.getByTestId('group-list-toggle').click()
    await expect(mainPage.getByTestId('group-list')).toHaveCount(0)

    await mainPage.getByTestId('group-list-toggle').click()
    await expect(mainPage.getByTestId('group-list')).toBeVisible()
  })

  test('connect and read: every group answers', async ({ mainPage }) => {
    const indicator = mainPage.getByTestId('connection-indicator')
    await expect(indicator).toHaveAttribute('data-state', 'disconnected')

    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await mainPage.getByTestId('read-btn').click()

    await expect(mainPage.getByTestId('group-row-0')).toHaveAttribute('data-outcome', 'ok')
    await expect(mainPage.getByTestId('group-row-1')).toHaveAttribute('data-outcome', 'ok')
    await expect(mainPage.getByTestId('type-tab-holding_registers-ok')).toHaveText('2')
    await expect(indicator).toHaveAttribute('data-state', 'connected')
    await expect(indicator).toContainText('last reply')
  })

  test('a hidden group is read, and counted, all the same', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('group-header-1')).toHaveCount(1)
    await mainPage.getByTestId('group-hide-1').click()
    await expect(mainPage.getByTestId('group-header-1')).toHaveCount(0)
    await expect(rowLocator(mainPage, 10, 1)).toHaveCount(0)

    await mainPage.getByTestId('read-btn').click()

    await expect(mainPage.getByTestId('type-tab-holding_registers-ok')).toHaveText('2')
    await expect(mainPage.getByTestId('group-row-1')).toHaveAttribute('data-outcome', 'ok')
    await mainPage.getByTestId('group-show-all-btn').click()
  })

  test('a serial line has no indicator', async ({ mainPage }) => {
    await disconnectClient(mainPage)
    await expect(mainPage.getByTestId('connection-indicator')).toHaveAttribute(
      'data-state',
      'disconnected'
    )

    await mainPage.getByTestId('protocol-rtu-btn').click()
    await expect(mainPage.getByTestId('connection-indicator')).toHaveCount(0)
    await mainPage.getByTestId('protocol-tcp-btn').click()
  })
})

// The app the specs share stays up, so this one starts its own, on a profile
// of its own.
test('the groups and the folded list are there after a restart', async () => {
  const profile = ownProfileDir()
  const first = await launchElectron(profile)
  try {
    const page = await mainWindow(first)
    await expect(page.getByTestId('home-client-btn')).toBeVisible()
    await navigateToClient(page)
    await selectRegisterType(page, 'Input Registers')
    await addReadGroup(page, { address: 100, length: 20, name: 'Meter', byteOrder: 'DCBA' })
    await page.getByTestId('group-list-toggle').click()
    await expect(page.getByTestId('group-list')).toHaveCount(0)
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
    await expect(page.getByTestId('group-list')).toHaveCount(0)
    await page.getByTestId('group-list-toggle').click()

    await expect(groupRows(page)).toHaveCount(1)
    await expect(page.getByTestId('group-row-0')).toContainText('Meter')
    await expect(page.getByTestId('group-row-0')).toContainText('DCBA')
    await expect(page.getByTestId('group-row-0')).toContainText('100 to 119 · 20 registers')
    await expect(page.getByTestId('group-row-0')).toHaveAttribute('data-outcome', 'unread')
  } finally {
    await second.close()
  }
})
