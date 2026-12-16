/**
 * A connection the device ends, through the real `ModbusClient`, modbus-serial
 * and its sockets.
 *
 * The device ends it two ways: `end`, which sends a FIN, and
 * `resetAndDestroy`, which sends an RST. modbus-serial's `TcpPort` clears its
 * open flag on the socket's `error` and relays `close` only while that flag is
 * set, so the two reach the client differently, and a fake socket that emits
 * `close` hides the difference.
 *
 * Every test owns its device and its client, so they run concurrently: the
 * reconnect waits 3000 ms and a resumed poll 1000 ms after it.
 */
import net from 'net'
import type { AddressInfo } from 'net'
import { afterAll, describe, expect, it, vi, type TestContext } from 'vitest'
import { emptyReadGroups, type Protocol } from '@shared'
import type { Windows } from '../../windows'
import { AppState } from '../../state'
import { ModbusClient } from '../modbusClient'

/** `_reconnectDelay`, and the second the poll waits after the reconnect. */
const RECONNECT_DELAY = 3000
const RESUME_DELAY = 1000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The port of every socket open modbus-serial started, refused ones included.
 * `tcpport.js` hands `connect` an options object and `telnetport.js` the port
 * number, and every test reads only the port of its own device.
 */
const socketOpens: number[] = []
const originalConnect = net.Socket.prototype.connect
const connect = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (
  this: net.Socket,
  ...args: unknown[]
): net.Socket {
  const [first] = args
  socketOpens.push(typeof first === 'number' ? first : Number((first as { port?: unknown }).port))
  return Reflect.apply(originalConnect, this, args)
})
afterAll(() => connect.mockRestore())

const opensTo = (port: number): number => socketOpens.filter((opened) => opened === port).length

const crc16 = (bytes: Buffer): Buffer => {
  let crc = 0xffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1
  }
  const tail = Buffer.alloc(2)
  tail.writeUInt16LE(crc)
  return tail
}

/** The answer to FC3, every register 0, from the unit id and the quantity asked. */
const fc3Answer = (unitId: number, quantity: number): Buffer =>
  Buffer.concat([Buffer.from([unitId, 3, quantity * 2]), Buffer.alloc(quantity * 2)])

/**
 * A device that answers FC3 in the framing of `protocol`, counts the
 * connections it accepted and the reads each one was sent, and ends them when
 * the test says so.
 */
class Device {
  /** How many reads each accepted connection was sent, in the order accepted. */
  public readsPerConnection: number[] = []
  public port = 0
  private _sockets: net.Socket[] = []
  private _server: net.Server | undefined

  constructor(private _protocol: Protocol) {}

  get accepted(): number {
    return this.readsPerConnection.length
  }

