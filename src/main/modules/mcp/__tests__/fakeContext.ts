/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { vi } from 'vitest'
import {
  ClientConfigSnapshot,
  clientOwner,
  ClientState,
  defaultClientState,
  defaultConnectionConfig,
  defaultRegisterConfig,
  emptyReadGroups,
  emptyRegisterMapping,
  MAIN_SERVER_UUID,
  NumberRegisters,
  ReadGroups,
  ReadGroupStatus,
  RegisterMapping,
  WriteOutcome
} from '@shared'
import type {
  RawWriteRequest,
  ReadOutcome,
  ScanRegistersOutcome,
  ScanUnitIdsOutcome
} from '../../modbusClient'
import { ServerFaults } from '../../modbusServer/faults'
import { ServerRequestLog } from '../../modbusServer/requestLog'
import type { DropConnectionsOutcome } from '../../modbusServer'
import type { LoggedTransaction } from '../../modbusClient/transactionLog'
import { McpToolContext } from '../registry'
import { createMcpServer } from '../server'

export const CONFIG: ClientConfigSnapshot = {
  name: 'Meter on the bench',
  connectionConfig: { ...defaultConnectionConfig, unitId: 7 },
  registerConfig: defaultRegisterConfig,
  registerMapping: emptyRegisterMapping(),
  readGroups: emptyReadGroups()
}

/** What a stand-in renderer command answers, by name. */
export type CommandAnswers = Partial<Record<string, (payload: unknown) => Promise<unknown>>>

export interface FakeContext extends McpToolContext {
  /** Set the client state the tools read. */
  setClientState: (state: Partial<ClientState>) => void
  setLastConnectError: (message: string | undefined) => void
  setMainWindowOpen: (open: boolean) => void
  setMapping: (mapping: RegisterMapping) => void
  /** The groups a read asks for, whose ids the results of `read` name. */
  setReadGroups: (groups: Partial<ReadGroups>) => void
  /** How each group's last read went, by group id. */
  setGroupStatuses: (statuses: Record<string, ReadGroupStatus>) => void
  setAllowWrites: (allowed: boolean) => void
  /** Put words in the stand-in server, from `address` on. */
  setServerWords: (
    uuid: string,
    unitId: string,
    registerType: NumberRegisters,
    address: number,
    words: number[]
  ) => void
  /** The stand-in server's request log, which `server.getRequests` reads. */
  serverRequests: ServerRequestLog
  /** The stand-in server's fault rules, which the fault tools read and write. */
  serverFaults: ServerFaults
  /** The uuids `server.hasServer` knows. The main server's is among them. */
  knownServers: Set<string>
  dropConnections: ReturnType<typeof vi.fn<(uuid: string) => DropConnectionsOutcome>>
  read: ReturnType<typeof vi.fn<() => Promise<ReadOutcome>>>
  scanRegisters: ReturnType<typeof vi.fn<McpToolContext['client']['scanRegisters']>>
  scanUnitIds: ReturnType<typeof vi.fn<McpToolContext['client']['scanUnitIds']>>
  stopScanningRegisters: ReturnType<typeof vi.fn<McpToolContext['client']['stopScanningRegisters']>>
  stopScanningUnitIds: ReturnType<typeof vi.fn<McpToolContext['client']['stopScanningUnitIds']>>
  /** Sets `polling` when the stand-in client is connected and free, as the real one does. */
  startPollingWhenSettled: ReturnType<typeof vi.fn<() => Promise<boolean>>>
  stopPollingAndWait: ReturnType<typeof vi.fn<() => Promise<void>>>
  writeRaw: ReturnType<typeof vi.fn<(request: RawWriteRequest) => Promise<WriteOutcome>>>
  send: ReturnType<typeof vi.fn>
  /** What the stand-in client has logged, oldest first. `mark` counts them. */
  logTransaction: (transaction: LoggedTransaction) => void
  transactions: ReturnType<typeof vi.fn<McpToolContext['client']['transactions']>>
}

/**
 * A context whose client and renderer commands are stand-ins.
 *
 * `answers` replaces what a command resolves with; an unnamed command answers
 * `client_get_config`'s snapshot or `{ outcome: 'requested' }`.
 */
