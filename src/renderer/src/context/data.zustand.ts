/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { create } from 'zustand'
import { DataZustand, ScanGroup } from './data.zustand.types'
import { mutative } from 'zustand-mutative'
import { DateTime } from 'luxon'
import { onEvent } from '@renderer/events'
import {
  ClientState,
  ConnectionHealth,
  MAX_TRANSACTIONS,
  ReadGroupState,
  RegisterData,
  RegisterType,
  ScanUnitIDResult,
  Transaction,
  defaultClientState
} from '@shared'

/** Built fresh at each call, because the store writes into it. */
const noScanGroups = (): Record<RegisterType, ScanGroup | undefined> => ({
  coils: undefined,
  discrete_inputs: undefined,
  input_registers: undefined,
  holding_registers: undefined
})

/** How long the header of a group shows the result of a write. */
const WRITE_RESULT_MS = 10_000

const writeResultTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * What main pushes about the client, held for as long as the window lives.
 *
 * Every event of `EVENTS_TO_RENDERER` about the client's state and what it reads
 * lands here.
 *
 * Nothing here is persisted, and that is the point. zustand's persist wraps
 * `setState` and serializes the whole partialized state on every call with no
 * debounce, so a field written at event rate inside `client.zustand` paid for
 * the register mapping it keeps on every write. Measured in the app's own
 * renderer on a 219955 byte blob, 1000 of those writes cost 887 ms of the main
 * thread, 432 ms of it the `JSON.stringify` alone and 249 ms the
 * `localStorage.setItem` alone, so the store Chromium keeps off the main thread
 * does not take that second part off it either. A scan sends `scan_progress`
 * at most every 100 ms, and a unit id scan sends a result per id and a
 * transaction per request.
 */
export const useDataZustand = create<DataZustand, [['zustand/mutative', never]]>(
  mutative((set, get) => ({
    // Register scans
    scanGroups: noScanGroups(),
    startScanGroup: ({ type, range }) =>
      set((state) => {
        state.scanGroups[type] = { type, range, scannedAt: DateTime.now().toMillis(), rows: [] }
      }),
    addScanRows: (type, rows) =>
      set((state) => {
        const scanGroup = state.scanGroups[type]
        if (!scanGroup) return
        // Main reads whole chunks, so the last one can reach past the range.
        const [first, last] = scanGroup.range
        scanGroup.rows.push(...rows.filter(({ id }) => id >= first && id <= last))
      }),
    clearScanGroup: (type) =>
      set((state) => {
        state.scanGroups[type] = undefined
      }),

    clearRegisterData: () =>
      set((state) => {
        state.scanGroups = noScanGroups()
        state.groupRows = {}
      }),

    // Read groups
    groupStatuses: {},
    groupRows: {},
    clearGroupRows: () =>
      set((state) => {
        state.groupRows = {}
      }),
    setGroupResult: ({ groupId, status, rows }) =>
      set((state) => {
        state.groupStatuses[groupId] = status
        state.groupRows[groupId] = rows
      }),
    forgetGroups: (ids) =>
      set((state) => {
        for (const id of ids) {
          delete state.groupStatuses[id]
          delete state.groupRows[id]
        }
      }),
    adoptGroupStatuses: (statuses) =>
      set((state) => {
        state.groupStatuses = { ...statuses, ...state.groupStatuses }
      }),
    clearGroupStatuses: () =>
      set((state) => {
        state.groupStatuses = {}
      }),

    // Writes
    writeResults: {},
    setWriteResult: (groupId, result) => {
      clearTimeout(writeResultTimeouts.get(groupId))
      writeResultTimeouts.set(
        groupId,
        setTimeout(() => get().dismissWriteResult(groupId), WRITE_RESULT_MS)
      )
      set((state) => {
        state.writeResults[groupId] = { ...result, at: DateTime.now().toMillis() }
      })
    },
    dismissWriteResult: (groupId) => {
      clearTimeout(writeResultTimeouts.get(groupId))
      writeResultTimeouts.delete(groupId)
      set((state) => {
        delete state.writeResults[groupId]
      })
    },

    // Connection health
    connectionHealth: { lastResponseAt: undefined, reconnectAttempt: 0 },
    setConnectionHealth: (health) =>
      set((state) => {
        state.connectionHealth = health
      }),

    // State
    clientState: { ...defaultClientState },
    setClientState: (clientState) =>
      set((state) => {
        state.clientState = clientState
      }),

    // Transaction log
    transactions: [],
    addTransactions: (transactions) =>
      set((state) => {
        state.transactions.unshift(...[...transactions].reverse())
        while (state.transactions.length > MAX_TRANSACTIONS) state.transactions.pop()
      }),
    clearTransactions: () => {
      pendingTransactions.drop()
      set((state) => {
        state.transactions = []
      })
    },
    lastSuccessfulTransactionMillis: null,
    setLastSuccessfulTransactionMillis: (value) =>
      set((state) => {
        state.lastSuccessfulTransactionMillis = value
      }),

    // Unit ID scanning
    scanUnitIdResults: [],
    addScanUnitIdResults: (scanUnitIDResults) =>
      set((state) => {
        state.scanUnitIdResults.unshift(...[...scanUnitIDResults].reverse())
        while (state.scanUnitIdResults.length > 256) state.scanUnitIdResults.pop()
      }),
    clearScanUnitIdResults: () => {
      pendingUnitIdResults.drop()
      set((state) => {
        state.scanUnitIdResults = []
      })
    },

    // Scan progress
    scanProgress: 0,
    setScanProgress: (scanProgress) =>
      set((state) => {
        state.scanProgress = scanProgress
      })
  }))
)

