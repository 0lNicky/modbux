/**
 * The MCP read group tools, against what the client view shows
 *
 * `server-integration.json` answers unit id 0. A fault rule refuses the reads
 * that touch holding registers 20 to 29, so one group of two fails.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { resolve } from 'path'
import {
  cleanServerState,
  connectClient,
  disconnectClient,
  groupRows,
  loadServerConfig,
  navigateToClient,
  selectRegisterType
} from '../../fixtures/helpers'

const SERVER_CONFIG = resolve(__dirname, '../../fixtures/config-files/server-integration.json')
const MCP_URL = 'http://127.0.0.1:15502/mcp'

interface Group {
  id: string
  name: string
  status: { outcome: string } | null
  rows: unknown[]
}

let client: Client

const switchOff = async (p: Page): Promise<void> => {
  await p.evaluate(() => window.api.setMcpEnabled(false))
}

/** The JSON a tool answered, or a failure saying the tool refused. */
const callJson = async (
  name: string,
  args: Record<string, unknown> = {}
): Promise<Record<string, unknown>> => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? ''
  if (result.isError) throw new Error(`${name} refused: ${text}`)
  return JSON.parse(text)
}

const addGroup = async (name: string, address: number, length: number): Promise<string> => {
  const { group } = (await callJson('client_add_read_group', {
    registerType: 'holding_registers',
    address,
    length,
    name
  })) as { group: { id: string } }
  return group.id
}

/** The rows of the group list as they read, in order. */
const listedGroups = async (p: Page): Promise<string[]> => groupRows(p).allInnerTexts()

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
  await switchOff(mainPage)
})

test.afterAll(async ({ mainPage }) => {
  await client?.close().catch(() => undefined)
  await disconnectClient(mainPage).catch(() => undefined)
  await switchOff(mainPage)
})

test.describe.serial('MCP read groups', () => {
  let goodId = ''
  let badId = ''

  test('enable MCP, load the server and connect', async ({ mainPage }) => {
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
    await expect(mainPage.getByTestId('section-holding_registers')).toContainText('(12)')
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Holding Registers')
    await connectClient(mainPage, '127.0.0.1', '502', '0')
  })

  test('a group added through MCP is in the list', async ({ mainPage }) => {
    goodId = await addGroup('Meter', 0, 8)
    badId = await addGroup('Spare', 20, 4)

    await expect(groupRows(mainPage)).toHaveCount(2)
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Meter')
    await expect(mainPage.getByTestId('group-row-1')).toContainText('Spare')
  })

  test('client_read_points answers the status each group shows', async ({ mainPage }) => {
    await callJson('server_set_faults', {
      rules: [
        {
          registerType: 'holding_registers',
          addressRange: [20, 29],
          action: { kind: 'exception', code: 2 }
        }
      ]
    })

    const { groups } = (await callJson('client_read_points')) as { groups: Group[] }

    expect(groups.map(({ id, status, rows }) => [id, status?.outcome, rows.length])).toEqual([
      [goodId, 'ok', 8],
      [badId, 'exception', 0]
    ])
    await expect(mainPage.getByTestId('group-row-0')).toHaveAttribute('data-outcome', 'ok')
    await expect(mainPage.getByTestId('group-row-1')).toHaveAttribute('data-outcome', 'exception')

    const { readGroups } = (await callJson('client_list_read_groups')) as {
      readGroups: { holding_registers: Group[] }
    }
    expect(readGroups.holding_registers.map(({ status }) => status?.outcome)).toEqual([
      'ok',
      'exception'
    ])
    await callJson('server_clear_faults')
  })

  test('a change and a removal through MCP reach the list', async ({ mainPage }) => {
    await callJson('client_update_read_group', { id: goodId, name: 'Feeder', length: 4 })
    await expect(mainPage.getByTestId('group-row-0')).toContainText('Feeder')
    await expect(mainPage.getByTestId('group-row-0')).toContainText('0 to 3')

    await callJson('client_remove_read_group', { id: badId })
    await expect(groupRows(mainPage)).toHaveCount(1)
  })

  test('client_apply_point_table makes the groups the list makes from the mapping', async ({
    mainPage
  }) => {
    await callJson('client_apply_point_table', {
      points: [
        { name: 'Voltage', address: 0, registerType: 'holding_registers', dataType: 'float' },
        { name: 'Current', address: 2, registerType: 'holding_registers', dataType: 'int16' },
        { name: 'Energy', address: 200, registerType: 'holding_registers', dataType: 'int32' }
      ]
    })
    await expect(groupRows(mainPage)).toHaveCount(2)
    const applied = await listedGroups(mainPage)

    await mainPage.getByTestId('group-auto-btn').click()
    await mainPage.getByTestId('group-auto-replace-btn').click()
    await expect(mainPage.getByTestId('group-auto-replace-btn')).toHaveCount(0)

    await expect(async () => expect(await listedGroups(mainPage)).toEqual(applied)).toPass()
  })
})
