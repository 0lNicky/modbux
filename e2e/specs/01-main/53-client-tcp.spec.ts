import { createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { test, expect, resetApp } from '../../fixtures/electron-app'
import { navigateToClient, selectRegisterType, disconnectClient } from '../../fixtures/helpers'

const client = new Client({ name: 'tcp-test', version: '1' })
const call = async (name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[])[0]?.text ?? ''
  expect(result.isError, text).toBeFalsy()
  return JSON.parse(text)
}

const requests: number[][] = []
let peer: Socket
let hold = false
let release: (() => void) | undefined
const server = createServer((socket) => {
  peer = socket
  let pending = Buffer.alloc(0)
  socket.on('data', (data) => {
    pending = Buffer.concat([pending, data])
    while (pending.length >= 12) {
      const frame = pending.subarray(0, 12)
      pending = pending.subarray(12)
      const address = frame.readUInt16BE(8)
      const count = frame.readUInt16BE(10)
      requests.push([address, count])
      const reply = Buffer.alloc(9 + count * 2)
      frame.copy(reply, 0, 0, 8)
      reply.writeUInt16BE(3 + count * 2, 4)
      reply[8] = count * 2
      for (let i = 0; i < count; i++) reply.writeUInt16BE(42, 9 + 2 * i)
      if (hold)
        release = (): void => {
          socket.write(reply)
        }
      else socket.write(reply)
    }
  })
})

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('TCP port unavailable')
  const status = await mainPage.evaluate(() => window.api.setMcpEnabled(true))
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://127.0.0.1:15502/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${status.token}` } }
    })
  )
  await navigateToClient(mainPage)
  await selectRegisterType(mainPage, 'Holding Registers')
  await mainPage.getByTestId('tcp-host-input').locator('input').fill('127.0.0.1')
  await mainPage.getByTestId('tcp-port-input').locator('input').fill(String(address.port))
  await call('client_connect')
})

test.afterAll(async ({ mainPage }) => {
  await client.close()
  await disconnectClient(mainPage)
  await mainPage.evaluate(() => window.api.setMcpEnabled(false))
  peer?.destroy()
  server.close()
})

test('one poll chain resumes after a manual Read across the reconnect timer', async ({
  mainPage
}) => {
  await call('client_add_read_group', {
    registerType: 'holding_registers',
    address: 0,
    length: 1,
    name: 'Meter'
  })
  await call('client_start_polling')
  await expect.poll(() => requests.length).toBeGreaterThan(0)
  const reconnect = once(server, 'connection')
  peer.destroy()
  await reconnect
  requests.length = 0
  hold = true
  await mainPage.getByTestId('read-btn').click()
  await expect.poll(() => requests.length).toBe(1)
  await mainPage.waitForTimeout(1500)
  expect(requests).toEqual([[0, 1]])
  hold = false
  release?.()
  await expect.poll(() => requests.length, { intervals: [50] }).toBe(3)
  await call('client_stop_polling')
  expect(requests).toEqual([
    [0, 1],
    [0, 1],
    [0, 1]
  ])
})
