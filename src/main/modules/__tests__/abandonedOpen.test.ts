/**
 * A connect that ends without connecting, through the real `ModbusClient`,
 * modbus-serial and its sockets.
 *
 * The open is held up in its DNS lookup, which this file answers when the test
 * says so. modbus-serial's connect timeout is the socket's idle timeout, and it
 * fires during the lookup without ending it, so an answer that comes after the
 * timeout still opens the socket unless something destroyed it.
 */
import dns from 'dns'
import net from 'net'
import type { AddressInfo } from 'net'
import ModbusRTU from 'modbus-serial'
import { SerialPortMock } from 'serialport'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyReadGroups, type Protocol } from '@shared'
import type { Windows } from '../../windows'
import { AppState } from '../../state'
import { ModbusClient, type RawWriteRequest } from '../modbusClient'

/** `connect` sets 3000 ms on the socket, and this is what a test waits beyond it. */
const CONNECT_TIMEOUT = 3000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let cleanUps: Array<() => Promise<unknown>> = []

/** A device that records every byte it is sent, and echoes it, which answers FC5. */
class Device {
  public received: Buffer[] = []
  public accepted = 0
  public port = 0
  private _sockets: net.Socket[] = []

  public start = async (): Promise<void> => {
    const server = net.createServer((socket) => {
      this.accepted++
      this._sockets.push(socket)
      socket.on('error', () => {})
      socket.on('data', (data) => {
        this.received.push(data)
        socket.write(data)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
    cleanUps.push(async () => {
      for (const socket of this._sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    })
  }

  /** Ends every connection this device accepted, from its own end. */
  public dropAll = (): void => {
    for (const socket of this._sockets) socket.destroy()
  }
}

/** A port on 127.0.0.1 that nothing listens on. */
const closedPort = async (): Promise<number> => {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

/**
 * Hostnames whose lookup waits for the test, each answering 127.0.0.1.
 *
 * Installed after every listener of a test is up, because `server.listen` on a
 * host looks it up through the same `dns.lookup`.
 */
const heldLookups = (): {
  hold: (hostname: string) => void
  release: (hostname: string) => void
  asked: (hostname: string) => boolean
} => {
  const lookup = dns.lookup
  const held = new Set<string>()
  const waiting = new Map<string, () => void>()
  const asked = new Set<string>()
  const answer = (options: unknown, callback: (...args: unknown[]) => void): void => {
    if ((options as { all?: boolean } | undefined)?.all) {
      callback(null, [{ address: '127.0.0.1', family: 4 }])
    } else callback(null, '127.0.0.1', 4)
  }
  vi.spyOn(dns, 'lookup').mockImplementation(((
    hostname: string,
    options: unknown,
    callback?: (...args: unknown[]) => void
  ) => {
    const done = callback ?? (options as (...args: unknown[]) => void)
    if (!hostname.endsWith('.invalid')) {
      return (lookup as (...args: unknown[]) => void)(hostname, options, callback)
    }
    asked.add(hostname)
    if (held.has(hostname)) waiting.set(hostname, () => answer(options, done))
    else answer(options, done)
  }) as unknown as typeof dns.lookup)
  return {
    hold: (hostname): void => {
      held.add(hostname)
    },
    release: (hostname): void => {
      held.delete(hostname)
      waiting.get(hostname)?.()
      waiting.delete(hostname)
    },
    asked: (hostname): boolean => asked.has(hostname)
  }
}

const aClient = (
  protocol: Protocol
): { client: ModbusClient; appState: AppState; messages: string[] } => {
  const appState = new AppState()
  appState.updateRegisterConfig({ timeout: 1000 })
  appState.setReadGroups(emptyReadGroups())
  const messages: string[] = []
  const windows = {
    send: (event: string, payload: unknown) => {
      if (event === 'backend_message') messages.push((payload as { message: string }).message)
    }
  } as unknown as Windows
  const client = new ModbusClient({ appState, windows })
  appState.updateConnectionConfig({ protocol, unitId: 1 })
  cleanUps.unshift(() => client.disconnect())
  return { client, appState, messages }
}

const aim = (appState: AppState, host: string, port: number): void =>
  appState.updateConnectionConfig({ tcp: { host, options: { port } } })

/** FC5, coil 7, on: `01 05 00 07 ff 00` in every framing. */
const WRITE_COIL_7: RawWriteRequest = { type: 'coils', address: 7, values: [true], single: true }

/** How many FC5 requests for coil 7 a device was sent, in either framing. */
const coilWrites = (device: Device): number => {
  const bytes = Buffer.concat(device.received)
  const request = Buffer.from([0x01, 0x05, 0x00, 0x07, 0xff, 0x00])
  let count = 0
  for (let at = bytes.indexOf(request); at !== -1; at = bytes.indexOf(request, at + 1)) count++
  return count
}

beforeEach(() => {
  cleanUps = []
})

afterEach(async () => {
  for (const cleanUp of cleanUps) await cleanUp()
  cleanUps = []
  vi.restoreAllMocks()
})

const TCP_PROTOCOLS: Protocol[] = ['ModbusTcp', 'ModbusRtuOverTcp']

describe.each(TCP_PROTOCOLS)('the endpoint a connect over %s abandoned', (protocol) => {
  /**
   * Connect to A, held in its lookup, and leave that connect by `leave`. Then
   * let A's lookup answer, which is when an open nothing destroyed connects.
   */
  const abandonA = async (
    leave: 'timeout' | 'cancel'
  ): Promise<{ a: Device; client: ModbusClient; appState: AppState; messages: string[] }> => {
    const a = new Device()
    await a.start()
    const lookups = heldLookups()
    const { client, appState, messages } = aClient(protocol)
    aim(appState, 'a.invalid', a.port)
    lookups.hold('a.invalid')

    const connecting = client.connect()
    await vi.waitFor(() => expect(lookups.asked('a.invalid')).toBe(true))
    if (leave === 'timeout') {
      await connecting
      expect(client.state.connectState).toBe('disconnected')
    } else {
      await client.disconnect()
      expect(client.state.connectState).toBe('disconnected')
    }
    lookups.release('a.invalid')
    // Long enough for an open nothing destroyed to reach A and send it the write.
    await sleep(200)
    return { a, client, appState, messages }
  }

  it.each(['timeout', 'cancel'] as const)(
    'gets no write once the client is connected to B, after a %s',
    async (leave) => {
      const { a, client, appState, messages } = await abandonA(leave)
      const b = new Device()
      await b.start()

      aim(appState, '127.0.0.1', b.port)
      await client.connect()
      const outcome = await client.writeRaw(WRITE_COIL_7)

      expect({ a: coilWrites(a), b: coilWrites(b) }).toEqual({ a: 0, b: 1 })
      expect(outcome).toEqual({ written: true, error: undefined })
      expect(a.accepted).toBe(0)
      expect(client.state.connectState).toBe('connected')
      expect(messages).not.toContain('Already connected')
    },
    CONNECT_TIMEOUT + 5000
  )

  it.each(['timeout', 'cancel'] as const)(
    'gets no write when B cannot be reached either, after a %s',
    async (leave) => {
      const { a, client, appState, messages } = await abandonA(leave)

      aim(appState, '127.0.0.1', await closedPort())
      await client.connect()
      const outcome = await client.writeRaw(WRITE_COIL_7)

      expect(coilWrites(a)).toBe(0)
      expect(outcome).toEqual({ written: false, reason: 'not_connected' })
      expect(a.accepted).toBe(0)
      expect(client.state.connectState).toBe('disconnected')
      expect(messages).not.toContain('Already connected')
    },
    CONNECT_TIMEOUT + 5000
  )
})

describe.each(TCP_PROTOCOLS)('a connect over %s cancelled while it opens', (protocol) => {
  it('settles, saying it was cancelled, and the next connect goes ahead', async () => {
    const a = new Device()
    const b = new Device()
    await a.start()
    await b.start()
    const lookups = heldLookups()
    const { client, appState } = aClient(protocol)
    aim(appState, 'a.invalid', a.port)
    lookups.hold('a.invalid')

    let settled = false
    void client.connect().then(() => {
      settled = true
    })
    await vi.waitFor(() => expect(lookups.asked('a.invalid')).toBe(true))
    await client.disconnect()
    // Well inside the 3000 ms the socket's own timeout would take.
    await vi.waitFor(() => expect(settled).toBe(true), { timeout: 500, interval: 5 })

    expect(client.lastConnectError).toBe('The connect was cancelled')
    expect(client.state.connectState).toBe('disconnected')
    aim(appState, '127.0.0.1', b.port)
    await client.connect()
    expect(client.state.connectState).toBe('connected')
  })
})

describe.each(TCP_PROTOCOLS)(
  'a connect over %s started as soon as a cancel returns',
  (protocol) => {
    /**
     * A, cancelled. B, started on the cancel's return and held in its lookup.
     * C, asked for while B opens. Whatever the cancelled connect releases or
     * closes after B has started is B's.
     */
    it('keeps the next connect its own, and refuses a third while it opens', async () => {
      const a = new Device()
      const b = new Device()
      const c = new Device()
      await a.start()
      await b.start()
      await c.start()
      const lookups = heldLookups()
      const { client, appState } = aClient(protocol)
      aim(appState, 'a.invalid', a.port)
      lookups.hold('a.invalid')
      lookups.hold('b.invalid')

      void client.connect()
      await vi.waitFor(() => expect(lookups.asked('a.invalid')).toBe(true))
      await client.disconnect()
      aim(appState, 'b.invalid', b.port)
      const connectingB = client.connect()
      await vi.waitFor(() => expect(lookups.asked('b.invalid')).toBe(true))

      aim(appState, '127.0.0.1', c.port)
      await client.connect()
      aim(appState, 'b.invalid', b.port)
      lookups.release('b.invalid')
      await connectingB
      const outcome = await client.writeRaw(WRITE_COIL_7)

      expect({ a: coilWrites(a), b: coilWrites(b), c: coilWrites(c) }).toEqual({ a: 0, b: 1, c: 0 })
      expect(outcome).toEqual({ written: true, error: undefined })
      expect(c.accepted).toBe(0)
      expect(client.state.connectState).toBe('connected')
      expect(client.lastConnectError).toBe('Still finishing the connect you cancelled')
    })
  }
)

describe('a reconnect whose open timed out', () => {
  it(
    'opens a connection of its own on the next attempt rather than taking the late one',
    async () => {
      const a = new Device()
      await a.start()
      const lookups = heldLookups()
      const { client, appState, messages } = aClient('ModbusTcp')
      aim(appState, 'a.invalid', a.port)
      await client.connect()
      expect(client.state.connectState).toBe('connected')
      await vi.waitFor(() => expect(a.accepted).toBe(1))

      lookups.hold('a.invalid')
      a.dropAll()
      // The first reconnect goes out after 3000 ms and times out 3000 ms later.
      await vi.waitFor(() => expect(messages).toContain('TCP Connection Timed Out'), {
        timeout: 3000 + CONNECT_TIMEOUT + 1000,
        interval: 20
      })
      lookups.release('a.invalid')
      await vi.waitFor(() => expect(client.state.connectState).toBe('connected'), {
        timeout: 3000 + 1000,
        interval: 20
      })

      const outcome = await client.writeRaw(WRITE_COIL_7)

      expect(outcome).toEqual({ written: true, error: undefined })
      expect(coilWrites(a)).toBe(1)
      // The first connect, and the second reconnect. The late one never opened.
      expect(a.accepted).toBe(2)
      expect(messages).not.toContain('Already connected')
    },
    3000 + CONNECT_TIMEOUT + 3000 + 5000
  )
})

describe('a serial connect whose open failed', () => {
  it('leaves the next connect, to a port that is there, writing to that port once', async () => {
    const path = '/dev/abandoned-open'
    SerialPortMock.binding.createPort(path, { echo: true, record: true })
    cleanUps.push(async () => SerialPortMock.binding.reset())
    const opened: Array<Awaited<ReturnType<typeof SerialPortMock.binding.open>>> = []
    const binding = {
      ...SerialPortMock.binding,
      open: async (
        options: Parameters<typeof SerialPortMock.binding.open>[0]
      ): ReturnType<typeof SerialPortMock.binding.open> => {
        const port = await SerialPortMock.binding.open(options)
        opened.push(port)
        return port
      }
    }
    const connect = ModbusRTU.prototype.connectRTUBuffered
    vi.spyOn(ModbusRTU.prototype, 'connectRTUBuffered').mockImplementation(function (
      this: ModbusRTU,
      ...[target, options]: Parameters<typeof connect>
    ) {
      return connect.call(this, target, Object.assign({}, options, { binding }))
    } as typeof connect)
    const { client, appState } = aClient('ModbusRtu')

    appState.updateConnectionConfig({ rtu: { com: '/dev/not-there' } })
    await client.connect()
    expect(client.state.connectState).toBe('disconnected')

    appState.updateConnectionConfig({ rtu: { com: path } })
    await client.connect()
    const outcome = await client.writeRaw(WRITE_COIL_7)

    expect(opened.map((port) => port.recording.toString('hex'))).toEqual(['01050007ff003dfb'])
    expect(outcome).toEqual({ written: true, error: undefined })
  })
})
