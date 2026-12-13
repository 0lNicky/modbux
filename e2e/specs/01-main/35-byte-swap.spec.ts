/**
 * Byte swap end to end: the server encodes in BADC or DCBA, and of the read
 * groups over the same registers only the one in that order shows the values.
 *
 * `server-integration.json` holds INT32 -70000 at 2 (ABCD FFFE EE90) and FLOAT
 * 3.14 at 6 (ABCD 4048 F5C3).
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import {
  selectUnitId,
  addReadGroup,
  clearData,
  loadServerConfig,
  connectClient,
  disconnectClient,
  navigateToServer,
  navigateToClient,
  enableAdvancedMode,
  cleanServerState,
  setServerEndianness,
  expectCell,
  expectCellContains,
  readGroups
} from '../../fixtures/helpers'
import { resolve } from 'path'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')

const ORDERS = ['ABCD', 'CDAB', 'BADC', 'DCBA'] as const

/** The place in the list of the group that reads in `order`. */
const groupOf = (order: (typeof ORDERS)[number]): number => ORDERS.indexOf(order)

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Byte swap — BADC and DCBA round-trip', () => {
  test('clean server state', async ({ mainPage }) => {
    await cleanServerState(mainPage)
  })

  test('load server config', async ({ mainPage }) => {
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await expect(mainPage.getByTestId('section-holding_registers')).toContainText('(12)')
  })

  // ─── BADC ──────────────────────────────────────────────────────────

  test('switch server 1 to BADC', async ({ mainPage }) => {
    await mainPage.getByTestId('select-server-502').click()
    await selectUnitId(mainPage, '0')
    await setServerEndianness(mainPage, 'badc')
  })

  test('connect the client and read the registers in all four orders', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await enableAdvancedMode(mainPage)
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    for (const byteOrder of ORDERS) {
      await addReadGroup(mainPage, { address: 0, length: 8, name: byteOrder, byteOrder })
    }
    await readGroups(mainPage)
  })

  test('BADC: the registers hold each word byte swapped', async ({ mainPage }) => {
    const group = groupOf('BADC')
    await expectCell(mainPage, 2, 'hex', 'FEFF', group)
    await expectCell(mainPage, 3, 'hex', '90EE', group)
    await expectCell(mainPage, 6, 'hex', '4840', group)
    await expectCell(mainPage, 7, 'hex', 'C3F5', group)
  })

  test('BADC: the group in BADC shows the values', async ({ mainPage }) => {
    const group = groupOf('BADC')
    await expectCell(mainPage, 2, 'word_int32', '-70000', group)
    await expectCellContains(mainPage, 6, 'word_float', '3.14', undefined, group)
  })

  test('BADC: the 16 bit values read as they did, whatever the order', async ({ mainPage }) => {
    for (const order of ORDERS) {
      await expectCell(mainPage, 0, 'word_int16', '-100', groupOf(order))
      await expectCell(mainPage, 1, 'word_uint16', '500', groupOf(order))
    }
  })

  // Each is the registers FEFF 90EE put together in the order of the group.
  test('BADC: the groups in ABCD, CDAB and DCBA show other values', async ({ mainPage }) => {
    await expectCell(mainPage, 2, 'word_int32', '-16805650', groupOf('ABCD'))
    await expectCell(mainPage, 2, 'word_int32', '-1863385345', groupOf('CDAB'))
    await expectCell(mainPage, 2, 'word_int32', '-292487170', groupOf('DCBA'))
  })

  test('disconnect before the server changes order', async ({ mainPage }) => {
    await clearData(mainPage)
    await disconnectClient(mainPage)
  })

  // ─── DCBA ──────────────────────────────────────────────────────────

  test('switch server 1 to DCBA', async ({ mainPage }) => {
    await navigateToServer(mainPage)
    await mainPage.getByTestId('select-server-502').click()
    await setServerEndianness(mainPage, 'dcba')
  })

  test('connect the client and read the four groups again', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await mainPage.getByTestId('read-btn').click()
  })

  test('DCBA: the registers hold the bytes reversed', async ({ mainPage }) => {
    const group = groupOf('DCBA')
    await expectCell(mainPage, 2, 'hex', '90EE', group)
    await expectCell(mainPage, 3, 'hex', 'FEFF', group)
    await expectCell(mainPage, 6, 'hex', 'C3F5', group)
    await expectCell(mainPage, 7, 'hex', '4840', group)
  })

  test('DCBA: the group in DCBA shows the values', async ({ mainPage }) => {
    const group = groupOf('DCBA')
    await expectCell(mainPage, 2, 'word_int32', '-70000', group)
    await expectCellContains(mainPage, 6, 'word_float', '3.14', undefined, group)
  })

  // Each is the registers 90EE FEFF put together in the order of the group.
  test('DCBA: the groups in ABCD, CDAB and BADC show other values', async ({ mainPage }) => {
    await expectCell(mainPage, 2, 'word_int32', '-1863385345', groupOf('ABCD'))
    await expectCell(mainPage, 2, 'word_int32', '-16805650', groupOf('CDAB'))
    await expectCell(mainPage, 2, 'word_int32', '-292487170', groupOf('BADC'))
  })

  // ─── Cleanup: restore ABCD ─────────────────────────────────────────

  test('put the server back on ABCD', async ({ mainPage }) => {
    await clearData(mainPage)
    await disconnectClient(mainPage)
    await navigateToServer(mainPage)
    await mainPage.getByTestId('select-server-502').click()
    await setServerEndianness(mainPage, 'be')
  })
})
