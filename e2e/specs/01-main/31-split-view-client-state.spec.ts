import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  navigateToClient,
  navigateToHome,
  connectClient,
  disconnectClient,
  enableAdvancedMode,
  cleanServerState,
  clearData,
  loadServerConfig,
  loadClientConfig,
  selectRegisterType,
  splitOutServerWindow,
  expectCell,
  groupFromMapping,
  groupRows,
  readGroups
} from '../../fixtures/helpers'
import { resolve } from 'path'
import { type Page } from '@playwright/test'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const SERVER_CONFIG = resolve(CONFIG_DIR, 'server-large-config.json')
const CLIENT_CONFIG = resolve(CONFIG_DIR, 'client-large-config.json')

let serverPage: Page

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

// Both windows load the one renderer bundle, so both evaluate
// `client.zustand`'s module scope, whose `init` hands main the client's
// configuration and read groups. Only two windows can show that the second one
// leaves what main reads for the first alone.
test.describe.serial('The read groups survive the split out server window', () => {
  test('clean server state', async ({ mainPage }) => {
    await cleanServerState(mainPage)
  })

  test('load 120 holding registers into the server and the matching mapping', async ({
    mainPage
  }) => {
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await navigateToClient(mainPage)
    await enableAdvancedMode(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await loadClientConfig(mainPage, CLIENT_CONFIG)
    await groupFromMapping(mainPage)
    await expect(groupRows(mainPage)).toHaveCount(2)
  })

  test('connected, Read fills every configured register', async ({ mainPage }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await readGroups(mainPage)

    await expectCell(mainPage, 0, 'word_uint16', '1')
    await expectCell(mainPage, 50, 'word_uint16', '51')
  })

  test('the split out window leaves the groups reading', async ({ electronApp, mainPage }) => {
    await navigateToHome(mainPage)
    serverPage = await splitOutServerWindow(electronApp, mainPage)
    await expect(serverPage.getByTestId('section-holding_registers')).toBeVisible()

    // The rows the previous test read already satisfy the assertion below, and
    // the read that would empty them lands after it. Clear them first, so the
    // grid has to be filled again rather than left alone.
    await clearData(mainPage)
    await expectCell(mainPage, 50, 'word_uint16', '')

    await mainPage.getByTestId('read-btn').click()

    await expectCell(mainPage, 50, 'word_uint16', '51')
  })

  test('cleanup', async ({ mainPage }) => {
    await disconnectClient(mainPage)
  })
})