export const fakeContext = (answers: CommandAnswers = {}): FakeContext => {
  let clientState: ClientState = { ...defaultClientState }
  let lastConnectError: string | undefined
  let mainWindowOpen = true
  let registerMapping: RegisterMapping | undefined = emptyRegisterMapping()
  let readGroups = emptyReadGroups()
  let groupStatuses: Record<string, ReadGroupStatus> = {}
  let allowWrites = false
  // What the stand-in server holds, keyed `uuid/unitId/registerType/address`;
  // an address with no entry reads 0, as the real one does.
  const serverWords = new Map<string, number>()
  const wordKey = (uuid: string, unitId: string, type: string, address: number): string =>
    `${uuid}/${unitId}/${type}/${address}`
  const readRegisters = vi.fn<McpToolContext['server']['readRegisters']>(
    (uuid, unitId, registerType, address, count) =>
      Array.from(
        { length: count },
        (_, offset) => serverWords.get(wordKey(uuid, unitId, registerType, address + offset)) ?? 0
      )
  )
  const serverRequests = new ServerRequestLog()
  const serverFaults = new ServerFaults({ onChange: () => undefined })
  const knownServers = new Set([MAIN_SERVER_UUID])
  const dropConnections = vi.fn<(uuid: string) => DropConnectionsOutcome>(() => ({ dropped: 0 }))
  const registerConfig = { ...defaultRegisterConfig }
  const connectionConfig = { ...defaultConnectionConfig, unitId: 7 }

  const read = vi.fn<() => Promise<ReadOutcome>>(async () => ({
    read: true,
    results: []
  }))
  const scanRegisters = vi.fn<McpToolContext['client']['scanRegisters']>(
    async (): Promise<ScanRegistersOutcome> => ({
      scanned: true,
      stopped: false,
      found: [],
      errors: []
    })
  )
  const scanUnitIds = vi.fn<McpToolContext['client']['scanUnitIds']>(
    async (): Promise<ScanUnitIdsOutcome> => ({ scanned: true, stopped: false, results: [] })
  )
  const stopScanningRegisters = vi.fn<McpToolContext['client']['stopScanningRegisters']>()
  const stopScanningUnitIds = vi.fn<McpToolContext['client']['stopScanningUnitIds']>()
  const startPollingWhenSettled = vi.fn<() => Promise<boolean>>(async () => {
    if (clientState.connectState === 'connected' && !clientOwner(clientState)) {
      clientState = { ...clientState, polling: true }
    }
    return clientState.polling
  })
  const stopPollingAndWait = vi.fn<() => Promise<void>>(async () => {
    clientState = { ...clientState, polling: false }
  })
  const writeRaw = vi.fn<(request: RawWriteRequest) => Promise<WriteOutcome>>(async () => ({
    written: true
  }))
  const logged: LoggedTransaction[] = []
  const transactions = vi.fn<McpToolContext['client']['transactions']>(
    ({ limit, sinceTimestamp, failedOnly, afterMark } = {}) => {
      const matching = logged
        .slice(afterMark ?? 0)
        .filter(
          (transaction) =>
            (sinceTimestamp === undefined || transaction.timestamp >= sinceTimestamp) &&
            (!failedOnly ||
              transaction.errorMessage !== undefined ||
              transaction.timeout ||
              transaction.exceptionCode !== undefined)
        )
      return limit === undefined ? matching : matching.slice(Math.max(0, matching.length - limit))
    }
  )
  const send = vi.fn(async (name: string, payload?: unknown) => {
    const answer = answers[name]
    if (answer) return answer(payload)
    if (name === 'client_get_config') return CONFIG
    return { outcome: 'requested' }
  })

  return {
    client: {
      read,
      scanRegisters,
      scanUnitIds,
      stopScanningRegisters,
      stopScanningUnitIds,
      startPollingWhenSettled,
      stopPollingAndWait,
      writeRaw,
      transactions,
      transactionMark: () => logged.length,
      get groupStatuses() {
        return groupStatuses
      },
      get state() {
        return clientState
      },
      get lastConnectError() {
        return lastConnectError
      }
    },
    appState: {
      connectionConfig,
      registerConfig,
      get registerMapping() {
        return registerMapping
      },
      get readGroups() {
        return readGroups
      }
    },
    rendererCommands: { send: send as unknown as McpToolContext['rendererCommands']['send'] },
    server: {
      readRegisters,
      getRequests: (uuid, filter) => serverRequests.list(uuid, filter),
      hasServer: (uuid) => knownServers.has(uuid),
      // Main's own check: a uuid it does not know gets no rules.
      setFaults: (uuid, rules) =>
        knownServers.has(uuid) ? serverFaults.set(uuid, rules) : undefined,
      getFaults: (uuid) => serverFaults.status(uuid),
      clearFaults: (uuid) => serverFaults.clear(uuid),
      dropConnections
    },
    mainWindowOpen: () => mainWindowOpen,
    allowWrites: () => allowWrites,
    setClientState: (state) => {
      clientState = { ...clientState, ...state }
    },
    setLastConnectError: (message) => {
      lastConnectError = message
    },
    setMainWindowOpen: (open) => {
      mainWindowOpen = open
    },
    setMapping: (mapping) => {
      registerMapping = mapping
    },
    setReadGroups: (groups) => {
      readGroups = { ...emptyReadGroups(), ...groups }
    },
    setGroupStatuses: (statuses) => {
      groupStatuses = statuses
    },
    setAllowWrites: (allowed) => {
      allowWrites = allowed
    },
    setServerWords: (uuid, unitId, registerType, address, words) => {
      for (const [offset, word] of words.entries()) {
        serverWords.set(wordKey(uuid, unitId, registerType, address + offset), word)
      }
    },
    serverRequests,
    serverFaults,
    knownServers,
    dropConnections,
    read,
    scanRegisters,
    scanUnitIds,
    stopScanningRegisters,
    stopScanningUnitIds,
    startPollingWhenSettled,
    stopPollingAndWait,
    writeRaw,
    send,
    transactions,
    logTransaction: (transaction) => {
      logged.push(transaction)
    }
  }
}

/** An SDK client connected in memory to a server answering for `context`. */
export const connectInMemory = async (context: McpToolContext): Promise<Client> => {
  const server = createMcpServer(context, '0.0.0-test')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return client
}

/** The text of a tool result's first content block, or a failure saying there was none. */
export const textOf = (result: unknown): string => {
  const content = (result as CallToolResult).content[0]
  if (content?.type !== 'text') throw new Error('the result has no text content')
  return content.text
}

/** The JSON a tool result carries. */
export const jsonOf = (result: unknown): Record<string, unknown> => JSON.parse(textOf(result))
