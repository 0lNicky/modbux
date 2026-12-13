/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  navigateToClient,
  connectClient,
  disconnectClient,
  readRegisters,
  cell,
  scrollToCell,
  scrollToRow,
  selectRegisterType,
  enableAdvancedMode,
  disableAdvancedMode,
  cleanServerState,
  setupServerConfig,
  setServerPanelCollapsed,
  expandAllServerPanels,
  navigateToServer,
  expectCell,
  sectionCount,
  clearClientConfig,
  expectNothingToGroup,
  groupFromMapping,
  groupIndexOf,
  readGroups,
  rowLocator,
  setMappedPointsOnly
} from '../../fixtures/helpers'
import { HUAWEI_UNIT_0 } from '../../fixtures/test-data'
import { resolve } from 'path'

const CONFIG_DIR = resolve(__dirname, '../../fixtures/config-files')
const CLIENT_CONFIG = resolve(CONFIG_DIR, 'client-huawei-smartlogger.json')

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Huawei Smart Logger — comprehensive integration test', () => {
  test('clean server state', async ({ mainPage }) => {
    await cleanServerState(mainPage)
  })

  // ─── Collapse empty panels ────────────────────────────────────────

  test('collapse empty panels — all except holding registers', async ({ mainPage }) => {
    await setServerPanelCollapsed(mainPage, 'coils', true)
    await setServerPanelCollapsed(mainPage, 'discrete_inputs', true)
    await setServerPanelCollapsed(mainPage, 'input_registers', true)

    // Delete buttons should be hidden for collapsed panels
    await expect(mainPage.getByTestId('delete-coils-btn')).not.toBeVisible()
    await expect(mainPage.getByTestId('delete-discrete_inputs-btn')).not.toBeVisible()
    await expect(mainPage.getByTestId('add-input_registers-btn')).not.toBeVisible()

    // Holding registers panel should still be expanded
    await expect(mainPage.getByTestId('add-holding_registers-btn')).toBeVisible()
  })

  // ─── Server setup (manual fast mode) ─────────────────────────────-

  test('setup Huawei Smart Logger server manually (fast mode)', async ({ mainPage }) => {
    test.setTimeout(180_000) // 80 registers in fast mode needs ~2-3 min
    await setupServerConfig(mainPage, HUAWEI_UNIT_0, true)
  })

  test('verify server has all holding registers', async ({ mainPage }) => {
    // The config has 75 holding registers
    expect(await sectionCount(mainPage, 'holding_registers')).toBeGreaterThanOrEqual(70)
  })

  // ─── Client setup ─────────────────────────────────────────────────

  test('navigate to client', async ({ mainPage }) => {
    await navigateToClient(mainPage)
  })

  test('connect to server', async ({ mainPage }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
  })

  // ─── Read and verify register values ──────────────────────────────

  test('enable advanced mode for register reading', async ({ mainPage }) => {
    await enableAdvancedMode(mainPage)
  })

  test('read time registers (40000-40016)', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await readRegisters(mainPage, '40000', '17')

    // Date & Time UTC (U32 at 40000)
    const hex0 = await cell(mainPage, 40000, 'hex')
    expect(hex0.length).toBeGreaterThan(0)

    // Year (U16 at 40011) should be 2025
    await expectCell(mainPage, 40011, 'word_uint16', '2025')

    // Month (U16 at 40012) should be 6
    await expectCell(mainPage, 40012, 'word_uint16', '6')
  })

  test('read power adjustment registers (40420-40429)', async ({ mainPage }) => {
    await readRegisters(mainPage, '40420', '10')

    // Active adjustment % (U16 at 40428) = 990
    await expectCell(mainPage, 40428, 'word_uint16', '990')

    // Power Factor (I16 at 40429) = 30000
    await expectCell(mainPage, 40429, 'word_int16', '30000')
  })

  test('read generator registers — values in expected range', async ({ mainPage }) => {
    await readRegisters(mainPage, '40500', '1')

    // DC Current generator (I16 at 40500, range 500-520)
    const dc = await cell(mainPage, 40500, 'word_int16')
    const dcVal = Number(dc)
    expect(dcVal).toBeGreaterThanOrEqual(500)
    expect(dcVal).toBeLessThanOrEqual(520)
  })

  test('read energy registers (40560-40567)', async ({ mainPage }) => {
    await readRegisters(mainPage, '40560', '8')

    // Total energy (U32 at 40560) = 65432485
    const hex = await cell(mainPage, 40560, 'hex')
    expect(hex.length).toBeGreaterThan(0)

    // Plant status Xinjiang (U16 at 40566) = 1
    await expectCell(mainPage, 40566, 'word_uint16', '1')
  })

  test('read voltage/current generators (40572-40577)', async ({ mainPage }) => {
    await readRegisters(mainPage, '40572', '6')

    // Phase A current generator (I16, range 5020-5045)
    const phaseA = await cell(mainPage, 40572, 'word_int16')
    const phaseAVal = Number(phaseA)
    expect(phaseAVal).toBeGreaterThanOrEqual(5020)
    expect(phaseAVal).toBeLessThanOrEqual(5045)

    // Voltage AB generator (U16, range 4000-4023)
    const vab = await cell(mainPage, 40575, 'word_uint16')
    const vabVal = Number(vab)
    expect(vabVal).toBeGreaterThanOrEqual(4000)
    expect(vabVal).toBeLessThanOrEqual(4023)
  })

  test('read DI status bitmap register (40700)', async ({ mainPage }) => {
    await readRegisters(mainPage, '40700', '1')

    // DI status = 37 (0b00100101: DI1, DI3, DI6 closed)
    await expectCell(mainPage, 40700, 'word_uint16', '37')
  })

  test('read alarm bitmap registers (50000-50002)', async ({ mainPage }) => {
    await readRegisters(mainPage, '50000', '3')

    // Alarm Info 1 = 2048 (bit 11 set: Abnormal Reactive Schedule)
    await expectCell(mainPage, 50000, 'word_uint16', '2048')

    // Alarm Info 2 = 8 (bit 3 set: Device Address Conflict)
    await expectCell(mainPage, 50001, 'word_uint16', '8')

    // Alarm Info 3 = 0 (no alarms)
    await expectCell(mainPage, 50002, 'word_uint16', '0')
  })

  test('read public registers (65521-65534)', async ({ mainPage }) => {
    await readRegisters(mainPage, '65521', '14')

    // Device list change number = 5
    await expectCell(mainPage, 65521, 'word_uint16', '5')

    // Device connection status = 45057 (0xB001 = Online)
    await expectCell(mainPage, 65534, 'word_uint16', '45057')
  })

  // ─── Load client config ────────────────────────────────────────────

  test('disable advanced mode for config view', async ({ mainPage }) => {
    await disableAdvancedMode(mainPage)
  })

  test('load Huawei client config', async ({ mainPage }) => {
    const fileInput = mainPage.getByTestId('load-config-file-input')
    await fileInput.setInputFiles(CLIENT_CONFIG)
    await mainPage.waitForTimeout(1000)

    // Config name should be set
    const nameInput = mainPage.getByTestId('client-config-name-input').locator('input')
    await expect(nameInput).toHaveValue('Huawei Smart Logger')
  })

  test('group from the mapping: the grid shows the configured registers', async ({ mainPage }) => {
    await groupFromMapping(mainPage)
    await setMappedPointsOnly(mainPage, true)

    // DataGrid virtualizes rows — only visible ones are in DOM
    expect(await mainPage.locator('.register-grid .MuiDataGrid-row').count()).toBeGreaterThan(10)
    await expect(rowLocator(mainPage, 40000)).toBeVisible()
  })

  test('verify data types in grid config view', async ({ mainPage }) => {
    const grid = mainPage.locator('.MuiDataGrid-root')

    // Named by address rather than asked of the whole grid: the rows a grid
    // holds in the DOM depend on the window, so "somewhere in the grid" is a
    // question that answers differently per screen.
    for (const [address, dataType] of [
      [40004, 'UINT16'],
      [40429, 'INT16'],
      [40002, 'UINT32'],
      [40005, 'INT32'],
      [40550, 'UINT64']
    ] as const) {
      await expectCell(
        mainPage,
        address,
        'dataType',
        dataType,
        await groupIndexOf(mainPage, address)
      )
    }

    // Scroll to bitmap rows (50000) to render them
    await scrollToRow(mainPage, 50000, await groupIndexOf(mainPage, 50000))
    await expect(grid).toContainText('BITMAP')

    // Scroll to a UTF8 row (40713) to render it
    await scrollToRow(mainPage, 40713, await groupIndexOf(mainPage, 40713))
    await expect(grid).toContainText('UTF8')
  })

  test('verify scaling factors in grid', async ({ mainPage }) => {
    // Scroll back to top after UTF8 test scrolled to bottom
    const scroller = mainPage.locator('.register-grid .MuiDataGrid-virtualScroller')
    await scroller.evaluate((el) => (el.scrollTop = 0))
    await mainPage.waitForTimeout(300)

    // Active Adjustment at 40420 has scalingFactor 0.1
    await expectCell(mainPage, 40420, 'scalingFactor', '0.1', await groupIndexOf(mainPage, 40420))

    // Input Power at 40521 has scalingFactor 0.001
    await expectCell(mainPage, 40521, 'scalingFactor', '0.001', await groupIndexOf(mainPage, 40521))
  })

  test('verify comments in grid', async ({ mainPage }) => {
    await expectCell(
      mainPage,
      40429,
      'comment',
      /Power Factor/,
      await groupIndexOf(mainPage, 40429)
    )
  })

  // ─── Reading the groups of the mapping ────────────────────────────

  test('re-enable advanced mode to read the groups', async ({ mainPage }) => {
    await enableAdvancedMode(mainPage)
  })

  test('Read asks for every group of the mapping', async ({ mainPage }) => {
    await readGroups(mainPage)

    // A configured register should be readable
    const hex = await cell(mainPage, 40428, 'hex', await groupIndexOf(mainPage, 40428))
    expect(hex.length).toBeGreaterThan(0)
  })

  test('the groups show correct values for fixed registers', async ({ mainPage }) => {
    // Year at 40011 = 2025
    await expectCell(mainPage, 40011, 'word_uint16', '2025', await groupIndexOf(mainPage, 40011))

    // Active adjustment % at 40428 = 990
    await expectCell(mainPage, 40428, 'word_uint16', '990', await groupIndexOf(mainPage, 40428))
  })

  test('the groups show correct values for generator registers', async ({ mainPage }) => {
    // DC Current at 40500 should be in range 500-520
    const dc = await cell(mainPage, 40500, 'word_int16', await groupIndexOf(mainPage, 40500))
    const dcVal = Number(dc)
    expect(dcVal).toBeGreaterThanOrEqual(500)
    expect(dcVal).toBeLessThanOrEqual(520)
  })

  // ─── Disconnected ──────────────────────────────────────────────────

  test('disconnected, the configured rows stay and show no value', async ({ mainPage }) => {
    const group = await groupIndexOf(mainPage, 40428)
    await disconnectClient(mainPage)

    await scrollToCell(mainPage, 40428, 'hex', group)
    await expectCell(mainPage, 40428, 'dataType', 'UINT16', group)
    await expectCell(mainPage, 40428, 'hex', '', group)
  })

  // ─── Cleanup ───────────────────────────────────────────────────────

  test('clear client config', async ({ mainPage }) => {
    await clearClientConfig(mainPage)
    await expectNothingToGroup(mainPage)
  })

  test('expand all server panels for clean state', async ({ mainPage }) => {
    await navigateToServer(mainPage)
    await expandAllServerPanels(mainPage)
  })
})
