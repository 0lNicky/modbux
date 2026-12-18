/**
 * Late answers, through the real `ModbusClient`, modbus-serial and its ports.
 *
 * The buffer a late answer waits in belongs to the port, so a fake client has
 * none. RTU over TCP runs over a socket here. Serial runs the real
 * `RTUBufferedPort` on serialport's mock binding, which replaces the hardware
 * and nothing above it.
 */
import { connectInMemory, fakeContext, textOf, jsonOf } from '../mcp/__tests__/fakeContext'
import { McpService } from '../mcp/mcpService'
import net from 'net'
import type { AddressInfo } from 'net'
import ModbusRTU from 'modbus-serial'
import { SerialPortMock } from 'serialport'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyReadGroups,
  type McpSettings,
  type Protocol,
  type ReadGroup,
  type ReadGroupResult,
  type WriteParameters
} from '@shared'
import type { Windows } from '../../windows'
import { AppState } from '../../state'
import { socketOf } from '../modbusClient/portSocket'
import { ModbusClient, type ReadOutcome } from '../modbusClient'

const TIMEOUT = 300
/** After the timeout, and inside the drain that follows it. */
const LATE = 400
/** After the drain as well. */
const TOO_LATE = 700
/** Nobody who ends a drain waits this long, and the rest of the drain is longer. */
const AT_ONCE = 150

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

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

interface AskedFor {
  unitId: number
  code: number
  address: number
  length: number
  at: number
}

interface Plan {
  silent?: boolean
  after?: number
  exception?: number
  exceptionUnit?: number
  extraByte?: boolean
  /** How often the answer is in what is sent, as from a gateway that asked twice. */
  copies?: number
  /** The registers of the answer, where they are not their own addresses. */
  words?: number[]
  /** Sends the answer with a wrong checksum at once, and the right one as planned. */
  garbledFirst?: boolean
}

/**
 * A device that answers one request after the other, in the order they came.
 * Register n holds n, so a row says which request it answers.
 */
class Device {
  public holdClose = (): (() => void) => {
    throw new Error('no serial port')
  }
  public failNextClose = (): void => {}
  public tcpIds: number[] = []
  public asked: AskedFor[] = []
  /** How a request is answered: after 5 ms, with its values, where it says nothing else. */
  public plan: (request: AskedFor) => Plan = () => ({})
  /** Closes the connection from this end. Over RTU framing only. */
  public drop: () => void = () => {
    throw new Error('this device cannot drop its connection')
  }
  private _line: Promise<void> = Promise.resolve()

  /** `adu` runs from the unit id to the last data byte, and so does what is sent. */
  public receive = (
    adu: Buffer,
    send: (answers: Buffer[]) => void,
    sendGarbled: (answer: Buffer) => void = () => {}
  ): void => {
    const request: AskedFor = {
      unitId: adu.readUInt8(0),
      code: adu.readUInt8(1),
      address: adu.readUInt16BE(2),
      length: adu.readUInt16BE(4),
      at: performance.now()
    }
    this.asked.push(request)
    const plan = this.plan(request)
    const { silent = false, after = 5, exception, copies = 1, words, garbledFirst } = plan
    if (silent) return
    if (garbledFirst) sendGarbled(this._answer(request, adu))
    this._line = this._line
      .then(() => sleep(after))
      .then(() => {
        const answer =
          exception === undefined
            ? this._answer(request, adu, words)
            : Buffer.from([
                plan.exceptionUnit ?? request.unitId,
                0x80 | request.code,
                exception,
                ...(plan.extraByte ? [0] : [])
              ])
        send(Array.from({ length: copies }, () => answer))
      })
  }

  private _answer = (
    { code, address, length }: AskedFor,
    adu: Buffer,
    words = Array.from({ length }, (_, i) => address + i)
  ): Buffer => {
    if (code > 4) return adu.subarray(0, 6)
    const registers = Buffer.alloc(length * 2)
    for (const [i, word] of words.entries()) registers.writeUInt16BE(word, i * 2)
    return Buffer.concat([adu.subarray(0, 2), Buffer.from([registers.length]), registers])
  }
}

let cleanUps: Array<() => Promise<unknown>> = []

