import z from 'zod'
import { connectionAdvice } from './connectionAdvice'
import {
  acceptedPoints,
  AddressGroup,
  AddressNotationSchema,
  byteOrderFlags,
  byteOrderOf,
  ByteOrderSchema,
  ClientSetConnectionPayloadSchema,
  clientMappingOf,
  clientOwner,
  createRegisters,
  DataTypeSchema,
  engineeringToRaw,
  engineeringValue,
  MAX_REGISTER_ADDRESS,
  MAX_TRANSACTIONS,
  MAX_WRITE_BITS,
  PointAddressSchema,
  PointInterpolationSchema,
  PointSchema,
  ReadGroupStatus,
  readWindowOf,
  RegisterData,
  RegisterMapValue,
  registerWidth,
  RegisterType,
  RegisterTypeSchema,
  resolveAddress,
  UnitIdSchema,
  validatePointTable,
  WriteOutcome
} from '@shared'
import type { RawWriteRequest, ReadOutcome } from '../../modbusClient'
import { commandFailure } from './commandFailure'
import { defineTool, McpTool, McpToolContext, toolError, toolResult } from '../registry'

/**
 * The client tools: the Modbus client in the main window, which is the one
 * connection ModKit has to a device.
 *
 * The configuration lives in the main window's stores, so a tool that reads or
 * changes it goes through `rendererCommands`; a tool that talks to the device
 * calls main's `ModbusClient` (`docs/design/json-config-and-mcp.md`, 架構決策).
 */

const connectState = (context: McpToolContext): string => context.client.state.connectState

//
//
// client_get_config

