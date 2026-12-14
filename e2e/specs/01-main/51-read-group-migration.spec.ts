/**
 * A client file saved before read groups, with `registerConfig` holding the
 * toolbar's range: it opens as one group over that range, and Read sends the
 * one request it sent before.
 *
 * `server-large-config.json` holds the address plus one at holding registers 0
 * to 119 of unit 0.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  cleanServerState,
  connectClient,
  disconnectClient,
  expectCell,
  expectNewestTransactionCell,
  groupRows,
  loadClientConfig,
  loadServerConfig,
  navigateToClient,
  selectRegisterType
} from '../../fixtures/helpers'
import { evaluateMain } from '../../fixtures/launch'
import { readFile, unlink } from 'fs/promises'
import { tmpdir } from 'os'
import { resolve } from 'path'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const SERVER_CONFIG = resolve(CONFIG_DIR, 'server-large-config.json')
const CLIENT_V3 = resolve(CONFIG_DIR, 'client-v3-toolbar-range.json')

const savedFile = resolve(tmpdir(), `modkit-client-read-groups-${Date.now()}.json`)

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.afterAll(async ({ mainPage }) => {
  await disconnectClient(mainPage).catch(() => undefined)
  await unlink(savedFile).catch(() => undefined)
})

test.describe.serial('A v3 client file opens as read groups', () => {
  test('load a server to read from', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
  })

  test('the range of the toolbar is the one group, in the byte order of the file', async ({
    mainPage
  }) => {
    await navigateToClient(mainPage)
    // Another type first, so the file is what brings Holding Registers back.
    await selectRegisterType(mainPage, 'Coils')
    await loadClientConfig(mainPage, CLIENT_V3)

    await expect(mainPage.getByTestId('type-tab-holding_registers')).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(groupRows(mainPage)).toHaveCount(1)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Holding Registers 100–119')
    await expect(mainPage.getByTestId('group-row-0')).toContainText('100 to 119 · 20 registers')
    await expect(mainPage.getByTestId('group-row-0')).toContainText('CDAB')
  })

  test('the other three types have no group', async ({ mainPage }) => {
    for (const type of ['Coils', 'Discrete Inputs', 'Input Registers']) {
      await selectRegisterType(mainPage, type)
      await expect(mainPage.getByTestId('group-list')).toContainText(
        `No ${type.toLowerCase()} groups yet`
      )
      await expect(groupRows(mainPage)).toHaveCount(0)
    }
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  // 102 * 65536 + 101, because the file reads the low word first. ABCD gives
  // 6619238.
  test('Read sends one FC3 for the range, and the value is the one it was', async ({
    mainPage
  }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await mainPage.getByTestId('show-log-btn').click()
    const requests = mainPage.getByTestId('transaction-log-panel').locator('.MuiDataGrid-row')
    await expect(requests).toHaveCount(0)

    await mainPage.getByTestId('read-btn').click()
    await expect(mainPage.getByTestId('group-header-0')).toHaveAttribute('data-outcome', 'ok')
    await expect(requests).toHaveCount(1)

    // A second request of the same press would come after the first.
    await mainPage.waitForTimeout(1000)
    await expect(requests).toHaveCount(1)
    await expectNewestTransactionCell(mainPage, 'code', '3')
    await expectNewestTransactionCell(mainPage, 'address', '100')
    // Unit 0, function 3, address 0x0064, 0x0014 registers.
    await expectNewestTransactionCell(mainPage, 'request', /00\s*03\s*00\s*64\s*00\s*14/i)

    await mainPage.getByTestId('show-log-btn').click()
    await expectCell(mainPage, 100, 'value', '6684773')
  })

  test('Save writes a v4 file with the group and without the range', async ({
    electronApp,
    mainPage
  }) => {
    await evaluateMain(() =>
      electronApp.evaluate(({ session }, path) => {
        session.defaultSession.on('will-download', (_event, item) => {
          item.setSavePath(path)
        })
      }, savedFile)
    )
    await mainPage.getByTestId('save-config-btn').click()

    await expect(async () => {
      const config = JSON.parse(await readFile(savedFile, 'utf-8'))
      expect(config.version).toBe(4)
      expect(config.readGroups).toMatchObject({
        coils: [],
        discrete_inputs: [],
        input_registers: [],
        holding_registers: [
          { name: 'Holding Registers 100–119', address: 100, length: 20, byteOrder: 'CDAB' }
        ]
      })
      expect(config.registerConfig).not.toHaveProperty('address')
      expect(config.registerConfig).not.toHaveProperty('length')
    }).toPass({ timeout: 5000 })
  })
})