const listen = async (
  onData: (data: Buffer, socket: net.Socket) => void,
  onOpen: (socket: net.Socket) => void = () => {}
): Promise<number> => {
  const server = net.createServer((socket) => {
    onOpen(socket)
    cleanUps.push(async () => socket.destroy())
    socket.on('error', () => {})
    socket.on('data', (data) => onData(data, socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanUps.push(() => new Promise((resolve) => server.close(resolve)))
  return (server.address() as AddressInfo).port
}

const rtuFrames = (answers: Buffer[]): Buffer =>
  Buffer.concat(answers.flatMap((answer) => [answer, crc16(answer)]))

const garbled = (answer: Buffer): Buffer => Buffer.concat([answer, Buffer.from([0, 0])])

/**
 * An answer goes to whoever holds the line when it is sent, which need not be
 * the connection that asked. The serial device below does the same.
 */
const rtuOverTcpDevice = (device: Device): Promise<number> => {
  let line: net.Socket | undefined
  const send = (frames: Buffer): void => {
    if (line?.writable) line.write(frames)
  }
  device.drop = (): void => {
    line?.destroy()
  }
  return listen(
    (frame) =>
      device.receive(
        frame.subarray(0, -2),
        (answers) => send(rtuFrames(answers)),
        (answer) => send(garbled(answer))
      ),
    (socket) => (line = socket)
  )
}

const tcpDevice = (device: Device): Promise<number> =>
  listen((frame, socket) => {
    device.tcpIds.push(frame.readUInt16BE(0))
    device.drop = (): void => {
      socket.destroy()
    }
    device.receive(frame.subarray(6), (answers) => {
      for (const answer of answers) {
        const header = Buffer.from(frame.subarray(0, 6))
        header.writeUInt16BE(answer.length, 4)
        socket.write(Buffer.concat([header, answer]))
      }
    })
  })

const SERIAL_PATH = '/dev/late-answers'
const OTHER_PATH = '/dev/late-answers-2'

/** Puts each device behind the serial path it is under. */
const serialDevices = (devices: Record<string, Device>): void => {
  for (const path of Object.keys(devices)) SerialPortMock.binding.createPort(path)
  const lines = new Map<string, Awaited<ReturnType<typeof SerialPortMock.binding.open>>>()
  const binding = {
    ...SerialPortMock.binding,
    open: async (
      options: Parameters<typeof SerialPortMock.binding.open>[0]
    ): ReturnType<typeof SerialPortMock.binding.open> => {
      const port = await SerialPortMock.binding.open(options)
      const device = devices[options.path]
      if (!device) throw new Error(`no device on ${options.path}`)
      lines.set(options.path, port)
      device.holdClose = (): (() => void) => {
        const close = port.close.bind(port)
        let release = (): void => {}
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        vi.spyOn(port, 'close').mockImplementationOnce(async () => {
          await close()
          await gate
        })
        return release
      }
      device.failNextClose = (): void => {
        // bindings-cpp clears fd before awaiting the native close, even on failure.
        const close = port.close.bind(port)
        vi.spyOn(port, 'close').mockImplementationOnce(async () => {
          await close()
          throw new Error('binding close failed')
        })
      }
      const send = (frames: Buffer): void => {
        const line = lines.get(options.path)
        if (line?.isOpen) line.emitData(frames)
      }
      const write = port.write.bind(port)
      port.write = async (frame): Promise<void> => {
        await write(frame)
        device.receive(
          Buffer.from(frame.subarray(0, -2)),
          (answers) => send(rtuFrames(answers)),
          (answer) => send(garbled(answer))
        )
      }
      // A read that fails is how serialport hears that the hardware went.
      const read = port.read.bind(port)
      const gone = new Promise<never>((_resolve, reject) => {
        device.drop = (): void => reject(new Error('the device was unplugged'))
      })
      gone.catch(() => {})
      port.read = (...args): ReturnType<typeof read> => Promise.race([read(...args), gone])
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
  cleanUps.push(async () => SerialPortMock.binding.reset())
}

const aGroup = (id: string, address: number, length: number): ReadGroup => ({
  id,
  name: id,
  address,
  length,
  byteOrder: 'ABCD'
})

const connectTo = async (
  protocol: Protocol,
  groups: ReadGroup[],
  onEvent?: (event: string) => void
): Promise<{
  device: Device
  /** Behind `OTHER_PATH`, and behind nothing yet over TCP. */
  other: Device
  client: ModbusClient
  appState: AppState
  sent: unknown[][]
}> => {
  const device = new Device()
  const other = new Device()
  const appState = new AppState()
  if (protocol === 'ModbusRtu') {
    serialDevices({ [SERIAL_PATH]: device, [OTHER_PATH]: other })
    appState.updateConnectionConfig({ protocol, unitId: 1, rtu: { com: SERIAL_PATH } })
  } else {
    const port = await (protocol === 'ModbusTcp' ? tcpDevice(device) : rtuOverTcpDevice(device))
    appState.updateConnectionConfig({
      protocol,
      unitId: 1,
      tcp: { host: '127.0.0.1', options: { port } }
    })
  }
  appState.updateRegisterConfig({ timeout: TIMEOUT, pollRate: 10 })
  appState.setReadGroups({ ...emptyReadGroups(), holding_registers: groups })

  const sent: unknown[][] = []
  const windows = {
    send: (event: string, payload: unknown) => {
      sent.push([event, payload])
      onEvent?.(event)
    }
  } as unknown as Windows
  const client = new ModbusClient({ appState, windows })
  await client.connect()
  expect(client.state.connectState).toBe('connected')
  cleanUps.unshift(() => client.disconnect())
  return { device, other, client, appState, sent }
}

/** A round as one line per group: the outcome, then address=value of every row. */
const shown = (outcome: ReadOutcome): string[] => {
  if (!outcome.read) return [outcome.reason]
  return outcome.results.map(({ groupId, status, rows }) =>
    [
      groupId,
      status.outcome,
      ...(status.exceptionCode === undefined ? [] : [String(status.exceptionCode)]),
      ...rows.map(({ id, hex }) => `[${id}]=${parseInt(hex, 16)}`)
    ].join(' ')
  )
}

/** What a group shows that read its own registers. */
const right = ({ id, address, length }: ReadGroup): string =>
  [id, 'ok', ...Array.from({ length }, (_, i) => `[${address + i}]=${address + i}`)].join(' ')

/** Answers the first request with `plan`, and every later one at once. */
const onlyTheFirst =
  (device: Device, plan: Plan) =>
  (request: AskedFor): Plan =>
    device.asked[0] === request ? plan : {}

const until = async (happened: () => boolean): Promise<void> => {
  await vi.waitFor(() => expect(happened()).toBe(true), { timeout: 2000, interval: 5 })
}

afterEach(async () => {
  for (const cleanUp of cleanUps) await cleanUp()
  cleanUps = []
  vi.restoreAllMocks()
})

const A = aGroup('A', 0, 2)
const B = aGroup('B', 100, 2)
const C = aGroup('C', 200, 2)
/** Four registers that hold the bytes 02 03, which is how an answer of unit 2 begins. */
const LIKE_UNIT_2 = [0x0203, 0, 0, 0]
const RTU_FRAMED: Protocol[] = ['ModbusRtuOverTcp', 'ModbusRtu']

describe.each(RTU_FRAMED)('an answer that comes after its timeout, over %s', (protocol) => {
  it.each([
    ['carries values', { after: LATE }, [A, B, C]],
    ['is an exception', { after: LATE, exception: 11 }, [A, B, C]],
    // The port hands on one of the two. The other is left in its buffer.
    ['comes twice', { after: LATE, copies: 2 }, [A, B, C]],
    [
      'has another length than the next one',
      { after: LATE },
      [A, aGroup('B', 100, 5), aGroup('C', 200, 3)]
    ]
  ] satisfies [string, Plan, ReadGroup[]][])(
    'reaches no group when it %s',
    async (_name, plan, groups) => {
      const { device, client } = await connectTo(protocol, groups)
      device.plan = onlyTheFirst(device, plan)

      const rounds: string[][] = []
      for (let round = 0; round < 4; round++) rounds.push(shown(await client.read()))

      const everyGroup = groups.map(right)
      expect(rounds).toEqual([
        ['A timeout', ...everyGroup.slice(1)],
        everyGroup,
        everyGroup,
        everyGroup
      ])
    }
  )

  // The drain cannot catch this one. Emptying the buffer ends the shift it starts.
  it('shifts no later round when it comes after the drain too', async () => {
    const { device, client } = await connectTo(protocol, [A, B, C])
    device.plan = onlyTheFirst(device, { after: TOO_LATE })

    const [first] = shown(await client.read())
    expect(first).toBe('A timeout')
    // Long enough for the answer that is now one behind to arrive.
    await sleep(100)

    expect(shown(await client.read())).toEqual([A, B, C].map(right))
  })

  it('is not taken for the answer to the write after it', async () => {
    const { device, client } = await connectTo(protocol, [])
    device.plan = (request): Plan =>
      device.asked[0] === request ? { after: LATE } : { exception: 2 }
    const write: WriteParameters = {
      type: 'holding_registers',
      address: 7,
      value: 1,
      dataType: 'uint16',
      single: true
    }

    expect(await client.write(write)).toEqual({ written: true, error: 'Timed out' })
    expect(await client.write(write)).toMatchObject({
      written: true,
      error: expect.stringContaining('Modbus exception 2')
    })
  })

  it('is not taken for the next group a write reads back', async () => {
    const overlapping = aGroup('B', 1, 2)
    const { device, client, sent } = await connectTo(protocol, [A, overlapping])
    device.plan = (request): Plan => (device.asked[1] === request ? { after: LATE } : {})

    await client.write({
      type: 'holding_registers',
      address: 1,
      value: 1,
      dataType: 'uint16',
      single: true
    })

    const results = sent
      .filter(([event]) => event === 'read_group_result')
      .map(([, result]) => result as ReadGroupResult)
    expect(shown({ read: true, results })).toEqual(['A timeout', right(overlapping)])
  })

  it('is not taken for the next chunk of a register scan', async () => {
    const { device, client } = await connectTo(protocol, [])
    device.plan = onlyTheFirst(device, { after: LATE })

    const outcome = await client.scanRegisters({
      registerType: 'holding_registers',
      addressRange: [100, 105],
      length: 2,
      timeout: TIMEOUT
    })

    expect(outcome).toMatchObject({ scanned: true, stopped: false, errors: ['Timed out'] })
    if (!outcome.scanned) throw new Error('the scan was refused')
    expect(outcome.found.map(({ id, hex }) => [id, parseInt(hex, 16)])).toEqual([
      [102, 102],
      [103, 103],
      [104, 104],
      [105, 105]
    ])
  })

  // The words of the late answer read as the start of an answer of unit 2.
  it('hides no unit from a unit id scan', async () => {
    const { device, client } = await connectTo(protocol, [])
    device.plan = ({ unitId }): Plan =>
      unitId === 1 ? { after: LATE, words: LIKE_UNIT_2 } : { after: 140 }

    const outcome = await client.scanUnitIds({
      range: [1, 3],
      address: 0,
      length: 4,
      registerTypes: ['holding_registers'],
      timeout: TIMEOUT
    })

    if (!outcome.scanned) throw new Error('the scan was refused')
    expect(
      outcome.results.map(({ id, registerTypes, errorMessage }) => [
        id,
        registerTypes.length,
        errorMessage.holding_registers
      ])
    ).toEqual([
      [1, 0, 'Timed out'],
      [2, 1, ''],
      [3, 1, '']
    ])
  })

  it('makes no unit answer a unit id scan that follows the read', async () => {
    const { device, client } = await connectTo(protocol, [A])
    device.plan = ({ address }): Plan => (address === 0 ? { after: LATE } : { exception: 2 })
    await client.read()

    const outcome = await client.scanUnitIds({
      range: [1, 1],
      address: 500,
      length: 2,
      registerTypes: ['holding_registers'],
      timeout: TIMEOUT
    })

    expect(outcome).toMatchObject({
      results: [{ registerTypes: [], refusedRegisterTypes: ['holding_registers'] }]
    })
  })

  it('is not taken by the read that follows a unit id scan', async () => {
    const { device, client } = await connectTo(protocol, [B])
    device.plan = onlyTheFirst(device, { after: LATE })

    await client.scanUnitIds({
      range: [1, 1],
      address: 0,
      length: 2,
      registerTypes: ['holding_registers'],
      timeout: TIMEOUT
    })

    expect(shown(await client.read())).toEqual([right(B)])
  })

  it('reaches no group of a read started right after the poll was stopped', async () => {
    const { device, client } = await connectTo(protocol, [A, B])
    device.plan = onlyTheFirst(device, { after: LATE })
    client.startPolling()
    await until(() => client.groupStatuses['A'] !== undefined)

    await client.stopPollingAndWait()

    expect(shown(await client.read({ groupIds: ['B'] }))).toEqual([right(B)])
  })

  describe('while the drain runs', () => {
    /** A read of A and B that has just seen A time out. */
    const draining = async (): Promise<
      Awaited<ReturnType<typeof connectTo>> & { reading: Promise<ReadOutcome> }
    > => {
      const connected = await connectTo(protocol, [A, B])
      connected.device.plan = ({ address, unitId }): Plan => ({
        silent: address === 0 && unitId === 1
      })
      const reading = connected.client.read()
      await until(() => connected.client.groupStatuses['A'] !== undefined)
      return { ...connected, reading }
    }

    it('holds the next request for as long as the timeout', async () => {
      const { device, reading } = await draining()
      await reading
      const [a, b] = device.asked
      if (!a || !b) throw new Error('both groups should have been asked')
      // A timer may fire a millisecond early.
      expect(b.at - a.at).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
    })

    it('stops a poll at once', async () => {
      const { device, client } = await connectTo(protocol, [A, B])
      device.plan = ({ address }): Plan => ({ silent: address === 0 })
      client.startPolling()
      await until(() => client.groupStatuses['A'] !== undefined)

      const stoppedAt = performance.now()
      await client.stopPollingAndWait()

      expect(performance.now() - stoppedAt).toBeLessThan(AT_ONCE)
      expect(device.asked).toHaveLength(1)
    })

    it('stops a register scan at once', async () => {
      const { device, client, sent } = await connectTo(protocol, [])
      device.plan = (): Plan => ({ silent: true })
      const scanning = client.scanRegisters({
        registerType: 'holding_registers',
        addressRange: [0, 9],
        length: 2,
        timeout: TIMEOUT
      })
      await until(() => sent.some(([event]) => event === 'scan_progress'))

      const stoppedAt = performance.now()
      client.stopScanningRegisters()

      expect(await scanning).toMatchObject({ scanned: true, stopped: true })
      expect(performance.now() - stoppedAt).toBeLessThan(AT_ONCE)
    })

    it('disconnects at once', async () => {
      const { device, client, reading } = await draining()

      const askedAt = performance.now()
      await Promise.all([client.disconnect(), reading])

      expect(performance.now() - askedAt).toBeLessThan(AT_ONCE)
      expect(client.state).toMatchObject({ connectState: 'disconnected', reading: false })
      expect(device.asked).toHaveLength(1)
    })

    it('ends at once for a group edit', async () => {
      const { device, appState, reading } = await draining()

      const editedAt = performance.now()
      appState.setReadGroups({ ...emptyReadGroups(), holding_registers: [C] })

      expect(await reading).toEqual({ read: false, reason: 'superseded' })
      expect(performance.now() - editedAt).toBeLessThan(AT_ONCE)
      expect(device.asked).toHaveLength(1)
    })

    it('ends at once for another unit id, which waits for the rest of it', async () => {
      const { device, client, appState, reading } = await draining()

      const changedAt = performance.now()
      appState.updateConnectionConfig({ unitId: 2 })

      expect(await reading).toEqual({ read: false, reason: 'superseded' })
      expect(performance.now() - changedAt).toBeLessThan(AT_ONCE)
      expect(shown(await client.read())).toEqual([right(A), right(B)])
      const [a, next] = device.asked
      if (!a || !next) throw new Error('both units should have been asked')
      expect(next.at - a.at).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
    })
  })
})

describe.each(RTU_FRAMED)('an answer from another unit, over %s', (protocol) => {
  it('fails no group of the unit asked next, and shifts none', async () => {
    const { device, client, appState } = await connectTo(protocol, [aGroup('A', 10, 4)])
    device.plan = ({ unitId }): Plan =>
      unitId === 1 ? { after: LATE, words: LIKE_UNIT_2 } : { after: 140 }
    expect(shown(await client.read())).toEqual(['A timeout'])

    const groups = [aGroup('D', 20, 1), aGroup('E', 30, 1)]
    appState.updateConnectionConfig({ unitId: 2 })
    appState.setReadGroups({ ...emptyReadGroups(), holding_registers: groups })

    expect(shown(await client.read())).toEqual(groups.map(right))
  })
})

describe.each(RTU_FRAMED)('the request after one that ended early, over %s', (protocol) => {
  it('does not take the answer that was still due after a garbled one', async () => {
    const { device, client } = await connectTo(protocol, [A, B, C])
    device.plan = onlyTheFirst(device, { after: LATE, garbledFirst: true })

    expect(shown(await client.read())).toEqual(['A error', right(B), right(C)])
    const [a, b] = device.asked
    if (!a || !b) throw new Error('both groups should have been asked')
    expect(b.at - a.at).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
  })

  it('goes out at once after an answer, and an exception is one', async () => {
    const { device, client } = await connectTo(protocol, [A, B, C])
    device.plan = onlyTheFirst(device, { exception: 2 })

    expect(shown(await client.read())).toEqual(['A exception 2', right(B), right(C)])
    const [a, , c] = device.asked
    if (!a || !c) throw new Error('every group should have been asked')
    expect(c.at - a.at).toBeLessThan(AT_ONCE)
  })
})

describe.each(RTU_FRAMED)('an answer still due when the connection ends, over %s', (protocol) => {
  /** A read of A whose answer comes after `after`, and is on its way still. */
  const asking = async (after: number): Promise<Awaited<ReturnType<typeof connectTo>>> => {
    const connected = await connectTo(protocol, [A])
    const { device, client, appState } = connected
    device.plan = ({ address }): Plan => (address === A.address ? { after } : { after: 140 })
    void client.read()
    await until(() => device.asked.length === 1)
    // B alone, so the answer to A fits the next request there is.
    appState.setReadGroups({ ...emptyReadGroups(), holding_registers: [B] })
    return connected
  }

  const gap = (device: Device): number => {
    const [first, second] = device.asked
    if (!first || !second) throw new Error('two requests should have gone out')
    return second.at - first.at
  }

  it.each([
    ['before its timeout', 200],
    ['after its timeout', LATE]
  ])('is not given to the first read after a disconnect, %s', async (_name, after) => {
    const { device, client } = await asking(after)

    const askedAt = performance.now()
    await client.disconnect()
    expect(performance.now() - askedAt).toBeLessThan(AT_ONCE)
    await client.connect()

    expect(shown(await client.read())).toEqual([right(B)])
    expect(gap(device)).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
  })

  it('is not given to the first read after a drop', async () => {
    const { device, client } = await asking(200)

    device.drop()
    await until(() => client.state.connectState === 'connecting')
    await client.connect()

    expect(shown(await client.read())).toEqual([right(B)])
    expect(gap(device)).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
  })

  it('holds the line it is due on, and no other', async () => {
    const { device, other, client, appState } = await asking(LATE)
    const otherPort = await rtuOverTcpDevice(other)
    const { rtu, tcp } = appState.connectionConfig
    const here = { com: rtu.com, port: tcp.options.port }
    const goTo = async ({ com, port }: typeof here): Promise<void> => {
      await client.disconnect()
      appState.updateConnectionConfig({ rtu: { com }, tcp: { options: { port } } })
      await client.connect()
    }

    const leftAt = performance.now()
    await goTo({ com: OTHER_PATH, port: otherPort })
    expect(shown(await client.read())).toEqual([right(B)])
    expect(performance.now() - leftAt).toBeLessThan(AT_ONCE)
    expect(other.asked).toHaveLength(1)

    await goTo(here)
    expect(shown(await client.read())).toEqual([right(B)])
    expect(gap(device)).toBeGreaterThanOrEqual(2 * TIMEOUT - 5)
  })
})

describe('a timeout over ModbusTcp', () => {
  it('holds nothing, because an answer names its request there', async () => {
    const { device, client } = await connectTo('ModbusTcp', [A, B, C])
    device.plan = onlyTheFirst(device, { after: LATE })

    expect(shown(await client.read())).toEqual(['A timeout', right(B), right(C)])

    const [a, b] = device.asked
    if (!a || !b) throw new Error('both groups should have been asked')
    expect(b.at - a.at).toBeLessThan(TIMEOUT + AT_ONCE)
  })

  it('holds nothing after a reconnect either', async () => {
    const { device, client } = await connectTo('ModbusTcp', [A])
    device.plan = onlyTheFirst(device, { silent: true })
    const reading = client.read()
    await until(() => device.asked.length === 1)
    await client.disconnect()
    await reading
    await client.connect()

    expect(shown(await client.read())).toEqual([right(A)])
    const [first, second] = device.asked
    if (!first || !second) throw new Error('both reads should have gone out')
    expect(second.at - first.at).toBeLessThan(AT_ONCE)
  })
})

describe.each(RTU_FRAMED)('CRC precedence over %s', (protocol) => {
  for (const code of [3, 6]) {
    it.each(['bad CRC', 'mismatch', 'valid'])('FC' + code + ' response: %s', async (mode) => {
      const group = aGroup('A', 10, 2)
      const { client, device } = await connectTo(protocol, code === 3 ? [group] : [])
      const valid = mode === 'valid'
      const answer =
        code === 6
          ? Buffer.from([1, 6, 0, 10, 0, valid ? 7 : 42])
          : Buffer.from([1, 3, valid ? 4 : 2, 0, 10, 0, 11])
      const frame = mode === 'bad CRC' ? garbled(answer) : rtuFrames([answer])
      device.receive = (_adu, send, sendGarbled): void => {
        if (mode === 'bad CRC') sendGarbled?.(answer)
        else send([answer])
      }
      const error = valid
        ? undefined
        : mode === 'bad CRC'
          ? 'CRC error'
          : expect.stringContaining(code === 6 ? 'echo' : 'byte count')
      if (code === 6) {
        const result = await client.writeRaw({
          type: 'holding_registers',
          address: 10,
          words: [7],
          single: true
        })
        expect(result).toEqual(valid ? { written: true } : { written: true, error })
      } else {
        expect(shown(await client.read())).toEqual([valid ? right(group) : 'A error'])
      }
      expect(client.transactions()).toMatchObject([
        {
          code,
          timeout: false,
          errorMessage: error,
          responses: [frame.toString('hex').toUpperCase().match(/../g)?.join(' ')]
        }
      ])
    })
  }
})

describe('TCP transaction id exhaustion', () => {
  const exhaust = (client: ModbusClient, spare = 0): void => {
    const pool = client['_tcpTransactions']
    if (!pool) throw new Error('expected a TCP transaction pool')
    for (let id = spare; id < 65536; id++) pool['retired'].add(id)
    client['_reconnectDelay'] = 100
  }

  it('fails the read immediately and reconnects once with a new pool', async () => {
    const { client, device, sent } = await connectTo('ModbusTcp', [A])
    exhaust(client)
    expect(await client.read()).toEqual({ read: false, reason: 'not_connected' })
    expect(client.state.connectState).toBe('connecting')
    expect(JSON.stringify(sent)).toContain('transaction IDs exhausted')
    await until(() => client.state.connectState === 'connected')
    expect(client.health.reconnectAttempt).toBe(1)
    expect(shown(await client.read())).toEqual([right(A)])
    expect(device.asked).toHaveLength(1)
  })

  it('does not report a partial round as successful', async () => {
    const { client, device } = await connectTo('ModbusTcp', [A, B])
    exhaust(client, 1)
    device.plan = (): Plan => ({ silent: true })
    expect(await client.read()).toEqual({ read: false, reason: 'not_connected' })
    expect(device.asked).toHaveLength(1)
  })

  it('refuses a write before sending and allows cancelling the reconnect', async () => {
    const { client, device } = await connectTo('ModbusTcp', [])
    exhaust(client)
    expect(
      await client.writeRaw({ type: 'coils', address: 2, single: true, values: [true] })
    ).toEqual({ written: false, reason: 'not_connected' })
    expect(client.state.connectState).toBe('connecting')
    await client.disconnect()
    await sleep(150)
    expect(client.state.connectState).toBe('disconnected')
    expect(device.asked).toHaveLength(0)
  })

  it('ends a scan and releases the client', async () => {
    const { client } = await connectTo('ModbusTcp', [])
    exhaust(client)
    expect(
      await client.scanRegisters({
        registerType: 'holding_registers',
        addressRange: [0, 1],
        length: 2,
        timeout: TIMEOUT
      })
    ).toMatchObject({ stopped: true, found: [] })
    expect(client.state.connectState).toBe('connecting')
    expect(client.state.scanningRegisters).toBe(false)
  })

  it('resumes polling on the replacement connection', async () => {
    const { client, device } = await connectTo('ModbusTcp', [A])
    exhaust(client)
    client.startPolling()
    await until(() => device.asked.length > 0)
    await client.stopPollingAndWait()
    expect(client.health.reconnectAttempt).toBe(1)
  })
})

it('skips a timed-out TCP id at 16-bit wrap while its answer arrives', async () => {
  const { client, device } = await connectTo('ModbusTcp', [A, B])
  const pool = client['_tcpTransactions']
  if (!pool) throw new Error('expected a TCP transaction pool')
  pool['current'] = 65534
  device.plan = onlyTheFirst(device, { after: LATE })
  expect(shown(await client.read({ groupIds: ['A'] }))).toEqual(['A timeout'])
  // Fast-forward the successful requests between two visits to the same id.
  pool['current'] = 65534
  expect(shown(await client.read({ groupIds: ['B'] }))).toEqual([right(B)])
  expect(device.tcpIds).toEqual([65535, 0])
  await client.disconnect()
  await client.connect()
  expect(shown(await client.read({ groupIds: ['A'] }))).toEqual([right(A)])
  expect(device.tcpIds).toEqual([65535, 0, 1])
})

it.each<Protocol>(['ModbusTcp', ...RTU_FRAMED])(
  'accepts the FC05 ON echo over %s',
  async (protocol) => {
    const { client, device } = await connectTo(protocol, [])
    expect(
      await client.writeRaw({ type: 'coils', single: true, values: [true], address: 3 })
    ).toEqual({ written: true })
    expect(device.asked).toMatchObject([{ code: 5, address: 3, length: 0xff00 }])
  }
)

describe.each<Protocol>(['ModbusTcp', ...RTU_FRAMED])(
  'loss during the final scan request over %s',
  (protocol) => {
    it.each(['units', 'registers'])('reports interrupted %s scan', async (kind) => {
      const { client, device } = await connectTo(protocol, [])
      device.plan = (): Plan => ({ silent: true })
      const scan =
        kind === 'units'
          ? client.scanUnitIds({
              range: [1, 1],
              address: 0,
              length: 1,
              registerTypes: ['holding_registers'],
              timeout: TIMEOUT
            })
          : client.scanRegisters({
              addressRange: [0, 0],
              length: 1,
              registerType: 'holding_registers',
              timeout: TIMEOUT
            })
      await until(() => device.asked.length === 1)
      device.drop()
      expect(await scan).toMatchObject(
        kind === 'units'
          ? { stopped: true, stoppedBy: 'disconnect', results: [] }
          : { stopped: true, stoppedBy: 'disconnect', found: [] }
      )
      expect(client.health.reconnectAttempt).toBe(1)
    })
  }
)

it.each([{ exceptionUnit: 2 }, { extraByte: true }])(
  'does not infer a responding unit from an invalid TCP exception %o',
  async (plan) => {
    const { client, device } = await connectTo('ModbusTcp', [])
    device.plan = (): Plan => ({ exception: 2, ...plan })
    const scan = await client.scanUnitIds({
      range: [1, 1],
      address: 0,
      length: 1,
      registerTypes: ['input_registers'],
      timeout: TIMEOUT
    })
    expect(scan).toMatchObject({
      stopped: false,
      results: [
        {
          registerTypes: [],
          refusedRegisterTypes: [],
          errorMessage: { input_registers: expect.stringContaining('Invalid exception') }
        }
      ]
    })
    expect(client.health.lastResponseAt).toBeUndefined()
    const mcp = await connectInMemory({ ...fakeContext(), client })
    const log = jsonOf(
      await mcp.callTool({ name: 'client_get_transactions', arguments: { failedOnly: true } })
    )
    await mcp.close()
    expect(log.transactions).toMatchObject([
      {
        unitId: 1,
        responses: [expect.stringContaining('84 02')],
        errorMessage: expect.stringContaining('Invalid exception')
      }
    ])
    expect(log.transactions).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ exceptionCode: expect.any(Number) })])
    )
  }
)

it('keeps gateway exceptions separate from target replies and mixed successes', async () => {
  const { client, device } = await connectTo('ModbusTcp', [])
  device.plan = ({ unitId, code }): Plan =>
    unitId === 3 && code === 3 ? {} : { exception: unitId === 1 ? 10 : unitId === 2 ? 2 : 11 }
  const scan = await client.scanUnitIds({
    range: [1, 3],
    address: 0,
    length: 1,
    registerTypes: ['holding_registers', 'input_registers'],
    timeout: TIMEOUT
  })
  expect(scan).toMatchObject({
    results: [
      {
        registerTypes: [],
        refusedRegisterTypes: [],
        gatewayErrors: [{ exceptionCode: 10 }, { exceptionCode: 10 }],
        errorMessage: { holding_registers: expect.stringContaining('exception 10') }
      },
      { registerTypes: [], refusedRegisterTypes: ['holding_registers', 'input_registers'] },
      {
        registerTypes: ['holding_registers'],
        refusedRegisterTypes: [],
        gatewayErrors: [{ registerType: 'input_registers', exceptionCode: 11 }],
        errorMessage: { input_registers: expect.stringContaining('exception 11') }
      }
    ]
  })
})

it('keeps a user stop when an old deadline fires during a replacement scan', async () => {
  const { client, device } = await connectTo('ModbusTcp', [])
  device.plan = onlyTheFirst(device, { after: 100 })
  const params = {
    addressRange: [1, 1] as [number, number],
    timeout: TIMEOUT,
    length: 1,
    registerType: 'holding_registers' as const
  }
  const first = client.scanRegisters(params)
  await until(() => device.asked.length === 1)
  client.stopScanningRegisters()
  const second = client.scanRegisters({ ...params })
  client.stopScanningRegisters(params)
  expect(await first).toMatchObject({ stopped: true, stoppedBy: 'user' })
  expect(await second).toMatchObject({ stopped: false, found: [{ id: 1 }] })
})

const scanCalls = [
  { name: 'client_scan_registers', arguments: { startAddress: 0, count: 2 } },
  { name: 'client_scan_unit_ids', arguments: { startUnitId: 1, endUnitId: 2 } }
]
const writeCall = {
  name: 'client_write',
  arguments: { address: 1, registerType: 'holding_registers', words: [1] }
}

it('MCP waits on exhaustion and while reconnecting for writes and both scans', async () => {
  const { client, device, appState } = await connectTo('ModbusTcp', [])
  const mcp = await connectInMemory({ ...fakeContext(), client, appState, allowWrites: () => true })
  const pool = client['_tcpTransactions']
  if (!pool) throw new Error('missing TCP pool')
  for (let id = 0; id < 65536; id++) pool['retired'].add(id)
  for (const call of [writeCall, writeCall, ...scanCalls]) {
    const result = await mcp.callTool(call)
    expect(client.state.connectState).toBe('connecting')
    expect(result.isError).toBe(true)
    expect.soft(textOf(result)).toMatch(/wait/i)
    expect.soft(textOf(result)).not.toContain('client_connect')
  }
  expect(device.asked).toHaveLength(0)
  await mcp.close()
})

it.each(scanCalls)(
  'MCP waits if $name loses connection while claiming a stopped poll',
  async (call) => {
    const { client, device, appState } = await connectTo('ModbusTcp', [A])
    const mcp = await connectInMemory({ ...fakeContext(), client, appState })
    device.plan = (): Plan => ({ silent: true })
    client.startPolling()
    await until(() => device.asked.length === 1)
    client.stopPolling()
    const pending = mcp.callTool(call)
    await until(() => client.state.scanningRegisters || client.state.scanningUnitIds)
    device.drop()
    const result = await pending
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/wait/i)
    expect(textOf(result)).not.toContain('client_connect')
    await mcp.close()
  }
)

