/**
 * A connect asked for over MCP and cancelled with the button
 *
 * The main window runs the commands main sends it one at a time, and
 * `client_connect` waits on main's connect. Main's DNS lookup of
 * `held.invalid` is held here, so the connect is still opening when Cancel is
 * pressed. A connect that never settled held every command after it, and each
 * answered that the window did not answer within 10000 ms.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { ElectronApplication, Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { resolve } from 'path'
import {
  cleanServerState,
  disconnectClient,
  groupRows,
  loadServerConfig,
  navigateToClient,
  selectRegisterType
} from '../../fixtures/helpers'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')
const MCP_URL = 'http://127.0.0.1:15502/mcp'
const HELD_HOST = 'held.invalid'

let client: Client

const switchOff = async (p: Page): Promise<void> => {
  await p.evaluate(() => window.api.setMcpEnabled(false))
}

/** The text a tool answered, and whether it answered it as an error. */
const call = async (
  name: string,
  args: Record<string, unknown> = {}
): Promise<{ isError: boolean; text: string }> => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? ''
  return { isError: result.isError === true, text }
}

/** Makes main's lookup of `HELD_HOST` wait until released, and leaves every other name alone. */
const holdLookup = (app: ElectronApplication): Promise<void> =>
  app.evaluate((_electron, host) => {
    const dns = process.getBuiltinModule('dns')
    const lookup = dns.lookup
    const pending: Array<() => void> = []
    const held = Object.assign(
      (hostname: string, ...rest: unknown[]): void => {
        if (hostname === host) {
          pending.push(() => (lookup as (...args: unknown[]) => void)('127.0.0.1', ...rest))
          return
        }
        ;(lookup as (...args: unknown[]) => void)(hostname, ...rest)
      },
      { original: lookup, pending }
    )
    dns.lookup = held as unknown as typeof dns.lookup
  }, HELD_HOST)

const releaseLookup = (app: ElectronApplication): Promise<void> =>
  app.evaluate(() => {
    const dns = process.getBuiltinModule('dns')
    const { original, pending } = dns.lookup as unknown as {
      original?: typeof dns.lookup
      pending?: Array<() => void>
    }
    if (original) dns.lookup = original
    pending?.forEach((resume) => resume())
  })

const fillConnection = async (p: Page, host: string, port: string): Promise<void> => {
  await p.getByTestId('tcp-host-input').locator('input').fill(host)
  await p.getByTestId('tcp-port-input').locator('input').fill(port)
  await p.getByTestId('client-unitid-input').locator('input').fill('0')
}

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
  await switchOff(mainPage)
})

test.afterAll(async ({ electronApp, mainPage }) => {
  await releaseLookup(electronApp)
  await client?.close().catch(() => undefined)
  await disconnectClient(mainPage).catch(() => undefined)
  await switchOff(mainPage)
})

test.describe.serial('MCP connect cancelled in the window', () => {
  test('enable MCP, load the server and hold the lookup', async ({ electronApp, mainPage }) => {
    const status = await mainPage.evaluate(() => window.api.setMcpEnabled(true))
    expect(status.state).toBe('running')
    client = new Client({ name: 'e2e', version: '0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(MCP_URL), {
        requestInit: { headers: { Authorization: `Bearer ${status.token}` } }
      })
    )

    await cleanServerState(mainPage)
    await loadServerConfig(mainPage, SERVER_CONFIG)
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await fillConnection(mainPage, HELD_HOST, '502')
    await holdLookup(electronApp)
  })

  test('client_connect answers that it was cancelled', async ({ mainPage }) => {
    const connecting = call('client_connect')
    await expect(mainPage.getByTestId('connect-btn').getByTitle('Cancel')).toBeVisible()

    const pressed = Date.now()
    await mainPage.getByTestId('connect-btn').click()
    const answer = await connecting

    expect(answer).toEqual({
      isError: true,
      text: 'Not connected (disconnected): The connect was cancelled'
    })
    // The window gives a command 10000 ms before main stops waiting for it.
    expect(Date.now() - pressed).toBeLessThan(5000)
    await expect(mainPage.getByTestId('connect-btn')).toContainText('Connect')
  })

  test('MCP disconnect cancels before DNS resolves', async ({ electronApp, mainPage }) => {
    await releaseLookup(electronApp)
    const connections: number[] = []
    const device = createServer((socket) => {
      connections.push(Date.now())
      socket.destroy()
    })
    device.listen(0, '127.0.0.1')
    await once(device, 'listening')
    try {
      const address = device.address()
      if (!address || typeof address === 'string') throw new Error('TCP port unavailable')
      await fillConnection(mainPage, HELD_HOST, String(address.port))
      await holdLookup(electronApp)
      const started = Date.now()
      const connecting = call('client_connect')
      await expect(mainPage.getByTestId('connect-btn').getByTitle('Cancel')).toBeVisible()
      const held = await electronApp.evaluate(() => {
        const lookup = process.getBuiltinModule('dns').lookup
        return (lookup as unknown as { pending: unknown[] }).pending.length
      })
      expect(held).toBe(1)
      const [answer, cancelled] = await Promise.all([connecting, call('client_disconnect')])
      expect(answer).toEqual({
        isError: true,
        text: 'Not connected (disconnected): The connect was cancelled'
      })
      expect(cancelled.isError).toBe(false)
      expect(JSON.parse(cancelled.text)).toEqual({ connectState: 'disconnected' })
      expect(Date.now() - started).toBeLessThan(3000)
      await releaseLookup(electronApp)
      await mainPage.waitForTimeout(300)
      expect(connections).toHaveLength(0)
    } finally {
      await releaseLookup(electronApp)
      device.close()
    }
  })

  test('the next command runs, once', async ({ mainPage }) => {
    const answer = await call('client_add_read_group', {
      registerType: 'holding_registers',
      address: 0,
      length: 8,
      name: 'Meter'
    })

    expect(answer.isError).toBe(false)
    await expect(groupRows(mainPage)).toHaveCount(1)
    const listed = await call('client_list_read_groups')
    const { readGroups } = JSON.parse(listed.text) as {
      readGroups: { holding_registers: { name: string }[] }
    }
    expect(readGroups.holding_registers.map(({ name }) => name)).toEqual(['Meter'])
  })

  test('and the window connects again', async ({ electronApp, mainPage }) => {
    await releaseLookup(electronApp)
    await fillConnection(mainPage, '127.0.0.1', '502')
    await mainPage.getByTestId('connect-btn').click()
    await expect(mainPage.getByTestId('connect-btn')).toContainText('Disconnect', {
      timeout: 5000
    })
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Meter')
    await disconnectClient(mainPage)
  })
})