  /** Listens on `port`, or on a port of its own where it is left out. */
  public start = async (onTestFinished: TestContext['onTestFinished'], port = 0): Promise<void> => {
    const server = net.createServer((socket) => {
      const connection = this.readsPerConnection.push(0) - 1
      this._sockets.push(socket)
      socket.on('error', () => {})
      socket.on('data', (data) => {
        // One request per chunk: the client sends the next one after the answer.
        this.readsPerConnection[connection] = (this.readsPerConnection[connection] ?? 0) + 1
        if (this._protocol === 'ModbusTcp') {
          const answer = fc3Answer(data.readUInt8(6), data.readUInt16BE(10))
          const header = Buffer.from(data.subarray(0, 6))
          header.writeUInt16BE(answer.length, 4)
          socket.write(Buffer.concat([header, answer]))
        } else {
          const answer = fc3Answer(data.readUInt8(0), data.readUInt16BE(4))
          socket.write(Buffer.concat([answer, crc16(answer)]))
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
    this._server = server
    onTestFinished(() => this.stop())
  }

  /** Ends every connection with a FIN and stops listening, so the next open is refused. */
  public stop = async (): Promise<void> => {
    const server = this._server
    this._server = undefined
    this.drop('fin')
    if (server) await new Promise((resolve) => server.close(resolve))
  }

  /** Ends every connection it holds: `fin` with `end`, `rst` with `resetAndDestroy`. */
  public drop = (how: 'fin' | 'rst'): void => {
    for (const socket of this._sockets.splice(0)) {
      if (how === 'fin') socket.end()
      else socket.resetAndDestroy()
    }
  }
}

const connectedClient = async (
  protocol: Protocol,
  device: Device,
  onTestFinished: TestContext['onTestFinished']
): Promise<{
  client: ModbusClient
  messages: string[]
  /** How many opens had gone to the device when each message was sent. */
  opensAtMessage: number[]
}> => {
  const appState = new AppState()
  appState.updateRegisterConfig({ timeout: 1000, pollRate: 100 })
  appState.setReadGroups({
    ...emptyReadGroups(),
    holding_registers: [{ id: 'a', name: 'a', address: 0, length: 2, byteOrder: 'ABCD' }]
  })
  const messages: string[] = []
  const opensAtMessage: number[] = []
  const windows = {
    send: (event: string, payload: unknown) => {
      if (event !== 'backend_message') return
      messages.push((payload as { message: string }).message)
      opensAtMessage.push(opensTo(device.port))
    }
  } as unknown as Windows
  const client = new ModbusClient({ appState, windows })
  appState.updateConnectionConfig({
    protocol,
    unitId: 1,
    tcp: { host: '127.0.0.1', options: { port: device.port } }
  })
  onTestFinished(() => client.disconnect())
  await client.connect()
  expect(client.state.connectState).toBe('connected')
  // The client's open can finish before the server's connection handler runs,
  // and a drop before it would end nothing.
  await vi.waitFor(() => expect(device.accepted).toBe(1))
  return { client, messages, opensAtMessage }
}

const TCP_PROTOCOLS: Protocol[] = ['ModbusTcp', 'ModbusRtuOverTcp']

describe.concurrent.each(TCP_PROTOCOLS)('a connection over %s the device ends', (protocol) => {
  it.for<['fin' | 'rst', 'idle' | 'polling']>([
    ['fin', 'idle'],
    ['rst', 'idle'],
    ['fin', 'polling'],
    ['rst', 'polling']
  ])(
    'with a %s while %s, is lost, reconnected once, and polls again where it polled',
    { timeout: RECONNECT_DELAY + RESUME_DELAY + 5000 },
    async ([how, activity], { onTestFinished }) => {
      const device = new Device(protocol)
      await device.start(onTestFinished)
      const { client, messages } = await connectedClient(protocol, device, onTestFinished)
      if (activity === 'polling') {
        client.startPolling()
        await vi.waitFor(() => expect(device.readsPerConnection[0]).toBeGreaterThan(2))
      }

      device.drop(how)

      await vi.waitFor(() => expect(client.state.connectState).toBe('connecting'), {
        timeout: 500,
        interval: 5
      })
      expect(client.state.polling).toBe(false)
      await vi.waitFor(() => expect(client.state.connectState).toBe('connected'), {
        timeout: RECONNECT_DELAY + 1000,
        interval: 20
      })
      // Long enough for a resumed poll to have read, and for a second
      // reconnect flow to have opened a third connection.
      await sleep(RESUME_DELAY + 500)

      expect(device.accepted).toBe(2)
      expect(client.state.connectState).toBe('connected')
      expect(messages.filter((text) => text.startsWith('Connection lost'))).toEqual([
        'Connection lost, reconnecting (1/5)...'
      ])
      expect(messages.filter((text) => text.startsWith('Reconnected'))).toHaveLength(1)
      // A second flow counts a second attempt, though it replaces the first's timer.
      expect(client.health.reconnectAttempt).toBe(1)
      if (activity === 'polling') {
        expect(client.state.polling).toBe(true)
        expect(device.readsPerConnection[1]).toBeGreaterThan(0)
      } else {
        expect(client.state.polling).toBe(false)
        expect(device.readsPerConnection[1]).toBe(0)
      }
    }
  )

  it.for<'idle' | 'polling'>(['idle', 'polling'])(
    'that the app closes while %s, is not reconnected',
    { timeout: RECONNECT_DELAY + 5000 },
    async (activity, { onTestFinished }) => {
      const device = new Device(protocol)
      await device.start(onTestFinished)
      const { client, messages } = await connectedClient(protocol, device, onTestFinished)
      if (activity === 'polling') {
        client.startPolling()
        await vi.waitFor(() => expect(device.readsPerConnection[0]).toBeGreaterThan(2))
      }

      await client.disconnect()
      await sleep(RECONNECT_DELAY + 500)

      expect(device.accepted).toBe(1)
      expect(client.state.connectState).toBe('disconnected')
      expect(client.state.polling).toBe(false)
      expect(messages).toContain('Disconnected from server')
      expect(messages.filter((text) => text.startsWith('Connection'))).toEqual([])
    }
  )
})

describe.concurrent.each(TCP_PROTOCOLS)(
  'a reconnect over %s cancelled between two attempts',
  (protocol) => {
    it(
      'leaves the next connect the user presses failing once, with no retry after it',
      { timeout: 3 * RECONNECT_DELAY + 5000 },
      async ({ onTestFinished }) => {
        const device = new Device(protocol)
        await device.start(onTestFinished)
        const { client, messages } = await connectedClient(protocol, device, onTestFinished)

        await device.stop()
        // The first reconnect goes out 3000 ms after the drop and is refused.
        await vi.waitFor(() => expect(messages).toContain('Reconnecting (2/5)...'), {
          timeout: RECONNECT_DELAY + 1000,
          interval: 20
        })
        await client.disconnect()
        expect(client.state.connectState).toBe('disconnected')
        const opensBefore = opensTo(device.port)

        await client.connect()
        await sleep(2 * RECONNECT_DELAY + 500)

        expect(opensTo(device.port)).toBe(opensBefore + 1)
        expect(client.state.connectState).toBe('disconnected')
        expect(messages.filter((text) => text.startsWith('Reconnecting ('))).toEqual([
          'Reconnecting (2/5)...'
        ])
      }
    )
  }
)

/**
 * Every reconnect message shows the number of the open it announces, so at
 * each one the burst has made one open fewer than the number it shows.
 */
describe.concurrent.each(TCP_PROTOCOLS)('the reconnect attempts over %s', (protocol) => {
  /** Each message with a number, and the reconnect opens made when it was sent. */
  const numbered = (
    messages: string[],
    opensAtMessage: number[]
  ): Array<{ shown: number; opensBefore: number }> =>
    messages.flatMap((text, i) => {
      const shown = /\((\d+)\/5\)\.\.\.$/.exec(text)?.[1]
      return shown === undefined
        ? []
        : [{ shown: Number(shown), opensBefore: (opensAtMessage[i] ?? 0) - 1 }]
    })

  const FIVE_ANNOUNCED = [1, 2, 3, 4, 5].map((shown) => ({ shown, opensBefore: shown - 1 }))

  it(
    'are five opens, one for each number shown, and nothing after giving up',
    { timeout: 7 * RECONNECT_DELAY + 5000 },
    async ({ onTestFinished }) => {
      const device = new Device(protocol)
      await device.start(onTestFinished)
      const { client, messages, opensAtMessage } = await connectedClient(
        protocol,
        device,
        onTestFinished
      )

      await device.stop()
      await vi.waitFor(
        () => expect(messages).toContain('Too many consecutive reconnect attempts, giving up'),
        { timeout: 6 * RECONNECT_DELAY + 1000, interval: 20 }
      )
      await sleep(RECONNECT_DELAY + 500)

      expect(numbered(messages, opensAtMessage)).toEqual(FIVE_ANNOUNCED)
      expect(opensTo(device.port)).toBe(1 + 5)
      expect(client.state.connectState).toBe('disconnected')
    }
  )

  it(
    'connect on the fifth where the device is back for it',
    { timeout: 7 * RECONNECT_DELAY + 5000 },
    async ({ onTestFinished }) => {
      const device = new Device(protocol)
      await device.start(onTestFinished)
      const { client, messages, opensAtMessage } = await connectedClient(
        protocol,
        device,
        onTestFinished
      )

      await device.stop()
      await vi.waitFor(() => expect(messages).toContain('Reconnecting (5/5)...'), {
        timeout: 5 * RECONNECT_DELAY + 1000,
        interval: 20
      })
      await device.start(onTestFinished, device.port)
      await vi.waitFor(() => expect(client.state.connectState).toBe('connected'), {
        timeout: RECONNECT_DELAY + 1000,
        interval: 20
      })

      expect(numbered(messages, opensAtMessage)).toEqual(FIVE_ANNOUNCED)
      expect(opensTo(device.port)).toBe(1 + 5)
      expect(messages.at(-1)).toMatch(/^Reconnected over /)
    }
  )
})