const clientGetConfig = defineTool({
  name: 'client_get_config',
  title: 'Get the client configuration',
  description:
    'The Modbus client configuration as the ModKit window holds it: connection (protocol, host, port, unit id, serial settings), register config (register type on screen, address base, the byte order a new read group starts with), the register mapping per register type (data type, scaling factor, comment, interpolation per PDU address), the read groups per register type (each one is a request: id, name, start address, length, byte order, hidden), and the current connect state.',
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async (_input, context) => {
    try {
      const config = await context.rendererCommands.send('client_get_config')
      return toolResult({ ...config, connectState: connectState(context) })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

//
//
// client_connect

const CONNECT_REFUSALS = {
  no_address:
    'The client has no host (TCP) or COM port (RTU) set. Set the connection in ModKit first.',
  serial_access_blocked:
    'This user may not open serial ports. ModKit shows a dialog that explains the fix; connect again after it.'
} as const

const clientConnect = defineTool({
  name: 'client_connect',
  title: 'Connect the client',
  description:
    'Connect the Modbus client with the connection settings it holds, the way the Connect button does. Answers the connect state once the attempt has finished, or an error with the reason it did not connect. Already connected is not an error.',
  inputSchema: {},
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  },
  run: async (_input, context) => {
    if (connectState(context) === 'connected') {
      return toolResult({ connectState: 'connected', message: 'Already connected' })
    }

    const answer = await context.rendererCommands
      .send('client_connect')
      .catch((error: unknown) => commandFailure(error))
    if (typeof answer === 'string') return toolError(answer)
    const { outcome } = answer

    if (outcome === 'not_disconnected') {
      return toolError(
        `The client is ${connectState(context)}; wait for it to finish, then try again.`
      )
    }
    if (outcome !== 'requested') return toolError(CONNECT_REFUSALS[outcome])

    const state = connectState(context)
    if (state === 'connected') return toolResult({ connectState: state })
    const reason = context.client.lastConnectError ?? 'the connect did not finish'
    return toolError(`Not connected (${state}): ${reason}`)
  }
})

//
//
// client_disconnect

const clientDisconnect = defineTool({
  name: 'client_disconnect',
  title: 'Disconnect the client',
  description:
    'Disconnect the Modbus client, or cancel a connect that is still opening, the way the Disconnect button does. Already disconnected is not an error.',
  inputSchema: {},
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  },
  run: async (_input, context) => {
    if (connectState(context) === 'disconnected') {
      return toolResult({ connectState: 'disconnected', message: 'Already disconnected' })
    }
    try {
      const { outcome } = await context.rendererCommands.send('client_disconnect')
      if (outcome === 'not_connected') {
        return toolError(
          `The client is ${connectState(context)}; wait for it to finish, then try again.`
        )
      }
    } catch (error) {
      return toolError(commandFailure(error))
    }
    return toolResult({ connectState: connectState(context) })
  }
})

//
//
// client_read_points

const noReadGroups = (verb: 'read' | 'poll'): string =>
  `The client has no read groups, so there is nothing to ${verb}. Add one with client_add_read_group or client_apply_point_table.`

/** Why a read put nothing on the wire, or brought back nothing to answer. */
const READ_REFUSALS: Record<Extract<ReadOutcome, { read: false }>['reason'], string> = {
  busy: 'The client is busy with another request. Try again once it has finished.',
  not_connected: 'The client is not connected. Call client_connect first.',
  no_groups: noReadGroups('read'),
  superseded:
    'The client configuration changed while the read was on the wire, so its values describe a configuration that is gone. Read again.'
}

const BIT_TYPES: readonly RegisterType[] = ['coils', 'discrete_inputs']

/** One row as `client_read_points` answers it. */
interface PointRow {
  /** The PDU address, which is what goes on the wire. */
  address: number
  /** The address as the ModKit grid shows it, with the address base added. */
  displayAddress: number
  /** The 16-bit word at this address, for a register type. */
  word?: number
  /** The same word as four hex digits, as the grid's Hex column shows it. */
  hex?: string
  /** The bit, for coils and discrete inputs. */
  bit?: boolean
  dataType?: string
  scalingFactor?: number
  comment?: string
  /**
   * What the grid's Value column shows: the data type decoded from this word
   * and the ones after it, in its group's byte order, then scaled. An
   * unscaled int64 or uint64 is its decimal string, because a double holds
   * integers exactly only up to 2^53. Left out where the group ends before the
   * last register of the value.
   */
  value?: number | string
  error?: string
}

/** An int64 or uint64 the mapping neither scales nor interpolates, exactly. */
const exactInteger = (
  row: RegisterData,
  mapValue: RegisterMapValue | undefined
): string | undefined => {
  const dataType = mapValue?.dataType
  if (dataType !== 'int64' && dataType !== 'uint64') return undefined
  if ((mapValue?.scalingFactor ?? 1) !== 1 || mapValue?.interpolate) return undefined
  if (row.error) return undefined
  return row.words?.[dataType]?.toString()
}

const pointRow = (
  row: RegisterData,
  type: RegisterType,
  addressBase: number,
  context: McpToolContext,
  group: AddressGroup
): PointRow => {
  const map = context.appState.registerMapping?.[type] ?? {}
  const mapValue = map[row.id]
  const point: PointRow = { address: row.id, displayAddress: row.id + addressBase }

  if (BIT_TYPES.includes(type)) point.bit = row.bit
  else if (row.words) {
    point.word = row.words.uint16
    point.hex = row.hex
  }

  if (mapValue?.dataType && mapValue.dataType !== 'none') point.dataType = mapValue.dataType
  if (mapValue?.scalingFactor !== undefined) point.scalingFactor = mapValue.scalingFactor
  if (mapValue?.comment) point.comment = mapValue.comment

  const value = exactInteger(row, mapValue) ?? engineeringValue(row, map, group, false)
  if (value !== undefined) point.value = value
  if (row.error) point.error = row.error
  return point
}

/**
 * The mapped addresses of `type` the read brought back no row for, ascending.
 * A register address counts where its data type is one to read; a coil or a
 * discrete input counts by being mapped, because a bit carries no data type.
 */
const unreadAddresses = (
  context: McpToolContext,
  type: RegisterType,
  rows: readonly PointRow[]
): number[] => {
  const read = new Set(rows.map((row) => row.address))
  const map = context.appState.registerMapping?.[type] ?? {}
  return Object.entries(map)
    .filter(([, entry]) =>
      BIT_TYPES.includes(type)
        ? entry !== undefined
        : !!entry?.dataType && entry.dataType !== 'none'
    )
    .map(([address]) => Number(address))
    .filter((address) => !read.has(address))
    .sort((a, b) => a - b)
}

/** The default for `client_get_transactions`. */
const DEFAULT_TRANSACTION_LIMIT = 50

const clientGetTransactions = defineTool({
  name: 'client_get_transactions',
  title: 'Get the client transactions',
  description: `The requests the client sent and what came back, oldest first, from the last 1000 (the Transactions grid holds the same). Each has the unit id, the address, the function code, the request and response frames as hex, the milliseconds from request to response (to the timeout, for a timeout), \`timeout\`, \`errorMessage\`, and \`exceptionCode\` where the device answered with a Modbus exception (1 illegal function, 2 illegal data address, 3 illegal data value, 4 device failure, 6 busy, 11 gateway target failed to respond). \`limit\` keeps the newest (default ${DEFAULT_TRANSACTION_LIMIT}), \`sinceTimestamp\` is epoch milliseconds, \`failedOnly\` keeps a timeout, an error or an exception. Use it to find out why a read returned nothing.`,
  inputSchema: {
    limit: z.number().int().min(1).max(MAX_TRANSACTIONS).default(DEFAULT_TRANSACTION_LIMIT),
    sinceTimestamp: z.number().int().min(0).optional(),
    failedOnly: z.boolean().default(false)
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async ({ limit, sinceTimestamp, failedOnly }, context) => {
    const transactions = context.client.transactions({ limit, sinceTimestamp, failedOnly })
    return toolResult({ count: transactions.length, transactions })
  }
})

/**
 * The failed transactions logged since `mark`, for a result that says a call
 * failed. Only the call that owns the client files transactions, so these are
 * its own.
 */
const failedSince = (context: McpToolContext, mark: number): { failedTransactions: object[] } => ({
  failedTransactions: context.client.transactions({ afterMark: mark, failedOnly: true })
})

/** One read group as `client_read_points` answers it. */
interface GroupAnswer {
  id: string
  name: string
  address: number
  length: number
  byteOrder?: string
  /** Defensive fallback for a missing group in an otherwise completed round. */
  status: ReadGroupStatus | null
  /** Empty for every status but `ok`. */
  rows: PointRow[]
}

const clientReadPoints = defineTool({
  name: 'client_read_points',
  title: 'Read the client points',
  description:
    'Read once from the connected device and answer the read groups of one register type (`registerType`, default the one the client shows), each with its id, name, start address, length, byte order, status (`ok`, `exception` with `exceptionCode`, `timeout` or `error`) and rows. A row has the raw 16-bit word (or the bit), and for an address the mapping gives a data type: its comment, scaling factor and the engineering value as the ModKit grid shows it. An unscaled int64 or uint64 value is a decimal string, so it keeps every digit. A row has no `value` where its group ends before the last register of the data type: make the group longer. A group that failed has no rows. A connection loss interrupts the read and returns an error without partial results. Every read group of every register type is read. `unread` names the mapped addresses of the register type that got no row. The result is an error if a group is missing from the response or the selected type has groups and none of them is `ok`. Compare the words with the expected value to check the byte order and scaling.',
  inputSchema: { registerType: RegisterTypeSchema.optional() },
  annotations: { readOnlyHint: true, openWorldHint: true },
  run: async (input, context) => {
    const state = context.client.state
    if (state.connectState === 'connecting')
      return toolError('The client is connecting. Wait for it to connect and retry the read.')
    if (state.connectState !== 'connected') return toolError(READ_REFUSALS.not_connected)
    const owner = clientOwner(state)
    if (owner) return toolError(`Cannot read during ${owner}. Try again once it has finished.`)

    // Read before the read goes out. A change to a group's request or to the
    // unit id while it is out answers `superseded` rather than rows.
    const { addressBase } = context.appState.registerConfig
    const type = input.registerType ?? context.appState.registerConfig.type
    const groups = context.appState.readGroups[type]
    const { unitId } = context.appState.connectionConfig

    const mark = context.client.transactionMark()
    const outcome = await context.client.read()
    if (!outcome.read) {
      if (outcome.reason === 'not_connected') {
        const current = connectState(context)
        if (current === 'connecting')
          return toolError(
            'The read was interrupted. The client is reconnecting. Wait for it to connect and retry the read.'
          )
        if (current !== 'disconnected')
          return toolError(
            'The read was interrupted. Check client_get_config and retry once connected.'
          )
      }
      return toolError(READ_REFUSALS[outcome.reason])
    }

    const base = Number(addressBase)
    const results = new Map(outcome.results.map((result) => [result.groupId, result]))
    const answered: GroupAnswer[] = groups.map(({ id, name, address, length, byteOrder }) => {
      const result = results.get(id)
      return {
        id,
        name,
        address,
        length,
        byteOrder,
        status: result?.status ?? null,
        rows: (result?.rows ?? []).map((row) =>
          pointRow(row, type, base, context, [address, length])
        )
      }
    })
    const rows = answered.flatMap((group) => group.rows)

    const answer = {
      unitId,
      registerType: type,
      addressBase: base,
      groups: answered,
      unread: unreadAddresses(context, type, rows)
    }
    if (
      answered.some(({ status }) => status === null) ||
      (answered.length > 0 && !answered.some(({ status }) => status?.outcome === 'ok'))
    ) {
      return { ...toolResult({ ...answer, ...failedSince(context, mark) }), isError: true }
    }
    return toolResult(answer)
  }
})

//
//
// client_start_polling

const clientStartPolling = defineTool({
  name: 'client_start_polling',
  title: 'Start polling',
  description:
    'Start the poll of the Modbus client, the way the POLL button does: it reads at the poll rate until client_stop_polling, and the ModKit grid updates with every read. Needs a connected client. Already polling is not an error. While it polls, client_read_points is refused; stop it first.',
  inputSchema: {},
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  },
  run: async (_input, context) => {
    const { client } = context
    if (client.state.connectState === 'connecting') {
      return toolError('The client is reconnecting. Try again once it has connected.')
    }
    if (client.state.connectState !== 'connected') return toolError(READ_REFUSALS.not_connected)
    if (client.state.polling) return toolResult({ polling: true, message: 'Already polling' })
    const owner = clientOwner(client.state)
    if (owner) return toolError(`Cannot poll during ${owner}. Try again once it has finished.`)
    const groups = Object.values(context.appState.readGroups)
    if (groups.every((ofType) => ofType.length === 0)) return toolError(noReadGroups('poll'))

    // A poll stopped from the window may still have a read on the wire, and a
    // stop that arrives while this waits cancels the start.
    const started = await client.startPollingWhenSettled()
    if (!started) {
      return toolError(
        'The poll did not start. The client may have disconnected; check client_get_config.'
      )
    }
    return toolResult({ polling: true })
  }
})

//
//
// client_stop_polling

const clientStopPolling = defineTool({
  name: 'client_stop_polling',
  title: 'Stop polling',
  description:
    "Stop the poll of the Modbus client, the way the POLL button does, and wait for the poll's last read to finish, so a request can follow at once. Not polling is not an error.",
  inputSchema: {},
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  },
  run: async (_input, context) => {
    // Awaited even when `polling` is already false: a stop from the POLL button
    // or a scan clears it while the poll's last read is still on the wire.
    await context.client.stopPollingAndWait()
    return toolResult({ polling: context.client.state.polling })
  }
})

//
//
// Point table tools: the connection, a point table and a write

//
//
// client_set_connection

const CLIENT_WRITE_REFUSALS = {
  'refused-connected':
    'The client is connected, and these settings change the connection. Call client_disconnect first.',
  refused: 'ModKit refused a setting, so the configuration before it is kept.'
} as const

const clientSetConnection = defineTool({
  name: 'client_set_connection',
  title: 'Set the client connection',
  description:
    'Change the connection the client opens: protocol (ModbusTcp, ModbusRtu, ModbusRtuOverTcp), unitId, tcp.host and tcp.options.port, or rtu.com and rtu.options (baudRate, parity, dataBits, stopBits). Fields left out keep their value. Refused while connected if it changes anything but the unit id. One undo step in ModKit.',
  inputSchema: ClientSetConnectionPayloadSchema.shape,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  },
  run: async (input, context) => {
    try {
      const { outcome, connectionConfig } = await context.rendererCommands.send(
        'client_set_connection',
        input
      )
      if (outcome !== 'done') return toolError(CLIENT_WRITE_REFUSALS[outcome])
      return toolResult({ connectionConfig, connectState: connectState(context) })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

//
//
// client_apply_point_table

const clientApplyPointTable = defineTool({
  name: 'client_apply_point_table',
  title: 'Apply a point table to the client',
  description:
    "Map a device's point table onto the client: each point's address (in pdu0, one_based or modicon notation) is converted to a PDU address and register type, and its data type, scaling factor, interpolation and name/unit/comment become the register mapping. On apply, the mapping is replaced, the read groups of each register type with an accepted point are replaced by groups that cover its points, the client shows the first point's register type, and the table's byte order and unit id are set, as one undo step. The read groups of the other register types are left as they are. `window` answers the span of the points of the first point's register type, and `readGroups` the groups the client holds afterwards. Every point is answered accepted or rejected with the reason; only accepted points are applied. Rejected: unknown data type, address out of range, overlapping points, a byte order that differs from the table's (one table has one byte order), a byte swap (BADC, DCBA) on a 16 bit type or utf8, a unit id other than the table's. dryRun answers the report and changes nothing.",
  inputSchema: {
    points: z.array(PointSchema).min(1).max(10000),
    notation: AddressNotationSchema.default('pdu0').describe(
      'The notation of every point that does not name its own'
    ),
    byteOrder: ByteOrderSchema.optional().describe(
      'The byte order of the whole table. Without it, the first 32 or 64 bit point that names one sets it'
    ),
    unitId: UnitIdSchema.optional().describe('The unit id the client reads'),
    dryRun: z.boolean().default(false)
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false
  },
  run: async (input, context) => {
    const report = validatePointTable(input.points, {
      target: 'client',
      notation: input.notation,
      byteOrder: input.byteOrder,
      unitId: input.unitId
    })
    const points = acceptedPoints(report)
    const covered = readWindowOf(points)

    if (input.dryRun) {
      return toolResult({ dryRun: true, applied: false, ...covered, report })
    }
    if (!covered) {
      return { ...toolResult({ applied: false, report }), isError: true }
    }

    try {
      const result = await context.rendererCommands.send('client_apply_point_table', {
        registerMapping: clientMappingOf(points),
        registerType: covered.window.type,
        byteOrder: report.byteOrder,
        unitId: report.unitId
      })
      if (result.outcome !== 'done') return toolError(CLIENT_WRITE_REFUSALS[result.outcome])
      return toolResult({
        applied: true,
        byteOrder: byteOrderOf(result.registerConfig),
        unitId: result.unitId,
        ...covered,
        readGroups: result.readGroups,
        report
      })
    } catch (error) {
      return toolError(commandFailure(error))
    }
  }
})

//
//
// client_write

/** What `client_write` says about a write that went nowhere. */
const WRITE_REFUSALS: Record<
  Exclude<Extract<WriteOutcome, { written: false }>['reason'], 'not_connected'>,
  string
> = {
  busy: 'The client is busy with another request. Try again once it has finished.',
  refused: 'ModKit refused the write before it went out; the window says why.'
}

/** The largest FC16 carries 123 registers. */
const MAX_WRITE_REGISTERS = 123

const CLIENT_WRITE_INPUT = {
  address: PointAddressSchema,
  notation: AddressNotationSchema.default('pdu0'),
  registerType: z.enum(['coils', 'holding_registers']).optional(),
  coils: z.array(z.boolean()).min(1).max(MAX_WRITE_BITS).optional(),
  value: z.number().optional().describe('The engineering value, for holding registers'),
  dataType: z.string().optional(),
  byteOrder: ByteOrderSchema.optional(),
  scalingFactor: z.number().optional(),
  interpolate: PointInterpolationSchema.optional(),
  words: z.array(z.number().int().min(0).max(0xffff)).min(1).max(MAX_WRITE_REGISTERS).optional(),
  single: z.boolean().default(false)
}
type ClientWriteInput = z.infer<z.ZodObject<typeof CLIENT_WRITE_INPUT>>

const clientWrite = defineTool({
  name: 'client_write',
  title: 'Write to the device',
  description:
    "Write coils or holding registers on the connected device, the way the ModKit write dialog does, then read back. The address is in pdu0 (default), one_based or modicon notation. For coils give `coils` (a list of booleans). For holding registers give either `value` with `dataType` (and optionally byteOrder, default the client's; scalingFactor and interpolate, so value is the engineering value and the raw value is computed), or `words` (raw 16 bit words, written as given). The client's byte order is the default for a new read group, not the byte order of a group that covers the address, so name byteOrder where the two differ. An engineering value whose raw value is not a whole number is refused for an integer type, where the ModKit write dialog rounds it. `single` uses FC5/FC6 (one coil or one word) instead of FC15/FC16. Answers the words or bits written. Needs writes allowed in ModKit's settings.",
  inputSchema: CLIENT_WRITE_INPUT,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  },
  writesToDevice: true,
  run: async (input, context) => {
    const request = clientWriteRequest(input, context)
    if (typeof request === 'string') return toolError(request)
    if (context.client.state.connectState !== 'connected') {
      return toolError(connectionAdvice(context))
    }

    const mark = context.client.transactionMark()
    const { unitId } = context.appState.connectionConfig
    const outcome = await context.client.writeRaw(request.write)
    if (!outcome.written)
      return toolError(
        outcome.reason === 'not_connected'
          ? connectionAdvice(context)
          : WRITE_REFUSALS[outcome.reason]
      )
    const answer = {
      registerType: request.write.type,
      address: request.write.address,
      unitId,
      ...(request.write.type === 'coils'
        ? { coils: request.write.values }
        : { words: request.write.words }),
      ...request.encoded
    }
    if (outcome.error !== undefined) {
      // Only the write's own exception can establish refusal. Readback
      // transactions may also be in the log. An ACK or a gateway timeout
      // leaves execution uncertain even if the connection is still open.
      const refused =
        outcome.exceptionCode !== undefined && [1, 2, 3, 6, 10].includes(outcome.exceptionCode)
      const advice = connectState(context) === 'connected' ? '' : connectionAdvice(context) + ' '
      return {
        ...toolResult({
          ...answer,
          error: outcome.error,
          ...failedSince(context, mark),
          ...(!refused && {
            guidance:
              advice +
              'The write may have reached the device. Do not automatically resend it. Verify device state before considering another write.'
          })
        }),
        isError: true
      }
    }
    return toolResult(answer)
  }
})

/** How a value became words, which the answer repeats so the caller can check it. */
interface EncodedValue {
  dataType?: string
  byteOrder?: string
  raw?: number
}

/**
 * The write `client_write` asks for, or why it asks for none.
 *
 * The value is encoded here, in the byte order asked for, so the client's own
 * order only decides the default.
 */
function clientWriteRequest(
  input: ClientWriteInput,
  context: McpToolContext
): { write: RawWriteRequest; encoded: EncodedValue } | string {
  const address = resolveAddress(input.address, input.notation, input.registerType)
  if (!address.ok) return address.reason
  const { registerType } = address
  if (registerType !== 'coils' && registerType !== 'holding_registers') {
    return `${registerType} are read only; write coils or holding_registers`
  }
  const end = (width: number): string | undefined =>
    address.address + width - 1 > MAX_REGISTER_ADDRESS
      ? `${width} from ${address.address} run past ${MAX_REGISTER_ADDRESS}`
      : undefined

  if (registerType === 'coils') {
    if (!input.coils) return 'A coil write takes `coils`, a list of booleans'
    if (input.value !== undefined || input.words !== undefined) {
      return 'A coil write takes `coils`, not `value` or `words`'
    }
    if (input.single && input.coils.length !== 1) return 'A single coil write carries one coil'
    const pastEnd = end(input.coils.length)
    if (pastEnd) return pastEnd
    return {
      write: { type: 'coils', address: address.address, values: input.coils, single: input.single },
      encoded: {}
    }
  }

  if (input.coils) return 'A holding register write takes `value` or `words`, not `coils`'
  if (input.value !== undefined && input.words !== undefined) {
    return 'A holding register write takes either `value` with `dataType`, or `words`'
  }

  let words: number[]
  let encoded: EncodedValue = {}
  if (input.words) {
    words = input.words
  } else if (input.value !== undefined) {
    if (input.dataType === undefined) return 'A `value` needs a `dataType`'
    const parsed = DataTypeSchema.safeParse(input.dataType)
    if (!parsed.success) return `Data type ${input.dataType} is unknown`
    const dataType = parsed.data
    if (dataType === 'none' || dataType === 'utf8') {
      return `ModKit writes no ${dataType} value; write the string's words instead`
    }
    const order = input.byteOrder ?? byteOrderOf(context.appState.registerConfig)
    // A byte swap asked for on a 16 bit type is refused, as in a point table;
    // the client's own order, taken by default, says nothing about one.
    const swaps = input.byteOrder === 'BADC' || input.byteOrder === 'DCBA'
    if (swaps && registerWidth(dataType) === 1) {
      return `Byte order ${order} swaps bytes, which applies to 32 and 64 bit types, not ${dataType}`
    }
    const raw = engineeringToRaw(input.value, dataType, {
      scalingFactor: input.scalingFactor,
      interpolate: input.interpolate
    })
    if (!raw.ok) return raw.reason
    words = createRegisters(dataType, raw.raw, byteOrderFlags(order))
    encoded = { dataType, byteOrder: order, raw: raw.raw }
  } else {
    return 'A holding register write takes either `value` with `dataType`, or `words`'
  }

  if (input.single && words.length !== 1) return 'A single register write carries one word'
  const pastEnd = end(words.length)
  if (pastEnd) return pastEnd
  return {
    write: { type: 'holding_registers', address: address.address, words, single: input.single },
    encoded
  }
}

/** The client tools, in the order a client lists them. */
export const clientTools: readonly McpTool[] = [
  clientGetConfig,
  clientConnect,
  clientDisconnect,
  clientReadPoints,
  clientGetTransactions,
  clientStartPolling,
  clientStopPolling,
  // Point table tools
  clientSetConnection,
  clientApplyPointTable,
  clientWrite
]