it('warns about uncertain delivery after a sent MCP write loses its reply', async () => {
  const { client, device, appState } = await connectTo('ModbusTcp', [])
  const mcp = await connectInMemory({ ...fakeContext(), client, appState, allowWrites: () => true })
  device.plan = (): Plan => ({ silent: true })
  const pending = mcp.callTool(writeCall)
  await until(() => device.asked.length === 1)
  device.drop()
  const result = await pending
  expect(result.isError).toBe(true)
  expect(jsonOf(result).error).toContain('connection closed')
  expect(textOf(result)).toMatch(/wait/i)
  expect(textOf(result)).toMatch(/verify/i)
  await mcp.close()
})

it('ignores a stale deadline while a new unit scan waits on the same wire', async () => {
  const { client, device } = await connectTo('ModbusTcp', [])
  device.plan = onlyTheFirst(device, { after: 100 })
  const params = {
    range: [1, 1] as [number, number],
    address: 0,
    timeout: TIMEOUT,
    length: 1,
    registerTypes: ['holding_registers' as const]
  }
  const first = client.scanUnitIds(params)
  await until(() => device.asked.length === 1)
  client.stopScanningUnitIds()
  const second = client.scanUnitIds({ ...params })
  client.stopScanningUnitIds(params)
  expect(await first).toMatchObject({ stopped: true, stoppedBy: 'user' })
  expect(await second).toMatchObject({
    stopped: false,
    results: [{ id: 1, registerTypes: ['holding_registers'] }]
  })
})

