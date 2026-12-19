import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  navigateToClient,
  connectClient,
  disconnectClient,
  enableAdvancedMode,
  cleanServerState,
  loadServerConfig,
  loadClientConfig,
  selectRegisterType,
  expectCell,
  groupFromMapping,
  groupRows,
  readGroups,
  rowLocator
} from '../../fixtures/helpers'
import type { ElectronApplication } from '@playwright/test'
import { resolve } from 'path'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const SERVER_CONFIG = resolve(CONFIG_DIR, 'server-large-config.json')
const CLIENT_CONFIG = resolve(CONFIG_DIR, 'client-large-config.json')

// What a Windows runner leaves the window. A row and a column further out than
// this shows are both out of the DOM, so reading a cell scrolls both ways.
const SMALL_WINDOW = { width: 1008, height: 761 }
let previousSize = SMALL_WINDOW

const resizeMain = (
  app: ElectronApplication,
  size: typeof SMALL_WINDOW
): Promise<typeof SMALL_WINDOW> =>
  app.evaluate(({ BrowserWindow }, { width, height }) => {
    const main = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'ModKit')
    if (!main) throw new Error('no main window to resize')
    const [oldWidth = width, oldHeight = height] = main.getContentSize()
    main.setContentSize(width, height)
    return { width: oldWidth, height: oldHeight }
  }, size)

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
  previousSize = await resizeMain(electronApp, SMALL_WINDOW)
})

test.afterAll(async ({ electronApp }) => {
  await resizeMain(electronApp, previousSize)
})

test.describe.serial('Large Config (>100 registers), grouped from the mapping', () => {
  // ─── Setup ──────────────────────────────────────────────────────

  test('clean server state', async ({ mainPage }) => {
    await cleanServerState(mainPage)
  })

  test('load server config with 120 holding registers', async ({ mainPage }) => {
    await loadServerConfig(mainPage, SERVER_CONFIG)
  })

  test('navigate to client and load config', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await enableAdvancedMode(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await loadClientConfig(mainPage, CLIENT_CONFIG)
  })

  test('120 registers make a group of 100 and one of the rest', async ({ mainPage }) => {
    await groupFromMapping(mainPage)

    await expect(groupRows(mainPage)).toHaveCount(2)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('0 to 99 · 100 registers')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('100 to 119 · 20 registers')
  })

  // ─── Read all configured registers ──────────────────────────────

  test('Read brings all 120 registers', async ({ mainPage }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await readGroups(mainPage)

    // The header of each group is a row as well.
    await expect(
      mainPage.locator('.register-grid .MuiTablePagination-displayedRows')
    ).toContainText('122')
  })

  // ─── Page 1: the header of group 0 and addresses 0–98 ──────────

  test('verify page 1 data (addresses 0–98)', async ({ mainPage }) => {
    await expectCell(mainPage, 0, 'word_uint16', '1')
    await expectCell(mainPage, 50, 'word_uint16', '51')
    await expectCell(mainPage, 98, 'word_uint16', '99')
  })

  // ─── Page 2: address 99, and group 1 ───────────────────────────

  test('navigate to page 2', async ({ mainPage }) => {
    await mainPage.getByRole('button', { name: 'Go to next page' }).click()

    await expect(rowLocator(mainPage, 99)).toBeVisible()
    await expect(mainPage.getByTestId('group-header-1')).toBeVisible()
    await expect(rowLocator(mainPage, 100, 1)).toBeVisible()
  })

  test('verify page 2 data (addresses 99–119)', async ({ mainPage }) => {
    await expectCell(mainPage, 99, 'word_uint16', '100')
    await expectCell(mainPage, 100, 'word_uint16', '101', 1)
    await expectCell(mainPage, 119, 'word_uint16', '120', 1)
  })

  test('page 2 has the comments of the mapping', async ({ mainPage }) => {
    await expectCell(mainPage, 100, 'comment', 'reg-100', 1)
    await expectCell(mainPage, 119, 'comment', 'reg-119', 1)
  })

  // ─── Polling with page switching ──────────────────────────────

  test('start polling', async ({ mainPage }) => {
    await mainPage.getByTestId('poll-btn').click()
    await mainPage.waitForTimeout(2000)
  })

  test('page 2 data intact during polling', async ({ mainPage }) => {
    await expectCell(mainPage, 100, 'word_uint16', '101', 1)
    await expectCell(mainPage, 119, 'word_uint16', '120', 1)
  })

  test('switch to page 1 during polling', async ({ mainPage }) => {
    await mainPage.getByRole('button', { name: 'Go to previous page' }).click()
    await mainPage.waitForTimeout(1000)

    await expectCell(mainPage, 0, 'word_uint16', '1')
    await expectCell(mainPage, 98, 'word_uint16', '99')
  })

  test('switch back to page 2 during polling', async ({ mainPage }) => {
    await mainPage.getByRole('button', { name: 'Go to next page' }).click()
    await mainPage.waitForTimeout(1000)

    await expectCell(mainPage, 100, 'word_uint16', '101', 1)
    await expectCell(mainPage, 119, 'word_uint16', '120', 1)
  })

  test('stop polling', async ({ mainPage }) => {
    await mainPage.getByTestId('poll-btn').click()
  })

  // ─── Cleanup ────────────────────────────────────────────────────

  test('cleanup', async ({ mainPage }) => {
    await disconnectClient(mainPage)
  })
})
