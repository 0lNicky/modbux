/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Page } from '@playwright/test'
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  navigateToClient,
  selectRegisterType,
  expectCellContains,
  expectCell,
  clearClientConfig,
  closeViewMenu,
  expectNothingToGroup,
  groupFromMapping,
  groupRows,
  loadClientConfig,
  openViewMenu,
  rowLocator,
  setMappedPointsOnly
} from '../../fixtures/helpers'
import { resolve } from 'path'
import { tmpdir } from 'os'
import { evaluateMain } from '../../fixtures/launch'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const CONFIG_FILES = {
  clientBasic: resolve(CONFIG_DIR, 'client-basic.json'),
  clientBasicLE: resolve(CONFIG_DIR, 'client-basic-le.json'),
  clientComprehensive: resolve(CONFIG_DIR, 'client-server1-unit0.json')
}

/** The byte order a new group starts in, as the View menu shows it. */
const expectDefaultByteOrder = async (p: Page, order: string): Promise<void> => {
  await openViewMenu(p)
  await expect(p.getByTestId('view-default-byte-order-select')).toContainText(order)
  await closeViewMenu(p)
}

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Client config I/O — view, save, clear, load', () => {
  test('navigate to client view', async ({ mainPage }) => {
    await navigateToClient(mainPage)
  })

  test('load client-basic.json', async ({ mainPage }) => {
    const fileInput = mainPage.getByTestId('load-config-file-input')
    await fileInput.setInputFiles(CONFIG_FILES.clientBasic)
    await mainPage.waitForTimeout(1000)

    const grid = mainPage.locator('.MuiDataGrid-root')
    await expect(grid).toBeVisible()
  })

  test('verify config name is "Test Client"', async ({ mainPage }) => {
    const nameInput = mainPage.getByTestId('client-config-name-input').locator('input')
    await expect(nameInput).toHaveValue('Test Client')
  })

  test('group from the mapping: the grid has the configured registers', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await groupFromMapping(mainPage)
    await setMappedPointsOnly(mainPage, true)

    // Addresses 0 and 1 of client-basic.json
    await expect(mainPage.locator('.register-grid .MuiDataGrid-row')).toHaveCount(2)
    await expect(rowLocator(mainPage, 0)).toBeVisible()
    await expect(rowLocator(mainPage, 1)).toBeVisible()

    // Check data types in the grid
    await expectCellContains(mainPage, 0, 'dataType', 'int16', { ignoreCase: true })
    await expectCellContains(mainPage, 1, 'dataType', 'uint16', { ignoreCase: true })
  })

  test('verify scaling factor visible in grid', async ({ mainPage }) => {
    // Address 1 has scalingFactor 0.1
    await expectCellContains(mainPage, 1, 'scalingFactor', '0.1')
  })

  test('verify comments visible in grid', async ({ mainPage }) => {
    await expectCell(mainPage, 0, 'comment', 'setpoint')
    await expectCell(mainPage, 1, 'comment', 'temperature scaled')
  })

  test('input registers are grouped from a mapping of their own', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Input Registers')
    await expect(groupRows(mainPage)).toHaveCount(0)
    await groupFromMapping(mainPage)

    await expect(rowLocator(mainPage, 0)).toBeVisible()

    await expectCellContains(mainPage, 0, 'dataType', 'int16', { ignoreCase: true })
    await expectCell(mainPage, 0, 'comment', 'sensor value')

    // Switch back to holding registers
    await selectRegisterType(mainPage, 'Holding Registers')
  })

  test('save client config — verify download content', async ({ electronApp, mainPage }) => {
    const savePath = resolve(tmpdir(), `modkit-client-test-save-${Date.now()}.json`)

    await evaluateMain(() =>
      electronApp.evaluate(({ session }, path) => {
        session.defaultSession.on('will-download', (_event, item) => {
          item.setSavePath(path)
        })
      }, savePath)
    )

    await mainPage.getByTestId('save-config-btn').click()
    await mainPage.waitForTimeout(1000)

    const fs = await import('fs/promises')
    const content = await fs.readFile(savePath, 'utf-8')
    const config = JSON.parse(content)

    expect(config.version).toBe(4)
    expect(config.name).toBe('Test Client')
    expect(config.littleEndian).toBe(false)
    expect(config.registerMapping).toBeDefined()
    expect(config.registerMapping.holding_registers).toBeDefined()
    expect(Object.keys(config.registerMapping.holding_registers)).toHaveLength(2)
    expect(config.registerMapping.input_registers).toBeDefined()
    expect(Object.keys(config.registerMapping.input_registers)).toHaveLength(1)

    expect(config.readGroups).toMatchObject({
      coils: [],
      discrete_inputs: [],
      holding_registers: [{ address: 0, length: 2, byteOrder: 'ABCD' }],
      input_registers: [{ address: 0, length: 1, byteOrder: 'ABCD' }]
    })

    // Verify scaling factor round-tripped
    expect(config.registerMapping.holding_registers['1'].scalingFactor).toBe(0.1)

    await fs.unlink(savePath).catch(() => {})
  })

  test('clear client config — verify mappings removed', async ({ mainPage }) => {
    await clearClientConfig(mainPage)

    // With no mapping there is nothing to make a group from
    await expectNothingToGroup(mainPage)

    // Config name should also be cleared
    const nameInput = mainPage.getByTestId('client-config-name-input').locator('input')
    await expect(nameInput).toHaveValue('')
  })

  test('reload saved config (round-trip) — verify name restored', async ({ mainPage }) => {
    const fileInput = mainPage.getByTestId('load-config-file-input')
    await fileInput.setInputFiles(CONFIG_FILES.clientBasic)
    await mainPage.waitForTimeout(1000)

    const nameInput = mainPage.getByTestId('client-config-name-input').locator('input')
    await expect(nameInput).toHaveValue('Test Client')
  })

  test('load comprehensive config (client-server1-unit0.json)', async ({ mainPage }) => {
    const fileInput = mainPage.getByTestId('load-config-file-input')
    await fileInput.setInputFiles(CONFIG_FILES.clientComprehensive)
    await mainPage.waitForTimeout(1000)

    const nameInput = mainPage.getByTestId('client-config-name-input').locator('input')
    await expect(nameInput).toHaveValue('Server 1 Unit 0')
  })

  test('verify comprehensive config: grouped, the grid shows all data types', async ({
    mainPage
  }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await groupFromMapping(mainPage)

    // client-server1-unit0.json has: int16@0, uint16@1, int32@2, uint32@4, float@6,
    // int64@8, uint64@12, double@16, utf8@20, unix@26, datetime@28
    const grid = mainPage.locator('.MuiDataGrid-root')
    await expect(grid).toContainText('INT16', { timeout: 3000 })
    await expect(grid).toContainText('UINT16')
    await expect(grid).toContainText('INT32')
    await expect(grid).toContainText('UINT32')
    await expect(grid).toContainText('FLOAT')
    await expect(grid).toContainText('INT64')
    await expect(grid).toContainText('UINT64')
    await expect(grid).toContainText('DOUBLE')
    await expect(grid).toContainText('UTF8')
    await expect(grid).toContainText('UNIX')
    await expect(grid).toContainText('DATETIME')
  })

  // ─── Endianness restore on config load ──────────────────────────────

  test('a BE file makes ABCD the default of a new group', async ({ mainPage }) => {
    await expectDefaultByteOrder(mainPage, 'ABCD')
    await expect(mainPage.getByTestId('group-row-0')).toContainText('ABCD')
  })

  test('an LE file makes it CDAB, and the groups from its mapping read in it', async ({
    mainPage
  }) => {
    await loadClientConfig(mainPage, CONFIG_FILES.clientBasicLE)

    await expectDefaultByteOrder(mainPage, 'CDAB')
    await groupFromMapping(mainPage)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('CDAB')
  })

  test('a BE file switches the default back to ABCD', async ({ mainPage }) => {
    await loadClientConfig(mainPage, CONFIG_FILES.clientBasic)

    await expectDefaultByteOrder(mainPage, 'ABCD')
  })
})