it('ends an RTU scan on a binding error even when close fails', async () => {
  const { client, device, sent } = await connectTo('ModbusRtu', [])
  device.plan = (): Plan => ({ silent: true })
  const scan = client.scanRegisters({
    addressRange: [1, 1],
    length: 1,
    timeout: TIMEOUT,
    registerType: 'holding_registers'
  })
  await until(() => device.asked.length === 1)
  device.failNextClose()
  device.drop()
  await until(() => JSON.stringify(sent).includes('binding close failed'))
  expect(client.state.connectState).toBe('connecting')
  expect(client.health.reconnectAttempt).toBe(1)
  expect(await scan).toMatchObject({ stopped: true, stoppedBy: 'disconnect', found: [] })
  expect(client.transactions().at(-1)?.timeout).toBe(false)
})

it('answers both concurrent HTTP MCP poll starts after a stopped read drains', async () => {
  const { client, device, appState } = await connectTo('ModbusTcp', [A])
  const token = 'loopback-test'
  const service = new McpService({
    port: 0,
    version: 'test',
    context: { ...fakeContext(), client, appState },
    settings: {
      load: (): McpSettings => ({ enabled: true, allowWrites: false, token }),
      save: (): void => {}
    }
  })
  const { url } = await service.start()
  cleanUps.unshift(() => service.stop())
  const start = async (id: number): Promise<{ result: { isError?: boolean } }> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'client_start_polling', arguments: {} }
      })
    })
    expect(response.ok).toBe(true)
    return response.json()
  }
  const starts = vi.spyOn(client, 'startPollingWhenSettled')
  const receive = device.receive
  let release: (() => void) | undefined
  device.receive = (adu, send): void => {
    device.receive = receive
    release = (): void => receive(adu, send)
  }
  appState.updateRegisterConfig({ timeout: 3000, pollRate: 1000 })
  client.startPolling()
  await until(() => !!release)
  client.stopPolling()
  const calls = Promise.all([start(1), start(2)])
  await until(() => starts.mock.calls.length === 2)
  release?.()
  const answers = await calls
  expect(client.state.polling).toBe(true)
  await client.stopPollingAndWait()
  expect(answers.map((answer) => answer.result.isError)).toEqual([undefined, undefined])
  expect(device.asked).toHaveLength(2)
})

