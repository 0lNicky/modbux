/**
 * Writing from a read group: one coil during a poll, a group whose reads fail,
 * several coils with one FC15, and a register in the byte order of its row.
 *
 * What the server got is read back by a Modbus master of this file, so nothing
 * the client decodes can hide a wrong word.
 *
 * `server-integration.json` holds registers and coils at unit id 0 of the
 * server on port 502, which is the main server.
 */
import ModbusRTU from 'modbus-serial'
import { resolve } from 'path'
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { Page } from '@playwright/test'
import {
  addReadGroup,
  cellLocator,
  cleanServerState,
  closeViewMenu,
  connectClient,
  disconnectClient,
  expectCell,
  expectColumn,
  expectWritten,
  loadServerConfig,
  navigateToClient,
  openViewMenu,
  openWriteRegister,
  rowLocator,
  scanRange,
  scanRows,
  scrollToCell,
  selectRegisterType,
  setClientRawMode,
  setViewOption,
  writeCoil,
  writeCoilsFc15,
  writeRegister
} from '../../fixtures/helpers'
import type { ServerFaultRule } from '../../../src/shared'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')

/** `MAIN_SERVER_UUID`. A spec can import the types of `src/shared` and not its values. */
const MAIN_SERVER = '21794bae-26a7-488c-954c-2105cb303c59'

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

/** What the server holds, over a connection of its own. */
const onServer = async <T>(read: (master: ModbusRTU) => Promise<T>): Promise<T> => {
  const master = new ModbusRTU()
  await master.connectTCP('127.0.0.1', { port: 502 })
  master.setID(0)
  master.setTimeout(2000)
  try {
    return await read(master)
  } finally {
    await new Promise<void>((done) => master.close(() => done()))
  }
}

const coilsOnServer = (address: number, length: number): Promise<boolean[]> =>
  onServer(async (master) => (await master.readCoils(address, length)).data.slice(0, length))

const wordsOnServer = (address: number, length: number): Promise<string[]> =>
  onServer(async (master) =>
    (await master.readHoldingRegisters(address, length)).data.map((word) =>
      word.toString(16).toUpperCase().padStart(4, '0')
    )
  )

const outcome = (p: Page, index: number, expected: string): Promise<void> =>
  expect(p.getByTestId(`group-header-${index}`)).toHaveAttribute('data-outcome', expected, {
    timeout: 15_000
  })

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.afterAll(async ({ mainPage }) => {
  await setFaults(mainPage, []).catch(() => undefined)
  await disconnectClient(mainPage).catch(() => undefined)
})

