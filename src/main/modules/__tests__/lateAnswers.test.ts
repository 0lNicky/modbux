/**
 * Late answers, through the real `ModbusClient`, modbus-serial and its ports.
 *
 * The buffer a late answer waits in belongs to the port, so a fake client has
 * none. RTU over TCP runs over a socket here. Serial runs the real
 * `RTUBufferedPort` on serialport's mock binding, which replaces the hardware
 * and nothing above it.
 */
import net from 'net'
import type { AddressInfo } from 'net'
import ModbusRTU from 'modbus-serial'
import { SerialPortMock } from 'serialport'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyReadGroups,
  type Protocol,
  type ReadGroup,
  type ReadGroupResult,
  type WriteParameters
} from '@shared'
import type { Windows } from '../../windows'
import { AppState } from '../../state'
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
  /** How often the answer is in what is sent, as from a gateway that asked twice. */
  copies?: number
}

/**
 * A device that answers one request after the other, in the order they came.
 * Register n holds n, so a row says which request it answers.
 */
class Device {
  public asked: AskedFor[] = []
  /** How a request is answered: after 5 ms, with its values, where it says nothing else. */
  public plan: (request: AskedFor) => Plan = () => ({})
  private _line: Promise<void> = Promise.resolve()

  /** `adu` runs from the unit id to the last data byte, and so does what is sent. */
  public receive = (adu: Buffer, send: (answers: Buffer[]) => void): void => {
    const request: AskedFor = {
      unitId: adu.readUInt8(0),
      code: adu.readUInt8(1),
      address: adu.readUInt16BE(2),
      length: adu.readUInt16BE(4),
      at: performance.now()
    }
    this.asked.push(request)
    const { silent = false, after = 5, exception, copies = 1 } = this.plan(request)
    if (silent) return
    this._line = this._line
      .then(() => sleep(after))
      .then(() => {
        const answer =
          exception === undefined
            ? this._answer(request, adu)
            : Buffer.from([request.unitId, 0x80 | request.code, exception])
        send(Array.from({ length: copies }, () => answer))
      })
  }

  private _answer = ({ code, address, length }: AskedFor, adu: Buffer): Buffer => {
    if (code > 4) return adu.subarray(0, 6)
    const registers = Buffer.alloc(length * 2)
    for (let i = 0; i < length; i++) registers.writeUInt16BE(address + i, i * 2)
    return Buffer.concat([adu.subarray(0, 2), Buffer.from([registers.length]), registers])
  }
}

let cleanUps: Array<() => Promise<unknown>> = []

const listen = async (onData: (data: Buffer, socket: net.Socket) => void): Promise<number> => {
  const server = net.createServer((socket) => {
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

const rtuOverTcpDevice = (device: Device): Promise<number> =>
  listen((frame, socket) =>
    device.receive(frame.subarray(0, -2), (answers) => socket.write(rtuFrames(answers)))
  )

const tcpDevice = (device: Device): Promise<number> =>
  listen((frame, socket) =>
    device.receive(frame.subarray(6), (answers) => {
      for (const answer of answers) {
        const header = Buffer.from(frame.subarray(0, 6))
        header.writeUInt16BE(answer.length, 4)
        socket.write(Buffer.concat([header, answer]))
      }
    })
  )

/** Puts `device` behind every serial port the client opens. */
const serialDevice = (device: Device): string => {
  const path = '/dev/late-answers'
  SerialPortMock.binding.createPort(path)
  const binding = {
    ...SerialPortMock.binding,
    open: async (
      options: Parameters<typeof SerialPortMock.binding.open>[0]
    ): ReturnType<typeof SerialPortMock.binding.open> => {
      const port = await SerialPortMock.binding.open(options)
      const write = port.write.bind(port)
      port.write = async (frame): Promise<void> => {
        await write(frame)
        device.receive(Buffer.from(frame.subarray(0, -2)), (answers) => {
          if (port.isOpen) port.emitData(rtuFrames(answers))
        })
      }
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
  return path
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
  groups: ReadGroup[]
): Promise<{ device: Device; client: ModbusClient; appState: AppState; sent: unknown[][] }> => {
  const device = new Device()
  const appState = new AppState()
  if (protocol === 'ModbusRtu') {
    appState.updateConnectionConfig({ protocol, unitId: 1, rtu: { com: serialDevice(device) } })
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
    send: (event: string, payload: unknown) => sent.push([event, payload])
  } as unknown as Windows
  const client = new ModbusClient({ appState, windows })
  await client.connect()
  expect(client.state.connectState).toBe('connected')
  cleanUps.unshift(() => client.disconnect())
  return { device, client, appState, sent }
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

  // A frame names its unit and its function code, and a scan asks each pair once.
  it('makes no other unit answer a unit id scan, which does not wait for it', async () => {
    const { device, client } = await connectTo(protocol, [])
    device.plan = ({ unitId }): Plan =>
      unitId === 1 ? { after: LATE } : unitId === 2 ? { silent: true } : {}

    const outcome = await client.scanUnitIds({
      range: [1, 3],
      address: 0,
      length: 2,
      registerTypes: ['holding_registers', 'input_registers'],
      timeout: TIMEOUT
    })

    if (!outcome.scanned) throw new Error('the scan was refused')
    expect(outcome.results.map(({ id, registerTypes }) => [id, registerTypes.length])).toEqual([
      [1, 0],
      [2, 0],
      [3, 2]
    ])
    const gaps = device.asked
      .slice(0, 4)
      .map(({ at }, i) => (device.asked[i + 1]?.at ?? Infinity) - at)
    expect(Math.max(...gaps)).toBeLessThan(TIMEOUT + AT_ONCE)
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

    it('ends at once for another unit id, which is asked without a wait', async () => {
      const { client, appState, reading } = await draining()

      const changedAt = performance.now()
      appState.updateConnectionConfig({ unitId: 2 })

      expect(await reading).toEqual({ read: false, reason: 'superseded' })
      expect(shown(await client.read())).toEqual([right(A), right(B)])
      expect(performance.now() - changedAt).toBeLessThan(AT_ONCE)
    })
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
})