const serialStream = (client: ModbusClient): SerialPortMock =>
  (client['_client'] as unknown as { _port: { _client: SerialPortMock } })._port._client

it.each(['error only', 'close then error', 'error then close', 'normal close'])(
  'restores serial polling once after %s',
  async (order) => {
    const { client, device } = await connectTo('ModbusRtu', [B])
    client['_reconnectDelay'] = 80
    const stream = serialStream(client)
    device.plan = onlyTheFirst(device, { silent: true })
    client.startPolling()
    await until(() => device.asked.length === 1)
    if (order === 'error only' || order === 'error then close') device.failNextClose()
    device.drop()
    await until(() => !stream.isOpen && client.state.connectState !== 'connected')
    if (order === 'close then error') stream.emit('error', new Error('write EIO'))
    if (order === 'error then close') stream.emit('close')
    expect(client.state.connectState).toBe('connecting')
    expect(client.health.reconnectAttempt).toBe(1)
    await until(() => client.state.connectState === 'connected')
    if (order !== 'normal close') {
      stream.emit('error', new Error('late old error'))
      stream.emit('close')
    }
    expect(client.state.connectState).toBe('connected')
    await until(() => client.groupStatuses.B?.outcome === 'ok')
    expect(client.state.polling).toBe(true)
    expect(client.health.reconnectAttempt).toBe(1)
    await client.stopPollingAndWait()
    expect(shown(await client.read())).toEqual([right(B)])
  }
)