test.describe.serial('Writing from a read group', () => {
  test('two coil groups that share addresses 5 and 6', async ({ mainPage }) => {
    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await setFaults(mainPage, [])
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Coils')
    await addReadGroup(mainPage, { address: 0, length: 8, name: 'Field DO' })
    await addReadGroup(mainPage, { address: 5, length: 2, name: 'Breakers' })
    await expect(rowLocator(mainPage, 5).getByTestId('coil-on-5')).toBeDisabled()

    await connectClient(mainPage, '127.0.0.1', '502', '0')
    const on = rowLocator(mainPage, 5).getByTestId('coil-on-5')
    await expect(on).toBeEnabled()
    await expect(on).toHaveAttribute('data-active', 'false')
    await expect(rowLocator(mainPage, 5).getByTestId('coil-off-5')).toHaveAttribute(
      'data-active',
      'false'
    )
  })

  test('a coil is written during a poll, and its row follows without a Read', async ({
    mainPage
  }) => {
    await mainPage.getByTestId('poll-btn').click()
    await expectCell(mainPage, 5, 'bit', 'TRUE')
    await writeCoil(mainPage, 5, false, 1)

    expect(await coilsOnServer(5, 1)).toEqual([false])
    await expectCell(mainPage, 5, 'bit', 'FALSE', 0)
    await expectCell(mainPage, 5, 'bit', 'FALSE', 1)

    await writeCoil(mainPage, 5, true, 1)
    expect(await coilsOnServer(5, 1)).toEqual([true])
    await expectCell(mainPage, 5, 'bit', 'TRUE', 1)
    await expect(rowLocator(mainPage, 5, 1).getByTestId('coil-on-5')).toHaveAttribute(
      'data-active',
      'true'
    )
    // The result is with the group the press was in.
    await expect(mainPage.getByTestId('group-write-result-1')).toContainText('Write 5 = ON OK')
    await expect(mainPage.getByTestId('group-write-result-0')).toHaveCount(0)
    await mainPage.getByTestId('poll-btn').click()
  })

  test('the result goes at a press', async ({ mainPage }) => {
    await writeCoil(mainPage, 6, false)
    await mainPage.getByTestId('group-write-result-dismiss-0').click()
    await expect(mainPage.getByTestId('group-write-result-0')).toHaveCount(0)
  })

  test('a group whose reads fail is written all the same', async ({ mainPage }) => {
    await setFaults(mainPage, [
      { registerType: 'coils', direction: 'read', action: { kind: 'exception', code: 2 } }
    ])
    await mainPage.getByTestId('read-btn').click()
    await outcome(mainPage, 0, 'exception')
    const on = rowLocator(mainPage, 2).getByTestId('coil-on-2')
    await expect(on).toHaveAttribute('data-active', 'false')

    await writeCoil(mainPage, 2, true)

    await outcome(mainPage, 0, 'exception')
    await expectCell(mainPage, 2, 'bit', '')
    // Nobody knows the coils, so each has to be set first.
    await mainPage.getByTestId('group-write-multiple-0').click()
    await expect(mainPage.getByTestId('write-coils-unknown')).toBeVisible()
    await expect(mainPage.getByTestId('write-coils-cell-2')).toHaveAttribute('data-value', '?')
    await expect(mainPage.getByTestId('write-coils-submit-btn')).toBeDisabled()
    await mainPage.getByTestId('write-coils-cancel-btn').click()

    await setFaults(mainPage, [])
    expect(await coilsOnServer(2, 1)).toEqual([true])
  })

  test('one FC15 writes four coils and leaves the one beside them', async ({ mainPage }) => {
    await mainPage.getByTestId('read-btn').click()
    await outcome(mainPage, 0, 'ok')

    await writeCoilsFc15(mainPage, 4, { 4: true, 5: false, 6: true, 7: true })

    expect(await coilsOnServer(2, 7)).toEqual([true, false, true, false, true, true, false])
    await expect(mainPage.getByTestId('group-write-result-0')).toContainText('Write 4 to 7 OK')
    await expectCell(mainPage, 7, 'bit', 'TRUE')
  })

  test('a float goes out in the byte order of the row it was typed in', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Holding Registers')
    await addReadGroup(mainPage, { address: 4, length: 4, name: 'Meter A', byteOrder: 'ABCD' })
    await addReadGroup(mainPage, { address: 6, length: 2, name: 'Meter B', byteOrder: 'CDAB' })
    await mainPage.getByTestId('read-btn').click()
    await outcome(mainPage, 1, 'ok')

    await writeRegister(mainPage, 6, '1.0', 'fc16', 'FLOAT', 1)
    expect(await wordsOnServer(6, 2)).toEqual(['0000', '3F80'])

    await writeRegister(mainPage, 6, '1.0', 'fc16', 'FLOAT', 0)
    expect(await wordsOnServer(6, 2)).toEqual(['3F80', '0000'])
  })

  test('a scaled value is typed as the grid shows it, and goes out raw', async ({ mainPage }) => {
    await scrollToCell(mainPage, 4, 'dataType')
    await cellLocator(mainPage, 4, 'dataType').dblclick()
    await mainPage.getByRole('option', { name: 'INT32', exact: true }).click()
    await mainPage.keyboard.press('Enter')
    await scrollToCell(mainPage, 4, 'scalingFactor')
    await cellLocator(mainPage, 4, 'scalingFactor').dblclick()
    await cellLocator(mainPage, 4, 'scalingFactor').locator('input').fill('0.1')
    await mainPage.keyboard.press('Enter')
    await expect(cellLocator(mainPage, 4, 'scalingFactor')).toContainText('0.1')

    await openWriteRegister(mainPage, 4)
    await mainPage.getByTestId('write-value-input').locator('input').fill('-25.0')
    await expect(mainPage.getByTestId('write-register-hex')).toHaveText('FFFF FF06')
    await expect(mainPage.getByTestId('write-register-raw')).toHaveText('-250')
    await mainPage.getByTestId('write-fc16-btn').click()
    await expectWritten(mainPage)

    expect(await wordsOnServer(4, 2)).toEqual(['FFFF', 'FF06'])
    // The grid still scales: opening the dialog used to switch raw values on.
    await expectCell(mainPage, 4, 'value', '-25')
  })

  test('with raw values on, the same register is typed raw', async ({ mainPage }) => {
    await setClientRawMode(mainPage, true)
    await writeRegister(mainPage, 4, '-260', 'fc16')

    expect(await wordsOnServer(4, 2)).toEqual(['FFFF', 'FEFC'])
    await expectCell(mainPage, 4, 'value', '-260')
    await setClientRawMode(mainPage, false)
    await expectCell(mainPage, 4, 'value', '-26')
  })

  test('the View menu takes each write column away alone', async ({ mainPage }) => {
    const choose = async (testId: string, shown: boolean): Promise<void> => {
      await openViewMenu(mainPage)
      await setViewOption(mainPage, testId, shown)
      await closeViewMenu(mainPage)
    }
    await choose('view-column-write', false)
    await expectColumn(mainPage, 'actions', false)

    await selectRegisterType(mainPage, 'Coils')
    await expectColumn(mainPage, 'control', true)
    await choose('view-column-control', false)
    await expectColumn(mainPage, 'control', false)

    await choose('view-column-control', true)
    await selectRegisterType(mainPage, 'Holding Registers')
    await expectColumn(mainPage, 'actions', false)
    await choose('view-column-write', true)
    await expectColumn(mainPage, 'actions', true)
  })

  test('a row a scan found has nothing to write with', async ({ mainPage }) => {
    await selectRegisterType(mainPage, 'Coils')
    await scanRange(mainPage, { address: 0, length: 8, chunkSize: 8 })

    await expect(scanRows(mainPage).first()).toBeVisible()
    await expect(scanRows(mainPage).getByRole('button')).toHaveCount(0)
    await expect(rowLocator(mainPage, 2).getByTestId('coil-on-2')).toBeVisible()
  })
})