/**
 * Rows found by a scan, held back and written in batches.
 *
 * A scan sends one message per chunk, and the grid renders the whole list
 * again on each one, so the work per chunk grows with what has been found
 * already. With the grid on screen a scan of 2000 addresses in chunks of one
 * took 208 seconds instead of 26, and the window stopped answering for most of
 * it. Collecting the rows and writing them on a timer puts the number of
 * renders on the clock instead of on the chunk count. The server view solves
 * the same problem the same way.
 */
const SCAN_FLUSH_MS = 100

let pendingScanRows: RegisterData[] = []
let scanFlushTimeout: NodeJS.Timeout | undefined

/** The type of the scan that started last, which is the one rows arrive from. */
let scannedType: RegisterType | undefined

const flushScanRows = (): void => {
  clearTimeout(scanFlushTimeout)
  scanFlushTimeout = undefined
  if (scannedType && pendingScanRows.length > 0) {
    useDataZustand.getState().addScanRows(scannedType, pendingScanRows)
  }
  pendingScanRows = []
}

/**
 * Events that arrive one per request, held back and written on the same timer.
 *
 * A unit id scan sends a result per unit id, and the table drew itself again
 * on each: a scan of 255 ids lagged behind itself. Main sends a transaction per
 * request, and a register scan in chunks of one against a server that answers
 * at once sent them faster than the window could write them.
 */
const heldOnTimer = <T>(
  write: (items: T[]) => void
): { push: (item: T) => void; flush: () => void; drop: () => void } => {
  let pending: T[] = []
  let timeout: NodeJS.Timeout | undefined
  const drop = (): void => {
    clearTimeout(timeout)
    timeout = undefined
    pending = []
  }
  const flush = (): void => {
    const items = pending
    drop()
    write(items)
  }
  const push = (item: T): void => {
    pending.push(item)
    if (!timeout) timeout = setTimeout(flush, SCAN_FLUSH_MS)
  }
  return { push, flush, drop }
}

const pendingUnitIdResults = heldOnTimer<ScanUnitIDResult>((results) =>
  useDataZustand.getState().addScanUnitIdResults(results)
)

const pendingHealth = heldOnTimer<ConnectionHealth>((healths) =>
  // The last one alone, because each replaces the one before it.
  healths.slice(-1).forEach((health) => useDataZustand.getState().setConnectionHealth(health))
)

const pendingTransactions = heldOnTimer<Transaction>((transactions) =>
  useDataZustand.getState().addTransactions(transactions)
)