it.each(['closed', 'timed out'])(
  'contains late serial write errors when disconnect has %s',
  async (result) => {
    const { client, device, sent } = await connectTo('ModbusRtu', [B])
    const old = serialStream(client)
    const release = device.holdClose()
    const closing = client['_client']
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const disconnect = client.disconnect()
      // RTUBufferedPort still forwards errors from the stream after
      // ModbusRTU.close has synchronously removed its own error relay.
      expect(() => old.emit('error', new Error('Canceled'))).not.toThrow()
      if (result === 'timed out') vi.advanceTimersByTime(5000)
      else release()
      await disconnect
      expect(client.state.connectState).toBe('disconnected')
      expect(client['_client'] === closing).toBe(result === 'closed')
    } finally {
      release()
      vi.useRealTimers()
    }

    await client.connect()
    expect(serialStream(client)).not.toBe(old)
    expect(() => old.emit('error', new Error('late write EIO'))).not.toThrow()
    expect(JSON.stringify(sent)).not.toContain('late write EIO')
    expect(client.health.reconnectAttempt).toBe(0)
    expect(shown(await client.read())).toEqual([right(B)])
  }
)

it('keeps an open serial port usable after a recoverable error', async () => {
  const { client, sent } = await connectTo('ModbusRtu', [B])
  serialStream(client).emit('error', new Error('recoverable serial warning'))
  expect(JSON.stringify(sent)).toContain('recoverable serial warning')
  expect(client.state.connectState).toBe('connected')
  expect(shown(await client.read())).toEqual([right(B)])
  expect(client.health.reconnectAttempt).toBe(0)
})

