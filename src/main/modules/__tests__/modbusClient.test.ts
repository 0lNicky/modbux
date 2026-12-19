/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  byteOrderFlags,
  createRegisters,
  emptyReadGroups,
  groupsFromToolbarRange,
  isNumberRegister,
  PROTOCOL_LABELS,
  type ByteOrder,
  type Protocol,
  type RawTransaction,
  type ReadGroup,
  type ReadGroupResult,
  type RegisterType,
  type WriteParameters
} from '@shared'
import type { Windows } from '../../windows'
import { AppState } from '../../state'

// Track event handlers registered on the mock ModbusRTU client
let clientEventHandlers: Record<string, (...args: unknown[]) => void> = {}

/**
 * Fire what the client registered, or fail naming the handler that is missing.
 *
 * Reaching through the record with `?.()` would turn a client that registered
 * nothing into a test that quietly does nothing and still passes.
 */
const fireClientEvent = (event: 'close' | 'error', ...args: unknown[]): void => {
  const handler = clientEventHandlers[event]
  if (!handler) throw new Error(`no '${event}' handler registered`)
  handler(...args)
}

type ConnectName = 'connectTCP' | 'connectTelnet' | 'connectRTUBuffered'

/** What each connect was handed, copied before the library wrote into it. */
let handedOver: Partial<Record<ConnectName, { target: string; options: unknown }>> = {}

/**
 * Keep a copy of the options a connect was handed, then write into them the way
 * the library does.
 *
 * `apis/connection.js` assigns into the caller's own object before it
 * constructs the port: `connectTCP` and `connectTelnet` write
 * `options.timeout`, and `connectRTUBuffered` writes `options.platformOptions`
 * while the `RTUBufferedPort` constructor writes `options.autoOpen`. A mock
 * that writes nothing lets a caller hand over its own state unseen.
 *
 * The copy is what the shape assertions read, because a recorded argument is a
 * reference and carries those writes by the time they run.
 */
const recordConnect = (
  name: ConnectName,
  target: string,
  options: Record<string, unknown>,
  writes: Record<string, unknown>
): void => {
  handedOver[name] = { target, options: { ...options } }
  Object.assign(options, writes)
}

/**
 * A `ModbusRTU`, with the handlers registered on this one kept beside it.
 *
 * `clientEventHandlers` holds what the newest client registered, which is what
 * every test firing an event on the live connection wants. A client the app
 * abandons keeps answering to its own `handlers`, and that record is the only
 * way to ask whether it still speaks.
 */
const createMockModbusRTU = () => ({
  isOpen: false,
  handlers: {} as Record<string, (...args: unknown[]) => void>,
  on: vi.fn(function (
    this: { handlers: Record<string, (...args: unknown[]) => void> },
    event: string,
    handler: (...args: unknown[]) => void
  ) {
    clientEventHandlers[event] = handler
    this.handlers[event] = handler
    return this
  }),
  removeAllListeners: vi.fn(function (this: {
    handlers: Record<string, (...args: unknown[]) => void>
  }) {
    this.handlers = {}
    clientEventHandlers = {}
  }),
  setTimeout: vi.fn(),
  setID: vi.fn(),
  connectTCP: vi.fn(async (host: string, options: Record<string, unknown>) => {
    recordConnect('connectTCP', host, options, { timeout: 3000 })
  }),
  connectRTUBuffered: vi.fn(async (path: string, options: Record<string, unknown>) => {
    recordConnect('connectRTUBuffered', path, options, {
      autoOpen: false,
      platformOptions: { vmin: 5, vtime: 0 }
    })
  }),
  connectTelnet: vi.fn(async (host: string, options: Record<string, unknown>) => {
    recordConnect('connectTelnet', host, options, { timeout: 3000 })
  }),
  // A port that closes reads shut by the time it calls back, on every transport.
  close: vi.fn(function (this: { isOpen: boolean }, cb: () => void) {
    this.isOpen = false
    cb()
  }),
  destroy: vi.fn((cb: () => void) => cb()),
  readCoils: vi.fn().mockResolvedValue(undefined),
  readDiscreteInputs: vi.fn().mockResolvedValue(undefined),
  readInputRegisters: vi.fn().mockResolvedValue(undefined),
  readHoldingRegisters: vi.fn().mockResolvedValue(undefined),
  writeFC5: vi.fn(),
  writeFC6: vi.fn(),
  writeFC15: vi.fn(),
  writeFC16: vi.fn(),
  _transactions: {} as Record<string, unknown>,
  // The port modbus-serial files transactions against. `open` sets this to 1
  // on every transport; only a TCP or UDP port increments it, which is what
  // `serialPort()` below switches off.
  _port: { _transactionIdWrite: 1 },
  isDebugEnabled: false
})

let mockModbusRTU = createMockModbusRTU()

/** Every client constructed since the last `beforeEach`, oldest first. */
let modbusInstances: Array<ReturnType<typeof createMockModbusRTU>> = []

vi.mock('modbus-serial', () => {
  // Must use `function` (not arrow) so it can be called with `new`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const MockCtor: any = vi.fn().mockImplementation(function () {
    // A client per construction, because the one the disconnect timeout
    // replaces has to stay distinguishable from the one replacing it.
    mockModbusRTU = createMockModbusRTU()
    modbusInstances.push(mockModbusRTU)
    return mockModbusRTU
  })
  MockCtor.getPorts = vi.fn().mockResolvedValue([])
  return { default: MockCtor }
})

import { ModbusClient } from '../modbusClient'
import ModbusRTU from 'modbus-serial'

/** When a mock was first called, or a failure naming the one that never ran. */
const firstCallOrder = (
  mock: { mock: { invocationCallOrder: number[] } },
  name: string
): number => {
  const [order] = mock.mock.invocationCallOrder
  if (order === undefined) throw new Error(`${name} was never called`)
  return order
}

/**
 * What the renderer would have received, in the order it would have received it.
 *
 * Electron structured-clones a payload on its way to a window, so the mock does
 * too. Keeping the argument keeps a live reference, and `_sendClientState` sends
 * `this._clientState` itself, so an assertion on an earlier send would read that
 * state as it is now rather than as it was.
 */
let sentToWindows: any[][] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let addressedTo: any[][] = []

const createMockWindows = (): Windows =>
  ({
    // The addressee is recorded apart from the payload, because who a message
    // reached is its own question. `undefined` there is every window.
    send: vi.fn((event: string, payload: unknown, to?: unknown) => {
      sentToWindows.push([event, structuredClone(payload)])
      addressedTo.push([to, event])
    })
  }) as unknown as Windows

/** A register group. `aBitGroup` is the one for coils and discrete inputs. */
const aGroup = (
  id: string,
  address: number,
  length: number,
  byteOrder: ByteOrder = 'ABCD'
): ReadGroup => ({ id, name: id, address, length, byteOrder })

const aBitGroup = (id: string, address: number, length: number): ReadGroup => ({
  id,
  name: id,
  address,
  length
})

