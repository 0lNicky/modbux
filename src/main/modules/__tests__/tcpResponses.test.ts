import { emptyReadGroups } from '@shared'
import net from 'node:net'
import { expect, it, vi } from 'vitest'
import { TcpTransactions } from '../modbusClient/tcpTransactions'
import type ModbusRTU from 'modbus-serial'
import type { Windows } from '../../windows'
import { AppState } from '../../state'
import { ModbusClient } from '../modbusClient'

async function exercise(
  answer: (request: Buffer) => Buffer | undefined,
  run: (client: ModbusClient, state: AppState, send: ReturnType<typeof vi.fn>) => Promise<void>
): Promise<void> {
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      while (pending.length >= 6) {
        const size = 6 + pending.readUInt16BE(4)
        if (pending.length < size) break
        const request = pending.subarray(0, size)
        pending = pending.subarray(size)
        const response = answer(request)
        if (response) socket.write(response)
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const endpoint = server.address()
  if (!endpoint || typeof endpoint === 'string') throw Error('Missing test port')
  const appState = new AppState()
  appState.updateConnectionConfig({
    protocol: 'ModbusTcp',
    unitId: 1,
    tcp: { host: '127.0.0.1', options: { port: endpoint.port } }
  })
  const send = vi.fn()
  const client = new ModbusClient({ appState, windows: { send } as unknown as Windows })
  try {
    await client.connect()
    expect(client.state.connectState).toBe('connected')
    await run(client, appState, send)
  } finally {
    await client.disconnect()
    server.close()
  }
}

it('never assigns a delayed address 0 answer to address 256', async () => {
  let late: Buffer | undefined
  await exercise(
    (b) => {
      const a = b.readUInt16BE(8)
      const r = Buffer.concat([b.subarray(0, 4), Buffer.from([0, 5, 1, 3, 2, 0, 0])])
      if (a === 0) {
        r.writeUInt16BE(0x1234, 9)
        late = r
        return
      }
      if (a === 256) return late
      return r
    },
    async (c) => {
      const scan = await c.scanRegisters({
        addressRange: [0, 256],
        length: 1,
        timeout: 500,
        registerType: 'holding_registers'
      })
      if (!scan.scanned) throw Error(scan.reason)
      expect(scan.errors).toHaveLength(2)
      expect(scan.found.map((row) => [row.id, row.hex])).toEqual([])
    }
  )
})

it('skips an unanswered id across a full MBAP wrap and fails closed on exhaustion', () => {
  const pool = new TcpTransactions()
  const port = { _transactionIdWrite: 1 }
  const client = { _port: port } as unknown as ModbusRTU
  pool.prepare(client)
  pool.retire()
  for (let i = 0; i < 65536; i++) pool.prepare(client)
  expect(port._transactionIdWrite).toBe(2)
  for (let i = 0; i < 65535; i++) {
    pool.retire()
    pool.prepare(client)
  }
  expect(pool.prepare(client)).toBe(false)
})

for (const fc of [5, 6, 15, 16]) {
  it.each(['valid', 'address', 'value', 'both'])('checks FC' + fc + ' echo: %s', async (fault) => {
    await exercise(
      (request) => {
        const reply = Buffer.from(request.subarray(0, 12))
        reply.writeUInt16BE(6, 4)
        if (fault === 'address' || fault === 'both') reply.writeUInt16BE(99, 8)
        if (fault === 'value' || fault === 'both') reply.writeUInt16BE(42, 10)
        return reply
      },
      async (client, _state, send) => {
        const result = await client.writeRaw(
          fc === 5 || fc === 15
            ? {
                type: 'coils',
                address: 10,
                values: fc === 5 ? [false] : [true, false],
                single: fc === 5
              }
            : {
                type: 'holding_registers',
                address: 10,
                words: fc === 6 ? [7] : [7, 8],
                single: fc === 6
              }
        )
        if (fault === 'valid') expect(result).toEqual({ written: true })
        else {
          expect(result).toEqual({ written: true, error: expect.stringContaining('echo') })
          expect(send).toHaveBeenCalledWith(
            'backend_message',
            expect.objectContaining({ variant: 'error', message: expect.stringContaining('echo') }),
            'main'
          )
        }
      }
    )
  })
}
it.each([true, false])('checks FC03 byte count, valid=%s', async (valid) => {
  await exercise(
    (b) =>
      Buffer.concat([b.subarray(0, 4), Buffer.from([0, 7, 1, 3, valid ? 4 : 2, 0, 17, 0, 18])]),
    async (c, state) => {
      state.setReadGroups({
        ...emptyReadGroups(),
        holding_registers: [{ id: 'a', name: 'A', address: 10, length: 2, byteOrder: 'ABCD' }]
      })
      const x = await c.read()
      if (!x.read) throw Error(x.reason)
      const group = x.results[0]
      if (!group) throw Error('Missing group')
      expect({ outcome: group.status.outcome, addresses: group.rows.map((r) => r.id) }).toEqual(
        valid ? { outcome: 'ok', addresses: [10, 11] } : { outcome: 'error', addresses: [] }
      )
    }
  )
})

for (const registerType of [
  'coils',
  'discrete_inputs',
  'holding_registers',
  'input_registers'
] as const) {
  const bits = registerType === 'coils' || registerType === 'discrete_inputs'
  const length = bits ? 9 : 2
  const bytes = bits ? 2 : 4
  it.each([0, -1, 1])('checks ' + registerType + ' scan byte count offset %i', async (offset) => {
    await exercise(
      (request) => {
        const reply = Buffer.concat([
          request.subarray(0, 8),
          Buffer.from([bytes + offset]),
          Buffer.alloc(bytes, 1)
        ])
        reply.writeUInt16BE(3 + bytes, 4)
        return reply
      },
      async (client) => {
        const scan = await client.scanRegisters({
          registerType,
          addressRange: [0, length - 1],
          length,
          timeout: 500
        })
        if (!scan.scanned) throw Error(scan.reason)
        expect(scan.errors).toHaveLength(offset ? 1 : 0)
        expect(scan.found.map((row) => row.id)).toEqual(offset ? [] : bits ? [0, 8] : [0, 1])
      }
    )
  })
}

it('discards a retired reply bundled with the current reply after a full ID cycle', async () => {
  let late: Buffer | undefined
  const ids: number[] = []
  await exercise(
    (request) => {
      ids.push(request.readUInt16BE(0))
      const answer = Buffer.concat([
        request.subarray(0, 4),
        Buffer.from([0, 5, 1, 3, 2, 0, ids.length])
      ])
      if (!late) {
        late = answer
        return
      }
      return Buffer.concat([late, answer])
    },
    async (client) => {
      const scan = (): ReturnType<ModbusClient['scanRegisters']> =>
        client.scanRegisters({
          registerType: 'holding_registers',
          addressRange: [0, 0],
          length: 1,
          timeout: 300
        })
      expect(await scan()).toMatchObject({ errors: ['Timed out'], found: [] })
      const pool = client['_tcpTransactions']
      if (!pool) throw Error('Missing transaction pool')
      // Exercise the real allocator through ID zero without sending 65535 filler requests.
      for (let i = 0; i < 65535; i++) pool.prepare(client['_client'])
      expect(await scan()).toMatchObject({ errors: [], found: [{ id: 0, hex: '0002' }] })
      expect(ids).toEqual([1, 2])
    }
  )
})