it('cancels serial recovery after a failed close without reviving the poll', async () => {
  const { client, device } = await connectTo('ModbusRtu', [A])
  client['_reconnectDelay'] = 60
  const stream = serialStream(client)
  client.startPolling()
  await until(() => device.asked.length === 1)
  device.failNextClose()
  device.drop()
  await until(() => client.state.connectState !== 'connected')
  expect(client.state.connectState).toBe('connecting')
  await client.disconnect()
  stream.emit('error', new Error('old error'))
  stream.emit('close')
  await sleep(120)
  expect(client.state).toMatchObject({ connectState: 'disconnected', polling: false })
  expect(client.health.reconnectAttempt).toBe(0)
  await client.connect()
  expect(shown(await client.read())).toEqual([right(A)])
  expect(client.state.polling).toBe(false)
})

it.each([
  ['ModbusTcp', 'timeout', 'Timed out'],
  ['ModbusRtu', 'crc', 'CRC error'],
  ['ModbusRtuOverTcp', 'echo', 'echo'],
  ['ModbusTcp', 'refusal', 'exception 2'],
  ['ModbusTcp', 'gateway', 'exception 11']
] as const)(
  'reports MCP write certainty on an open %s connection after %s',
  async (protocol, fault, message) => {
    const { client, device, appState } = await connectTo(protocol, [])
    const mcp = await connectInMemory({
      ...fakeContext(),
      client,
      appState,
      allowWrites: () => true
    })
    const receive = device.receive
    device.receive = (adu, send, garbled): void => {
      receive(adu, (answers) => {
        const answer = answers[0]
        if (!answer) throw Error('missing reply')
        if (fault === 'crc') return garbled?.(answer)
        if (fault === 'echo') answer.writeUInt16BE(99, 2)
        send(answers)
      })
    }
    device.plan = (): Plan => ({
      silent: fault === 'timeout',
      exception: fault === 'refusal' ? 2 : fault === 'gateway' ? 11 : undefined
    })
    const result = await mcp.callTool(writeCall)
    await mcp.close()
    expect(result.isError).toBe(true)
    expect(client.state.connectState).toBe('connected')
    expect(device.asked).toHaveLength(1)
    const data = jsonOf(result)
    expect(data.error).toContain(message)
    expect(data.failedTransactions).toMatchObject([
      {
        errorMessage: expect.stringContaining(message),
        request: expect.stringContaining('01 10'),
        responses: fault === 'timeout' ? [] : [expect.any(String)]
      }
    ])
    if (fault === 'refusal') expect(data).not.toHaveProperty('guidance')
    else {
      expect(data.guidance).toMatch(/verify/i)
      expect(data.guidance).toMatch(/do not automatically/i)
      expect(data.guidance).not.toContain('client_connect')
    }
  }
)