describe('ModbusClient', () => {
  let client: ModbusClient
  let windows: Windows
  let appState: AppState

  beforeEach(() => {
    vi.useFakeTimers()
    clientEventHandlers = {}
    modbusInstances = []
    handedOver = {}
    mockModbusRTU = createMockModbusRTU()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(ModbusRTU as any).getPorts.mockReset()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(ModbusRTU as any).getPorts.mockResolvedValue([])
    sentToWindows = []
    addressedTo = []
    portIncrementsKey = true
    windows = createMockWindows()
    appState = new AppState()
    client = new ModbusClient({ appState, windows })
    askFor('holding_registers', 0, 10)
  })

  /** One group and no other, so a read is this one request. */
  const askFor = (
    type: RegisterType,
    address: number,
    length: number,
    byteOrder?: ByteOrder
  ): void =>
    appState.setReadGroups({
      ...emptyReadGroups(),
      [type]: [
        isNumberRegister(type)
          ? aGroup('default', address, length, byteOrder)
          : aBitGroup('default', address, length)
      ]
    })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** Connect over TCP and leave the port open, which `isOpen` is read for. */
  const connectClient = async () => {
    mockModbusRTU.connectTCP.mockImplementation(
      async (host: string, options: Record<string, unknown>) => {
        recordConnect('connectTCP', host, options, { timeout: 3000 })
        mockModbusRTU.isOpen = true
      }
    )
    await client.connect()
  }

  const getWindowCalls = (event: string) => sentToWindows.filter((call) => call[0] === event)

  /**
   * The nth client the app constructed, or a failure naming the one that was
   * never built. Index 0 is the client `ModbusClient`'s constructor takes, and
   * index 1 the one the disconnect timeout puts in its place.
   */
  const constructedClient = (index: number) => {
    const instance = modbusInstances[index]
    if (!instance) throw new Error(`no client was constructed at index ${index}`)
    return instance
  }

  /** Fire an event on one client, or fail naming the handler it does not have. */
  const fireOn = (
    client: ReturnType<typeof createMockModbusRTU>,
    event: 'close' | 'error',
    ...args: unknown[]
  ): void => {
    const handler = client.handlers[event]
    if (!handler) throw new Error(`that client has no '${event}' handler`)
    handler(...args)
  }

  const getLastClientState = () => {
    const calls = getWindowCalls('client_state')
    return calls.at(-1)?.[1]
  }

  // Helper: create a mock transaction for _logTransaction
  const createMockTransaction = (address = 0, length = 10) => ({
    nextAddress: 1,
    nextDataAddress: address,
    nextCode: 3,
    nextLength: length,
    _timeoutFired: false,
    request: Buffer.from([0x01, 0x03, 0x00, address, 0x00, length]),
    responses: [Buffer.from([0x01, 0x03, length * 2, 0x00, 0x64])]
  })

  /** False once a test asks for a serial port, which does not move the key. */
  let portIncrementsKey = true

  /**
   * Make the port a serial one, which is only ever the key standing still.
   *
   * `open` sets `_transactionIdWrite` to 1 for every transport, so the mock
   * starts where a serial port stays. Only `tcpport.js`,
   * `tcprtubufferedport.js` and `udpport.js` go on to increment it, and
   * `rtubufferedport.js` never names the field.
   */
  const serialPort = (): void => {
    portIncrementsKey = false
  }

  /**
   * File a transaction the way modbus-serial does.
   *
   * `writeFCx` files under the port's current write id and the port increments
   * it once the buffer is out, so a request filed here takes the key the client
   * read before the call.
   */
  const fileTransaction = (transaction: RawTransaction = createMockTransaction()): string => {
    const key = String(mockModbusRTU._port._transactionIdWrite)
    mockModbusRTU._transactions = { ...mockModbusRTU._transactions, [key]: transaction }
    if (portIncrementsKey) mockModbusRTU._port._transactionIdWrite += 1
    return key
  }

  // Helper: setup read mocks that return valid data and populate _transactions
  const setupHoldingRegisterReadMock = (data: number[] = [100]) => {
    const buf = Buffer.alloc(data.length * 2)
    data.forEach((v, i) => buf.writeUInt16BE(v, i * 2))
    mockModbusRTU.readHoldingRegisters.mockImplementation(
      async (address: number, length: number) => {
        fileTransaction(createMockTransaction(address, length))
        return { data, buffer: buf }
      }
    )
  }

  /**
   * Hold every read of one kind open until the test lets it answer.
   *
   * A poll chain is only observable while its read is in flight: that is where
   * a second `startPolling` finds it and where `stopPolling` leaves it holding
   * no timer handle.
   */
  const gateTheReads = (method: 'readHoldingRegisters' | 'readCoils' = 'readHoldingRegisters') => {
    const gates: Array<() => void> = []
    mockModbusRTU[method].mockImplementation(
      () =>
        new Promise((resolve) => {
          gates.push(() => resolve({ data: [100], buffer: Buffer.from([0x00, 0x64]) }))
        })
    )
    return {
      resolveAll: (): void => {
        gates.forEach((gate) => gate())
      }
    }
  }

  describe('initial state', () => {
    it('starts in disconnected state', () => {
      expect(client.state.connectState).toBe('disconnected')
      expect(client.state.polling).toBe(false)
      expect(client.state.scanningUnitIds).toBe(false)
      expect(client.state.scanningRegisters).toBe(false)
    })
  })

  describe('connect', () => {
    it('transitions to connecting then connected on TCP success', async () => {
      await connectClient()

      expect(handedOver.connectTCP).toEqual({
        target: '192.168.1.10',
        options: { port: 502 }
      })

      expect(getLastClientState().connectState).toBe('connected')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].variant === 'success')).toBe(true)
    })

    // The client view never leaves the main window, so broadcasting put a
    // connection error in the server window too while the two were split.
    it('sends its messages to the main window', async () => {
      mockModbusRTU.connectTCP.mockRejectedValue(new Error('Connection refused'))

      await client.connect()

      const to = addressedTo.filter(([, event]) => event === 'backend_message').map(([t]) => t)
      expect(to.length).toBeGreaterThan(0)
      expect(new Set(to)).toEqual(new Set(['main']))
    })

    it('transitions to disconnected on connection failure', async () => {
      mockModbusRTU.connectTCP.mockRejectedValue(new Error('Connection refused'))

      await client.connect()

      expect(getLastClientState().connectState).toBe('disconnected')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].variant === 'error')).toBe(true)
    })

    it('keeps the reason a connect failed for a caller in main', async () => {
      mockModbusRTU.connectTCP.mockRejectedValue(new Error('Connection refused'))

      await client.connect()

      const errors = getWindowCalls('backend_message').filter((m) => m[1].variant === 'error')
      expect(client.lastConnectError).toBe(errors.at(-1)?.[1].message)
      expect(client.lastConnectError).toContain('Connection refused')
    })

    it('forgets the reason once a connect succeeds', async () => {
      mockModbusRTU.connectTCP.mockRejectedValueOnce(new Error('Connection refused'))
      await client.connect()

      await client.connect()

      expect(getLastClientState().connectState).toBe('connected')
      expect(client.lastConnectError).toBeUndefined()
    })

    it('uses RTU when protocol is ModbusRtu', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })

      await client.connect()

      expect(mockModbusRTU.connectRTUBuffered).toHaveBeenCalled()
      expect(mockModbusRTU.connectTCP).not.toHaveBeenCalled()
    })

    it('uses encapsulated RTU over TCP (raw RTU frames via connectTelnet) when protocol is ModbusRtuOverTcp', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtuOverTcp' })

      await client.connect()

      // connectTelnet sends the RTU frame (with CRC) unchanged over TCP.
      // connectTCP / connectTcpRTUBuffered would speak MBAP (plain Modbus TCP).
      expect(handedOver.connectTelnet).toEqual({
        target: '192.168.1.10',
        options: { port: 502 }
      })
      expect(mockModbusRTU.connectTCP).not.toHaveBeenCalled()
      expect(mockModbusRTU.connectRTUBuffered).not.toHaveBeenCalled()
    })

    it('keeps the tcp options it read out of the connect it made', async () => {
      await connectClient()

      expect(appState.connectionConfig.tcp.options).toEqual({ port: 502 })
    })

    it('keeps the serial options it read out of the connect it made', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })

      await client.connect()

      expect(appState.connectionConfig.rtu.options).toEqual({
        baudRate: '9600',
        dataBits: 8,
        stopBits: 1,
        parity: 'none'
      })
    })

    /**
     * A connect the user cancelled while the port was still opening.
     *
     * The open resolves after `disconnect` has run, which is the whole case:
     * on a socat pty the app reported "Connected over Modbus RTU" and left the
     * button on Disconnect.
     */
    const cancelDuringOpen = async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      let finishOpen = (): void => {}
      mockModbusRTU.connectRTUBuffered.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishOpen = (): void => {
              mockModbusRTU.isOpen = true
              resolve()
            }
          })
      )

      const connecting = client.connect()
      await client.disconnect()
      finishOpen()
      await connecting
    }

    it('reports nothing for a connect that was cancelled while opening', async () => {
      await cancelDuringOpen()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message.includes('Connected over'))).toBe(false)
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('closes the port a cancelled connect opened', async () => {
      await cancelDuringOpen()

      expect(mockModbusRTU.close).toHaveBeenCalled()
    })

    /**
     * Connect, Cancel, Connect, with the first open still in flight.
     *
     * The cancel sets 'disconnected' as it returns, so the button is a live
     * Connect again while the first port is still opening. `ModbusRTU` holds
     * one port at a time, so a second attempt would put its port in the slot
     * the first one is about to close.
     */
    it('refuses a connect while an earlier one is still opening', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      let finishOpen = (): void => {}
      mockModbusRTU.connectRTUBuffered.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishOpen = (): void => {
              mockModbusRTU.isOpen = true
              resolve()
            }
          })
      )

      const connecting = client.connect()
      await client.disconnect()
      await client.connect()

      expect(mockModbusRTU.connectRTUBuffered).toHaveBeenCalledTimes(1)

      finishOpen()
      await connecting

      expect(getLastClientState().connectState).toBe('disconnected')
    })

    /**
     * The refusal has to hold until the port is let go, not until the close is
     * asked for. The next connect opens the same path, and a serial port that
     * is still closing refuses that open.
     */
    it('refuses a connect until the cancelled one has released its port', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      let finishOpen = (): void => {}
      mockModbusRTU.connectRTUBuffered.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finishOpen = (): void => {
              mockModbusRTU.isOpen = true
              resolve()
            }
          })
      )
      let finishClose = (): void => {}
      mockModbusRTU.close.mockImplementation((callback: () => void) => {
        // `SerialPort.isOpen` is `(port?.isOpen ?? false) && !this.closing` and
        // `close()` sets `closing` before it does anything, so the port reads
        // shut from the call rather than from the callback. That is why the
        // `isOpen` guard in `connect` does not cover this window.
        mockModbusRTU.isOpen = false
        finishClose = (): void => callback()
      })

      const connecting = client.connect()
      await client.disconnect()
      finishOpen()
      await vi.advanceTimersByTimeAsync(0)

      await client.connect()
      expect(mockModbusRTU.connectRTUBuffered).toHaveBeenCalledTimes(1)

      finishClose()
      await connecting

      const retry = client.connect()
      await vi.advanceTimersByTimeAsync(0)
      expect(mockModbusRTU.connectRTUBuffered).toHaveBeenCalledTimes(2)
      finishOpen()
      await retry
    })

    /**
     * Connect, Cancel, Connect over a socket, with the first open never settling.
     *
     * `ModbusRTU.destroy` calls `TcpPort.destroy()` and `TelnetPort.destroy()`
     * with no argument, and each assigns that `undefined` over the callback the
     * pending open waits on, so the open never resolves or rejects. Measured at
     * modbus-serial 8.0.25 against 10.255.255.1: ten seconds after the destroy
     * the promise had not settled. A refusal waiting on that open lasts until
     * the app restarts.
     */
    it.each([
      ['ModbusTcp', 'connectTCP'],
      ['ModbusRtuOverTcp', 'connectTelnet']
    ] as const)(
      'lets %s connect again after a cancel the socket open never answers',
      async (protocol, method) => {
        appState.updateConnectionConfig({ protocol })
        mockModbusRTU[method].mockImplementationOnce(() => new Promise<void>(() => {}))

        void client.connect()
        await client.disconnect()
        await client.connect()

        expect(mockModbusRTU[method]).toHaveBeenCalledTimes(2)
        expect(getLastClientState().connectState).toBe('connected')
      }
    )

    /**
     * The window runs the commands main sends it one at a time, and a
     * `client_connect` waits on this promise, so one that never settles holds
     * every command after it.
     */
    it.each([
      ['ModbusTcp', 'connectTCP'],
      ['ModbusRtuOverTcp', 'connectTelnet']
    ] as const)(
      'settles a %s connect the cancel cut off, saying it was cancelled',
      async (protocol, method) => {
        appState.updateConnectionConfig({ protocol })
        mockModbusRTU[method].mockImplementationOnce(() => new Promise<void>(() => {}))

        let settled = false
        void client.connect().then(() => {
          settled = true
        })
        await client.disconnect()
        await vi.advanceTimersByTimeAsync(0)

        expect(settled).toBe(true)
        expect(client.lastConnectError).toBe('The connect was cancelled')
        expect(getLastClientState().connectState).toBe('disconnected')
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).not.toContain(
          'The connect was cancelled'
        )
      }
    )

    /**
     * The protocol field can change while the client is disconnected, which a
     * cancel leaves it in with the cancelled open still on its way. What a
     * disconnect does with that open is the attempt's to say, not the field's.
     */
    it('lets a disconnect after a cancelled serial open return once the field says TCP', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      mockModbusRTU.connectRTUBuffered.mockImplementation(() => new Promise<void>(() => {}))

      void client.connect()
      await client.disconnect()
      appState.updateConnectionConfig({ protocol: 'ModbusTcp' })
      let returned = false
      void client.disconnect().then(() => {
        returned = true
      })
      await vi.advanceTimersByTimeAsync(0)

      expect(returned).toBe(true)
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('settles a cancelled TCP open once the field says RTU, and takes the next connect', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusTcp' })
      mockModbusRTU.connectTCP.mockImplementationOnce(() => new Promise<void>(() => {}))

      let settled = false
      void client.connect().then(() => {
        settled = true
      })
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      await client.disconnect()
      await vi.advanceTimersByTimeAsync(0)
      await client.connect()

      expect(settled).toBe(true)
      expect(mockModbusRTU.connectRTUBuffered).toHaveBeenCalledTimes(1)
    })

    it('says a serial connect the cancel cut off was cancelled once its port is let go', async () => {
      await cancelDuringOpen()

      expect(client.lastConnectError).toBe('The connect was cancelled')
      expect(mockModbusRTU.close).toHaveBeenCalled()
    })

    it('emits "Already connected" warning if client is open', async () => {
      mockModbusRTU.isOpen = true

      await client.connect()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Already connected')).toBe(true)
    })

    it('sets unitId and timeout before connecting', async () => {
      appState.updateConnectionConfig({ unitId: 42 })

      await client.connect()

      expect(mockModbusRTU.setID).toHaveBeenCalledWith(42)
      expect(mockModbusRTU.setTimeout).toHaveBeenCalledWith(3000)
    })

    it('humanizes serial port errors', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      mockModbusRTU.connectRTUBuffered.mockRejectedValue(new Error('file not found'))

      await client.connect()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message.includes('not found or not available'))).toBe(true)
    })

    it('emits "Reconnected" message naming the transport', async () => {
      await connectClient()
      // Simulate connection loss — isOpen goes false
      mockModbusRTU.isOpen = false
      fireClientEvent('close')

      // The reconnect will call connect() which calls connectTCP
      // connectTCP mock still resolves and sets isOpen = true
      await vi.advanceTimersByTimeAsync(3500)

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Reconnected over Modbus TCP')).toBe(true)
    })

    it.each([
      ['ModbusTcp', 'Connected over Modbus TCP'],
      ['ModbusRtuOverTcp', 'Connected over RTU over TCP'],
      ['ModbusRtu', 'Connected over Modbus RTU']
    ])('names the transport in the connect message for %s', async (protocol, expected) => {
      appState.updateConnectionConfig({ protocol: protocol as Protocol })

      await client.connect()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === expected)).toBe(true)
    })

    it('resets consecutive reconnects after 10s stability', async () => {
      await connectClient()
      // Advance past the 10s reconnect reset timeout
      await vi.advanceTimersByTimeAsync(11000)

      // Trigger close events — counter was reset so it starts fresh
      fireClientEvent('close')
      expect(getLastClientState().connectState).toBe('connecting')
    })
  })

  /**
   * Both windows load the same renderer, so the split out server window holds
   * `client.zustand` too and persists it to the same key. An event delivered
   * there writes its frozen copy over what the main window stored.
   */
  describe('the window a client event reaches', () => {
    it('addresses every one of them to the main window', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100, 200])
      await client.read()

      const unitIdScan = client.scanUnitIds({
        range: [5, 6],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await unitIdScan

      const registerScan = client.scanRegisters({
        addressRange: [50, 69],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await registerScan

      expect(new Set(addressedTo.map(([, event]) => event))).toEqual(
        new Set([
          'backend_message',
          'client_state',
          'scan_started',
          'register_data',
          'transaction',
          'scan_unit_id_result',
          'read_group_result',
          'connection_health',
          'scan_progress'
        ])
      )
      expect(new Set(addressedTo.map(([to]) => to))).toEqual(new Set(['main']))
    })
  })

  describe('disconnect', () => {
    it('transitions through disconnecting to disconnected', async () => {
      await connectClient()
      await client.disconnect()

      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('emits warning when already disconnected', async () => {
      mockModbusRTU.isOpen = false

      await client.disconnect()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Already disconnected')).toBe(true)
    })

    it('stops polling on disconnect', async () => {
      await connectClient()

      client.startPolling()
      // Allow the async _poll chain to settle
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(true)

      await client.disconnect()
      expect(client.state.polling).toBe(false)
    })

    it('leaves a later disconnect alone when the port it dropped calls back late', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      const openOnConnect = async () => {
        mockModbusRTU.isOpen = true
      }
      mockModbusRTU.connectRTUBuffered.mockImplementation(openOnConnect)
      await client.connect()
      let lateClose = (): void => {}
      mockModbusRTU.close.mockImplementation((callback: () => void) => {
        lateClose = callback
      })
      const first = client.disconnect()
      await vi.advanceTimersByTimeAsync(5500)
      await first

      // The client the timeout put in place, connected and then disconnected
      // with a close that hangs as well.
      mockModbusRTU.connectRTUBuffered.mockImplementation(openOnConnect)
      await client.connect()
      expect(getLastClientState().connectState).toBe('connected')
      mockModbusRTU.close.mockImplementation(() => {})
      let secondReturned = false
      void client.disconnect().then(() => {
        secondReturned = true
      })
      await vi.advanceTimersByTimeAsync(1000)
      lateClose()
      await vi.advanceTimersByTimeAsync(4500)

      expect(secondReturned).toBe(true)
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('destroys client on timeout when close hangs', async () => {
      await connectClient()
      // Make close never call its callback
      mockModbusRTU.close.mockImplementation(() => {})

      const disconnectPromise = client.disconnect()
      // Advance past the 5s disconnect timeout
      await vi.advanceTimersByTimeAsync(5500)
      await disconnectPromise

      expect(constructedClient(0).destroy).toHaveBeenCalled()
      const messages = getWindowCalls('backend_message')
      // Over TCP `destroy` does destroy the socket, so the message says so.
      expect(
        messages.some((m) => m[1].message === 'Disconnect timeout, the connection was dropped')
      ).toBe(true)
    })

    it('names the port it dropped, not the protocol field, when the disconnect times out', async () => {
      await connectClient()
      mockModbusRTU.close.mockImplementation(() => {})
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })

      const disconnecting = client.disconnect()
      await vi.advanceTimersByTimeAsync(5500)
      await disconnecting

      const messages = getWindowCalls('backend_message').map((m) => m[1].message)
      expect(messages).toContain('Disconnect timeout, the connection was dropped')
    })

    it('says a serial port may stay open when the disconnect times out', async () => {
      appState.updateConnectionConfig({ protocol: 'ModbusRtu' })
      mockModbusRTU.connectRTUBuffered.mockImplementation(async () => {
        mockModbusRTU.isOpen = true
      })
      await client.connect()
      mockModbusRTU.close.mockImplementation(() => {})

      const disconnectPromise = client.disconnect()
      await vi.advanceTimersByTimeAsync(5500)
      await disconnectPromise

      const messages = getWindowCalls('backend_message')
      expect(
        messages.some(
          (m) => m[1].message === 'Disconnect timeout, the port may stay open until ModKit closes'
        )
      ).toBe(true)
    })

    /**
     * A client the app stops holding keeps its port, and on a serial port it
     * keeps modbus-serial's close relay too: `RTUBufferedPort` declares no
     * `destroy`, so `ModbusRTU.destroy` only calls back. Left listening, that
     * port reports its own close as a connection lost on the connection that
     * replaced it.
     */
    it('leaves the client it abandons with a sink, and the one replacing it listening', async () => {
      await connectClient()
      mockModbusRTU.close.mockImplementation(() => {})

      const disconnectPromise = client.disconnect()
      await vi.advanceTimersByTimeAsync(5500)
      await disconnectPromise

      // An `error` listener and nothing else: modbus-serial's `_onError` emits
      // on the client, `destroy` leaves that relay on a serial port, and an
      // `error` with no listener is what Node throws on.
      expect(Object.keys(constructedClient(0).handlers)).toEqual(['error'])
      expect(Object.keys(constructedClient(1).handlers).sort()).toEqual(['close', 'error'])

      const before = getWindowCalls('backend_message').length
      fireOn(constructedClient(0), 'error', new Error('the port faulted'))
      expect(getWindowCalls('backend_message').length).toBe(before)
    })

    // `clientEventHandlers` holds the newest registration, so emptying it
    // first is what makes the two below see the registration itself.
    it('re-registers its handlers on the client the timeout replaces', async () => {
      await connectClient()
      mockModbusRTU.close.mockImplementation(() => {})

      clientEventHandlers = {}
      const disconnectPromise = client.disconnect()
      await vi.advanceTimersByTimeAsync(5500)
      await disconnectPromise

      expect(Object.keys(clientEventHandlers).sort()).toEqual(['close', 'error'])

      // And they still do the work: a close on the replacement reconnects.
      mockModbusRTU.isOpen = false
      await connectClient()
      fireClientEvent('close')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message.includes('Connection lost, reconnecting'))).toBe(
        true
      )
    })

    it('leaves the handlers alone when close answers in time', async () => {
      await connectClient()

      clientEventHandlers = {}
      await client.disconnect()

      expect(Object.keys(clientEventHandlers)).toEqual([])
    })

    it('handles disconnect error', async () => {
      await connectClient()
      mockModbusRTU.close.mockImplementation(() => {
        throw new Error('close error')
      })

      await client.disconnect()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].variant === 'error')).toBe(true)
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('skips "Already disconnected" when was in connecting state', async () => {
      await connectClient()
      // Simulate connection loss — triggers reconnect, state becomes 'connecting'
      mockModbusRTU.isOpen = false
      fireClientEvent('close')
      expect(getLastClientState().connectState).toBe('connecting')

      // Disconnect while in 'connecting' state
      ;(windows.send as ReturnType<typeof vi.fn>).mockClear()
      await client.disconnect()

      // Should NOT emit "Already disconnected" because we were connecting
      const messages = getWindowCalls('backend_message')
      expect(messages.every((m) => m[1].message !== 'Already disconnected')).toBe(true)
    })
  })

  // `modbus-serial` adds "(retry request again later)" to exception 11, and the
  // spec says the target is usually not there, which is also what ModKit's own
  // server means by it: a unit it does not host. Filed upstream as
  // yaacov/node-modbus-serial#631.
  describe('the text of exception 11', () => {
    const LIBRARY =
      'Modbus exception 11: Gateway target device failed to respond (retry request again later)'
    const SPEC =
      'Modbus exception 11: Gateway target device failed to respond (device is usually not present on the network)'

    it('reaches the status as the spec says it', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockRejectedValue(
        Object.assign(new Error(LIBRARY), { modbusCode: 11 })
      )

      await client.read()

      expect(client.groupStatuses.default?.message).toBe(SPEC)
    })

    it('leaves an error with no message to say Connection error', async () => {
      await connectClient()

      fireClientEvent('error', {})

      const messages = getWindowCalls('backend_message').map((message) => message[1].message)
      expect(messages).toContain('Connection error')
    })

    it('leaves exception 6, where retrying is the point', async () => {
      await connectClient()
      const busy = 'Modbus exception 6: Slave device busy (retry request again later)'
      mockModbusRTU.readHoldingRegisters.mockRejectedValue(
        Object.assign(new Error(busy), { modbusCode: 6 })
      )

      await client.read()

      expect(client.groupStatuses.default?.message).toBe(busy)
    })
  })

  describe('auto-reconnect', () => {
    it('schedules reconnect on close event', async () => {
      await connectClient()

      fireClientEvent('close')

      expect(getLastClientState().connectState).toBe('connecting')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message.includes('reconnecting'))).toBe(true)
    })

    /**
     * The second between a reconnect and the resume it schedules.
     *
     * The resume goes through `startPolling`, which refuses while anything
     * owns the client and says so. A user pressing Read in that second got a
     * warning about a poll they never asked for, and the resume cleared its
     * own memory on the next line, so nothing tried again.
     */
    describe('the poll a reconnect resumes', () => {
      const dropAndReconnect = async (): Promise<void> => {
        mockModbusRTU.isOpen = false
        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3500)
      }

      it('is resumed when the client is idle', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(100)

        await dropAndReconnect()
        await vi.advanceTimersByTimeAsync(1100)

        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it('does not start an idle client after reconnect', async () => {
        await connectClient()
        await dropAndReconnect()
        await vi.advanceTimersByTimeAsync(3000)
        expect(client.state.polling).toBe(false)
      })

      it.each(['resume', 'stop', 'disconnect'])(
        'waits for the read before resuming unless cancelled: %s',
        async (action) => {
          await connectClient()
          setupHoldingRegisterReadMock([100])
          client.startPolling()
          await vi.advanceTimersByTimeAsync(100)

          // The reconnect lands at 3000 ms and schedules the resume 1000 after
          // it, so this stops 900 ms short of the resume with the poll already
          // ended by the drop.
          mockModbusRTU.isOpen = false
          fireClientEvent('close')
          await vi.advanceTimersByTimeAsync(3100)
          expect(client.state.polling).toBe(false)

          const gated = gateTheReads()
          void client.read()
          await vi.advanceTimersByTimeAsync(0)
          expect(client.state.reading).toBe(true)

          await vi.advanceTimersByTimeAsync(1000)

          expect(client.state.polling).toBe(false)
          expect(getWindowCalls('backend_message').map((m) => m[1].message)).not.toContain(
            'Cannot poll during another read'
          )

          if (action === 'stop') client.stopPolling()
          if (action === 'disconnect') await client.disconnect()
          setupHoldingRegisterReadMock()
          mockModbusRTU.readHoldingRegisters.mockClear()
          gated.resolveAll()
          await vi.advanceTimersByTimeAsync(2000)
          expect(client.state.polling).toBe(action === 'resume')
          expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(
            action === 'resume' ? 2 : 0
          )
          client.stopPolling()
        }
      )
    })

    it('gives up after max consecutive reconnects', async () => {
      await connectClient()

      // Let the initial 10s reconnect-reset timer expire so it doesn't interfere
      await vi.advanceTimersByTimeAsync(11000)

      // Five drops arm the five attempts, and the sixth finds none left.
      for (let i = 0; i < 6; i++) {
        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3500)
      }

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message.includes('Too many consecutive reconnect'))).toBe(
        true
      )
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    /**
     * A reconnect whose open fails.
     *
     * A pulled USB cable fails every open until it is plugged back in, and a
     * failed open fires no `close` to schedule the next attempt.
     */
    describe('a reconnect whose open fails', () => {
      const GONE = 'No such file or directory, cannot open /dev/tty.usbmodem144301'
      const messageTexts = (): string[] =>
        getWindowCalls('backend_message').map((m) => String(m[1].message))

      const dropWithDeviceGone = async (): Promise<void> => {
        await connectClient()
        await vi.advanceTimersByTimeAsync(11000)
        mockModbusRTU.isOpen = false
        mockModbusRTU.connectTCP.mockRejectedValue(new Error(GONE))
        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3500)
      }

      it('tries again, and stays connecting', async () => {
        await dropWithDeviceGone()
        const attempts = mockModbusRTU.connectTCP.mock.calls.length

        await vi.advanceTimersByTimeAsync(3000)

        expect(mockModbusRTU.connectTCP.mock.calls.length).toBe(attempts + 1)
        expect(getLastClientState().connectState).toBe('connecting')
        const messages = getWindowCalls('backend_message').map((m) => m[1])
        expect(messages).toContainEqual(
          expect.objectContaining({ message: GONE, variant: 'error' })
        )
        expect(messages).toContainEqual(
          expect.objectContaining({ message: 'Reconnecting (2/5)...', variant: 'warning' })
        )
      })

      it('connects when the device is back', async () => {
        await dropWithDeviceGone()
        mockModbusRTU.connectTCP.mockImplementation(async () => {
          mockModbusRTU.isOpen = true
        })

        await vi.advanceTimersByTimeAsync(3000)

        expect(getLastClientState().connectState).toBe('connected')
        expect(messageTexts()).toContain('Reconnected over Modbus TCP')
      })

      it('gives up at the limit, and a manual connect after it starts afresh', async () => {
        await dropWithDeviceGone()
        await vi.advanceTimersByTimeAsync(3000 * 5)

        expect(messageTexts()).toContain('Too many consecutive reconnect attempts, giving up')
        expect(getLastClientState().connectState).toBe('disconnected')
        const attempts = mockModbusRTU.connectTCP.mock.calls.length
        await vi.advanceTimersByTimeAsync(10000)
        expect(mockModbusRTU.connectTCP.mock.calls.length).toBe(attempts)

        await connectClient()
        expect(getLastClientState().connectState).toBe('connected')
        expect(messageTexts().at(-1)).toBe('Connected over Modbus TCP')
      })

      it('counts on through the second the last connect was vouched for', async () => {
        await connectClient()
        mockModbusRTU.isOpen = false
        mockModbusRTU.connectTCP.mockRejectedValue(new Error(GONE))
        // The drop lands inside the ten seconds after the connect, so the
        // stability timer is still pending when the burst starts.
        await vi.advanceTimersByTimeAsync(5000)
        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3000 * 6)

        const retries = messageTexts().filter((text) => text.startsWith('Reconnecting ('))
        expect(retries).toEqual([2, 3, 4, 5].map((n) => `Reconnecting (${n}/5)...`))
        expect(messageTexts()).toContain('Too many consecutive reconnect attempts, giving up')
      })

      it('leaves a connect the user pressed failing once, with no retry', async () => {
        mockModbusRTU.connectTCP.mockRejectedValue(new Error(GONE))

        await client.connect()
        await vi.advanceTimersByTimeAsync(10000)

        expect(mockModbusRTU.connectTCP.mock.calls.length).toBe(1)
        expect(getLastClientState().connectState).toBe('disconnected')
        expect(messageTexts()).toContain(GONE)
      })

      it('leaves a connect the user pressed failing once after a cancel between two attempts', async () => {
        await dropWithDeviceGone()
        expect(messageTexts()).toContain('Reconnecting (2/5)...')
        await client.disconnect()
        expect(getLastClientState().connectState).toBe('disconnected')
        const attempts = mockModbusRTU.connectTCP.mock.calls.length
        const retries = messageTexts().filter((text) => text.startsWith('Reconnecting ('))

        await client.connect()
        await vi.advanceTimersByTimeAsync(3000 * 2 + 500)

        expect(mockModbusRTU.connectTCP.mock.calls.length).toBe(attempts + 1)
        expect(getLastClientState().connectState).toBe('disconnected')
        expect(messageTexts().filter((text) => text.startsWith('Reconnecting ('))).toEqual(retries)
        expect(client.health.reconnectAttempt).toBe(0)
      })
    })

    /**
     * The number a reconnect message shows, against the opens that go out.
     *
     * Each open records the number the window showed last when it went out, so
     * a number shown with no open behind it, or an open nobody was shown, makes
     * the two lists differ.
     */
    describe.each([
      ['a TCP device that stays gone', 'ModbusTcp', 'connectTCP'],
      ['a serial port that stays unplugged', 'ModbusRtu', 'connectRTUBuffered']
    ] as const)('the attempts against %s', (_name, protocol, connectName) => {
      const GONE = 'No such file or directory, cannot open /dev/tty.usbmodem144301'
      const messageTexts = (): string[] =>
        getWindowCalls('backend_message').map((m) => String(m[1].message))
      const shownNumber = (): number | undefined => {
        const shown = messageTexts()
          .map((text) => /\((\d+)\/5\)\.\.\.$/.exec(text)?.[1])
          .filter((number) => number !== undefined)
        return shown.length === 0 ? undefined : Number(shown.at(-1))
      }

      /** Connect, let the 10 s stability timer run out, and fail every open from here. */
      const connectThenFailEveryOpen = async (): Promise<Array<number | undefined>> => {
        appState.updateConnectionConfig({ protocol })
        mockModbusRTU[connectName].mockImplementation(async () => {
          mockModbusRTU.isOpen = true
        })
        await client.connect()
        expect(getLastClientState().connectState).toBe('connected')
        await vi.advanceTimersByTimeAsync(11000)
        mockModbusRTU.isOpen = false
        // The replacement client opens the same unplugged device. Share its
        // open behavior while keeping the abandoned instance's events separate.
        if (protocol === 'ModbusRtu') {
          const open = mockModbusRTU.connectRTUBuffered
          vi.mocked(ModbusRTU).mockImplementationOnce(function () {
            mockModbusRTU = createMockModbusRTU()
            mockModbusRTU.connectRTUBuffered = open
            modbusInstances.push(mockModbusRTU)
            return mockModbusRTU as unknown as ModbusRTU
          })
        }
        const shownAtEachOpen: Array<number | undefined> = []
        mockModbusRTU[connectName].mockImplementation(async () => {
          shownAtEachOpen.push(shownNumber())
          throw new Error(GONE)
        })
        return shownAtEachOpen
      }

      it('makes one open for every number shown, five in all, and then gives up', async () => {
        const shownAtEachOpen = await connectThenFailEveryOpen()

        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3000 * 5 + 500)

        expect(shownAtEachOpen).toEqual([1, 2, 3, 4, 5])
        expect(messageTexts().filter((text) => /\(\d+\/5\)/.test(text))).toEqual([
          'Connection lost, reconnecting (1/5)...',
          'Reconnecting (2/5)...',
          'Reconnecting (3/5)...',
          'Reconnecting (4/5)...',
          'Reconnecting (5/5)...'
        ])
        expect(messageTexts().at(-1)).toBe('Too many consecutive reconnect attempts, giving up')
        expect(getLastClientState().connectState).toBe('disconnected')
        expect(client.health.reconnectAttempt).toBe(0)

        await vi.advanceTimersByTimeAsync(3000 * 3)
        expect(shownAtEachOpen).toHaveLength(5)
        expect(vi.getTimerCount()).toBe(0)
      })

      it('connects on the fifth attempt where that one opens', async () => {
        const shownAtEachOpen = await connectThenFailEveryOpen()
        mockModbusRTU[connectName].mockImplementation(async () => {
          shownAtEachOpen.push(shownNumber())
          if (shownAtEachOpen.length < 5) throw new Error(GONE)
          mockModbusRTU.isOpen = true
        })

        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3000 * 5 + 500)

        expect(shownAtEachOpen).toEqual([1, 2, 3, 4, 5])
        expect(getLastClientState().connectState).toBe('connected')
        expect(messageTexts()).toContain(`Reconnected over ${PROTOCOL_LABELS[protocol]}`)
        expect(messageTexts()).not.toContain('Too many consecutive reconnect attempts, giving up')
      })
    })

    /**
     * A drop with a request out or waiting.
     *
     * The drop wakes whoever waits for that request, and each finds the
     * connection gone while the reconnect is armed. The state stays
     * `connecting` then, because the reconnect is what decides how it ends.
     */
    describe('a request that finds the connection gone', () => {
      const aCoilWrite: WriteParameters = { address: 5, type: 'coils', value: [true], single: true }
      let connectsBefore: number
      let statesBefore: number

      const drop = (): void => {
        connectsBefore = mockModbusRTU.connectTCP.mock.calls.length
        statesBefore = getWindowCalls('client_state').length
        mockModbusRTU.isOpen = false
        fireClientEvent('close')
      }
      const reconnects = (): number => mockModbusRTU.connectTCP.mock.calls.length - connectsBefore
      /** Every connect state the window was told since the drop, without repeats. */
      const statesSince = (): string[] =>
        getWindowCalls('client_state')
          .slice(statesBefore)
          .map((call) => String(call[1].connectState))
          .filter((state, index, all) => state !== all[index - 1])
      const messages = (): string[] =>
        getWindowCalls('backend_message').map((call) => String(call[1].message))

      /** Up to the reconnect, the state stands still. Past it, nothing is left armed. */
      const expectOneReconnect = async (): Promise<void> => {
        await vi.advanceTimersByTimeAsync(2900)
        expect(reconnects()).toBe(0)
        expect(statesSince()).toEqual(['connecting'])

        setupHoldingRegisterReadMock([100])
        await vi.advanceTimersByTimeAsync(200)
        expect(statesSince()).toEqual(['connecting', 'connected'])
        await vi.advanceTimersByTimeAsync(15000)
        expect(reconnects()).toBe(1)
        expect(statesSince()).toEqual(['connecting', 'connected'])
      }

      const pollWithAReadOut = async (): Promise<void> => {
        await connectClient()
        gateTheReads()
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
      }

      it('a write that waits for the poll is not sent', async () => {
        await pollWithAReadOut()
        const written = client.write(aCoilWrite)
        drop()

        expect(await written).toEqual({ written: false, reason: 'not_connected' })
        expect(messages()).toContain('Cannot write, not connected')
        await expectOneReconnect()
        expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()
        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it('a write on the wire reads nothing back', async () => {
        await connectClient()
        askFor('coils', 0, 10)
        const written = client.write(aCoilWrite)
        drop()

        expect(await written).toEqual({
          written: true,
          error: 'The connection closed before the device answered'
        })
        expect(mockModbusRTU.readCoils).not.toHaveBeenCalled()
        expect(messages()).not.toContain('Cannot read, not connected')
        await expectOneReconnect()
        expect(client.state.polling).toBe(false)
      })

      it('a write on the wire during a poll leaves the poll to resume', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
        const written = client.write({
          address: 0,
          type: 'holding_registers',
          value: 1,
          dataType: 'uint16',
          single: true
        })
        drop()
        await written

        await expectOneReconnect()
        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it.each([
        [
          'register',
          () => client.scanRegisters({ addressRange: [50, 51], length: 1, timeout: 1000 })
        ],
        [
          'unit id',
          () =>
            client.scanUnitIds({
              range: [5, 6],
              address: 60,
              length: 1,
              registerTypes: ['holding_registers'],
              timeout: 1000
            })
        ]
      ])('a %s scan that waits for the poll gives the client up', async (_kind, scan) => {
        await pollWithAReadOut()
        const scanned = scan()
        drop()

        expect(await scanned).toEqual({ scanned: false, reason: 'not_connected' })
        expect(messages()).toContain('Cannot scan, not connected')
        expect(getLastClientState()).toMatchObject({
          scanningRegisters: false,
          scanningUnitIds: false
        })
        await expectOneReconnect()
        // The scan ended the poll, so there is none to resume.
        expect(client.state.polling).toBe(false)
        expect(await scan()).toMatchObject({ scanned: true, stopped: false })
      })

      it.each([
        ['with its read out', 0],
        ['between two rounds', 1]
      ])('a poll dropped %s resumes after the reconnect', async (_case, answered) => {
        await connectClient()
        if (answered) setupHoldingRegisterReadMock([100])
        else gateTheReads()
        appState.updateRegisterConfig({ pollRate: 1000 })
        client.startPolling()
        await vi.advanceTimersByTimeAsync(10)
        drop()

        expect(getLastClientState().polling).toBe(false)
        await expectOneReconnect()
        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it.each([
        ['read', () => client.read()],
        ['write', () => client.write(aCoilWrite)],
        ['scan', () => client.scanRegisters({ addressRange: [0, 1], length: 1, timeout: 100 })]
      ])('a %s asked for during the reconnect is refused', async (verb, ask) => {
        await connectClient()
        drop()

        expect(await ask()).toMatchObject({ reason: 'not_connected' })
        expect(messages()).toContain(`Cannot ${verb}, not connected`)
        await expectOneReconnect()
      })

      it('a poll asked for during the reconnect leaves the one that is owed', async () => {
        await pollWithAReadOut()
        drop()
        await vi.advanceTimersByTimeAsync(50)
        client.startPolling()
        expect(client.state.polling).toBe(false)

        await expectOneReconnect()
        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it('a poll owed through a second drop resumes after the second reconnect', async () => {
        await pollWithAReadOut()
        drop()
        // Reconnected at 3000, and the resume is due at 4000.
        await vi.advanceTimersByTimeAsync(3500)
        expect(client.state.connectState).toBe('connected')
        drop()

        await expectOneReconnect()
        expect(client.state.polling).toBe(true)
        client.stopPolling()
      })

      it('a poll stopped before it resumes stays stopped', async () => {
        await pollWithAReadOut()
        drop()
        await vi.advanceTimersByTimeAsync(3500)
        client.stopPolling()
        await vi.advanceTimersByTimeAsync(5000)

        expect(client.state.polling).toBe(false)
      })

      it.each([
        ['while the reconnect is armed', 100],
        ['in the second before the poll resumes', 3500]
      ])('a Disconnect %s leaves nothing armed', async (_case, after) => {
        await pollWithAReadOut()
        const written = client.write(aCoilWrite)
        drop()
        await written
        await vi.advanceTimersByTimeAsync(after)
        const connects = mockModbusRTU.connectTCP.mock.calls.length

        await client.disconnect()
        expect(getLastClientState().connectState).toBe('disconnected')
        const sent = getWindowCalls('client_state').length
        await vi.advanceTimersByTimeAsync(20000)

        expect(mockModbusRTU.connectTCP.mock.calls.length).toBe(connects)
        expect(getWindowCalls('client_state').length).toBe(sent)
        expect(client.state).toMatchObject({ connectState: 'disconnected', polling: false })
      })

      /** The reconnect's open never settles, as a socket `destroy` ended does not. */
      it('a Disconnect while the reconnect is opening ends it', async () => {
        await pollWithAReadOut()
        drop()
        mockModbusRTU.connectTCP.mockImplementation(() => new Promise<void>(() => {}))
        await vi.advanceTimersByTimeAsync(3500)
        expect(reconnects()).toBe(1)

        await client.disconnect()
        await vi.advanceTimersByTimeAsync(20000)

        expect(reconnects()).toBe(1)
        expect(mockModbusRTU.destroy).toHaveBeenCalledTimes(1)
        expect(client.lastConnectError).toBe('The connect was cancelled')
        expect(client.state).toMatchObject({ connectState: 'disconnected', polling: false })
      })

      it('a poll is not resumed by a later connection', async () => {
        await pollWithAReadOut()
        drop()
        await client.disconnect()
        await connectClient()
        drop()

        await expectOneReconnect()
        expect(client.state.polling).toBe(false)
      })

      it('giving up leaves no reconnect armed', async () => {
        await connectClient()
        // Each attempt must actually reconnect before the next distinct loss.
        for (let i = 0; i < 5; i++) {
          drop()
          await vi.advanceTimersByTimeAsync(3000)
          expect(client.state.connectState).toBe('connected')
        }
        drop()
        expect(messages()).toContain('Too many consecutive reconnect attempts, giving up')
        await vi.advanceTimersByTimeAsync(20000)

        expect(reconnects()).toBe(0)
        expect(client.state.connectState).toBe('disconnected')
      })

      // The error event reports the disconnect and leaves the poll to find it.
      it('a poll ends once an error has disconnected the client', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(10)
        fireClientEvent('error', new Error('socket hang up'))
        await vi.advanceTimersByTimeAsync(5000)

        expect(getLastClientState()).toMatchObject({ connectState: 'disconnected', polling: false })
      })
    })

    it('does not reconnect after deliberate disconnect', async () => {
      await connectClient()
      await client.disconnect()

      // Clear call history to only track events after this point
      ;(windows.send as ReturnType<typeof vi.fn>).mockClear()

      fireClientEvent('close')

      // Should stay disconnected
      expect(getLastClientState().connectState).toBe('disconnected')
    })

    it('resets consecutive reconnects after successful manual connect', async () => {
      await connectClient()
      expect(getLastClientState().connectState).toBe('connected')
    })

    it('does not emit duplicate reconnecting message when timeout already exists', async () => {
      await connectClient()
      await vi.advanceTimersByTimeAsync(11000)

      // Trigger two close events quickly
      fireClientEvent('close')
      fireClientEvent('close')

      const messages = getWindowCalls('backend_message')
      const reconnectMessages = messages.filter((m) => m[1].message.includes('reconnecting'))
      // First close emits reconnecting, second should suppress it (reconnectTimeout already set)
      expect(reconnectMessages.length).toBe(1)
      expect(client.health.reconnectAttempt).toBe(1)
    })
  })

  describe('close event edge cases', () => {
    // ! Coverage-only: exercises close handler when auto-reconnect is exhausted
    it('emits "Connection closed unexpectedly" when auto-reconnect is disabled', async () => {
      await connectClient()
      // Disable auto-reconnect by exhausting reconnects: five attempts, and a sixth drop
      await vi.advanceTimersByTimeAsync(11000)
      for (let i = 0; i < 6; i++) {
        fireClientEvent('close')
        await vi.advanceTimersByTimeAsync(3500)
      }

      // Now auto-reconnect is disabled. Trigger another close.
      ;(windows.send as ReturnType<typeof vi.fn>).mockClear()
      fireClientEvent('close')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Connection closed unexpectedly')).toBe(true)
    })
  })

  describe('polling', () => {
    it('sets polling state on startPolling', async () => {
      await connectClient()

      client.startPolling()
      // Allow the async _poll chain to settle
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(true)

      client.stopPolling()
    })

    it('stopPollingAndWait returns only after the poll read in flight has answered', async () => {
      await connectClient()
      const gate = gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)

      let settled = false
      const stopped = client.stopPollingAndWait().then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(false)
      expect(settled).toBe(false)

      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(100)
      await stopped
      expect(settled).toBe(true)
    })

    it('stopPollingAndWait cancels the poll a reconnect has scheduled to resume', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      mockModbusRTU.isOpen = false
      fireClientEvent('close')
      // The reconnect lands at 3000 ms and schedules the resume 1000 after it.
      await vi.advanceTimersByTimeAsync(3100)

      await client.stopPollingAndWait()
      await vi.advanceTimersByTimeAsync(2000)

      expect(client.state.polling).toBe(false)
    })

    it('startPollingWhenSettled waits for the read of a stopped poll, then starts', async () => {
      await connectClient()
      const gate = gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      client.stopPolling()

      const started = client.startPollingWhenSettled()
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(false)
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)

      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(100)
      expect(await started).toBe(true)
      expect(client.state.polling).toBe(true)
      client.stopPolling()
    })

    it('a window stop cancels an MCP start waiting on an older poll', async () => {
      await connectClient()
      const gate = gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      client.stopPolling()
      const started = client.startPollingWhenSettled()
      client.startPolling()
      client.stopPolling()
      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(100)
      expect(await started).toBe(false)
      expect(client.state.polling).toBe(false)
    })

    it('a stop that comes while a start waits cancels the start', async () => {
      await connectClient()
      const gate = gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      client.stopPolling()

      const started = client.startPollingWhenSettled()
      const stopped = client.stopPollingAndWait()
      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(100)
      await stopped

      expect(await started).toBe(false)
      expect(client.state.polling).toBe(false)
    })

    it('stopPollingAndWait waits for every read, not only the newest chain', async () => {
      await connectClient()
      const gates: Array<() => void> = []
      mockModbusRTU.readHoldingRegisters.mockImplementation(
        () =>
          new Promise((resolve) => {
            gates.push(() => resolve({ data: [100], buffer: Buffer.from([0x00, 0x64]) }))
          })
      )
      // Chain A, stopped, then chain B started from the window while A's read is
      // out. B's read waits for A's.
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      client.stopPolling()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      expect(gates).toHaveLength(1)

      let settled = false
      const stopped = client.stopPollingAndWait().then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(100)
      expect(settled).toBe(false)

      gates[0]?.()
      await vi.advanceTimersByTimeAsync(100)
      await stopped
      expect(settled).toBe(true)
      // B was stopped before its turn came, so it asked for nothing.
      expect(gates).toHaveLength(1)
    })

    it('clears polling state on stopPolling', async () => {
      await connectClient()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(true)

      client.stopPolling()
      expect(client.state.polling).toBe(false)
    })

    it('emits warning when trying to read while polling', async () => {
      await connectClient()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)

      await client.read()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot read during a poll')).toBe(true)

      client.stopPolling()
    })

    it('emits warning when trying to read during a unit id scan', async () => {
      await connectClient()
      gateTheReads()

      client.scanUnitIds({
        range: [5, 6],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(client.state.scanningUnitIds).toBe(true)

      await client.read()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot read during a unit id scan')).toBe(true)

      client.stopScanningUnitIds()
    })

    it('polls repeatedly at configured rate', async () => {
      await connectClient()
      setupHoldingRegisterReadMock()

      client.startPolling()
      // Default pollRate is 1000ms
      await vi.advanceTimersByTimeAsync(3500)

      client.stopPolling()

      // Should have polled multiple times
      expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBeGreaterThanOrEqual(3)
    })

    it('arms no next read when polling has been stopped mid-cycle', async () => {
      await connectClient()
      const gates = gateTheReads()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)

      // The read is in flight, so the chain holds no timer handle to clear.
      client.stopPolling()
      gates.resolveAll()
      await vi.advanceTimersByTimeAsync(2000)

      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)
    })

    it('starts no second read when startPolling is called while a read is in flight', async () => {
      await connectClient()
      gateTheReads()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)

      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)
    })

    it('leaves one chain when a stop and a start land during a read', async () => {
      await connectClient()
      const gates = gateTheReads()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      // The first chain cannot take its read back, so the second one waits for
      // it, and what the first must not leave behind is a chain of its own.
      client.stopPolling()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)

      gates.resolveAll()
      await vi.advanceTimersByTimeAsync(0)
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(2)
      gates.resolveAll()
      await vi.advanceTimersByTimeAsync(1000)

      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(3)

      client.stopPolling()
    })
  })

  describe('scanning', () => {
    it('stopScanningUnitIds sets flag to false', () => {
      client.stopScanningUnitIds()
      expect(client.state.scanningUnitIds).toBe(false)
    })

    it('stopScanningRegisters sets flag to false', () => {
      client.stopScanningRegisters()
      expect(client.state.scanningRegisters).toBe(false)
    })

    it('scanUnitIds stops polling and scans', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(true)

      const scanPromise = client.scanUnitIds({
        range: [5, 6],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(client.state.polling).toBe(false)
      const results = getWindowCalls('scan_unit_id_result')
      expect(results.map((c) => c[1].id)).toEqual([5, 6])
    })

    it('scanRegisters stops polling and scans', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([0])

      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)
      expect(client.state.polling).toBe(true)

      // The poll reads address 0 for 10 registers, so a scan that starts at 50
      // is the only thing that can have asked for these two.
      const scanPromise = client.scanRegisters({
        addressRange: [50, 69],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(client.state.polling).toBe(false)
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledWith(50, 10)
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledWith(60, 10)
    })

    // The chunk is the stride, the progress divisor and the quantity of every
    // request. Clamped in one of the three, a scan asks for 125 and jumps 1000,
    // reports itself done and leaves seven eighths of the range unread.
    it('walks the range in chunks one response can carry', async () => {
      await connectClient()
      appState.updateRegisterConfig({ type: 'holding_registers' })
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 999],
        length: 1000,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const asked = mockModbusRTU.readHoldingRegisters.mock.calls
      expect(asked[0]).toEqual([0, 125])
      expect(asked[1]).toEqual([125, 125])
      expect(asked.length).toBe(8)
    })

    describe('the outcome a scan answers', () => {
      it('scanRegisters answers the rows it sent, for the register type it was given', async () => {
        await connectClient()
        appState.updateRegisterConfig({ type: 'holding_registers' })
        mockModbusRTU.readInputRegisters.mockImplementation(async (address: number) => {
          // Input registers 10 and 11 hold words; the rest are zero.
          const data = [0, 0, 0, 0].map((_, i) => (address + i === 11 ? 0x1234 : 0))
          const buffer = Buffer.alloc(8)
          data.forEach((word, i) => buffer.writeUInt16BE(word, i * 2))
          return { data, buffer }
        })

        const scanPromise = client.scanRegisters({
          addressRange: [10, 13],
          length: 4,
          timeout: 1000,
          registerType: 'input_registers'
        })
        await vi.advanceTimersByTimeAsync(1000)
        const outcome = await scanPromise

        expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
        expect(mockModbusRTU.readInputRegisters).toHaveBeenCalledWith(10, 4)
        if (!outcome.scanned) throw new Error('the scan did not run')
        expect(outcome.stopped).toBe(false)
        expect(outcome.found.map((row) => [row.id, row.hex])).toEqual([[11, '1234']])
        expect(getWindowCalls('register_data').flatMap((call) => call[1]).length).toBe(1)
      })

      it('scanRegisters answers the failed chunks and keeps scanning', async () => {
        await connectClient()
        appState.updateRegisterConfig({ type: 'holding_registers' })
        mockModbusRTU.readHoldingRegisters.mockRejectedValue(new Error('Timed out'))

        const scanPromise = client.scanRegisters({
          addressRange: [0, 19],
          length: 10,
          timeout: 100
        })
        await vi.advanceTimersByTimeAsync(1000)
        const outcome = await scanPromise

        if (!outcome.scanned) throw new Error('the scan did not run')
        expect(outcome.found).toEqual([])
        expect(outcome.errors.length).toBe(2)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(2)
      })

      it('scanRegisters answers stopped when a stop cut the range short', async () => {
        await connectClient()
        appState.updateRegisterConfig({ type: 'holding_registers' })
        mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
          client.stopScanningRegisters()
          return { data: [0], buffer: Buffer.alloc(2) }
        })

        const scanPromise = client.scanRegisters({
          addressRange: [0, 29],
          length: 10,
          timeout: 100
        })
        await vi.advanceTimersByTimeAsync(1000)
        const outcome = await scanPromise

        if (!outcome.scanned) throw new Error('the scan did not run')
        expect(outcome.stopped).toBe(true)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)
      })

      it('scanRegisters and scanUnitIds answer why nothing ran', async () => {
        expect(
          await client.scanRegisters({ addressRange: [0, 9], length: 10, timeout: 100 })
        ).toEqual({
          scanned: false,
          reason: 'not_connected'
        })
        expect(
          await client.scanUnitIds({
            range: [1, 2],
            address: 0,
            length: 1,
            registerTypes: ['holding_registers'],
            timeout: 100
          })
        ).toEqual({ scanned: false, reason: 'not_connected' })

        await connectClient()
        client.write({
          address: 0,
          type: 'holding_registers',
          value: 1,
          dataType: 'uint16',
          single: true
        })
        expect(
          await client.scanRegisters({ addressRange: [0, 9], length: 10, timeout: 100 })
        ).toEqual({ scanned: false, reason: 'busy' })
      })

      it('scanUnitIds answers the result of every unit it asked', async () => {
        await connectClient()
        mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
          if (mockModbusRTU.setID.mock.calls.at(-1)?.[0] === 6) throw new Error('Timed out')
          return { data: [0], buffer: Buffer.alloc(2) }
        })

        const scanPromise = client.scanUnitIds({
          range: [5, 6],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 100
        })
        await vi.advanceTimersByTimeAsync(1000)
        const outcome = await scanPromise

        if (!outcome.scanned) throw new Error('the scan did not run')
        expect(outcome.stopped).toBe(false)
        expect(outcome.results.map((r) => [r.id, r.registerTypes])).toEqual([
          [5, ['holding_registers']],
          [6, []]
        ])
      })
    })

    it('scanUnitIds refuses while disconnected', async () => {
      await client.scanUnitIds({
        range: [1, 3],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot scan, not connected')).toBe(true)
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      expect(client.state.scanningUnitIds).toBe(false)
    })

    it('scanRegisters refuses while disconnected', async () => {
      await client.scanRegisters({ addressRange: [0, 99], length: 10, timeout: 1000 })

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot scan, not connected')).toBe(true)
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      expect(client.state.scanningRegisters).toBe(false)
    })

    it('scanRegisters refuses while a reconnect is in flight', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      // The port object is still open here. What says no is the connect state.
      fireClientEvent('close')
      expect(client.state.connectState).toBe('connecting')

      await client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot scan, not connected')).toBe(true)
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
    })

    it('scanRegisters refuses when the port closed under a connected state', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([0])
      mockModbusRTU.isOpen = false

      await client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot scan, not connected')).toBe(true)
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
    })
  })

  describe('a port that closed under a connected state', () => {
    /** Connected as far as the state knows, and shut underneath. */
    const closedUnderneath = async (): Promise<void> => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      mockModbusRTU.isOpen = false
    }

    it('a refused write reports the disconnect', async () => {
      await closedUnderneath()

      await client.write({ address: 5, type: 'coils', value: [true], single: true })

      expect(client.state.connectState).toBe('connecting')
      expect(getLastClientState().connectState).toBe('connecting')
    })

    it('a refused register scan reports the disconnect', async () => {
      await closedUnderneath()

      await client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })

      expect(client.state.connectState).toBe('connecting')
      expect(getLastClientState().connectState).toBe('connecting')
    })

    it('a refused unit id scan reports the disconnect', async () => {
      await closedUnderneath()

      await client.scanUnitIds({
        range: [1, 3],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })

      expect(client.state.connectState).toBe('connecting')
      expect(getLastClientState().connectState).toBe('connecting')
    })

    // A poll asked for one read and gets one message per read otherwise, and
    // the close that shut the port has already said what happened.
    it('a poll reports the disconnect without saying it cannot read', async () => {
      await closedUnderneath()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(100)

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot read, not connected')).toBe(false)
      expect(client.state.polling).toBe(false)
      expect(getLastClientState().connectState).toBe('connecting')
    })

    it('a read the user asked for says it cannot read', async () => {
      await closedUnderneath()

      await client.read()

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot read, not connected')).toBe(true)
    })
  })

  // A caller in main asks a read for its values rather than listening for
  // `register_data`, so what `read` answers has to be what the window was sent.
  describe('read groups', () => {
    const illegalAddress = () =>
      Object.assign(new Error('Modbus exception 2: Illegal data address'), { modbusCode: 2 })

    /** What modbus-serial throws, which it names and does not export. */
    const timedOut = () =>
      Object.assign(new Error('Timed out'), {
        name: 'TransactionTimedOutError',
        errno: 'ETIMEDOUT'
      })

    const results = (): ReadGroupResult[] =>
      getWindowCalls('read_group_result').map((call) => call[1])
    const outcomes = () => results().map(({ groupId, status }) => [groupId, status.outcome])

    /** The address of every holding register request, in the order it went out. */
    const askedFor = () =>
      mockModbusRTU.readHoldingRegisters.mock.calls.map((call: unknown[]) => call[0])

    /** Holding reads answered one at a time, by the test. */
    const gateEachRead = () => {
      const gates: Array<() => void> = []
      mockModbusRTU.readHoldingRegisters.mockImplementation(
        () =>
          new Promise((resolve) => {
            gates.push(() => resolve({ data: [100], buffer: Buffer.from([0x00, 0x64]) }))
          })
      )
      return async (index: number): Promise<void> => {
        const gate = gates[index]
        if (!gate) throw new Error(`read ${index} never went out`)
        gate()
        await vi.advanceTimersByTimeAsync(0)
      }
    }

    const holding = (...groups: ReadGroup[]) =>
      appState.setReadGroups({ ...emptyReadGroups(), holding_registers: groups })
    const three = [aGroup('a', 0, 1), aGroup('b', 10, 1), aGroup('c', 20, 1)]

    const answerCoilWrites = () =>
      mockModbusRTU.writeFC5.mockImplementation(
        (_unitId: number, _address: number, _value: boolean, next: (error: null) => void) =>
          next(null)
      )

    it('reads every type in order, the hidden groups too', async () => {
      await connectClient()
      const order: string[] = []
      const answering = (name: string) => async () => {
        order.push(name)
        return { data: [true], buffer: Buffer.from([0x00, 0x01]) }
      }
      mockModbusRTU.readCoils.mockImplementation(answering('coils'))
      mockModbusRTU.readDiscreteInputs.mockImplementation(answering('discrete_inputs'))
      mockModbusRTU.readInputRegisters.mockImplementation(answering('input_registers'))
      mockModbusRTU.readHoldingRegisters.mockImplementation(answering('holding_registers'))
      appState.setReadGroups({
        holding_registers: [aGroup('h', 0, 1)],
        input_registers: [{ ...aGroup('i', 0, 1), hidden: true }],
        discrete_inputs: [aBitGroup('d', 0, 1)],
        coils: [aBitGroup('c', 0, 1)]
      })

      await client.read()

      expect(order).toEqual(['coils', 'discrete_inputs', 'input_registers', 'holding_registers'])
      expect(results().map(({ groupId, type }) => [groupId, type])).toEqual([
        ['c', 'coils'],
        ['d', 'discrete_inputs'],
        ['i', 'input_registers'],
        ['h', 'holding_registers']
      ])
    })

    it('leaves a failed group to itself', async () => {
      await connectClient()
      holding(...three)
      mockModbusRTU.readHoldingRegisters.mockImplementation(async (address: number) => {
        if (address === 10) throw illegalAddress()
        return { data: [100], buffer: Buffer.from([0x00, 0x64]) }
      })
      const messagesBefore = getWindowCalls('backend_message').length

      const outcome = await client.read()

      expect(outcomes()).toEqual([
        ['a', 'ok'],
        ['b', 'exception'],
        ['c', 'ok']
      ])
      expect(results()[1]?.status.exceptionCode).toBe(2)
      expect(results().map(({ rows }) => rows.length)).toEqual([1, 0, 1])
      expect(client.state.connectState).toBe('connected')
      expect(getWindowCalls('backend_message')).toHaveLength(messagesBefore)
      if (!outcome.read) throw new Error(`the read was refused: ${outcome.reason}`)
      expect(structuredClone(outcome.results)).toEqual(results())
    })

    it('counts an exception as a response and a timeout as none', async () => {
      await connectClient()
      holding(aGroup('a', 0, 1))
      mockModbusRTU.readHoldingRegisters.mockRejectedValueOnce(illegalAddress())
      await client.read()
      const answeredAt = client.health.lastResponseAt
      expect(answeredAt).toBe(Date.now())
      expect(getWindowCalls('connection_health').at(-1)?.[1].lastResponseAt).toBe(answeredAt)

      await vi.advanceTimersByTimeAsync(700)
      mockModbusRTU.readHoldingRegisters.mockRejectedValueOnce(timedOut())
      await client.read()

      expect(results().at(-1)).toMatchObject({ status: { outcome: 'timeout' }, rows: [] })
      expect(client.health.lastResponseAt).toBe(answeredAt)
    })

    it('calls a failure that is neither an exception nor a timeout an error', async () => {
      await connectClient()
      holding(aGroup('a', 0, 1))
      mockModbusRTU.readHoldingRegisters.mockRejectedValue(new Error('CRC error'))

      await client.read()

      expect(results()[0]).toMatchObject({
        status: { outcome: 'error', message: 'CRC error' },
        rows: []
      })
      expect(client.health.lastResponseAt).toBeUndefined()
    })

    it('counts the failures in a row, and keeps when the group last succeeded', async () => {
      await connectClient()
      holding(aGroup('a', 0, 1))
      for (let failure = 0; failure < 3; failure++) {
        mockModbusRTU.readHoldingRegisters.mockRejectedValueOnce(timedOut())
        await client.read()
      }
      setupHoldingRegisterReadMock([100])
      await client.read()
      const succeededAt = Date.now()

      expect(results().map(({ status }) => status.consecutiveFailures)).toEqual([1, 2, 3, 0])
      expect(results().map(({ status }) => status.lastSuccessAt)).toEqual([
        undefined,
        undefined,
        undefined,
        succeededAt
      ])

      await vi.advanceTimersByTimeAsync(500)
      mockModbusRTU.readHoldingRegisters.mockRejectedValueOnce(timedOut())
      await client.read()
      expect(client.groupStatuses.a).toMatchObject({
        outcome: 'timeout',
        consecutiveFailures: 1,
        lastSuccessAt: succeededAt
      })
    })

    it('decodes each group in its own byte order', async () => {
      await connectClient()
      holding(aGroup('big', 0, 2, 'ABCD'), aGroup('swapped', 0, 2, 'CDAB'))
      setupHoldingRegisterReadMock([0x3f80, 0x4000])

      await client.read()

      const bytes = Buffer.from([0x3f, 0x80, 0x40, 0x00])
      const reordered = Buffer.from([0x40, 0x00, 0x3f, 0x80])
      expect(results()[0]?.rows[0]?.words?.float).toBeCloseTo(bytes.readFloatBE(0), 4)
      expect(results()[1]?.rows[0]?.words?.float).toBeCloseTo(reordered.readFloatBE(0), 4)
      expect(results()[0]?.rows[0]?.words?.float).not.toBe(results()[1]?.rows[0]?.words?.float)
    })

    it.each([
      ['coils', 65500, 2000, 'readCoils', 36],
      ['holding_registers', 0, 2000, 'readHoldingRegisters', 125]
    ] as const)(
      'sends the request the toolbar sent for %s from %i, %i long',
      async (type, address, length, method, asked) => {
        await connectClient()
        mockModbusRTU[method].mockResolvedValue({ data: [], buffer: Buffer.alloc(2) })
        appState.setReadGroups(
          groupsFromToolbarRange(
            { type, address, length, littleEndian: false, byteSwap: false, addressBase: '0' },
            () => 'only'
          )
        )

        await client.read()

        expect(mockModbusRTU[method].mock.calls).toEqual([[address, asked]])
      }
    )

    describe('a group that changes under its status', () => {
      const readOnce = async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        holding(aGroup('a', 0, 1))
        await client.read()
        expect(client.groupStatuses.a?.outcome).toBe('ok')
      }

      it.each([
        ['is moved', { holding_registers: [aGroup('a', 1, 1)] }],
        ['is made longer', { holding_registers: [aGroup('a', 0, 2)] }],
        ['goes to another type', { input_registers: [aGroup('a', 0, 1)] }],
        ['is removed', {}]
      ])('loses it when it %s', async (_change, groups) => {
        await readOnce()

        appState.setReadGroups({ ...emptyReadGroups(), ...groups })

        expect(client.groupStatuses).toEqual({})
      })

      it('keeps it through a new name and being hidden', async () => {
        await readOnce()

        holding({ ...aGroup('a', 0, 1), name: 'Meter', hidden: true })

        expect(client.groupStatuses.a?.outcome).toBe('ok')
      })
    })

    describe('a unit id that changes', () => {
      const readTwo = async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        mockModbusRTU.readCoils.mockRejectedValue(timedOut())
        appState.setReadGroups({
          ...emptyReadGroups(),
          coils: [aBitGroup('coil', 0, 1)],
          holding_registers: [aGroup('a', 0, 1)]
        })
        await client.read()
        expect(Object.keys(client.groupStatuses)).toEqual(['coil', 'a'])
      }

      it('takes every status with it, of every type', async () => {
        await readTwo()

        appState.updateConnectionConfig({ unitId: 9 })

        expect(client.groupStatuses).toEqual({})
      })

      it('starts the failures in a row over', async () => {
        await readTwo()
        appState.updateConnectionConfig({ unitId: 9 })

        await client.read()

        expect(client.groupStatuses.coil?.consecutiveFailures).toBe(1)
      })

      it('keeps them when it is sent the unit id it has', async () => {
        await readTwo()

        appState.updateConnectionConfig({ unitId: appState.connectionConfig.unitId })

        expect(Object.keys(client.groupStatuses)).toEqual(['coil', 'a'])
      })
    })

    /**
     * An endpoint that changes under the same unit id. A status describes the
     * device it was read from, and unit 1 behind another host is another one.
     */
    describe('an endpoint that changes', () => {
      /** Read the one group once, answered, and disconnect, which is when the fields may change. */
      const readThenDisconnect = async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        await client.read()
        expect(client.groupStatuses.default).toMatchObject({
          outcome: 'ok',
          consecutiveFailures: 0
        })
        expect(client.groupStatuses.default?.lastSuccessAt).toBeDefined()
        await client.disconnect()
        mockModbusRTU.isOpen = false
      }

      /** Connect over whichever protocol the config holds, and fail the next read. */
      const connectAndTimeOut = async () => {
        const open = async () => {
          mockModbusRTU.isOpen = true
        }
        mockModbusRTU.connectTCP.mockImplementation(open)
        mockModbusRTU.connectTelnet.mockImplementation(open)
        mockModbusRTU.connectRTUBuffered.mockImplementation(open)
        await client.connect()
        expect(client.state.connectState).toBe('connected')
        mockModbusRTU.readHoldingRegisters.mockRejectedValue(timedOut())
        await client.read()
      }

      const CHANGES = [
        ['the protocol', { protocol: 'ModbusRtuOverTcp' }],
        ['the host', { tcp: { host: '10.0.0.9' } }],
        ['the TCP port', { tcp: { options: { port: 1502 } } }],
        ['the COM port', { rtu: { com: '/dev/ttyUSB9' } }]
      ] as const

      it.each(CHANGES)('takes every status with it when %s changes', async (_field, change) => {
        await readThenDisconnect()

        appState.updateConnectionConfig(change)

        expect(client.groupStatuses).toEqual({})
      })

      it.each(CHANGES)(
        'counts the first failure after %s changed as the first, with no success',
        async (_field, change) => {
          await readThenDisconnect()
          appState.updateConnectionConfig(change)

          await connectAndTimeOut()

          expect(client.groupStatuses.default).toMatchObject({
            outcome: 'timeout',
            consecutiveFailures: 1,
            lastSuccessAt: undefined
          })
        }
      )

      it('keeps them when each field is sent the value it has', async () => {
        await readThenDisconnect()
        const { protocol, tcp, rtu } = appState.connectionConfig

        appState.updateConnectionConfig({ protocol, tcp: { ...tcp }, rtu: { ...rtu } })

        expect(Object.keys(client.groupStatuses)).toEqual(['default'])
      })

      it('keeps them through a reconnect to the same endpoint, and counts on from them', async () => {
        await readThenDisconnect()
        const lastSuccessAt = client.groupStatuses.default?.lastSuccessAt

        await connectAndTimeOut()

        expect(client.groupStatuses.default).toMatchObject({
          outcome: 'timeout',
          consecutiveFailures: 1,
          lastSuccessAt
        })
      })

      it('keeps them through a serial option, which reaches the same device', async () => {
        await readThenDisconnect()

        appState.updateConnectionConfig({ rtu: { options: { baudRate: '19200' } } })

        expect(Object.keys(client.groupStatuses)).toEqual(['default'])
      })

      it.each(CHANGES)(
        'drops an answer that was on its way when %s changed',
        async (_field, change) => {
          await connectClient()
          const gate = gateTheReads()

          const read = client.read()
          await vi.advanceTimersByTimeAsync(0)
          appState.updateConnectionConfig(change)
          gate.resolveAll()

          expect(await read).toEqual({ read: false, reason: 'superseded' })
          expect(client.groupStatuses).toEqual({})
          expect(getWindowCalls('read_group_result')).toEqual([])
        }
      )
    })

    // Review focus 1
    it('drops the answer of a group that was edited while its request was out', async () => {
      await connectClient()
      holding(aGroup('a', 0, 1))
      const answer = gateEachRead()

      const read = client.read()
      holding(aGroup('a', 50, 1))
      await answer(0)

      expect(await read).toEqual({ read: false, reason: 'superseded' })
      expect(results()).toEqual([])
      expect(client.groupStatuses).toEqual({})
    })

    it('finishes the round when a group is renamed and another hidden during it', async () => {
      await connectClient()
      holding(...three)
      const answer = gateEachRead()

      const read = client.read()
      holding(
        { ...aGroup('a', 0, 1), name: 'Meter' },
        { ...aGroup('b', 10, 1), hidden: true },
        aGroup('c', 20, 1)
      )
      await answer(0)
      await answer(1)
      await answer(2)

      expect(await read).toMatchObject({ read: true })
      expect(outcomes()).toEqual([
        ['a', 'ok'],
        ['b', 'ok'],
        ['c', 'ok']
      ])
      expect(Object.keys(client.groupStatuses)).toEqual(['a', 'b', 'c'])
    })

    // Review focus 3
    describe('without any group', () => {
      it('reads nothing, says why and stays free', async () => {
        await connectClient()
        appState.setReadGroups(emptyReadGroups())
        const messagesBefore = getWindowCalls('backend_message').length

        expect(await client.read()).toEqual({ read: false, reason: 'no_groups' })

        expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
        expect(client.state.reading).toBe(false)
        const messages = getWindowCalls('backend_message').slice(messagesBefore)
        expect(messages.map((call) => call[1])).toEqual([
          { message: 'There are no read groups to read', variant: 'warning', error: null }
        ])
      })

      it('starts no poll', async () => {
        await connectClient()
        appState.setReadGroups(emptyReadGroups())

        client.startPolling()

        expect(client.state.polling).toBe(false)
        expect(getWindowCalls('backend_message').at(-1)?.[1].message).toBe(
          'There are no read groups to poll'
        )
      })

      it('ends a poll that lost its last group, saying so once', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)

        appState.setReadGroups(emptyReadGroups())
        await vi.advanceTimersByTimeAsync(5000)

        expect(client.state.polling).toBe(false)
        const said = getWindowCalls('backend_message').filter((call) =>
          call[1].message.startsWith('There are no read groups')
        )
        expect(said).toHaveLength(1)
      })
    })

    // Review focus 4
    describe('a connection that drops during a round', () => {
      const drop = () => {
        mockModbusRTU.isOpen = false
        fireClientEvent('close')
      }

      it('leaves the groups it did not reach as they were', async () => {
        await connectClient()
        holding(...three)
        setupHoldingRegisterReadMock([100])
        await client.read()
        const before = client.groupStatuses
        const sentBefore = results().length
        await vi.advanceTimersByTimeAsync(500)
        // Between the first group's answer and the second group's request.
        const send = vi.mocked(windows.send).getMockImplementation()
        if (!send) throw new Error('the windows send nothing')
        vi.mocked(windows.send).mockImplementation((event, payload, to) => {
          send(event, payload, to)
          if (event === 'read_group_result') drop()
        })

        await client.read()

        expect(results().slice(sentBefore)).toHaveLength(1)
        expect(client.groupStatuses.b).toEqual(before.b)
        expect(client.groupStatuses.c).toEqual(before.c)
      })

      // No answer can come down a closed port, so the group did not time out.
      it('marks no timeout on the group whose request was out', async () => {
        await connectClient()
        holding(...three)
        gateEachRead()

        const read = client.read()
        await vi.advanceTimersByTimeAsync(0)
        drop()

        expect(await read).toEqual({ read: false, reason: 'not_connected' })
        expect(results()).toEqual([])
        expect(client.groupStatuses).toEqual({})
        expect(client.state.reading).toBe(false)
      })
    })

    // Review focus 5
    it('asks for no further group once the poll is stopped', async () => {
      await connectClient()
      holding(
        aGroup('a', 0, 1),
        aGroup('b', 10, 1),
        aGroup('c', 20, 1),
        aGroup('d', 30, 1),
        aGroup('e', 40, 1)
      )
      const answer = gateEachRead()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)

      client.stopPolling()
      await answer(0)
      await vi.advanceTimersByTimeAsync(5000)

      expect(askedFor()).toEqual([0])
    })

    describe('a write', () => {
      it('reads back the groups it reached and no other', async () => {
        await connectClient()
        answerCoilWrites()
        mockModbusRTU.readCoils.mockResolvedValue({ data: [true], buffer: Buffer.from([1]) })
        appState.setReadGroups({
          ...emptyReadGroups(),
          coils: [
            aBitGroup('wide', 0, 10),
            aBitGroup('one', 5, 1),
            aBitGroup('ends before it', 0, 5),
            aBitGroup('far', 20, 5)
          ],
          holding_registers: [aGroup('other type', 0, 10)]
        })

        await client.write({ address: 5, type: 'coils', value: [true], single: true })

        expect(mockModbusRTU.readCoils.mock.calls).toEqual([
          [0, 10],
          [5, 1]
        ])
        expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      })

      it.each([
        ['ends on its first register', 4, [4]],
        ['starts after its last register', 6, []]
      ])('that %s, counted in registers', async (_case, groupAddress, readBack) => {
        await connectClient()
        setupHoldingRegisterReadMock([0])
        holding(aGroup('a', groupAddress, 1))
        mockModbusRTU.writeFC16.mockImplementation(
          (_unitId: number, _address: number, _words: number[], next: (error: null) => void) =>
            next(null)
        )

        // Four registers, 1 to 4 and 2 to 5.
        await client.write({
          address: groupAddress === 4 ? 1 : 2,
          type: 'holding_registers',
          value: 1,
          dataType: 'int64',
          single: false
        })

        expect(askedFor()).toEqual(readBack)
      })

      it('sends the words in the byte order it names', async () => {
        await connectClient()
        mockModbusRTU.writeFC16.mockImplementation(
          (_unitId: number, _address: number, _words: number[], next: (error: null) => void) =>
            next(null)
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 0x12345678,
          dataType: 'int32',
          single: false,
          byteOrder: 'DCBA'
        })

        expect(mockModbusRTU.writeFC16.mock.calls[0]?.[2]).toEqual(
          createRegisters('int32', 0x12345678, byteOrderFlags('DCBA'))
        )
        expect(mockModbusRTU.writeFC16.mock.calls[0]?.[2]).toEqual([0x7856, 0x3412])
      })

      it('counts as a response', async () => {
        await connectClient()
        answerCoilWrites()

        await client.write({ address: 5, type: 'coils', value: [true], single: true })

        expect(client.health.lastResponseAt).toBe(Date.now())
      })
    })

    describe('a write during a poll', () => {
      const aCoilWrite: WriteParameters = { address: 5, type: 'coils', value: [true], single: true }
      const order: string[] = []

      const pollUpToTheSecondGroup = async () => {
        order.length = 0
        await connectClient()
        appState.setReadGroups({ ...emptyReadGroups(), holding_registers: three })
        const gates: Array<() => void> = []
        mockModbusRTU.readHoldingRegisters.mockImplementation(
          (address: number) =>
            new Promise((resolve) => {
              order.push(`read ${address}`)
              gates.push(() => resolve({ data: [1], buffer: Buffer.from([0, 1]) }))
            })
        )
        mockModbusRTU.writeFC5.mockImplementation(
          (_unitId: number, address: number, _value: boolean, next: (error: null) => void) => {
            order.push(`write ${address}`)
            next(null)
          }
        )
        const answer = async (index: number) => {
          const gate = gates[index]
          if (!gate) throw new Error(`read ${index} never went out`)
          gate()
          await vi.advanceTimersByTimeAsync(0)
        }
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
        await answer(0)
        return answer
      }

      it('goes out after the request on the wire and before the next group', async () => {
        const answer = await pollUpToTheSecondGroup()

        const write = client.write(aCoilWrite)
        await vi.advanceTimersByTimeAsync(0)
        expect(order).toEqual(['read 0', 'read 10'])

        await answer(1)

        expect(await write).toEqual({ written: true })
        expect(order).toEqual(['read 0', 'read 10', 'write 5', 'read 20'])
        expect(client.state.polling).toBe(true)
        expect(getWindowCalls('backend_message').map((call) => call[1].message)).not.toContain(
          'Cannot write during a poll'
        )
        client.stopPolling()
      })

      it('reads back before the round goes on', async () => {
        const answer = await pollUpToTheSecondGroup()
        mockModbusRTU.writeFC6.mockImplementation(
          (_unitId: number, address: number, _value: number, next: (error: null) => void) => {
            order.push(`write ${address}`)
            next(null)
          }
        )

        const write = client.write({
          address: 0,
          type: 'holding_registers',
          value: 1,
          dataType: 'uint16',
          single: true
        })
        await answer(1)
        await answer(2)
        await write

        expect(order).toEqual(['read 0', 'read 10', 'write 0', 'read 0', 'read 20'])
        client.stopPolling()
      })

      it('holds back a round that comes due while it is on the wire', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
        const finish: Array<() => void> = []
        mockModbusRTU.writeFC5.mockImplementation(
          (_unitId: number, _address: number, _value: boolean, next: (error: null) => void) => {
            finish.push(() => next(null))
          }
        )

        const write = client.write(aCoilWrite)
        await vi.advanceTimersByTimeAsync(3000)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)

        finish.forEach((next) => next())
        await write
        await vi.advanceTimersByTimeAsync(0)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(2)
        client.stopPolling()
      })

      it('is not sent when the connection goes while it waits', async () => {
        await pollUpToTheSecondGroup()

        const write = client.write(aCoilWrite)
        mockModbusRTU.isOpen = false
        fireClientEvent('close')

        expect(await write).toEqual({ written: false, reason: 'not_connected' })
        expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()
        expect(client.state.writing).toBe(false)
      })

      it('is still refused during a scan', async () => {
        await connectClient()
        gateTheReads()
        void client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })
        await vi.advanceTimersByTimeAsync(0)

        expect(await client.write(aCoilWrite)).toEqual({ written: false, reason: 'busy' })
        client.stopScanningRegisters()
      })
    })

    /** Requests in the order they went out, each with the unit id it went to. */
    describe('a unit id that changes while a write waits for the wire', () => {
      const wire: string[] = []

      /** A poll with its one read of unit 1 out, and reads answered by the test. */
      const pollUnitOne = async () => {
        wire.length = 0
        await connectClient()
        holding(aGroup('a', 0, 2))
        const gates: Array<() => void> = []
        mockModbusRTU.readHoldingRegisters.mockImplementation(
          (address: number) =>
            new Promise((resolve) => {
              const unitId = mockModbusRTU.setID.mock.calls.at(-1)?.[0]
              wire.push(`read ${address} of unit ${unitId}`)
              gates.push(() => resolve({ data: [7, 7], buffer: Buffer.from([0, 7, 0, 7]) }))
            })
        )
        for (const method of ['writeFC5', 'writeFC6', 'writeFC15', 'writeFC16'] as const) {
          mockModbusRTU[method].mockImplementation(
            (unitId: number, address: number, _value: unknown, next: (error: null) => void) => {
              wire.push(`${method} ${address} of unit ${unitId}`)
              next(null)
            }
          )
        }
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
        return async (index: number): Promise<void> => {
          const gate = gates[index]
          if (!gate) throw new Error(`read ${index} never went out`)
          gate()
          await vi.advanceTimersByTimeAsync(0)
        }
      }

      const words = { address: 0, type: 'holding_registers', value: 1, dataType: 'uint16' } as const

      it.each<[string, WriteParameters, string[]]>([
        ['writeFC5', { address: 5, type: 'coils', value: [true], single: true }, []],
        ['writeFC15', { address: 5, type: 'coils', value: [true, false], single: false }, []],
        ['writeFC6', { ...words, single: true }, ['read 0 of unit 1']],
        ['writeFC16', { ...words, single: false }, ['read 0 of unit 1']]
      ])('sends %s and its read back to the unit it was asked for', async (method, write, back) => {
        const answer = await pollUnitOne()

        const written = client.write(write)
        appState.updateConnectionConfig({ unitId: 2 })
        await answer(0)
        if (back.length > 0) await answer(1)

        expect(await written).toEqual({ written: true })
        expect(wire).toEqual(['read 0 of unit 1', `${method} ${write.address} of unit 1`, ...back])
        client.stopPolling()
      })

      it('sends the words of a raw write to the unit it was asked for', async () => {
        const answer = await pollUnitOne()

        void client.writeRaw({ type: 'holding_registers', address: 9, words: [1], single: false })
        appState.updateConnectionConfig({ unitId: 2 })
        await answer(0)

        expect(wire).toEqual(['read 0 of unit 1', 'writeFC16 9 of unit 1'])
        client.stopPolling()
      })

      it('shows no value the read back got from the unit before', async () => {
        const answer = await pollUnitOne()

        const written = client.write({ ...words, single: true })
        appState.updateConnectionConfig({ unitId: 2 })
        await answer(0)
        await answer(1)
        await written

        expect(wire.at(-1)).toBe('read 0 of unit 1')
        expect(results()).toEqual([])
        expect(client.groupStatuses).toEqual({})
        client.stopPolling()
      })

      // The round comes due while the read back has the client on unit 1.
      it('polls the new unit after the read back of the old one', async () => {
        const answer = await pollUnitOne()

        const written = client.write({ ...words, single: true })
        appState.updateConnectionConfig({ unitId: 2 })
        await answer(0)
        await vi.advanceTimersByTimeAsync(1500)
        await answer(1)
        await written
        await answer(2)

        expect(wire).toEqual([
          'read 0 of unit 1',
          'writeFC6 0 of unit 1',
          'read 0 of unit 1',
          'read 0 of unit 2'
        ])
        expect(outcomes()).toEqual([['a', 'ok']])
        client.stopPolling()
      })

      // The byte order is part of what is written, and the timeout is not.
      it('keeps the byte order it was asked in, and takes the timeout of the moment', async () => {
        const answer = await pollUnitOne()

        const { address, type, value } = words
        void client.write({ address, type, value, dataType: 'int32', single: false })
        appState.updateRegisterConfig({ littleEndian: true, timeout: 1234 })
        await answer(0)

        expect(mockModbusRTU.writeFC16.mock.calls[0]?.[2]).toEqual([0, 1])
        expect(mockModbusRTU.setTimeout.mock.calls.at(-1)).toEqual([1234])
        client.stopPolling()
      })

      it('shows the read back where the unit id stayed', async () => {
        const answer = await pollUnitOne()

        const written = client.write({ ...words, single: true })
        await answer(0)
        await answer(1)
        await written

        expect(outcomes()).toEqual([
          ['a', 'ok'],
          ['a', 'ok']
        ])
        client.stopPolling()
      })
    })

    // `destroy` clears modbus-serial's own timers, so nothing else would ever
    // settle the request, and the next connection would wait behind it.
    it('reads again after a disconnect that destroyed a port with a request out', async () => {
      await connectClient()
      gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      mockModbusRTU.close.mockImplementation(() => {})
      void client.disconnect()
      await vi.advanceTimersByTimeAsync(5000)

      await connectClient()
      setupHoldingRegisterReadMock([100])

      expect(await client.read()).toMatchObject({ read: true })
      expect(outcomes()).toEqual([['default', 'ok']])
    })

    describe('the connection health', () => {
      it('counts the reconnect attempts and goes back to 0 when they are given up', async () => {
        await connectClient()
        await vi.advanceTimersByTimeAsync(11000)
        mockModbusRTU.connectTCP.mockRejectedValue(new Error('refused'))
        mockModbusRTU.isOpen = false

        fireClientEvent('close')
        expect(client.health.reconnectAttempt).toBe(1)
        await vi.advanceTimersByTimeAsync(3000)
        expect(client.health.reconnectAttempt).toBe(2)

        await vi.advanceTimersByTimeAsync(20000)
        expect(client.state.connectState).toBe('disconnected')
        expect(client.health.reconnectAttempt).toBe(0)
        expect(getWindowCalls('connection_health').map((call) => call[1].reconnectAttempt)).toEqual(
          [1, 2, 3, 4, 5, 0]
        )
      })

      it('starts over on a new connection', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        await client.read()
        expect(client.health.lastResponseAt).toBeDefined()
        await client.disconnect()
        mockModbusRTU.isOpen = false

        await connectClient()

        expect(client.health.lastResponseAt).toBeUndefined()
        expect(getWindowCalls('connection_health').at(-1)?.[1].lastResponseAt).toBeUndefined()
      })

      it('counts the answers of both scans', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        await client.scanRegisters({ addressRange: [0, 0], length: 1, timeout: 1000 })
        expect(client.health.lastResponseAt).toBe(Date.now())

        await vi.advanceTimersByTimeAsync(100)
        mockModbusRTU.readHoldingRegisters.mockRejectedValue(illegalAddress())
        await client.scanUnitIds({
          range: [1, 1],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 1000
        })
        expect(client.health.lastResponseAt).toBe(Date.now())
      })
    })
  })

  describe('what a read answers its caller', () => {
    it('answers not_connected and puts nothing on the wire while disconnected', async () => {
      expect(await client.read()).toEqual({ read: false, reason: 'not_connected' })
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      expect(getWindowCalls('backend_message').at(-1)?.[1].message).toBe(
        'Cannot read, not connected'
      )
    })

    it('answers busy while a poll owns the client', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      const requestsBefore = mockModbusRTU.readHoldingRegisters.mock.calls.length

      expect(await client.read()).toEqual({ read: false, reason: 'busy' })
      expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBe(requestsBefore)
      client.stopPolling()
    })

    // modbus-serial answers a bit read with eight booleans per byte.
    it.each([
      ['coils', 'readCoils'],
      ['discrete_inputs', 'readDiscreteInputs']
    ] as const)('answers as many %s as the group is long', async (type, method) => {
      await connectClient()
      askFor(type, 4, 3)
      mockModbusRTU[method].mockResolvedValue({
        data: [true, false, true, true, true, true, true, true],
        buffer: Buffer.from([0xfd])
      })

      await client.read()

      const rows = getWindowCalls('read_group_result')[0]?.[1].rows
      expect(rows.map((row: { id: number; bit: boolean }) => [row.id, row.bit])).toEqual([
        [4, true],
        [5, false],
        [6, true]
      ])
    })

    it('reads only the groups it is asked for', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      appState.setReadGroups({
        ...emptyReadGroups(),
        holding_registers: [aGroup('a', 0, 1), aGroup('b', 10, 1)]
      })

      await client.read({ groupIds: ['b'] })

      expect(mockModbusRTU.readHoldingRegisters.mock.calls).toEqual([[10, 1]])
    })
  })

  // One port, one request at a time.
  describe('a read while a read is in flight', () => {
    it('sends one request and tells the second caller what is running', async () => {
      await connectClient()
      const gate = gateTheReads()

      const first = client.read()
      await client.read()

      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)
      const messages = getWindowCalls('backend_message')
      expect(messages.at(-1)?.[1]).toMatchObject({
        message: 'Cannot read during another read',
        variant: 'warning'
      })

      gate.resolveAll()
      await first
    })

    it('says a read is running while it runs, and stops saying so', async () => {
      await connectClient()
      const gate = gateTheReads()

      const first = client.read()
      expect(client.state.reading).toBe(true)
      expect(getLastClientState().reading).toBe(true)

      gate.resolveAll()
      await first

      expect(client.state.reading).toBe(false)
      expect(getLastClientState().reading).toBe(false)
    })

    it('reads again once the first has answered', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      await client.read()
      await client.read()

      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(2)
    })

    it('refuses a write while it runs, which shares the port', async () => {
      await connectClient()
      const gate = gateTheReads()

      const first = client.read()
      await client.write({
        address: 0,
        type: 'holding_registers',
        value: 1,
        dataType: 'uint16',
        single: true
      })

      expect(mockModbusRTU.writeFC6).not.toHaveBeenCalled()
      const messages = getWindowCalls('backend_message')
      expect(messages.at(-1)?.[1]).toMatchObject({
        message: 'Cannot write during another read',
        variant: 'warning'
      })

      gate.resolveAll()
      await first
    })
  })

  /**
   * A reply carries no unit id, no register type and no address of its own, so
   * what it describes is whatever main asked for. These hold a read open, change
   * the configuration under it, and then let it answer.
   */
  describe('a read answers for what it was addressed to', () => {
    /**
     * A gated read that files its transaction, which `gateTheReads` does not.
     * A logged transaction is what says the request went out and only its
     * answer was dropped.
     */
    const gateTheReadsFilingTransactions = () => {
      const gates: Array<() => void> = []
      mockModbusRTU.readHoldingRegisters.mockImplementation(
        (address: number, length: number) =>
          new Promise((resolve) => {
            fileTransaction(createMockTransaction(address, length))
            gates.push(() => resolve({ data: [100], buffer: Buffer.from([0x00, 0x64]) }))
          })
      )
      return {
        resolveAll: (): void => {
          gates.forEach((gate) => gate())
        }
      }
    }
    it('drops the data when the unit id moved while it was on the wire', async () => {
      await connectClient()
      const gate = gateTheReadsFilingTransactions()

      const read = client.read()
      appState.updateConnectionConfig({ unitId: 3 })
      gate.resolveAll()
      await read

      expect(getWindowCalls('transaction').length).toBe(1)
      expect(getWindowCalls('read_group_result')).toEqual([])
    })

    // None of these changes what the read asked the device, so none may cost
    // the user the answer. The type is the one on screen.
    it('sends the data when a field the read did not ask about moved', async () => {
      await connectClient()
      const gate = gateTheReads()

      const read = client.read()
      appState.updateRegisterConfig({ pollRate: 2000, timeout: 4000, type: 'coils' })
      appState.setRegisterMapping({
        coils: {},
        discrete_inputs: {},
        input_registers: {},
        holding_registers: { 0: { dataType: 'uint16' } }
      })
      gate.resolveAll()
      await read

      expect(getWindowCalls('read_group_result').length).toBe(1)
    })

    // The drop is a `return` inside the read the chain is awaiting, so the
    // chain has to arm the next one anyway.
    it('polls on after the read it dropped', async () => {
      await connectClient()
      const gate = gateTheReads()

      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)
      appState.updateConnectionConfig({ unitId: 3 })
      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(1100)
      gate.resolveAll()
      await vi.advanceTimersByTimeAsync(0)
      client.stopPolling()

      expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBe(2)
      expect(getWindowCalls('read_group_result').length).toBe(1)
    })
  })

  describe('_logTransaction', () => {
    it('formats and sends transaction data after read', async () => {
      await connectClient()
      mockModbusRTU._port._transactionIdWrite = 42
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction({
          nextAddress: 1,
          nextDataAddress: 0,
          nextCode: 3,
          nextLength: 10,
          _timeoutFired: false,
          request: Buffer.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a]),
          responses: [Buffer.from([0x01, 0x03, 0x14])]
        })
        return { data: new Array(10).fill(0), buffer: Buffer.alloc(20) }
      })

      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls.length).toBe(1)
      const tx = txCalls[0]?.[1]
      expect(tx.id).toContain('42__')
      expect(tx.unitId).toBe(1)
      expect(tx.address).toBe(0)
      expect(tx.code).toBe(3)
      expect(tx.responseLength).toBe(10)
      expect(tx.timeout).toBe(false)
      expect(tx.request).toMatch(/^[0-9A-F ]+$/)
      expect(tx.responses).toHaveLength(1)
      expect(tx.responses[0]).toMatch(/^[0-9A-F ]+$/)
      expect(tx.errorMessage).toBeUndefined()
    })

    // modbus-serial files `nextDataAddress` on two of its twelve transaction
    // records, inside `writeFC4` and `writeFC6`, and `writeFC1` delegates to
    // `writeFC2` while `writeFC3` delegates to `writeFC4`. So FC3, FC4 and FC6
    // carry one and FC1, FC2, FC5, FC15 and FC16 do not, and the Addr column
    // was blank for every coil read, every discrete input read and every write.
    // Every `writeFCx` puts the address at bytes 2 and 3 of the frame.
    it('reads the address off the request frame when the library files none', async () => {
      await connectClient()
      askFor('coils', 300, 4)
      mockModbusRTU.readCoils.mockImplementation(async () => {
        fileTransaction({
          nextAddress: 1,
          nextCode: 1,
          nextLength: 6,
          _timeoutFired: false,
          // Unit id, function code, then the data address as a big-endian word.
          request: Buffer.from([0x01, 0x01, 0x01, 0x2c, 0x00, 0x04]),
          responses: [Buffer.from([0x01, 0x01, 0x01, 0x00])]
        })
        return { data: [false, false, false, false], buffer: Buffer.from([0x00]) }
      })

      await client.read()

      const tx = getWindowCalls('transaction')[0]?.[1]
      expect(tx.code).toBe(1)
      expect(tx.address).toBe(300)
    })

    // A frame that never went out has neither, and the cell is blank rather
    // than reading 0, which is an address.
    it('answers no address for a request that carries neither', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction({
          nextAddress: 1,
          nextCode: 3,
          nextLength: 10,
          _timeoutFired: false
        })
        return { data: new Array(10).fill(0), buffer: Buffer.alloc(20) }
      })

      await client.read()

      expect(getWindowCalls('transaction')[0]?.[1].address).toBeUndefined()
    })

    it('removes the transaction it logged', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([0])

      await client.read()

      expect(Object.keys(mockModbusRTU._transactions)).toEqual([])
    })

    it('logs a transaction once', async () => {
      await connectClient()
      let callCount = 0
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        callCount++
        // Only the first read leaves a transaction behind, so a second call
        // that logged the same one again would show up as two.
        if (callCount === 1) fileTransaction()
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()
      await client.read()

      expect(getWindowCalls('transaction')).toHaveLength(1)
    })

    it('leaves a transaction it did not log alone', async () => {
      await connectClient()
      // Key 1 is a request still in flight, key 2 the one this read finishes.
      // modbus-serial drops a response whose entry is gone, so taking 1 out
      // with 2 times that request out instead of answering it.
      fileTransaction(createMockTransaction(50))
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction(createMockTransaction(0))
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()

      expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      expect(getWindowCalls('transaction')).toHaveLength(1)
      expect(getWindowCalls('transaction')[0]?.[1].id).toContain('2__')
    })

    it('skips when no transactions exist', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        mockModbusRTU._transactions = {}
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls.length).toBe(0)
    })

    it('includes error message in transaction on read failure', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction()
        throw new Error('Timed out')
      })

      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls.length).toBe(1)
      expect(txCalls[0]?.[1].errorMessage).toBe('Timed out')
    })

    it('logs a transaction that carries no request or responses', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        // What modbus-serial leaves behind when the write never stashed a
        // copy: the bookkeeping fields, and nothing else.
        fileTransaction({
          nextAddress: 1,
          nextDataAddress: 0,
          nextCode: 3,
          nextLength: 10,
          _timeoutFired: false
        })
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls.length).toBe(1)
      expect(txCalls[0]?.[1].request).toBe('')
      expect(txCalls[0]?.[1].responses).toEqual([])
    })

    it('logs two serial reads under the one key that never moves', async () => {
      await connectClient()
      serialPort()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction()
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()
      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls.map((call) => call[1].id.split('__')[0])).toEqual(['1', '1'])
    })

    // The two below discriminate a per-group error message from one that
    // outlives its group: the second group answers, and the question is which
    // error the transaction it produced is logged with.
    const readTwoGroups = async (failFirst: boolean) => {
      await connectClient()
      appState.setReadGroups({
        ...emptyReadGroups(),
        holding_registers: [aGroup('a', 0, 1), aGroup('b', 100, 1)]
      })

      let callCount = 0
      mockModbusRTU.readHoldingRegisters.mockImplementation(async (address: number) => {
        callCount++
        fileTransaction(createMockTransaction(address))
        if (failFirst && callCount === 1) throw new Error('read timeout')
        return { data: [100], buffer: Buffer.from([0x00, 0x64]) }
      })

      await client.read()
      return getWindowCalls('transaction').map((c) => c[1])
    }

    it('logs the group that succeeds after a failed one without an error', async () => {
      const transactions = await readTwoGroups(true)

      expect(transactions).toHaveLength(2)
      expect(transactions[0].errorMessage).toBe('read timeout')
      expect(transactions[1].errorMessage).toBeUndefined()
    })

    it('logs both groups without an error when both succeed', async () => {
      const transactions = await readTwoGroups(false)

      expect(transactions).toHaveLength(2)
      expect(transactions[0].errorMessage).toBeUndefined()
      expect(transactions[1].errorMessage).toBeUndefined()
    })

    it('records timeout flag from transaction', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        fileTransaction({ ...createMockTransaction(), _timeoutFired: true })
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      await client.read()

      const txCalls = getWindowCalls('transaction')
      expect(txCalls[0]?.[1].timeout).toBe(true)
    })
  })

  describe('write', () => {
    describe('writeCoil', () => {
      it('writes single coil via FC5', async () => {
        await connectClient()
        mockModbusRTU.writeFC5.mockImplementation(
          (_uid: number, _addr: number, _val: boolean, cb: (err: null) => void) => cb(null)
        )

        await client.write({ address: 5, type: 'coils', value: [true], single: true })

        expect(mockModbusRTU.writeFC5).toHaveBeenCalledWith(1, 5, true, expect.any(Function))
      })

      it('sends nothing for FC5 when the coil list is empty', async () => {
        await connectClient()

        // The schema accepts an empty list, and FC5 takes the first coil of it.
        await client.write({ address: 5, type: 'coils', value: [], single: true })

        expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()
        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'No coil value to write')).toBe(true)
      })

      it('writes multiple coils via FC15', async () => {
        await connectClient()
        mockModbusRTU.writeFC15.mockImplementation(
          (_uid: number, _addr: number, _val: boolean[], cb: (err: null) => void) => cb(null)
        )

        await client.write({
          address: 0,
          type: 'coils',
          value: [true, false, true],
          single: false
        })

        expect(mockModbusRTU.writeFC15).toHaveBeenCalledWith(
          1,
          0,
          [true, false, true],
          expect.any(Function)
        )
      })

      it('handles single coil write error via FC5', async () => {
        await connectClient()
        mockModbusRTU.writeFC5.mockImplementation(
          (_uid: number, _addr: number, _val: boolean, cb: (err: Error) => void) =>
            cb(new Error('write failed'))
        )

        await client.write({ address: 0, type: 'coils', value: [true], single: true })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'write failed')).toBe(true)
      })

      // ! Coverage-only: exercises reject branch in FC15 callback
      it('handles multi coil write error via FC15', async () => {
        await connectClient()
        mockModbusRTU.writeFC15.mockImplementation(
          (_uid: number, _addr: number, _val: boolean[], cb: (err: Error) => void) =>
            cb(new Error('FC15 failed'))
        )

        await client.write({ address: 0, type: 'coils', value: [true, false], single: false })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'FC15 failed')).toBe(true)
      })
    })

    describe('writeRegister', () => {
      it('writes single register via FC6', async () => {
        await connectClient()
        mockModbusRTU.writeFC6.mockImplementation(
          (_uid: number, _addr: number, _val: number, cb: (err: null) => void) => cb(null)
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'uint16',
          single: true
        })

        expect(mockModbusRTU.writeFC6).toHaveBeenCalledWith(1, 0, 100, expect.any(Function))
      })

      it('writes multiple registers via FC16', async () => {
        await connectClient()
        mockModbusRTU.writeFC16.mockImplementation(
          (_uid: number, _addr: number, _val: number[], cb: (err: null) => void) => cb(null)
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 70000,
          dataType: 'int32',
          single: false
        })

        expect(mockModbusRTU.writeFC16).toHaveBeenCalledWith(
          1,
          0,
          expect.any(Array),
          expect.any(Function)
        )
      })

      it('writes the registers in the byte order the register config holds', async () => {
        await connectClient()
        appState.updateRegisterConfig({ littleEndian: true, byteSwap: true })
        mockModbusRTU.writeFC16.mockImplementation(
          (_uid: number, _addr: number, _val: number[], cb: (err: null) => void) => cb(null)
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 0x12345678,
          dataType: 'uint32',
          single: false
        })

        // DCBA
        expect(mockModbusRTU.writeFC16).toHaveBeenCalledWith(
          1,
          0,
          [0x7856, 0x3412],
          expect.any(Function)
        )
      })

      it('rejects single write for non-16-bit data types', async () => {
        await connectClient()

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 70000,
          dataType: 'int32',
          single: true
        })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message.includes('Single register only supported'))).toBe(
          true
        )
        // FC6 should not have been called
        expect(mockModbusRTU.writeFC6).not.toHaveBeenCalled()
      })

      // The dialog offers UTF-8 beside the numbers and has no string field, so
      // the value went out as one register of zero over whatever was there.
      it('refuses a write the value field cannot be encoded as', async () => {
        await connectClient()

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'utf8',
          single: false
        })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'ModKit cannot write a value as UTF-8')).toBe(
          true
        )
        expect(mockModbusRTU.writeFC16).not.toHaveBeenCalled()
      })

      it('refuses a write for an address the mapping gives no type', async () => {
        await connectClient()

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'none',
          single: false
        })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'ModKit cannot write a value as NONE')).toBe(
          true
        )
        expect(mockModbusRTU.writeFC16).not.toHaveBeenCalled()
      })

      it('handles register write error via FC16', async () => {
        await connectClient()
        mockModbusRTU.writeFC16.mockImplementation(
          (_uid: number, _addr: number, _val: number[], cb: (err: Error) => void) =>
            cb(new Error('write failed'))
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'uint16',
          single: false
        })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'write failed')).toBe(true)
      })

      // ! Coverage-only: exercises reject branch in FC6 callback
      it('handles single register write error via FC6', async () => {
        await connectClient()
        mockModbusRTU.writeFC6.mockImplementation(
          (_uid: number, _addr: number, _val: number, cb: (err: Error) => void) =>
            cb(new Error('FC6 failed'))
        )

        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'uint16',
          single: true
        })

        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'FC6 failed')).toBe(true)
      })
    })

    describe('writeRaw', () => {
      it('sends the words as given, whatever the byte order the client holds', async () => {
        await connectClient()
        appState.updateRegisterConfig({ littleEndian: true, byteSwap: true })
        mockModbusRTU.writeFC16.mockImplementation(
          (_uid: number, _addr: number, _val: number[], cb: (err: null) => void) => cb(null)
        )

        const outcome = await client.writeRaw({
          type: 'holding_registers',
          address: 3,
          words: [0x1234, 0x5678],
          single: false
        })

        expect(outcome).toEqual({ written: true })
        expect(mockModbusRTU.writeFC16).toHaveBeenCalledWith(
          1,
          3,
          [0x1234, 0x5678],
          expect.any(Function)
        )
      })

      it('sends one word through FC6, and refuses two words as single', async () => {
        await connectClient()
        mockModbusRTU.writeFC6.mockImplementation(
          (_uid: number, _addr: number, _val: number, cb: (err: null) => void) => cb(null)
        )

        await client.writeRaw({ type: 'holding_registers', address: 1, words: [9], single: true })
        const refused = await client.writeRaw({
          type: 'holding_registers',
          address: 1,
          words: [9, 9],
          single: true
        })

        expect(mockModbusRTU.writeFC6).toHaveBeenCalledTimes(1)
        expect(mockModbusRTU.writeFC6).toHaveBeenCalledWith(1, 1, 9, expect.any(Function))
        expect(refused).toEqual({ written: false, reason: 'refused' })
      })

      it('answers the exception the device answered', async () => {
        await connectClient()
        mockModbusRTU.writeFC15.mockImplementation(
          (_uid: number, _addr: number, _val: boolean[], cb: (err: Error) => void) =>
            cb(new Error('Illegal data address'))
        )

        const outcome = await client.writeRaw({
          type: 'coils',
          address: 0,
          values: [true, false],
          single: false
        })

        expect(outcome).toMatchObject({
          written: true,
          error: expect.stringContaining('Illegal data address')
        })
      })

      it('answers not_connected without a connection', async () => {
        expect(
          await client.writeRaw({ type: 'coils', address: 0, values: [true], single: true })
        ).toEqual({ written: false, reason: 'not_connected' })
        expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()
      })
    })

    /**
     * `setTimeout` is client state, not request state.
     *
     * `_read` calls it with `registerConfig.timeout` and both scans call it
     * with their own, and the write path called neither, so FC5, FC6, FC15 and
     * FC16 went out under whatever ran last: the scan field's floor is 100 ms
     * where the toolbar's is 1000, and a connect opens on 3000.
     *
     * Asserted against the order the write went out in rather than against the
     * last call, because a write ends on a read back and that read calls
     * `setTimeout` with the right value on its way: both tests here passed
     * with the write setting nothing at all.
     */
    describe('the timeout a write gives the device', () => {
      /**
       * The timeout the client was left on when `writeFC6` was called.
       *
       * `invocationCallOrder` is one counter across every mock of a run, so the
       * `setTimeout` calls before the write are the ones that decided what it
       * went out under, and the last of those is the one in force.
       */
      const timeoutWhenWritten = (): unknown => {
        const [writeOrder] = mockModbusRTU.writeFC6.mock.invocationCallOrder
        if (writeOrder === undefined) throw new Error('writeFC6 was never called')

        const calls: unknown[] = mockModbusRTU.setTimeout.mock.calls.map(
          (call: unknown[]) => call[0]
        )
        const order: number[] = mockModbusRTU.setTimeout.mock.invocationCallOrder
        return calls.filter((_, index) => (order[index] ?? 0) < writeOrder).at(-1)
      }

      const writeOne = async (): Promise<void> => {
        mockModbusRTU.writeFC6.mockImplementation(
          (_uid: number, _addr: number, _val: number, cb: (err: null) => void) => cb(null)
        )
        await client.write({
          address: 0,
          type: 'holding_registers',
          value: 1,
          dataType: 'uint16',
          single: true
        })
      }

      it('is the register config timeout after a scan set its own', async () => {
        await connectClient()
        mockModbusRTU.readHoldingRegisters.mockResolvedValue({
          data: [0],
          buffer: Buffer.alloc(2)
        })

        const scan = client.scanRegisters({ addressRange: [0, 1], length: 1, timeout: 100 })
        await vi.advanceTimersByTimeAsync(1000)
        await scan
        expect(mockModbusRTU.setTimeout).toHaveBeenLastCalledWith(100)

        await writeOne()

        expect(timeoutWhenWritten()).toBe(appState.registerConfig.timeout)
      })

      // `_connect` opens on 3000, which is the state a write arriving before
      // any read finds.
      it('is the register config timeout on the first write after a connect', async () => {
        await connectClient()
        expect(mockModbusRTU.setTimeout).toHaveBeenLastCalledWith(3000)

        await writeOne()

        expect(timeoutWhenWritten()).toBe(appState.registerConfig.timeout)
      })
    })

    // What `_logTransaction` takes is the last entry in `_transactions`, and it
    // deletes the entry it logs. So a write that files no transaction of its
    // own logs somebody else's and takes it out of the table, and `_onReceive`
    // drops a response whose entry is gone.
    describe('the transaction a write logs', () => {
      let gatedReads: ReturnType<typeof gateTheReads> | undefined
      let writeInFlight: Promise<unknown> | undefined

      /**
       * A read in flight, which is the entry the table holds when a write
       * arrives. The read is gated so it stays in flight for the whole test:
       * the read after a write would otherwise answer and log an entry of its
       * own.
       */
      const aReadInFlight = () => {
        askFor('coils', 0, 10)
        gatedReads = gateTheReads('readCoils')
        fileTransaction()
      }

      /**
       * A write, run up to the read back it ends on.
       *
       * `write` awaits that read back and holds the client until it answers,
       * and the gate above is what it would answer through, so the write is
       * still running when this returns. What the write logs it has logged by
       * then. `afterEach` lets the read answer and waits for the write.
       */
      const writeUpToTheReadBack = async (parameters: WriteParameters): Promise<void> => {
        writeInFlight = client.write(parameters)
        await vi.advanceTimersByTimeAsync(0)
      }

      afterEach(async () => {
        gatedReads?.resolveAll()
        await writeInFlight
        gatedReads = undefined
        writeInFlight = undefined
      })

      it('logs nothing when the coil list is empty', async () => {
        await connectClient()
        aReadInFlight()

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [], single: true })

        expect(getWindowCalls('transaction')).toHaveLength(0)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      it('logs nothing when FC15 is asked for an empty coil list', async () => {
        await connectClient()
        aReadInFlight()

        writeCoilsLikeTheLibrary(null)

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [], single: false })

        expect(mockModbusRTU.writeFC15).not.toHaveBeenCalled()
        const messages = getWindowCalls('backend_message')
        expect(messages.some((m) => m[1].message === 'No coil value to write')).toBe(true)
        expect(getWindowCalls('transaction')).toHaveLength(0)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      it('logs nothing when a single register is asked for a 32 bit value', async () => {
        await connectClient()
        aReadInFlight()

        await writeUpToTheReadBack({
          address: 0,
          type: 'holding_registers',
          value: 70000,
          dataType: 'int32',
          single: true
        })

        expect(getWindowCalls('transaction')).toHaveLength(0)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      it('logs nothing when the data type is one ModKit cannot write', async () => {
        await connectClient()
        aReadInFlight()

        await writeUpToTheReadBack({
          address: 0,
          type: 'holding_registers',
          value: 100,
          dataType: 'utf8',
          single: false
        })

        expect(getWindowCalls('transaction')).toHaveLength(0)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      /**
       * FC5 and FC15 the way the library writes them. `index.js` answers a
       * closed port with a `PortNotOpenError` and returns, and otherwise files
       * the transaction before the buffer goes to the port, so a write that
       * reaches the port leaves one behind whether the device answers or not.
       */
      const writeCoilsLikeTheLibrary = (error: Error | null) => {
        const write = (code: number) =>
          vi.fn(
            (
              _unitId: number,
              address: number,
              _value: boolean | boolean[],
              callback: (err: Error | null) => void
            ) => {
              if (mockModbusRTU.isOpen !== true) {
                callback(new Error('Port Not Open'))
                return
              }
              fileTransaction({ ...createMockTransaction(address), nextCode: code })
              callback(error)
            }
          )
        mockModbusRTU.writeFC5.mockImplementation(write(5))
        mockModbusRTU.writeFC15.mockImplementation(write(15))
      }

      it('refuses a write while not connected', async () => {
        aReadInFlight()
        writeCoilsLikeTheLibrary(null)

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [true], single: true })

        expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()
        const messages = getWindowCalls('backend_message')
        expect(messages.at(-1)?.[1]).toMatchObject({
          message: 'Cannot write, not connected',
          variant: 'warning'
        })
        expect(getWindowCalls('transaction')).toHaveLength(0)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      it('logs the transaction a write of its own filed', async () => {
        await connectClient()
        aReadInFlight()
        writeCoilsLikeTheLibrary(null)

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [true], single: true })

        const transactions = getWindowCalls('transaction')
        expect(transactions).toHaveLength(1)
        expect(transactions[0]?.[1].id).toContain('2__')
        expect(transactions[0]?.[1].code).toBe(5)
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      /**
       * A poll the user starts while a write is on the wire.
       *
       * It was not refused, so both filed a transaction and the write logged
       * the entry the poll's read was still waiting on. On a serial port both
       * file under key 1, where the delete takes the only entry there is and
       * `_onReceive` drops the answer into nothing.
       *
       * The poll is refused now, so the only entry the table holds after the
       * write is the read this test put there, and the write logs its own.
       */
      it('logs its own, and the poll that would have filed a second is refused', async () => {
        await connectClient()
        aReadInFlight()
        writeCoilsLikeTheLibrary(null)

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [true], single: true })
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)

        expect(client.state.polling).toBe(false)
        const messages = getWindowCalls('backend_message').map((message) => message[1].message)
        expect(messages).toContain('Cannot poll during another write')

        const transactions = getWindowCalls('transaction')
        expect(transactions).toHaveLength(1)
        expect(transactions[0]?.[1].id).toContain('2__')
        expect(transactions[0]?.[1].code).toBe(5)
        // The read's entry, which `_onReceive` delivers its answer into.
        expect(Object.keys(mockModbusRTU._transactions)).toEqual(['1'])
      })

      it('logs the transaction of a write the device refused', async () => {
        await connectClient()
        aReadInFlight()
        writeCoilsLikeTheLibrary(new Error('Modbus exception 2: Illegal data address'))

        await writeUpToTheReadBack({ address: 5, type: 'coils', value: [true], single: true })

        const transactions = getWindowCalls('transaction')
        expect(transactions).toHaveLength(1)
        expect(transactions[0]?.[1].id).toContain('2__')
        expect(transactions[0]?.[1].errorMessage).toBe('Modbus exception 2: Illegal data address')
      })
    })

    it('refuses a write during a register scan', async () => {
      await connectClient()
      gateTheReads()
      mockModbusRTU.writeFC5.mockImplementation(
        (_uid: number, _addr: number, _val: boolean, cb: (err: null) => void) => cb(null)
      )

      client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })
      await vi.advanceTimersByTimeAsync(0)
      expect(client.state.scanningRegisters).toBe(true)

      await client.write({ address: 0, type: 'coils', value: [true], single: true })

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'Cannot write during a register scan')).toBe(
        true
      )
      expect(mockModbusRTU.writeFC5).not.toHaveBeenCalled()

      client.stopScanningRegisters()
    })

    /**
     * A scan the user starts while a write is on the wire.
     *
     * It took the client, so the write's read back found a loop reading and
     * skipped itself, and the scan's own requests went out under a write that
     * had not answered. The scan is refused now, so the write reads back what
     * it wrote, which is the whole point of holding the client to the end of
     * it.
     */
    it('refuses a scan started while a write is on the wire, and reads back', async () => {
      await connectClient()
      askFor('coils', 0, 1)
      mockModbusRTU.readCoils.mockResolvedValue({ data: [true], buffer: Buffer.from([1]) })
      const finishers: Array<() => void> = []
      mockModbusRTU.writeFC5.mockImplementation(
        (_uid: number, _addr: number, _val: boolean, cb: (err: null) => void) => {
          finishers.push(() => cb(null))
        }
      )

      const writePromise = client.write({ address: 0, type: 'coils', value: [true], single: true })
      await vi.advanceTimersByTimeAsync(0)

      client.scanRegisters({ addressRange: [50, 69], length: 10, timeout: 1000 })
      await vi.advanceTimersByTimeAsync(0)

      expect(client.state.scanningRegisters).toBe(false)
      expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
        'Cannot scan during another write'
      )
      expect(mockModbusRTU.readCoils).not.toHaveBeenCalled()

      const [finishWrite] = finishers
      if (!finishWrite) throw new Error('writeFC5 was never called')
      finishWrite()
      await writePromise

      expect(mockModbusRTU.readCoils).toHaveBeenCalledTimes(1)
    })

    /**
     * Who may put a request on the wire, asked of main rather than of a
     * control.
     *
     * `read` and `write` asked; the three loops claimed the client by setting
     * their own flag and asking nobody, so a poll or a scan started during any
     * of the five put a second master on the bus. A greyed button is not the
     * guard: both windows load the same renderer and every client channel
     * reaches this class.
     *
     * A scan is the one caller that does not ask about a poll, because
     * `scanUnitIds` and `scanRegisters` stop one rather than being refused by
     * one, and that is settled before `stopPolling` so a refused scan leaves
     * the poll where it found it.
     */
    describe('a loop that finds the client taken', () => {
      /** The client in one owned state, and the state left over afterwards. */
      const whileReading = async (): Promise<void> => {
        gateTheReads()
        void client.read()
        await vi.advanceTimersByTimeAsync(0)
        expect(client.state.reading).toBe(true)
      }

      const whileScanningUnitIds = async (): Promise<void> => {
        gateTheReads()
        void client.scanUnitIds({
          range: [5, 6],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 1000
        })
        await vi.advanceTimersByTimeAsync(0)
        expect(client.state.scanningUnitIds).toBe(true)
      }

      it('refuses a poll started during a read', async () => {
        await connectClient()
        await whileReading()

        client.startPolling()

        expect(client.state.polling).toBe(false)
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
          'Cannot poll during another read'
        )
      })

      it('refuses a poll started during a unit id scan', async () => {
        await connectClient()
        await whileScanningUnitIds()

        client.startPolling()

        expect(client.state.polling).toBe(false)
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
          'Cannot poll during a unit id scan'
        )
        client.stopScanningUnitIds()
      })

      it('refuses a register scan started during a unit id scan', async () => {
        await connectClient()
        await whileScanningUnitIds()

        await client.scanRegisters({ addressRange: [0, 1], length: 1, timeout: 1000 })

        expect(client.state.scanningRegisters).toBe(false)
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
          'Cannot scan during a unit id scan'
        )
        client.stopScanningUnitIds()
      })

      it('refuses a unit id scan started during a read', async () => {
        await connectClient()
        await whileReading()

        await client.scanUnitIds({
          range: [5, 6],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 1000
        })

        expect(client.state.scanningUnitIds).toBe(false)
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
          'Cannot scan during another read'
        )
      })

      // The poll a scan stops, which is the one state a scan does not ask
      // about. Refusing it here would have made the scan dialog's Start button
      // unusable while polling, where today it stops the poll and runs.
      it('takes a register scan started during a poll, and stops the poll', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(100)
        expect(client.state.polling).toBe(true)

        const scan = client.scanRegisters({ addressRange: [0, 1], length: 1, timeout: 1000 })
        await vi.advanceTimersByTimeAsync(1000)
        await scan

        expect(client.state.polling).toBe(false)
        expect(getWindowCalls('backend_message').map((m) => m[1].message)).not.toContain(
          'Cannot scan during a poll'
        )
      })

      /**
       * The poll's last read, which `stopPolling` does not wait for.
       *
       * It ends the chain and returns, and a chain inside `_read`'s group loop
       * stays there: that loop breaks on the connect state, not on the
       * generation. So the scan's requests went out over the poll's, which on
       * a serial port is the transaction key 1 collision the whole refusal
       * exists to prevent.
       */
      it('waits for the poll read still on the wire before it scans', async () => {
        await connectClient()
        const gated = gateTheReads()
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)

        const scan = client.scanRegisters({ addressRange: [0, 1], length: 1, timeout: 1000 })
        await vi.advanceTimersByTimeAsync(1000)

        // The poll's read has not answered, so the scan has put nothing on the
        // client: one call, and it is the poll's.
        expect(client.state.polling).toBe(false)
        expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledTimes(1)

        // The scan's own reads answer through a fresh mock, because
        // `resolveAll` only resolves the gates that were open when it ran.
        setupHoldingRegisterReadMock([100])
        gated.resolveAll()
        await vi.advanceTimersByTimeAsync(1000)
        await scan

        expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBeGreaterThan(1)
      })

      describe.each([
        {
          scan: 'register scan',
          flag: 'scanningRegisters' as const,
          start: () => client.scanRegisters({ addressRange: [50, 51], length: 1, timeout: 1000 }),
          stop: () => client.stopScanningRegisters(),
          stopOther: () => client.stopScanningUnitIds(),
          stoppedOutcome: {
            scanned: true,
            stopped: true,
            stoppedBy: 'user',
            found: [],
            errors: []
          },
          firstRequest: 'read 50',
          startNext: () =>
            client.scanRegisters({ addressRange: [70, 71], length: 1, timeout: 1000 }),
          nextRequests: ['read 70', 'read 71'],
          nextOutcome: {
            scanned: true,
            stopped: false,
            found: [expect.objectContaining({ id: 70 }), expect.objectContaining({ id: 71 })]
          },
          nextFound: [70, 71]
        },
        {
          scan: 'unit id scan',
          flag: 'scanningUnitIds' as const,
          start: () =>
            client.scanUnitIds({
              range: [5, 6],
              address: 60,
              length: 1,
              registerTypes: ['holding_registers'],
              timeout: 1000
            }),
          stop: () => client.stopScanningUnitIds(),
          stopOther: () => client.stopScanningRegisters(),
          stoppedOutcome: { scanned: true, stopped: true, stoppedBy: 'user', results: [] },
          firstRequest: 'read 60',
          startNext: () =>
            client.scanUnitIds({
              range: [7, 8],
              address: 80,
              length: 1,
              registerTypes: ['holding_registers'],
              timeout: 1000
            }),
          nextRequests: ['read 80', 'read 80'],
          nextOutcome: {
            scanned: true,
            stopped: false,
            results: [expect.objectContaining({ id: 7 }), expect.objectContaining({ id: 8 })]
          },
          nextFound: [7, 8]
        }
      ])('the requests of a $scan', (scanCase) => {
        const { scan, flag, start, stop, stopOther, stoppedOutcome, firstRequest } = scanCase
        const { startNext, nextRequests, nextOutcome, nextFound } = scanCase
        const aWrite: WriteParameters = { address: 5, type: 'coils', value: [true], single: true }
        let wire: string[]
        let out: number
        let mostOut: number
        let answers: Array<() => void>

        /** Every request stays out until the test answers it, the oldest first. */
        const answerNext = async (): Promise<void> => {
          const answer = answers.shift()
          if (!answer) throw new Error('no request is out')
          answer()
          await vi.advanceTimersByTimeAsync(0)
        }

        const sent = (request: string, answer: () => void): void => {
          wire.push(request)
          mostOut = Math.max(mostOut, ++out)
          answers.push(() => {
            out--
            answer()
          })
        }

        beforeEach(async () => {
          wire = []
          out = 0
          mostOut = 0
          answers = []
          mockModbusRTU.readHoldingRegisters.mockImplementation(
            (address: number) =>
              new Promise((resolve) =>
                sent(`read ${address}`, () =>
                  resolve({ data: [1], buffer: Buffer.from([0x00, 0x01]) })
                )
              )
          )
          mockModbusRTU.writeFC5.mockImplementation(
            (_uid: number, address: number, _value: boolean, next: (error: null) => void) =>
              sent(`write ${address}`, () => next(null))
          )
          await connectClient()
        })

        const poll = async (): Promise<void> => {
          client.startPolling()
          await vi.advanceTimersByTimeAsync(0)
          expect(wire).toEqual(['read 0'])
        }

        it('keep out a write that comes while it waits for the last read of the poll', async () => {
          await poll()

          const scanned = start()
          const written = client.write(aWrite)
          while (answers.length > 0) await answerNext()

          expect(mostOut).toBe(1)
          expect(await written).toEqual({ written: false, reason: 'busy' })
          expect(getWindowCalls('backend_message').map((m) => m[1].message)).toContain(
            `Cannot write during a ${scan}`
          )
          expect(await scanned).toMatchObject({ scanned: true, stopped: false })
          expect(wire.slice(0, 2)).toEqual(['read 0', firstRequest])
        })

        it('do not go out while a write waits behind the poll', async () => {
          await poll()

          const written = client.write(aWrite)
          const scanned = start()
          expect(await scanned).toEqual({ scanned: false, reason: 'busy' })
          await answerNext()
          await answerNext()

          expect(await written).toEqual({ written: true })
          expect(wire.slice(0, 2)).toEqual(['read 0', 'write 5'])
          expect(mostOut).toBe(1)
          expect(client.state.polling).toBe(true)
          client.stopPolling()
        })

        // Stopping gives the client up at once, with the last request still out.
        it('hold back a write that comes after a stop', async () => {
          const scanned = start()
          await vi.advanceTimersByTimeAsync(0)
          stop()
          const written = client.write(aWrite)
          await vi.advanceTimersByTimeAsync(0)
          expect(wire).toEqual([firstRequest])

          await answerNext()
          await answerNext()

          expect(await scanned).toMatchObject({ scanned: true, stopped: true })
          expect(await written).toEqual({ written: true })
          expect(wire).toEqual([firstRequest, 'write 5'])
          expect(mostOut).toBe(1)
        })

        it('never go out where it is stopped while it waits for the poll', async () => {
          await poll()

          const scanned = start()
          stop()
          await answerNext()

          expect(await scanned).toEqual(stoppedOutcome)
          expect(wire).toEqual(['read 0'])
          expect(client.state[flag]).toBe(false)
        })

        it('never go out where the connection goes while it waits for the poll', async () => {
          await poll()

          const scanned = start()
          mockModbusRTU.isOpen = false
          fireClientEvent('close')

          expect(await scanned).toEqual({ scanned: false, reason: 'not_connected' })
          expect(wire).toEqual(['read 0'])
          expect(client.state[flag]).toBe(false)
        })

        /** The register addresses or unit ids the window was told about. */
        const reported = (): number[] => [
          ...getWindowCalls('register_data').flatMap((call) =>
            call[1].map((row: { id: number }) => row.id)
          ),
          ...getWindowCalls('scan_unit_id_result').map((call) => call[1].id)
        ]
        const progress = (): number[] => getWindowCalls('scan_progress').map((call) => call[1])

        describe('once it is stopped', () => {
          it('report nothing of the answer that was still out', async () => {
            const scanned = start()
            await vi.advanceTimersByTimeAsync(0)
            stop()
            await answerNext()

            expect(await scanned).toEqual(stoppedOutcome)
            expect(wire).toEqual([firstRequest])
            expect(reported()).toEqual([])
            expect(progress()).toEqual([])
            expect(getLastClientState()[flag]).toBe(false)
          })

          it('say nothing of a request that failed after the stop', async () => {
            const failures: Array<(error: Error) => void> = []
            mockModbusRTU.readHoldingRegisters.mockImplementation(
              () => new Promise((_resolve, reject) => failures.push(reject))
            )
            const scanned = start()
            await vi.advanceTimersByTimeAsync(0)
            stop()
            expect(failures).toHaveLength(1)
            failures.forEach((fail) => fail(new Error('Timed out')))

            expect(await scanned).toEqual(stoppedOutcome)
            expect(getWindowCalls('backend_message').map((m) => m[1].message)).not.toContain(
              'Timed out'
            )
          })

          it('keep what they found before the stop', async () => {
            const scanned = startNext()
            await vi.advanceTimersByTimeAsync(0)
            await answerNext()
            stop()
            await answerNext()

            const outcome = await scanned
            if (!outcome.scanned) throw new Error('the scan did not run')
            expect(outcome.stopped).toBe(true)
            const found = 'found' in outcome ? outcome.found : outcome.results
            expect(found.map(({ id }) => id)).toEqual(nextFound.slice(0, 1))
            expect(reported()).toEqual(nextFound.slice(0, 1))
          })

          it('leave the scan started after it alone', async () => {
            const first = start()
            await vi.advanceTimersByTimeAsync(0)
            stop()
            const second = startNext()
            await vi.advanceTimersByTimeAsync(0)
            expect(wire).toEqual([firstRequest])

            await answerNext()
            expect(await first).toEqual(stoppedOutcome)
            expect(client.state[flag]).toBe(true)
            expect(getLastClientState()[flag]).toBe(true)
            expect(progress()).toEqual([])

            while (answers.length > 0) await answerNext()

            expect(await second).toMatchObject(nextOutcome)
            expect(wire).toEqual([firstRequest, ...nextRequests])
            expect(mostOut).toBe(1)
            expect(reported()).toEqual(nextFound)
            expect(progress().at(-1)).toBe(100)
            expect(Math.max(...progress())).toBe(100)
            expect(client.state[flag]).toBe(false)
          })

          it('never go out where the stop comes while they wait for the wire', async () => {
            const first = start()
            await vi.advanceTimersByTimeAsync(0)
            stop()
            const second = startNext()
            await vi.advanceTimersByTimeAsync(0)
            stop()
            while (answers.length > 0) await answerNext()

            expect(await first).toEqual(stoppedOutcome)
            expect(await second).toEqual(stoppedOutcome)
            expect(wire).toEqual([firstRequest])
          })

          it('announce nothing where the stop comes while they wait for the poll', async () => {
            await poll()

            const scanned = start()
            stop()
            await answerNext()
            await scanned

            expect(getWindowCalls('scan_started')).toEqual([])
            expect(progress()).toEqual([])
            // The dialog's button reads this one.
            expect(getLastClientState()[flag]).toBe(false)
          })

          it('do not come back with a scan started while both wait for the poll', async () => {
            await poll()

            const first = start()
            stop()
            const second = startNext()
            while (answers.length > 0) await answerNext()

            expect(await first).toEqual(stoppedOutcome)
            expect(await second).toMatchObject(nextOutcome)
            expect(wire).toEqual(['read 0', ...nextRequests])
            expect(reported()).toEqual(nextFound)
          })
        })

        // The renderer stops a unit id scan on every load, whatever runs.
        it('go on where the other kind of scan is stopped', async () => {
          const scanned = start()
          await vi.advanceTimersByTimeAsync(0)
          stopOther()
          while (answers.length > 0) await answerNext()

          expect(await scanned).toMatchObject({ scanned: true, stopped: false })
          expect(wire).toHaveLength(2)
        })
      })

      it('counts no step of a stopped register scan in the unit id scan after it', async () => {
        await connectClient()
        const gated: Array<() => void> = []
        mockModbusRTU.readHoldingRegisters.mockImplementation(
          () =>
            new Promise((resolve) =>
              gated.push(() => resolve({ data: [1], buffer: Buffer.from([0, 1]) }))
            )
        )
        const first = client.scanRegisters({ addressRange: [50, 51], length: 1, timeout: 1000 })
        await vi.advanceTimersByTimeAsync(0)
        client.stopScanningRegisters()
        const second = client.scanUnitIds({
          range: [1, 4],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 1000
        })
        for (const answer of gated) {
          // Past the 100 ms between two reports, so every step is reported.
          await vi.advanceTimersByTimeAsync(150)
          answer()
          await vi.advanceTimersByTimeAsync(0)
        }
        await first
        await second

        expect(getWindowCalls('scan_progress').map((call) => call[1])).toEqual([25, 50, 75, 100])
      })

      // The poll's last read belongs to its group, whoever waits for it.
      it('leaves the last read of the poll a read of its group', async () => {
        await connectClient()
        const gated = gateTheReads()
        client.startPolling()
        await vi.advanceTimersByTimeAsync(0)

        const scan = client.scanRegisters({ addressRange: [50, 50], length: 1, timeout: 1000 })
        setupHoldingRegisterReadMock([100])
        gated.resolveAll()
        await scan

        const [result] = getWindowCalls('read_group_result').map((call) => call[1])
        expect(result.rows[0]).toMatchObject({ id: 0, isScanned: false })
        const [found] = getWindowCalls('register_data').map((call) => call[1])
        expect(found[0]).toMatchObject({ id: 50, isScanned: true })
      })

      // A poll starting twice is two callers arriving at once rather than a
      // mistake, so it stays the silent no-op it was.
      it('says nothing when a poll is started while polling', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        client.startPolling()
        await vi.advanceTimersByTimeAsync(100)
        const before = getWindowCalls('backend_message').length

        client.startPolling()

        expect(client.state.polling).toBe(true)
        expect(getWindowCalls('backend_message')).toHaveLength(before)
        client.stopPolling()
      })
    })

    // Every `sent: false` branch says why in a snackbar and puts nothing on the
    // wire, so the device holds what it held and there is nothing to read back.
    it('reads nothing back when the write never reached the wire', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      await client.write({
        address: 0,
        type: 'holding_registers',
        value: 100,
        dataType: 'utf8',
        single: false
      })

      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      expect(getWindowCalls('backend_message').at(-1)?.[1]).toMatchObject({
        message: 'ModKit cannot write a value as UTF-8',
        variant: 'warning'
      })
      expect(client.state.writing).toBe(false)
    })

    describe('a write while a write is in flight', () => {
      /**
       * FC6, held open. The callback is what the library answers through, so
       * the write is on the wire until a finisher runs.
       */
      const gateTheRegisterWrites = () => {
        const gates: Array<() => void> = []
        mockModbusRTU.writeFC6.mockImplementation(
          (_unitId: number, address: number, _value: number, callback: (error: null) => void) => {
            fileTransaction({ ...createMockTransaction(address), nextCode: 6 })
            gates.push(() => callback(null))
          }
        )
        return {
          resolveAll: (): void => {
            gates.forEach((gate) => gate())
          }
        }
      }

      const aRegisterWrite = {
        address: 0,
        type: 'holding_registers',
        value: 1,
        dataType: 'uint16',
        single: true
      } as const

      it('sends one request and tells the second caller what is running', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        const gate = gateTheRegisterWrites()

        const first = client.write(aRegisterWrite)
        await vi.advanceTimersByTimeAsync(0)
        await client.write({ ...aRegisterWrite, value: 2 })

        expect(mockModbusRTU.writeFC6).toHaveBeenCalledTimes(1)
        expect(getWindowCalls('backend_message').at(-1)?.[1]).toMatchObject({
          message: 'Cannot write during another write',
          variant: 'warning'
        })

        gate.resolveAll()
        await first
      })

      it('says a write is running while it runs, and stops saying so', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        const gate = gateTheRegisterWrites()

        const first = client.write(aRegisterWrite)
        await vi.advanceTimersByTimeAsync(0)
        expect(client.state.writing).toBe(true)
        expect(getLastClientState()?.writing).toBe(true)

        gate.resolveAll()
        await first

        expect(client.state.writing).toBe(false)
        expect(getLastClientState()?.writing).toBe(false)
      })

      it('refuses a read while it runs, which shares the client', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        const gate = gateTheRegisterWrites()

        const first = client.write(aRegisterWrite)
        await vi.advanceTimersByTimeAsync(0)
        await client.read()

        expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
        expect(getWindowCalls('backend_message').at(-1)?.[1]).toMatchObject({
          message: 'Cannot read during another write',
          variant: 'warning'
        })

        gate.resolveAll()
        await first
      })

      /**
       * The read back is the second half of the write, and the sequence the
       * flag covers is write, wait, read back, wait, free. A second write
       * arriving between the device's answer and the read back's is what a
       * double click on the write cell or a second bit toggle is.
       */
      it('is still running while its read back is', async () => {
        await connectClient()
        const reads = gateTheReads()
        const writes = gateTheRegisterWrites()

        const first = client.write(aRegisterWrite)
        await vi.advanceTimersByTimeAsync(0)
        writes.resolveAll()
        await vi.advanceTimersByTimeAsync(0)

        expect(client.state.reading).toBe(true)
        expect(client.state.writing).toBe(true)
        await client.write({ ...aRegisterWrite, value: 2 })
        expect(mockModbusRTU.writeFC6).toHaveBeenCalledTimes(1)
        expect(getWindowCalls('backend_message').at(-1)?.[1]).toMatchObject({
          message: 'Cannot write during another write',
          variant: 'warning'
        })

        reads.resolveAll()
        await first
        expect(client.state.writing).toBe(false)
      })

      it('writes again once the first has answered', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])
        mockModbusRTU.writeFC6.mockImplementation(
          (_unitId: number, _address: number, _value: number, callback: (error: null) => void) =>
            callback(null)
        )

        await client.write(aRegisterWrite)
        await client.write({ ...aRegisterWrite, value: 2 })

        expect(mockModbusRTU.writeFC6).toHaveBeenCalledTimes(2)
      })
    })
  })

  describe('scan unit ids full flow', () => {
    it('calls setID for each unit ID in range', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      // Clear mocks after connect
      mockModbusRTU.setID.mockClear()

      const scanPromise = client.scanUnitIds({
        range: [5, 7],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(mockModbusRTU.setID).toHaveBeenCalledWith(5)
      expect(mockModbusRTU.setID).toHaveBeenCalledWith(6)
      expect(mockModbusRTU.setID).toHaveBeenCalledWith(7)
      expect(mockModbusRTU.setID).toHaveBeenCalledTimes(3)
    })

    it('scans range and emits results for each unit', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 3],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(3)
      expect(results[0]?.[1].id).toBe(1)
      expect(results[1]?.[1].id).toBe(2)
      expect(results[2]?.[1].id).toBe(3)
      expect(results[0]?.[1].registerTypes).toContain('holding_registers')
    })

    it('records errors for failed register type reads', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockRejectedValue(new Error('coils failed'))
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['coils', 'holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].errorMessage.coils).toBe('coils failed')
      expect(results[0]?.[1].registerTypes).toContain('holding_registers')
      expect(results[0]?.[1].registerTypes).not.toContain('coils')
    })

    // The loop reads the flag once, at the top, so a cancel during any register
    // type ends the unit before the next one.
    it('reads no further register type for a unit cancelled mid-list', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockResolvedValue({ data: [true], buffer: Buffer.from([0x01]) })
      mockModbusRTU.readDiscreteInputs.mockImplementation(async () => {
        client.stopScanningUnitIds()
        return { data: [true], buffer: Buffer.from([0x01]) }
      })
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })
      mockModbusRTU.readInputRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

      const scanPromise = client.scanUnitIds({
        range: [1, 5],
        address: 0,
        length: 1,
        registerTypes: ['coils', 'discrete_inputs', 'holding_registers', 'input_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
      expect(mockModbusRTU.readInputRegisters).not.toHaveBeenCalled()
      expect(getWindowCalls('scan_unit_id_result').length).toBe(0)
    })

    // ! Coverage-only: exercises error path for discrete_inputs in scanUnitIds
    it('records error for discrete_inputs read failure', async () => {
      await connectClient()
      mockModbusRTU.readDiscreteInputs.mockRejectedValue(new Error('discrete failed'))
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['discrete_inputs', 'holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].errorMessage.discrete_inputs).toBe('discrete failed')
      expect(results[0]?.[1].registerTypes).not.toContain('discrete_inputs')
    })

    it('stops mid-scan when stopScanningUnitIds is called', async () => {
      await connectClient()
      // A device takes time to answer, and a stop arrives in between.
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 100],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })

      // Stop after a short time
      await vi.advanceTimersByTimeAsync(50)
      client.stopScanningUnitIds()
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      // Should have scanned far fewer than 100 units
      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBeLessThan(100)
      expect(client.state.scanningUnitIds).toBe(false)
    })

    // The test above reads the results, which stop arriving either way. This one
    // reads the loop: `_scanUnitIds` sets the unit id before it reads the flag,
    // so the last id handed to `setID` is the last iteration that ran.
    it('leaves the remaining unit ids unvisited after a cancel', async () => {
      await connectClient()
      // A device takes time to answer, and a stop arrives in between.
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        return { data: [0], buffer: Buffer.alloc(2) }
      })
      mockModbusRTU.setID.mockClear()

      const scanPromise = client.scanUnitIds({
        range: [1, 100],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })

      // About ten ids in, at a millisecond an answer.
      await vi.advanceTimersByTimeAsync(10)
      client.stopScanningUnitIds()
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const lastId = mockModbusRTU.setID.mock.calls.at(-1)?.[0]
      expect(lastId).toBeLessThan(20)
    })

    it('stops a unit id scan when the connection drops mid-scan', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })
      // 'error' rather than 'close': close schedules a reconnect, and a
      // reconnect calls setID again, which is what this asserts on.
      mockModbusRTU.readHoldingRegisters.mockImplementationOnce(async () => {
        fireClientEvent('error', new Error('socket hang up'))
        throw new Error('Port Not Open')
      })
      mockModbusRTU.setID.mockClear()

      const scanPromise = client.scanUnitIds({
        range: [1, 100],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const lastId = mockModbusRTU.setID.mock.calls.at(-1)?.[0]
      expect(lastId).toBe(1)
    })

    // The dialogs read this flag out of `client_state` to decide whether Close
    // is live, so the state reporting the disconnect is where it has to be
    // false. The loop sets it false on its own way out, one read later.
    it('the client_state reporting a disconnect says the unit id scan is over', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })
      mockModbusRTU.readHoldingRegisters.mockImplementationOnce(async () => {
        await client.disconnect()
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 100],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const states = getWindowCalls('client_state').map((call) => call[1])
      const firstDisconnected = states.find((state) => state.connectState === 'disconnected')
      expect(firstDisconnected?.scanningUnitIds).toBe(false)
    })

    it('scans all four register types', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockResolvedValue({ data: [true], buffer: Buffer.from([0x01]) })
      mockModbusRTU.readDiscreteInputs.mockResolvedValue({
        data: [true],
        buffer: Buffer.from([0x01])
      })
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })
      mockModbusRTU.readInputRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['coils', 'discrete_inputs', 'holding_registers', 'input_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].registerTypes).toContain('coils')
      expect(results[0]?.[1].registerTypes).toContain('discrete_inputs')
      expect(results[0]?.[1].registerTypes).toContain('holding_registers')
      expect(results[0]?.[1].registerTypes).toContain('input_registers')
    })

    it('emits scan progress', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 2],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const progress = getWindowCalls('scan_progress')
      expect(progress.length).toBeGreaterThan(0)
      // Last progress should be 100
      expect(progress.at(-1)?.[1]).toBe(100)
    })

    // The loop visits what was asked for, so a type left out is never read.
    it('skips holding_registers when not in registerTypes', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockResolvedValue({ data: [true], buffer: Buffer.from([0x01]) })
      mockModbusRTU.readInputRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['coils', 'input_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].registerTypes).toContain('coils')
      expect(results[0]?.[1].registerTypes).toContain('input_registers')
      expect(results[0]?.[1].registerTypes).not.toContain('holding_registers')
      // holding_registers should never have been read
      expect(mockModbusRTU.readHoldingRegisters).not.toHaveBeenCalled()
    })

    // ! Coverage-only: exercises error path for holding_registers in scanUnitIds
    it('records error for holding_registers read failure', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockRejectedValue(new Error('holding reg failed'))
      mockModbusRTU.readInputRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers', 'input_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].errorMessage.holding_registers).toBe('holding reg failed')
      expect(results[0]?.[1].registerTypes).toContain('input_registers')
      expect(results[0]?.[1].registerTypes).not.toContain('holding_registers')
    })

    // ! Coverage-only: exercises error path for input_registers in scanUnitIds
    it('records error for input_registers read failure', async () => {
      await connectClient()
      mockModbusRTU.readInputRegisters.mockRejectedValue(new Error('input reg failed'))
      mockModbusRTU.readHoldingRegisters.mockResolvedValue({
        data: [0],
        buffer: Buffer.alloc(2)
      })

      const scanPromise = client.scanUnitIds({
        range: [1, 1],
        address: 0,
        length: 1,
        registerTypes: ['holding_registers', 'input_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const results = getWindowCalls('scan_unit_id_result')
      expect(results.length).toBe(1)
      expect(results[0]?.[1].errorMessage.input_registers).toBe('input reg failed')
      expect(results[0]?.[1].registerTypes).toContain('holding_registers')
      expect(results[0]?.[1].registerTypes).not.toContain('input_registers')
    })

    it('logs the transaction of every probe it made', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockImplementation(async (address: number, length: number) => {
        fileTransaction({ ...createMockTransaction(address, length), nextCode: 1 })
        return { data: [false], buffer: Buffer.alloc(1) }
      })
      setupHoldingRegisterReadMock([0])

      const scanPromise = client.scanUnitIds({
        range: [5, 6],
        address: 3,
        length: 1,
        registerTypes: ['coils', 'holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const transactions = getWindowCalls('transaction')
      expect(transactions.map((call) => call[1].code)).toEqual([1, 3, 1, 3])
      expect(Object.keys(mockModbusRTU._transactions)).toEqual([])
    })

    it('logs the transaction of a probe that was refused', async () => {
      await connectClient()
      mockModbusRTU.readCoils.mockImplementation(async (address: number, length: number) => {
        fileTransaction(createMockTransaction(address, length))
        throw Object.assign(new Error('Illegal function'), { modbusCode: 1 })
      })

      const scanPromise = client.scanUnitIds({
        range: [5, 5],
        address: 3,
        length: 1,
        registerTypes: ['coils'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const transactions = getWindowCalls('transaction')
      expect(transactions.map((call) => call[1].errorMessage)).toEqual(['Illegal function'])
      expect(Object.keys(mockModbusRTU._transactions)).toEqual([])
    })

    it('logs every probe on a serial port, where they share one key', async () => {
      await connectClient()
      serialPort()
      setupHoldingRegisterReadMock([0])

      const scanPromise = client.scanUnitIds({
        range: [5, 6],
        address: 3,
        length: 1,
        registerTypes: ['holding_registers'],
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const transactions = getWindowCalls('transaction')
      expect(transactions.map((call) => call[1].id.split('__')[0])).toEqual(['1', '1'])
      expect(Object.keys(mockModbusRTU._transactions)).toEqual([])
    })
  })

  describe('scan registers full flow', () => {
    it('logs the transaction of every read it made', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      const scanPromise = client.scanRegisters({
        addressRange: [50, 69],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const transactions = getWindowCalls('transaction')
      expect(transactions.map((call) => call[1].address)).toEqual([50, 60])
      expect(Object.keys(mockModbusRTU._transactions)).toEqual([])
    })

    it('sets unit ID before scanning', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      appState.updateConnectionConfig({ unitId: 42 })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 5],
        length: 5,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(mockModbusRTU.setID).toHaveBeenCalledWith(42)
    })

    // The answer of `client_scan_registers` names the unit and the type it was
    // asked for, and both can change while the poll's last read is out.
    it('scans the unit and the type it was asked for', async () => {
      await connectClient()
      const gated = gateTheReads()
      client.startPolling()
      await vi.advanceTimersByTimeAsync(0)

      const scan = client.scanRegisters({ addressRange: [50, 50], length: 1, timeout: 1000 })
      appState.updateConnectionConfig({ unitId: 42 })
      appState.updateRegisterConfig({ type: 'coils' })
      setupHoldingRegisterReadMock([100])
      gated.resolveAll()
      await scan

      expect(mockModbusRTU.setID.mock.calls.at(-1)).toEqual([1])
      expect(mockModbusRTU.readHoldingRegisters.mock.calls.at(-1)).toEqual([50, 1])
      expect(mockModbusRTU.readCoils).not.toHaveBeenCalled()
    })

    it('calls setID before the first read operation', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      appState.updateConnectionConfig({ unitId: 99 })

      // Clear mocks after connect (which also calls setID)
      mockModbusRTU.setID.mockClear()
      mockModbusRTU.readHoldingRegisters.mockClear()

      const scanPromise = client.scanRegisters({
        addressRange: [0, 5],
        length: 5,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      // setID must have been called before the first read
      expect(firstCallOrder(mockModbusRTU.setID, 'setID')).toBeLessThan(
        firstCallOrder(mockModbusRTU.readHoldingRegisters, 'readHoldingRegisters')
      )
    })

    it('scans address range and sends non-zero data', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      const scanPromise = client.scanRegisters({
        addressRange: [0, 20],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const dataCalls = getWindowCalls('register_data')
      expect(dataCalls.length).toBeGreaterThan(0)
      expect(client.state.scanningRegisters).toBe(false)
    })

    it.each([
      ['the type it names', 'coils' as const, 'coils'],
      ['the type of the client when it names none', undefined, 'holding_registers']
    ])('says what it scans, with %s', async (_case, registerType, type) => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      const scanPromise = client.scanRegisters({
        addressRange: [5, 20],
        length: 10,
        timeout: 1000,
        registerType
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(getWindowCalls('scan_started').map((call) => call[1])).toEqual([
        { type, range: [5, 20] }
      ])
    })

    it('says what it scans before its first request', async () => {
      await connectClient()
      let sentBefore: unknown[] = []
      mockModbusRTU.readHoldingRegisters.mockImplementationOnce(async () => {
        sentBefore = getWindowCalls('scan_started').map((call) => call[1])
        return { data: [0], buffer: Buffer.alloc(2) }
      })

      const scanPromise = client.scanRegisters({ addressRange: [5, 5], length: 1, timeout: 1000 })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      expect(sentBefore).toEqual([{ type: 'holding_registers', range: [5, 5] }])
    })

    it('says nothing of a scan it refuses', async () => {
      await client.scanRegisters({ addressRange: [5, 20], length: 10, timeout: 1000 })

      expect(getWindowCalls('scan_started')).toEqual([])
    })

    it('filters out zero-value registers during scan', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(
        async (address: number, length: number) => {
          mockModbusRTU._transactions = { '1': createMockTransaction(address, length) }
          return { data: [0], buffer: Buffer.alloc(2) }
        }
      )

      const scanPromise = client.scanRegisters({
        addressRange: [0, 5],
        length: 1,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      // Zero-value registers are filtered out, so no data should be sent
      const dataCalls = getWindowCalls('register_data')
      dataCalls.forEach((call) => {
        expect(call[1].length).toBe(0)
      })
    })

    describe('how fast a scan runs, and what it reports', () => {
      it('waits for nothing but the device', async () => {
        await connectClient()
        setupHoldingRegisterReadMock([100])

        await client.scanRegisters({ addressRange: [0, 999], length: 10, timeout: 1000 })

        expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBe(100)
        expect(client.state.scanningRegisters).toBe(false)
      })

      it('says how far it has got every 100 ms, and 100 at the end', async () => {
        await connectClient()
        mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 1))
          return { data: new Array(10).fill(100), buffer: Buffer.alloc(20) }
        })

        const scanPromise = client.scanRegisters({
          addressRange: [0, 9999],
          length: 10,
          timeout: 1000
        })
        await vi.advanceTimersByTimeAsync(2000)
        await scanPromise

        const progress = getWindowCalls('scan_progress').map((call) => call[1])
        // A thousand answers a millisecond apart: a report per 100 ms of them,
        // not one per answer.
        expect(progress.length).toBeGreaterThan(5)
        expect(progress.length).toBeLessThan(20)
        expect(progress.at(-1)).toBe(100)
      })

      it('sends the result of each unit id without waiting', async () => {
        await connectClient()
        mockModbusRTU.readHoldingRegisters.mockResolvedValue({ data: [0], buffer: Buffer.alloc(2) })

        await client.scanUnitIds({
          range: [1, 5],
          address: 0,
          length: 1,
          registerTypes: ['holding_registers'],
          timeout: 1000
        })

        expect(getWindowCalls('scan_unit_id_result').map((call) => call[1].id)).toEqual([
          1, 2, 3, 4, 5
        ])
      })
    })

    it('stops mid-scan when stopScanningRegisters is called', async () => {
      await connectClient()
      // A device takes time to answer, and a stop arrives in between.
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        return { data: new Array(10).fill(100), buffer: Buffer.alloc(20) }
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 1000],
        length: 10,
        timeout: 1000
      })

      await vi.advanceTimersByTimeAsync(50)
      client.stopScanningRegisters()
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      // Should have stopped early
      expect(mockModbusRTU.readHoldingRegisters.mock.calls.length).toBeLessThan(100)
      expect(client.state.scanningRegisters).toBe(false)
    })

    it('stops a register scan when the connection drops mid-scan', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      mockModbusRTU.readHoldingRegisters.mockImplementationOnce(async () => {
        fireClientEvent('error', new Error('socket hang up'))
        throw new Error('Port Not Open')
      })
      mockModbusRTU.readHoldingRegisters.mockClear()

      const scanPromise = client.scanRegisters({
        addressRange: [0, 999],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const lastAddress = mockModbusRTU.readHoldingRegisters.mock.calls.at(-1)?.[0]
      expect(lastAddress).toBe(0)
    })

    // The dialogs read this flag out of `client_state` to decide whether Close
    // is live, so the state reporting the disconnect is where it has to be
    // false. The loop sets it false on its own way out, one read later.
    it('the client_state reporting a disconnect says the register scan is over', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])
      mockModbusRTU.readHoldingRegisters.mockImplementationOnce(async () => {
        await client.disconnect()
        return { data: [100], buffer: Buffer.from([0x00, 0x64]) }
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 999],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(5000)
      await scanPromise

      const states = getWindowCalls('client_state').map((call) => call[1])
      const firstDisconnected = states.find((state) => state.connectState === 'disconnected')
      expect(firstDisconnected?.scanningRegisters).toBe(false)
    })

    it('handles read errors during register scan', async () => {
      await connectClient()
      mockModbusRTU.readHoldingRegisters.mockImplementation(async () => {
        mockModbusRTU._transactions = { '1': createMockTransaction() }
        throw new Error('scan read error')
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 5],
        length: 5,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].message === 'scan read error')).toBe(true)
    })

    // ! Coverage-only: exercises address+length clamping in _scanRegister
    it('clamps length when address + length exceeds 65536', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      const scanPromise = client.scanRegisters({
        addressRange: [65530, 65535],
        length: 10,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      // The first read starts at 65530 with length 10, but 65530+10=65540 > 65536
      // so length should be clamped to 65536 - 65530 = 6
      expect(mockModbusRTU.readHoldingRegisters).toHaveBeenCalledWith(65530, 6)
    })

    // ! Coverage-only: exercises d.bit filter branch in _scanRegister
    it('filters by bit value when scanning coils', async () => {
      await connectClient()
      appState.updateRegisterConfig({ type: 'coils' })
      mockModbusRTU.readCoils.mockImplementation(async (address: number, length: number) => {
        mockModbusRTU._transactions = { '1': createMockTransaction(address, length) }
        return { data: [true, false, true], buffer: Buffer.from([0x05]) }
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 3],
        length: 3,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const dataCalls = getWindowCalls('register_data')
      expect(dataCalls.length).toBeGreaterThan(0)
      // Only registers with bit=true should pass the filter (addresses 0 and 2)
      const sentData = dataCalls[0]?.[1]
      expect(sentData.every((d: { bit: boolean }) => d.bit === true)).toBe(true)
    })

    // The chunk size and a read group's length are two separate numbers, and
    // the chunk is what goes on the wire.
    it('sends every coil a chunk read, not the length of a read group', async () => {
      await connectClient()
      appState.updateRegisterConfig({ type: 'coils' })
      appState.setReadGroups({ ...emptyReadGroups(), coils: [aBitGroup('a', 0, 10)] })
      mockModbusRTU.readCoils.mockImplementation(async (address: number, length: number) => {
        mockModbusRTU._transactions = { '1': createMockTransaction(address, length) }
        return {
          data: Array.from({ length }, () => true),
          buffer: Buffer.alloc(Math.ceil(length / 8))
        }
      })

      const scanPromise = client.scanRegisters({
        addressRange: [0, 99],
        length: 100,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const sent = getWindowCalls('register_data')[0]?.[1]
      expect(sent.map((row: { id: number }) => row.id)).toEqual(
        Array.from({ length: 100 }, (_, index) => index)
      )
    })

    it('emits scan progress', async () => {
      await connectClient()
      setupHoldingRegisterReadMock([100])

      const scanPromise = client.scanRegisters({
        addressRange: [0, 10],
        length: 5,
        timeout: 1000
      })
      await vi.advanceTimersByTimeAsync(1000)
      await scanPromise

      const progress = getWindowCalls('scan_progress')
      expect(progress.length).toBeGreaterThan(0)
    })
  })

  describe('serial port operations', () => {
    it('listSerialPorts returns mapped port list', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockResolvedValue([
        { path: '/dev/ttyUSB0', manufacturer: 'FTDI' },
        { path: '/dev/ttyUSB1', manufacturer: undefined }
      ])

      const ports = await client.listSerialPorts()

      expect(ports).toEqual([
        { path: '/dev/ttyUSB0', manufacturer: 'FTDI' },
        { path: '/dev/ttyUSB1', manufacturer: undefined }
      ])
    })

    it('listSerialPorts returns empty array on error', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockRejectedValue(new Error('USB error'))

      const ports = await client.listSerialPorts()

      expect(ports).toEqual([])
      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].variant === 'error')).toBe(true)
    })

    it('validateSerialPort returns valid for existing port', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockResolvedValue([{ path: '/dev/ttyUSB0' }])

      const result = await client.validateSerialPort('/dev/ttyUSB0')

      expect(result.valid).toBe(true)
      expect(result.message).toContain('available')
    })

    it('validateSerialPort returns invalid for missing port', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockResolvedValue([{ path: '/dev/ttyUSB0' }])

      const result = await client.validateSerialPort('/dev/ttyUSB1')

      expect(result.valid).toBe(false)
      expect(result.message).toContain('not found')
    })

    it('validateSerialPort handles error', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockRejectedValue(new Error('file not found'))

      const result = await client.validateSerialPort('/dev/ttyUSB0')

      expect(result.valid).toBe(false)
      expect(result.message).toContain('not found or not available')
    })

    it('validateSerialPort is case-insensitive', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(ModbusRTU as any).getPorts.mockResolvedValue([{ path: '/dev/ttyUSB0' }])

      const result = await client.validateSerialPort('/DEV/TTYUSB0')

      expect(result.valid).toBe(true)
    })
  })

  describe('error event handler', () => {
    it('transitions to disconnected on error', () => {
      fireClientEvent('error', new Error('Test error'))

      expect(getLastClientState().connectState).toBe('disconnected')

      const messages = getWindowCalls('backend_message')
      expect(messages.some((m) => m[1].variant === 'error')).toBe(true)
    })
  })
})
