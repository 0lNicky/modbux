/**
 * Three holding register groups against the app's own server: all three read,
 * then a fault rule answers the first with an exception and another leaves the
 * second without an answer. A failed group shows no value, and takes neither the
 * group beside it nor the connection with it.
 *
 * `server-integration.json` holds registers at unit id 0 of the server on port
 * 502, which is the main server.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { Page } from '@playwright/test'
import {
  addReadGroup,
  cellLocator,
  cleanServerState,
  connectClient,
  disconnectClient,
  expectCell,
  loadServerConfig,
  navigateToClient,
  rowLocator,
  scrollToRow,
  selectRegisterType,
  setClientRawMode
} from '../../fixtures/helpers'
import type { ServerFaultRule } from '../../../src/shared'
import { resolve } from 'path'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')

/** `MAIN_SERVER_UUID`. A spec can import the types of `src/shared` and not its values. */
const MAIN_SERVER = '21794bae-26a7-488c-954c-2105cb303c59'

/** The whole list of rules the main server holds from now on. */
const setFaults = async (p: Page, rules: ServerFaultRule[]): Promise<void> => {
  const written = await p.evaluate(
    async ({ uuid, next }) => {
      const { version } = await window.api.getServerFaultStatus(uuid)
      return window.api.setServerFaults({ uuid, version, rules: next })
    },
    { uuid: MAIN_SERVER, next: rules }
  )
  expect(written?.taken).toBe(true)
}

const outcome = (p: Page, index: number, expected: string): Promise<void> =>
  expect(p.getByTestId(`group-header-${index}`)).toHaveAttribute('data-outcome', expected, {
    timeout: 15_000
  })

/** Give an address a data type through its cell, as a user does. */
const setDataType = async (
  p: Page,
  address: number,
  groupIndex: number,
  name: string
): Promise<void> => {
  await scrollToRow(p, address, groupIndex)
  await cellLocator(p, address, 'dataType', groupIndex).dblclick()
  await p.getByRole('option', { name, exact: true }).click()
  await p.keyboard.press('Enter')
  await expect(cellLocator(p, address, 'dataType', groupIndex)).toHaveText(name)
}

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.afterAll(async ({ mainPage }) => {
  await setFaults(mainPage, []).catch(() => undefined)
  await disconnectClient(mainPage).catch(() => undefined)
})

test.describe.serial('Read groups that fail', () => {
  test('three groups show every address before anything is read', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await setFaults(mainPage, [])
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await addReadGroup(mainPage, { address: 0, length: 4, name: 'Refused' })
    await addReadGroup(mainPage, { address: 4, length: 4, name: 'Silent' })
    await addReadGroup(mainPage, { address: 6, length: 2, name: 'Good', byteOrder: 'CDAB' })

    for (const index of [0, 1, 2]) await outcome(mainPage, index, 'unread')
    await expect(rowLocator(mainPage, 0, 0)).toHaveCount(1)
    await expectCell(mainPage, 0, 'value', '', 0)
    await expectCell(mainPage, 0, 'hex', '', 0)
  })

  test('a data type can be given to an address that was never read', async ({ mainPage }) => {
    await setDataType(mainPage, 1, 0, 'UINT16')
    await setDataType(mainPage, 4, 1, 'UINT32')
    await setDataType(mainPage, 6, 2, 'FLOAT')
  })

  test('the first read fills all three', async ({ mainPage }) => {
    await connectClient(mainPage, '127.0.0.1', '502', '0')
    await mainPage.getByTestId('read-btn').click()

    for (const index of [0, 1, 2]) await outcome(mainPage, index, 'ok')
    await expectCell(mainPage, 1, 'value', '500', 0)
    await expectCell(mainPage, 4, 'value', '100000', 1)
    await expectCell(mainPage, 4, 'hex', '0001 86A0', 1)
  })

  test('an address in two groups has a row in each, in the byte order of each', async ({
    mainPage
  }) => {
    await expectCell(mainPage, 6, 'value', '3.14', 1)
    await expect(cellLocator(mainPage, 6, 'value', 2)).not.toHaveText('3.14')
    await expect(cellLocator(mainPage, 6, 'value', 2)).not.toHaveText('')
    await expectCell(mainPage, 6, 'hex', '4048 F5C3', 2)
  })

  test('one gets an exception and one times out, and the third is read', async ({ mainPage }) => {
    const good = await cellLocator(mainPage, 6, 'value', 2).textContent()
    await setFaults(mainPage, [
      {
        registerType: 'holding_registers',
        addressRange: [0, 3],
        action: { kind: 'exception', code: 2 }
      },
      { registerType: 'holding_registers', addressRange: [4, 5], action: { kind: 'no_response' } }
    ])

    await mainPage.getByTestId('read-btn').click()

    await outcome(mainPage, 0, 'exception')
    await expect(mainPage.getByTestId('group-header-status-0')).toContainText('2')
    await outcome(mainPage, 1, 'timeout')
    await outcome(mainPage, 2, 'ok')
    const colour = (testId: string): Promise<string> =>
      mainPage.getByTestId(testId).evaluate((el) => getComputedStyle(el).color)
    for (const place of ['group-header-status', 'group-status']) {
      const colours = await Promise.all([0, 1, 2].map((index) => colour(`${place}-${index}`)))
      expect(new Set(colours).size).toBe(3)
    }
    expect(good).not.toBe('')
    await expectCell(mainPage, 6, 'value', good ?? '', 2)
  })

  test('the two that failed show no value, and their rows stay', async ({ mainPage }) => {
    await expectCell(mainPage, 1, 'value', '', 0)
    await expectCell(mainPage, 1, 'hex', '', 0)
    await expectCell(mainPage, 1, 'dataType', 'UINT16', 0)
    await expectCell(mainPage, 4, 'value', '', 1)
    await expectCell(mainPage, 6, 'value', '', 1)

    await setClientRawMode(mainPage, true)
    await expectCell(mainPage, 1, 'value', '', 0)
    await setClientRawMode(mainPage, false)
  })

  test('the connection stands, and the tab counts each failure apart', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('connection-indicator')).toHaveAttribute(
      'data-state',
      'connected'
    )
    await expect(mainPage.getByTestId('connect-btn')).toContainText('Disconnect')
    await expect(mainPage.getByTestId('type-tab-holding_registers-exception')).toHaveText('1')
    await expect(mainPage.getByTestId('type-tab-holding_registers-timeout')).toHaveText('1')
  })

  test('hiding the failed groups leaves the third alone in the grid', async ({ mainPage }) => {
    await mainPage.getByTestId('group-hide-failed-btn').click()

    await expect(mainPage.locator('[data-testid^="group-header-"][data-outcome]')).toHaveCount(1)
    await expect(mainPage.getByTestId('group-header-2')).toContainText('Good')
    await expect(mainPage.locator('.register-grid .MuiDataGrid-row')).toHaveCount(2)
    await expect(rowLocator(mainPage, 6, 2)).toHaveCount(1)
    await expect(rowLocator(mainPage, 7, 2)).toHaveCount(1)
  })
})