describe('port shut before close notification', () => {
  it.each(['resume', 'cancel'])(
    'detects serial loss while the binding close is pending: %s',
    async (action) => {
      const { client, device } = await connectTo('ModbusRtu', [B])
      client['_reconnectDelay'] = 80
      const old = serialStream(client)
      const release = device.holdClose()
      client.startPolling()
      await until(() => client.groupStatuses.B?.outcome === 'ok')
      device.drop()
      await until(() => !old.isOpen)
      await until(() => client.state.connectState !== 'connected')
      expect(client.state.connectState).toBe('connecting')
      expect(client.health.reconnectAttempt).toBe(1)
      if (action === 'cancel') await client.disconnect()
      else await until(() => client.state.connectState === 'connected')
      release()
      await sleep(140)
      if (action === 'cancel') {
        expect(client.state).toMatchObject({ connectState: 'disconnected', polling: false })
        expect(client.health.reconnectAttempt).toBe(0)
      } else {
        expect(client.state.connectState).toBe('connected')
        await until(() => client.state.polling && device.asked.length > 1)
        await client.stopPollingAndWait()
        expect(client.health.reconnectAttempt).toBe(1)
        expect(shown(await client.read())).toEqual([right(B)])
      }
    }
  )

  it.each<Protocol>(['ModbusTcp', 'ModbusRtuOverTcp'])(
    'reconnects once when a real socket error precedes %s close',
    async (protocol) => {
      const { client } = await connectTo(protocol, [B])
      client['_reconnectDelay'] = 60
      const socket = socketOf(client['_client'])
      if (!socket) throw Error('no socket')
      const read = new Promise<ReadOutcome>((resolve) =>
        socket.once('error', () => resolve(client.read()))
      )
      socket.destroy(new Error('loopback error'))
      expect(await read).toEqual({ read: false, reason: 'not_connected' })
      expect(client.state.connectState).toBe('connecting')
      await until(() => client.state.connectState === 'connected')
      expect(client.health.reconnectAttempt).toBe(1)
      expect(shown(await client.read())).toEqual([right(B)])
    }
  )

  it.each(['read', 'registers', 'units'])(
    'interrupts %s between requests without issuing another read',
    async (kind) => {
      let interrupt = (): void => {}
      const { client, device } = await connectTo('ModbusRtu', [A, B, C], (event) => {
        if (event === (kind === 'read' ? 'read_group_result' : 'scan_progress')) interrupt()
      })
      const stream = serialStream(client)
      const release = device.holdClose()
      const reads = vi.spyOn(client['_client'], 'readHoldingRegisters')
      interrupt = (): void => {
        interrupt = (): void => {}
        stream.close()
      }
      try {
        if (kind === 'read')
          expect(await client.read()).toEqual({ read: false, reason: 'not_connected' })
        else if (kind === 'registers')
          expect(
            await client.scanRegisters({
              addressRange: [1, 3],
              length: 1,
              timeout: TIMEOUT,
              registerType: 'holding_registers'
            })
          ).toMatchObject({
            stopped: true,
            stoppedBy: 'disconnect',
            found: [{ id: 1 }],
            errors: []
          })
        else
          expect(
            await client.scanUnitIds({
              range: [1, 3],
              address: 1,
              length: 1,
              timeout: TIMEOUT,
              registerTypes: ['holding_registers']
            })
          ).toMatchObject({ stopped: true, stoppedBy: 'disconnect', results: [{ id: 1 }] })
        expect(reads).toHaveBeenCalledTimes(1)
        expect(client.health.reconnectAttempt).toBe(1)
      } finally {
        release()
      }
    }
  )
})

it('attributes only the queued MCP write and its readback to failedTransactions', async () => {
  const { client, device, appState } = await connectTo('ModbusTcp', [A])
  const mcp = await connectInMemory({ ...fakeContext(), client, appState, allowWrites: () => true })
  const receive = device.receive
  let release: (() => void) | undefined
  device.receive = (adu, send): void => {
    device.receive = receive
    receive(adu, (answers) => {
      release = (): void => send(answers)
    })
  }
  device.plan = ({ code }): Plan => ({
    exception: code === 16 ? 2 : device.asked.length === 1 ? 4 : 3
  })
  client.startPolling()
  await until(() => !!release)
  const pending = mcp.callTool(writeCall)
  await until(() => client.state.writing)
  client.stopPolling()
  release?.()
  const result = await pending
  await mcp.close()
  expect(result.isError).toBe(true)
  const own = [
    { code: 16, exceptionCode: 2 },
    { code: 3, exceptionCode: 3 }
  ]
  expect(client.transactions()).toMatchObject([{ code: 3, exceptionCode: 4 }, ...own])
  expect(jsonOf(result).failedTransactions).toMatchObject(own)
})

describe('manual disconnect before a serial loss is detected', () => {
  it.each([
    [SERIAL_PATH, 'before'],
    [SERIAL_PATH, 'after'],
    [OTHER_PATH, 'before'],
    [OTHER_PATH, 'after']
  ] as const)(
    'keeps a new poll on %s when the old close arrives %s connect',
    async (com, order) => {
      const { client, device, other, appState } = await connectTo('ModbusRtu', [B])
      const old = serialStream(client)
      const release = device.holdClose()
      const closed = new Promise<void>((resolve) => old.once('close', resolve))
      device.plan = onlyTheFirst(device, { silent: true })
      appState.updateRegisterConfig({ timeout: 500 })
      client.startPolling()
      await until(() => device.asked.length === 1)
      device.drop()
      await until(() => !old.isOpen)
      expect(client.state.connectState).toBe('connected')
      await client.disconnect()
      if (order === 'before') {
        release()
        await closed
      }
      appState.updateConnectionConfig({ rtu: { com } })
      await client.connect()
      expect(client.state).toMatchObject({ connectState: 'connected', polling: false })
      client.startPolling()
      await until(() => client.groupStatuses.B?.outcome === 'ok')
      const active = com === SERIAL_PATH ? device : other
      const count = active.asked.length
      release()
      await closed
      expect(client.state).toMatchObject({ connectState: 'connected', polling: true })
      expect(client.health.reconnectAttempt).toBe(0)
      await until(() => active.asked.length > count)
      await client.stopPollingAndWait()
    }
  )
})

it.each(['close first', 'resume first', 'stop during recovery'])(
  'handles a second serial loss before polling resumes: %s',
  async (order) => {
    const { client, device } = await connectTo('ModbusRtu', [B])
    client['_reconnectDelay'] = 100
    const first = serialStream(client)
    client.startPolling()
    await until(() => client.groupStatuses.B?.outcome === 'ok')
    device.drop()
    await until(() => client.state.connectState === 'connected' && serialStream(client) !== first)
    expect(client.state.polling).toBe(false)
    const second = serialStream(client)
    const release = device.holdClose()
    const closed = new Promise<void>((resolve) => second.once('close', resolve))
    second.close()
    if (order === 'close first') release()
    await until(() => client.health.reconnectAttempt === 2)
    if (order === 'stop during recovery') client.stopPolling()
    release()
    await closed
    await until(() => client.state.connectState === 'connected' && serialStream(client) !== second)
    const before = device.asked.length
    if (order === 'stop during recovery') {
      await sleep(1150)
      expect(client.state.polling).toBe(false)
      expect(device.asked).toHaveLength(before)
    } else {
      await until(() => client.state.polling && device.asked.length > before)
      await client.stopPollingAndWait()
      expect(client.groupStatuses.B?.outcome).toBe('ok')
    }
    expect(client.health.reconnectAttempt).toBe(2)
  },
  8000
)

it('excludes a stopped window poll from MCP read diagnostics', async () => {
  const { client, device, appState } = await connectTo('ModbusTcp', [A])
  const mcp = await connectInMemory({ ...fakeContext(), client, appState })
  const receive = device.receive
  let release: (() => void) | undefined
  device.receive = (adu, send): void => {
    device.receive = receive
    receive(adu, (answers) => {
      release = (): void => send(answers)
    })
  }
  device.plan = (): Plan => ({
    exception: device.asked.length === 1 ? 4 : 2
  })
  client.startPolling()
  await until(() => !!release)
  client.stopPolling()
  const pending = mcp.callTool({ name: 'client_read_points', arguments: {} })
  await until(() => client.state.reading)
  release?.()
  const result = await pending
  await mcp.close()
  expect(result.isError).toBe(true)
  const own = [{ code: 3, exceptionCode: 2 }]
  expect(client.transactions()).toMatchObject([{ code: 3, exceptionCode: 4 }, ...own])
  expect(jsonOf(result).failedTransactions).toMatchObject(own)
})
