import { ServerTCP } from 'modbus-serial'
import { createVector, PendingReplies } from '../vector'
import { AppState } from '../../../state'
import { ModbusClient } from '../../modbusClient'
import net from 'net'
import { expect, it, vi } from 'vitest'
import type { Windows } from '../../../windows'
import { ServerFaults } from '../faults'
import { ServerRegistry } from '../registry'
import { ServerRequestLog } from '../requestLog'

const uuid = 'server-under-test'

/** A port nothing listens on, from the kernel. */
const freePort = (): Promise<number> =>
  new Promise<number>((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port'))
      )
    })
  })
it('keeps late FC03 out of address 256', async () => {
  const windows = { send: vi.fn() } as unknown as Windows
  const registry = new ServerRegistry({ windows, onUnitData: (): void => undefined })
  const faults = new ServerFaults({ onChange: (): void => undefined })
  registry.addRegister({
    uuid,
    unitId: '1',
    params: {
      address: 0,
      registerType: 'holding_registers',
      dataType: 'uint16',
      comment: '',
      value: 4242,
      min: undefined,
      max: undefined,
      interval: undefined
    }
  })
  const port = await freePort()
  faults.set(uuid, [
    { addressRange: [0, 0], action: { kind: 'delay', ms: 20 } },
    { addressRange: [256, 256], action: { kind: 'no_response' } }
  ])
  const pending = new PendingReplies()
  const requestLog = new ServerRequestLog()
  // Start the real delay timer only once 256 is on the wire, independent
  // of how quickly the other 255 reads run on this machine.
  const schedule = pending.schedule.bind(pending)
  let release: (() => void) | undefined
  vi.spyOn(pending, 'schedule').mockImplementation((answer, ms) => {
    release = (): void => schedule(answer, ms)
  })
  const record = requestLog.record.bind(requestLog)
  vi.spyOn(requestLog, 'record').mockImplementation((request) => {
    record(request)
    if (request.address === 256) release?.()
  })
  const server = new ServerTCP(
    createVector({ registry, faults, requestLog }, uuid, 'tcp', pending),
    { host: '127.0.0.1', port }
  )
  await new Promise<void>((resolve, reject) => {
    server.on('serverError', reject)
    server.on('initialized', () => resolve())
  })
  const appState = new AppState()
  appState.updateConnectionConfig({
    protocol: 'ModbusTcp',
    unitId: 1,
    tcp: { host: '127.0.0.1', options: { port } }
  })
  const c = new ModbusClient({ appState, windows })
  try {
    await c.connect()
    const scan = await c.scanRegisters({
      addressRange: [0, 256],
      length: 1,
      timeout: 1000,
      registerType: 'holding_registers'
    })
    if (!scan.scanned) throw Error(scan.reason)
    expect(release).toBeDefined()
    expect({ values: scan.found.map((x) => [x.id, x.hex]), errors: scan.errors.length }).toEqual({
      values: [],
      errors: 2
    })
  } finally {
    await c.disconnect()
    pending.cancelAll()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