/** Whether a `client_state` push has landed since the module was evaluated. */
let clientStatePushed = false

/**
 * Write the state main answered with, unless a push has landed since the ask.
 *
 * A push that arrives while the answer is in flight is the newer of the two
 * and keeps its value.
 */
const adoptAnsweredClientState = (clientState: ClientState): void => {
  if (clientStatePushed) return
  useDataZustand.getState().setClientState(clientState)
}

/** Whether a `connection_health` push has landed since the module was evaluated. */
let connectionHealthPushed = false

/**
 * Write what main answered about the read groups, under what it pushed since.
 *
 * Main keeps no rows, so an adopted group has a status and no values until it
 * is read again.
 */
const adoptReadGroupState = ({ statuses, health }: ReadGroupState): void => {
  const dataZustand = useDataZustand.getState()
  dataZustand.adoptGroupStatuses(statuses)
  if (!connectionHealthPushed) dataZustand.setConnectionHealth(health)
}

/**
 * Ask main what the client is doing, because a push says only that it changed.
 *
 * Main pushes `client_state` on a change, so a window opened after the last
 * one starts on the literal above: on macos the app outlives its windows, and
 * the window that comes back showed Connect over a client that was connected
 * and polling.
 *
 * `get_read_group_state` is asked for the same reason: a group already read came
 * back as unread in a window that reloaded.
 *
 * The guard is the one `init` carries: `client_state` is about the one client
 * main holds, and the split out server window shows none of it.
 */
if (!window.api.isServerWindow) {
  window.api
    .getClientState()
    .then(adoptAnsweredClientState)
    .catch((error) => console.error('The client state main holds was not read:', error))
  window.api
    .getReadGroupState()
    .then(adoptReadGroupState)
    .catch((error) => console.error('The read group state main holds was not read:', error))
}

// A register scan starts. The rows still held back are of the one before it.
onEvent('scan_started', (scan) => {
  flushScanRows()
  scannedType = scan.type
  useDataZustand.getState().startScanGroup(scan)
})

// Rows a register scan found
onEvent('register_data', (registerData) => {
  pendingScanRows.push(...registerData)
  if (!scanFlushTimeout) scanFlushTimeout = setTimeout(flushScanRows, SCAN_FLUSH_MS)
  useDataZustand.getState().setLastSuccessfulTransactionMillis(DateTime.now().toMillis())
})

// One read group, read
onEvent('read_group_result', (result) => {
  const dataZustand = useDataZustand.getState()
  dataZustand.setGroupResult(result)
  if (result.status.outcome === 'ok') {
    dataZustand.setLastSuccessfulTransactionMillis(DateTime.now().toMillis())
  }
})

// A scan sends one per request, so those wait for the timer its rows wait for.
onEvent('connection_health', (health) => {
  connectionHealthPushed = true
  pendingHealth.push(health)
  const { scanningRegisters, scanningUnitIds } = useDataZustand.getState().clientState
  if (!scanningRegisters && !scanningUnitIds) pendingHealth.flush()
})

// Client state, like polling, scanning, etc.
onEvent('client_state', (clientState) => {
  clientStatePushed = true
  // Main sends a scan's last rows before the state that ends it, so they are
  // written before the button says the scan stopped, not up to a flush later.
  if (!clientState.scanningRegisters) flushScanRows()
  if (!clientState.scanningUnitIds) pendingUnitIdResults.flush()
  if (!clientState.scanningRegisters && !clientState.scanningUnitIds) pendingHealth.flush()
  const dataZustand = useDataZustand.getState()
  dataZustand.setClientState(clientState)
})

// Transactions from the transation log
onEvent('transaction', (transaction) => pendingTransactions.push(transaction))

// Unit ID scanning results
onEvent('scan_unit_id_result', (scanUnitIDResult) => pendingUnitIdResults.push(scanUnitIDResult))

// Scan progress
onEvent('scan_progress', (scanProgress) => {
  const dataZustand = useDataZustand.getState()
  dataZustand.setScanProgress(scanProgress)
})
