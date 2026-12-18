import { EventEmitter } from 'node:events'
import ModbusRTU from 'modbus-serial'
import { AppState } from '../state'
import {
  BackendMessage,
  BaseDataType,
  ByteOrderFlags,
  byteOrderFlags,
  changedReadGroupIds,
  ClientState,
  clientOwner,
  ConnectionHealth,
  convertBitData,
  convertRegisterData,
  createRegisters,
  defaultClientState,
  humanizeSerialError,
  isBooleanRegister,
  maxReadQuantity,
  PROTOCOL_LABELS,
  Protocol,
  ReadGroup,
  ReadGroupResult,
  ReadGroups,
  ReadGroupStatus,
  RegisterData,
  RegisterType,
  registerWidth,
  ScanRegistersParameters,
  ScanStart,
  ScanUnitIDParameters,
  ScanUnitIDResult,
  WriteOutcome,
  WriteParameters
} from '@shared'
import { Windows } from '../windows'
import { discardReceived } from './modbusClient/portBuffer'
import { validateResponses } from './modbusClient/responseValidation'
import { TcpTransactions } from './modbusClient/tcpTransactions'
import { socketOf } from './modbusClient/portSocket'
import * as serialPorts from './modbusClient/serialPorts'
import { LoggedTransaction, TransactionLog, TransactionQuery } from './modbusClient/transactionLog'
import {
  NodeStyleCallback,
  WriteCoilResult,
  WriteMultipleResult,
  WriteRegisterResult
} from 'modbus-serial/ModbusRTU'
import round from 'lodash/round'

type ReadRegisters = (
  address: number,
  length: number,
  order: ByteOrderFlags,
  isScanned: boolean
) => Promise<RegisterData[]>

/** A read group with the register type it is filed under. */
interface ReadTarget {
  type: RegisterType
  group: ReadGroup
}

/** The order a round goes through the register types in. */
const READ_ORDER: readonly RegisterType[] = [
  'coils',
  'discrete_inputs',
  'input_registers',
  'holding_registers'
]

/** Which groups a round reads, and what it runs inside. */
interface ReadRound {
  onTransaction?: (transaction: LoggedTransaction) => void
  /** Every group where it is left out. */
  groupIds?: readonly string[]
  /** The poll chain the round belongs to. Stopping the chain ends the round. */
  pollGeneration?: number
  /** The caller holds the wire already, so the round does not wait for it. */
  holdsWire?: boolean
  /** The unit a write went to, which its read back asks. The client's own where it is left out. */
  unitId?: number
}

/** The registers or coils a write reaches, which are the ones it reads back. */
interface WrittenRange {
  type: RegisterType
  address: number
  length: number
}

/** The flag in `ClientState` that says a scan holds the client. */
type ScanFlag = 'scanningRegisters' | 'scanningUnitIds'

type ScanStop = 'user' | 'disconnect' | 'deadline'
interface ScanRun {
  params: ScanRegistersParameters | ScanUnitIDParameters
  stoppedBy?: ScanStop
}

type ScanUnitIdFn = ({
  scan,
  id,
  address,
  length,
  registerTypes,
  timeout
}: Omit<ScanUnitIDParameters, 'range'> & { id: number; scan: ScanRun }) => Promise<
  ScanUnitIDResult | undefined
>

/**
 * What a write did with the port.
 *
 * A write refused before it goes out files no transaction, so refused and
 * written are two answers rather than one `undefined`. A write that did go out
 * names the transaction it filed, because the table holds the requests of
 * everyone else too.
 */
type WriteAttempt =
  | { sent: false }
  | {
      sent: true
      transactionIdKey: string
      errorMessage: string | undefined
      exceptionCode?: number
    }

/**
 * A write whose words are already encoded, or a run of coils.
 *
 * `single` asks for FC5 or FC6, which carry exactly one coil or one word;
 * otherwise the write is FC15 or FC16.
 */
export type RawWriteRequest =
  | { type: 'coils'; address: number; values: boolean[]; single: boolean }
  | { type: 'holding_registers'; address: number; words: number[]; single: boolean }

/**
 * What a read did, for a caller in main that wants the values back.
 *
 * `read_group_result` carries each group to the main window as it is read; this
 * is the same list, whole.
 *
 * A busy client or empty configuration prevents a read. A change to the
 * unit or groups supersedes it. A connection loss returns not_connected
 * even after some groups reached the window. Only a stopped internal poll
 * can return a shortened list.
 */
export type ReadOutcome =
  | { read: false; reason: 'busy' | 'not_connected' | 'superseded' | 'no_groups' }
  | { read: true; results: ReadGroupResult[] }

/**
 * What a scan answers its caller, beside the events it sends the window.
 *
 * `scanned: false` means no request went out. `stopped` is true when a stop or
 * a disconnect cut the scan short, so a caller can tell a range that was
 * covered from one that was not. The answer of a request that was out at the
 * stop is in neither list, because the window was not shown it either.
 */
export type ScanRegistersOutcome =
  | { scanned: false; reason: 'busy' | 'not_connected' }
  | {
      scanned: true
      stopped: boolean
      stoppedBy?: ScanStop
      /** The rows the scan sent as `register_data`: non-zero words, or set bits. */
      found: RegisterData[]
      /** One message per chunk the device did not answer. */
      errors: string[]
    }

export type ScanUnitIdsOutcome =
  | { scanned: false; reason: 'busy' | 'not_connected' }
  | {
      scanned: true
      stopped: boolean
      stoppedBy?: ScanStop
      /** Every unit id that was asked, answered or not. */
      results: ScanUnitIDResult[]
    }

/**
 * The message of an error `modbus-serial` threw, with exception 11 read the
 * way the spec reads it.
 *
 * The library adds "(retry request again later)" to exception 11. The spec
 * (V1.1b3, section 7) says no response came from the target and the device is
 * usually not present, which is also what ModKit's own server means by it: a
 * unit it does not host. Retrying is the advice for exception 6, where the
 * library's text stays. Filed as yaacov/node-modbus-serial#631.
 */
const errorText = (error: unknown): string =>
  ((error as Error).message ?? '').replace(
    'Gateway target device failed to respond (retry request again later)',
    'Gateway target device failed to respond (device is usually not present on the network)'
  )

/**
 * The exception code the device answered, where it answered with one.
 *
 * modbus-serial hangs `modbusCode` on the error it builds from an exception
 * frame, and nothing else it throws carries one: a timeout is a
 * TransactionTimedOutError, a closed port is a PortNotOpenError. Gateway exceptions identify a path failure
 * without establishing whether the target replied.
 */
const exceptionCodeOf = (error: unknown): number | undefined => {
  const code = (error as { modbusCode?: unknown })?.modbusCode
  return typeof code === 'number' ? code : undefined
}

const isModbusException = (error: unknown): boolean => exceptionCodeOf(error) !== undefined

/** modbus-serial names its timeout error and does not export the class. */
const isTimeout = (error: unknown): boolean =>
  (error as Error | undefined)?.name === 'TransactionTimedOutError'

/** The port went away with the request out, so the device said nothing about it. */
class ConnectionLostError extends Error {
  constructor() {
    super('The connection closed before the device answered')
  }
}

/**
 * The `removeAllListeners` under a `ModbusRTU`.
 *
 * `index.js` has the class extend `EventEmitter`, and `ModbusRTU.d.ts` declares
 * `on` and nothing else of the emitter, so taking listeners off again needs a
 * type written here. Nothing inside modbus-serial listens on the client object,
 * so what comes off is what this file put on.
 */
interface ModbusRTUEmitter extends ModbusRTU {
  removeAllListeners(): void
}

const ignoreRetiredPortError = (): void => {}

/**
 * ModbusRTU.close removes its error relay synchronously. The old
 * RTUBufferedPort still forwards binding write errors, even after the close
 * callback or a disconnect timeout. Each new connect creates a new port.
 */
function closePort(client: ModbusRTU, protocol: Protocol | undefined, done: () => void): void {
  if (protocol === 'ModbusRtu') {
    const port = (client as ModbusRTU & { _port?: unknown })._port
    if (port instanceof EventEmitter && !port.listeners('error').includes(ignoreRetiredPortError)) {
      port.on('error', ignoreRetiredPortError)
    }
  }
  client.close(done)
}

interface ClientParams {
  appState: AppState
  windows: Windows
}

export class ModbusClient {
  private _client: ModbusRTU
  private _appState: AppState
  private _windows: Windows

  private _clientState: ClientState = { ...defaultClientState }

  private _pollTimeout: NodeJS.Timeout | undefined
  private _pollGeneration = 0
  private _totalScans = 1
  private _scansDone = 1

  private _reconnectTimeout: NodeJS.Timeout | undefined
  private _shouldAutoReconnect = true
  private _reconnectDelay = 3000 // ms
  private _consecutiveReconnects = 0
  private _maxConsecutiveReconnects = 5
  private _reconnectResetTimeout: NodeJS.Timeout | undefined
  private _reconnectWasPolling = false
  private _reconnectResumePollingTimeout: NodeJS.Timeout | undefined

  /** What went out and what came back, read off modbus-serial's own table. */
  private _transactionLog: TransactionLog

  constructor({ appState, windows }: ClientParams) {
    this._client = new ModbusRTU()
    validateResponses(this._client)
    this._appState = appState
    this._windows = windows
    this._transactionLog = new TransactionLog({
      client: (): ModbusRTU => this._client,
      windows
    })

    appState.watchReadGroups((before, after) => {
      this._forgetChangedGroups(before, after)
      this._recheckLine()
    })
    appState.watchAddressee(() => {
      // A status describes the device it was read from.
      this._groupStatuses.clear()
      this._recheckLine()
    })
    this._attachClientHandlers()
  }

  /**
   * Register the handlers that carry connection errors and auto-reconnect.
   *
   * These live on the `ModbusRTU` object rather than on the port, so a client
   * that gets replaced comes back without them. Every site that assigns
   * `this._client` calls this.
   */
  /** The recent transactions, oldest first. */
  public transactions = (query?: TransactionQuery): LoggedTransaction[] =>
    this._transactionLog.list(query)

  /** A position in the log, for `transactions({ afterMark })`. */
  public transactionMark = (): number => this._transactionLog.mark()

  private _attachClientHandlers = (): void => {
    this._client
      .on('error', (error) => {
        if (this._portProtocol === 'ModbusRtu') {
          // A binding that fails to close can emit only error. An error on
          // a still-open port is diagnostic, and an old close may already
          // have scheduled recovery or been cancelled by the user.
          if (this._clientState.connectState !== 'connected') return
          if (!this._client.isOpen) this._onConnectionLost()
        } else {
          if (this._activeScan) this._activeScan.stoppedBy ??= 'disconnect'
          this._clientState.connectState = 'disconnected'
          this._dropRequests()
          this._recheckLine()
          this._sendClientState()
        }
        this._emitMessage({
          message: errorText(error) || 'Connection error',
          variant: 'error',
          error: error
        })
      })
      .on('close', this._onConnectionLost)
  }

  /**
   * The port closed without the app asking: modbus-serial relayed its `close`,
   * or the socket under it closed while the state still read connected.
   */
  private _onConnectionLost = (): void => {
    // A request can observe a closed port before its close event arrives.
    if (this._clientState.connectState === 'connecting') return
    if (this._replaceBeforeOpen && this._clientState.connectState !== 'connected') return
    if (this._portProtocol === 'ModbusRtu') {
      if (this._clientState.connectState !== 'connected') return
      this._replaceBeforeOpen = true
    }
    this._loseConnection('Connection lost')
  }

  private _loseConnection = (reason: string): void => {
    if (this._activeScan) this._activeScan.stoppedBy ??= 'disconnect'
    // If we were connected, go to 'connecting' and try to reconnect
    if (this._shouldAutoReconnect) {
      // Taken before `stopPolling`, which forgets it. A second drop can come
      // before the poll of the first has resumed, and it is owed still.
      const wasPolling = this._reconnectWasPolling || this._clientState.polling
      // The connection this timer vouched for is gone. Left running, it
      // would zero the count in the middle of the burst that follows, and
      // the burst would run past its limit.
      clearTimeout(this._reconnectResetTimeout)
      // A reconnect already armed has been announced.
      const announce = this._reconnectTimeout ? undefined : `${reason}, reconnecting`

      this._clientState.connectState = 'connecting'
      this._dropRequests()
      // Sends the state. A round that came due before the reconnect would
      // find no connection.
      this.stopPolling()
      this._reconnectWasPolling = wasPolling
      this._scheduleReconnect(announce)
    } else {
      // Every close that gets here is one the app did not ask for.
      // modbus-serial takes its close relay off the port inside `close()`,
      // so the close `disconnect` asks for reaches no handler. Measured on
      // 8.0.25 over TCP, over a socat pty and on an Arduino's USB serial
      // port. The other way out of `disconnect` is the timeout, and that
      // one takes the handlers off itself, for the reason written there.
      this._clientState.connectState = 'disconnected'
      this._dropRequests()
      this._sendClientState()
      this._emitMessage({
        message: 'Connection closed unexpectedly',
        variant: 'error',
        error: null
      })
    }
  }

  /**
   * Hear the socket under a port close, where modbus-serial does not relay it.
   *
   * `tcpport.js` clears its open flag on the socket's `error` and relays
   * `close` only while that flag is set, so a connection the device resets
   * closes in silence and the state reads connected over a port that is shut.
   * `telnetport.js` relays every `close`, and so does `tcpport.js` after a FIN.
   * The relay runs first, because the port listens on the socket before this
   * does, and it moves the state off connected, which is what tells this
   * listener the close was heard. A close the app asked for finds the state on
   * disconnecting, and `disconnect` takes the listener off, so a socket that
   * closes after it, whenever that is, is heard by no connection.
   */
  private _hearSocketClose = (): void => {
    const socket = socketOf(this._client)
    const heard = (): void => {
      if (this._clientState.connectState !== 'connected') return
      this._onConnectionLost()
    }
    socket?.once('close', heard)
    this._stopHearingSocket = (): void => {
      socket?.off('close', heard)
    }
  }

  /** Takes the listener `_hearSocketClose` put on the current connection's socket off it. */
  private _stopHearingSocket = (): void => {}

  /**
   * Let go of a client whose port did not close, and put a new one in its place,
   * so the next connect opens a port of its own rather than finding this one
   * open.
   *
   * What `destroy` leaves behind decides what this has to do itself. It
   * destroys a socket, and returns a serial port untouched: `RTUBufferedPort`
   * declares no `destroy`, so `ModbusRTU.destroy` takes the branch that only
   * calls back, keeping the port open and its close relay on it. Taking the
   * listeners off is what stops that port speaking to the client that replaces
   * it, which it would do as a connection lost on a connection that is fine.
   * Without a prior close, destroy also leaves the error relay on a serial
   * port. After close, closePort handles errors on the port itself.
   */
  private _replaceClient = (): void => {
    const abandoned = this._client as ModbusRTUEmitter
    abandoned.removeAllListeners()
    abandoned.on('error', () => {})
    abandoned.destroy(() => {})
    this._client = new ModbusRTU()
    validateResponses(this._client)
    this._attachClientHandlers()
  }

  // Events
  /**
   * Every client event goes to the main window, the only window that draws the
   * client view.
   *
   * Both windows load the same renderer, so the split out server window holds
   * `client.zustand` too, frozen at what it loaded, and persist writes the
   * whole partialized state on every `setState`. One write there put a read
   * length of 10 over the 7 the main window had just stored, and the next
   * launch read 10.
   */
  private _emitMessage = (message: BackendMessage): void => {
    this._windows.send('backend_message', message, 'main')
  }
  private _sendClientState = (): void => {
    this._windows.send('client_state', this._clientState, 'main')
  }
  private _sendScanStart = (scan: ScanStart): void => {
    this._windows.send('scan_started', scan, 'main')
  }
  private _sendData = (data: RegisterData[]): void => {
    this._windows.send('register_data', data, 'main')
  }
  private _sendUnitIdResult = (result: ScanUnitIDResult): void => {
    this._windows.send('scan_unit_id_result', result, 'main')
  }
  private _sendHealth = (): void => {
    this._windows.send('connection_health', this.health, 'main')
  }

  /**
   * Counts one step of a scan, and says how far it has got at most every
   * 100 ms, and on the last step.
   *
   * A step is one device request, and a scan can take thousands. Sending each
   * one costs an IPC message and a store write in the renderer, and the bar
   * cannot show a step of a thousandth anyway. Nothing here waits, so a scan
   * runs as fast as the device answers.
   */
  private _scanProgressSentAt = 0
  private _countScanStep = (): void => {
    this._scansDone++
    const now = Date.now()
    const last = this._scansDone >= this._totalScans
    if (!last && now - this._scanProgressSentAt < 100) return
    this._scanProgressSentAt = now
    const progress = round((this._scansDone / this._totalScans) * 100, 2)
    this._windows.send('scan_progress', progress, 'main')
  }

  //
  //
  // Utils
  private _setConnected = (): void => {
    this._clientState.connectState = 'connected'
    this._sendClientState()
  }
  private _setDisconnected = (): void => {
    this._clientState.connectState = 'disconnected'
    // Nothing connects again by itself from here.
    clearTimeout(this._reconnectTimeout)
    this._reconnectTimeout = undefined
    this._dropRequests()
    // A scan is a read loop like polling is, so it ends here too. The loops
    // break on the connect state as well, so what these two add is the flag
    // reaching the dialogs in the `client_state` reporting the disconnect
    // rather than at the end of the read in flight. They go before
    // `stopPolling`, which sends one.
    this.stopScanningUnitIds()
    this.stopScanningRegisters()
    this.stopPolling()
    this._sendClientState()
  }

  /** A serial binding can release its fd before asyncClose settles. TCP
   * clears its open flag on error, before the socket's close callback.
   * Whoever notices first owns recovery, including a check between requests.
   */
  private _connectionReady = (): boolean => {
    if (this._clientState.connectState !== 'connected') return false
    if (this._client.isOpen) return true
    if (socketOf(this._client)) {
      this._stopHearingSocket()
      this._replaceBeforeOpen = true
    }
    this._onConnectionLost()
    return false
  }

  /**
   * `quiet` is for a caller with nobody to answer: a poll, whose connection has
   * already said that it went, and a scan that was stopped while it waited.
   */
  private _requireConnected = (verb: string, quiet = false): boolean => {
    if (this._connectionReady()) return true
    if (!quiet) {
      this._emitMessage({
        message: `Cannot ${verb}, not connected`,
        variant: 'warning',
        error: null
      })
    }
    return false
  }

  /**
   * Whether `verb` may go ahead, saying who has the client when it may not.
   *
   * The three loops asked nobody and claimed the client by setting their own
   * flag, so a poll started during a write put a second request on the wire
   * under it. On RTU both file under transaction key 1, where the write's
   * `TransactionLog.log` deletes the entry the read is waiting on and that read
   * times out. A control being greyed is not this guard: both windows load the
   * same renderer and every channel reaches here, so the refusal is main's.
   */
  private _requireClient = (verb: string, exceptPolling = false): boolean => {
    const owner = clientOwner(this._clientState, { exceptPolling })
    if (!owner) return true

    this._emitMessage({
      message: `Cannot ${verb} during ${owner}`,
      variant: 'warning',
      error: null
    })
    return false
  }

  //
  //
  // Connection health
  private _lastResponseAt: number | undefined

  get health(): ConnectionHealth {
    return {
      lastResponseAt: this._lastResponseAt,
      reconnectAttempt: this._consecutiveReconnects
    }
  }

  private _setLastResponseAt = (at: number | undefined): void => {
    if (at === this._lastResponseAt) return
    this._lastResponseAt = at
    this._sendHealth()
  }

  private _setConsecutiveReconnects = (attempts: number): void => {
    if (attempts === this._consecutiveReconnects) return
    this._consecutiveReconnects = attempts
    this._sendHealth()
  }

  //
  //
  // The wire
  /** Rejects each request that is out. `_dropRequests` is the one caller. */
  private _requestsOut = new Set<(error: Error) => void>()

  /**
   * A request, noted as a response once the device answers it, an exception
   * included. Every other end leaves the line waiting for the answer.
   */
  private _answered = <T>(request: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const line = this._line
      const tcp = this._tcpTransactions
      if (line !== undefined) this._answerDueUntil.set(line, performance.now() + 2 * this._timeout)
      const noteAnswer = (): void => {
        if (line !== undefined) this._answerDueUntil.delete(line)
        this._setLastResponseAt(Date.now())
      }
      this._requestsOut.add(reject)
      request.then(
        (answer) => {
          if (!this._requestsOut.delete(reject)) return
          noteAnswer()
          resolve(answer)
        },
        (error) => {
          if (!this._requestsOut.delete(reject)) return
          if (isModbusException(error)) noteAnswer()
          else tcp?.retire()
          reject(error)
        }
      )
    })

  /**
   * End every request that is out on a port that is gone.
   *
   * modbus-serial would end it with its timeout, seconds later and as if the
   * device had stayed silent. After a `destroy` it never ends at all, because
   * that clears the timers, and whoever waits for the wire would wait forever.
   */
  private _dropRequests = (): void => {
    for (const reject of this._requestsOut) reject(new ConnectionLostError())
    this._requestsOut.clear()
  }

  private _wireHeld = false
  private _wireQueue: Array<() => void> = []

  /**
   * Run `task` once whoever holds the wire is done with it, in the order asked.
   *
   * A write may arrive during a poll, and two requests out at once collide on a
   * serial port, where both file under transaction key 1. A round holds the wire
   * for one group at a time, so a write goes out between two groups, and the
   * write holds it through its read back. A scan holds it for one request at a
   * time, because a stop gives the client up with the last one still out. Free,
   * the wire is taken without waiting.
   */
  private _holdingTheWire = async <T>(task: () => Promise<T>): Promise<T> => {
    if (this._wireHeld) await new Promise<void>((resolve) => this._wireQueue.push(resolve))
    this._wireHeld = true
    try {
      return await task()
    } finally {
      // Handed over still held, so nobody who asks now gets in between.
      const next = this._wireQueue.shift()
      if (next) next()
      else this._wireHeld = false
    }
  }

  /**
   * The line the connection carries RTU frames on: the serial path, or the host
   * and port of RTU over TCP. Undefined over Modbus TCP, where a frame has a
   * transaction id that names its request.
   */
  private _line: string | undefined

  /** The timeout of the request that is out, or of the last one that was. */
  private _timeout = 0

  /**
   * Until when the answer to the last request on a line may still arrive, as
   * `performance.now()` counts. A request that was answered leaves no entry.
   *
   * By line and not by connection, because closing the port does not take back
   * what the device was asked.
   */
  private _answerDueUntil = new Map<string, number>()

  /** Has the request that waits for the line ask again. There is one, because it holds the wire. */
  private _recheckLine: () => void = () => {}

  /**
   * Send a request to `unitId` with `ask` once the line is ready for it, or
   * answer undefined where `isOver` says that it need not go out any more. The
   * caller holds the wire.
   *
   * The rule on RTU framing: while the answer to any request this client put on
   * the line may still arrive, no other request goes out on that line, and what
   * is received is given to nobody. An answer may arrive until its request was
   * answered, or until twice the timeout after the request went out. The second
   * half of that is the drain.
   *
   * It holds for every unit, because an RTU frame does not name its request and
   * modbus-serial looks for one at every byte it received. A value inside a late
   * frame can look like the start of an answer from the unit asked next. And it
   * holds after every end but an answer: a timeout, a checksum error, a
   * disconnect or a dropped connection leaves the real answer on its way.
   *
   * A request that is not answered costs up to twice the timeout. An answer
   * later than that can still be taken for another one.
   *
   * `isOver` ends the wait and not the drain, so the next request on the line
   * waits for the rest of it, also after a reconnect.
   */
  private _askWhenReady = async <T>(
    { unitId, timeout }: { unitId: number; timeout: number },
    isOver: () => boolean,
    ask: () => Promise<T>
  ): Promise<T | undefined> => {
    while (!isOver()) {
      const left = this._answerDueIn()
      if (left <= 0) break
      await new Promise<void>((resolve) => {
        const drained = setTimeout(resolve, left)
        this._recheckLine = (): void => {
          clearTimeout(drained)
          resolve()
        }
      })
    }
    if (isOver()) return undefined
    if (this._line !== undefined) discardReceived(this._client)
    if (this._tcpTransactions && !this._tcpTransactions.prepare(this._client)) {
      // Detach both close paths before destroying the socket. The caller
      // must see the loss now, and the later close must not charge a retry.
      this._stopHearingSocket()
      this._replaceClient()
      this._loseConnection('TCP transaction IDs exhausted')
      return undefined
    }
    this._timeout = timeout
    this._client.setID(unitId)
    this._client.setTimeout(timeout)
    return ask()
  }

  /** How long an answer may still arrive on the line, in ms. Zero or less where none may. */
  private _answerDueIn = (): number => {
    const until = this._line === undefined ? undefined : this._answerDueUntil.get(this._line)
    return until === undefined ? 0 : until - performance.now()
  }

  //
  //
  // Connect
  // --- Auto-reconnect logic ---
  private _reconnectTriggered = false

  /**
   * Arm the next attempt of a burst and say `announce` with its number, or give
   * up where the burst has made every attempt it has.
   *
   * The count is of attempts armed, and the limit is read before counting, so
   * every number the window is shown is an open that goes out, the last one
   * included.
   */
  private _scheduleReconnect = (announce: string | undefined): void => {
    if (this._consecutiveReconnects >= this._maxConsecutiveReconnects) {
      this._shouldAutoReconnect = false
      this._emitMessage({
        message: 'Too many consecutive reconnect attempts, giving up',
        variant: 'error',
        error: null
      })
      this._reconnectTriggered = false
      this._setConsecutiveReconnects(0)
      this._setDisconnected()
      return
    }

    this._setConsecutiveReconnects(this._consecutiveReconnects + 1)
    if (announce !== undefined) {
      this._emitMessage({
        message: `${announce} (${this._consecutiveReconnects}/${this._maxConsecutiveReconnects})...`,
        variant: 'warning',
        error: null
      })
    }
    if (this._reconnectTimeout) clearTimeout(this._reconnectTimeout)
    this._reconnectTimeout = setTimeout(() => {
      this._reconnectTriggered = true
      this.connect()
    }, this._reconnectDelay)
  }

  /**
   * Which connect the port that opens belongs to.
   *
   * `connect` awaits an open, and `disconnect` runs while it waits: the button
   * is a Cancel for as long as the state is 'connecting'. Without this the
   * cancelled connect resumes and writes 'connected' over the disconnect, on a
   * port the user asked the app to let go of.
   */
  private _connectGeneration = 0

  /**
   * Whether an open is on its way back.
   *
   * One `ModbusRTU` holds one port at a time, and `connect` assigns a new one
   * into that slot on every attempt. A second attempt starting while the first
   * is still opening would put its port where the first one is about to close,
   * so the cancelled attempt would take the live connection down with it. The
   * cancel itself is what opens that window: it ends on 'disconnected', which
   * is a Connect button, while the port it cancelled is still opening.
   */
  private _connectInFlight = false

  /**
   * The socket open in flight, which `disconnect` can end, or `undefined`.
   *
   * `TcpPort.destroy` and `TelnetPort.destroy` assign the `undefined` that
   * `ModbusRTU.destroy` passes them over the callback the open waits on, so
   * that open never settles. The window runs the commands main sends it one at
   * a time, and a `client_connect` waits on `connect`, so a connect left
   * waiting holds every command after it. `abandon` ends that wait.
   *
   * `settled` settles once that connect has run its `finally`. A cancelled
   * connect resumes after `disconnect` has returned, and whatever it clears or
   * closes then belongs to the slot, not to it, so `disconnect` waits for it
   * before it lets the window press Connect again.
   *
   * The attempt sets this rather than the protocol field, which can change
   * while a cancelled open is still on its way. A serial open sets none: it
   * still settles, and the refusal holds until that port is let go.
   */
  private _socketOpen: { abandon: () => void; settled: Promise<void> } | undefined

  private _tcpTransactions?: TcpTransactions

  /** The protocol of the port in `_client`, which the protocol field need not be. */
  private _portProtocol: Protocol | undefined

  // Preserve the old transaction table until interrupted requests log their
  // results. Before opening again, isolate all relays from the lost port.
  private _replaceBeforeOpen = false

  /**
   * Why the last connect did not connect, as the message it sent the window.
   *
   * Cleared when a connect starts. The window hears the reason as a
   * `backend_message`; this is the same text for a caller in main, which is the
   * MCP `client_connect` tool. A cancel sends the window nothing, and leaves
   * 'The connect was cancelled' here.
   */
  private _lastConnectError: string | undefined

  get lastConnectError(): string | undefined {
    return this._lastConnectError
  }

  // --- Override connect/disconnect to manage auto-reconnect ---
  public connect = async (): Promise<void> => {
    if (this._connectInFlight) {
      this._lastConnectError = 'Still finishing the connect you cancelled'
      this._emitMessage({ message: this._lastConnectError, variant: 'warning', error: null })
      return
    }
    this._lastConnectError = undefined
    const generation = ++this._connectGeneration
    this._shouldAutoReconnect = true
    if (!this._reconnectTriggered) this._setConsecutiveReconnects(0)
    if (this._reconnectTimeout) clearTimeout(this._reconnectTimeout)
    this._reconnectTimeout = undefined
    this._clientState.connectState = 'connecting'
    this._sendClientState()

    const { protocol, tcp, rtu, unitId } = this._appState.connectionConfig
    const { host, options: tcpOptions } = tcp
    const { com, options: rtuOptions } = rtu

    if (this._client.isOpen) {
      this._emitMessage({ message: 'Already connected', variant: 'warning', error: null })
      this._setConnected()
      this._reconnectTriggered = false
      return
    }

    if (this._replaceBeforeOpen) {
      this._replaceClient()
      this._replaceBeforeOpen = false
    }
    this._client.setTimeout(3000)
    this._client.setID(unitId)

    // Enables storing transaction requests and responses for logging purposes
    this._client['isDebugEnabled'] = true
    this._line = {
      ModbusTcp: undefined,
      ModbusRtuOverTcp: `${host}:${tcpOptions.port}`,
      ModbusRtu: com
    }[protocol]

    this._connectInFlight = true
    this._portProtocol = protocol
    let settle = (): void => {}
    const settled = new Promise<void>((resolve) => {
      settle = resolve
    })
    let abandon = (): void => {}
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve
    })
    if (protocol !== 'ModbusRtu') this._socketOpen = { abandon, settled }
    try {
      if (protocol === 'ModbusTcp') {
        // A copy, because `connectTCP` writes the client's own timeout into the
        // options object it is handed.
        await Promise.race([this._client.connectTCP(host, { ...tcpOptions }), abandoned])
      } else if (protocol === 'ModbusRtuOverTcp') {
        // Encapsulated RTU: a full RTU frame (with CRC) sent raw over a TCP
        // socket, for serial-to-Ethernet gateways in transparent mode.
        // connectTelnet writes the RTU frame unchanged; connectTcpRTUBuffered
        // would instead rewrap it as MBAP (i.e. plain Modbus TCP), which is
        // not RTU over TCP.
        await Promise.race([this._client.connectTelnet(host, { port: tcpOptions.port }), abandoned])
      } else {
        await this._client.connectRTUBuffered(com, {
          baudRate: Number(rtuOptions.baudRate),
          dataBits: rtuOptions.dataBits,
          stopBits: rtuOptions.stopBits,
          parity: rtuOptions.parity
        })
      }

      if (generation !== this._connectGeneration) {
        // A disconnect ran while this one was opening. `close` is what takes
        // modbus-serial's relay off the port, so the port that just opened
        // goes quiet as well as shut. Awaited, because the next connect opens
        // the same path and a serial port that is still closing refuses it:
        // `_connectInFlight` is cleared in the `finally` below, so what this
        // waits for is what that flag promises. A socket the disconnect
        // destroyed is not open, and its `close` would never call back.
        if (this._client.isOpen) {
          await new Promise<void>((resolve) => {
            const giveUp = setTimeout(resolve, 5000)
            closePort(this._client, protocol, () => {
              clearTimeout(giveUp)
              resolve()
            })
          })
        }
        this._lastConnectError = 'The connect was cancelled'
        this._reconnectTriggered = false
        return
      }

      this._tcpTransactions =
        protocol === 'ModbusTcp' && socketOf(this._client) ? new TcpTransactions() : undefined

      if (this._reconnectTriggered) {
        this._emitMessage({
          message: `Reconnected over ${PROTOCOL_LABELS[protocol]}`,
          variant: 'success',
          error: null
        })
        // A manual read can outlast the grace period. Keep one cancellable
        // timer until the client is free or polling has already started.
        const resume = (): void => {
          if (!this._reconnectWasPolling) return
          if (!this._clientState.polling && clientOwner(this._clientState)) {
            this._reconnectResumePollingTimeout = setTimeout(resume, 100)
            return
          }
          // This timer may be the first observer of another closed port.
          // Let recovery inherit the pending poll before consuming it.
          if (!this._connectionReady()) return
          this._reconnectWasPolling = false
          this.startPolling()
        }
        clearTimeout(this._reconnectResumePollingTimeout)
        this._reconnectResumePollingTimeout = setTimeout(resume, 1000)
      } else {
        this._emitMessage({
          message: `Connected over ${PROTOCOL_LABELS[protocol]}`,
          variant: 'success',
          error: null
        })
      }

      if (this._reconnectResetTimeout) clearTimeout(this._reconnectResetTimeout)
      this._reconnectResetTimeout = setTimeout(() => this._setConsecutiveReconnects(0), 10000)
      // Silence is measured from the last answer on this connection.
      this._setLastResponseAt(undefined)
      this._hearSocketClose()
      this._setConnected()
    } catch (error) {
      if (generation !== this._connectGeneration) {
        this._lastConnectError = 'The connect was cancelled'
        this._reconnectTriggered = false
        return
      }
      // modbus-serial's connect timeout is the socket's idle timeout, and it
      // rejects the open without ending it. Left alone, the socket connects
      // later and `isOpen` turns true on it, so the next connect, aimed
      // anywhere, answers "Already connected" and writes reach this endpoint.
      // `destroy` ends the socket. `RTUBufferedPort` has no `destroy`, so on a
      // serial port this only calls back.
      this._client.destroy(() => {})
      const port = protocol === 'ModbusRtu' ? com : undefined
      const reason = humanizeSerialError(error as Error, port)
      this._lastConnectError = reason
      // A failed reconnect is one attempt of the burst, not the end of it: a
      // pulled USB cable fails every open until it is plugged back in, and no
      // `close` follows a failed open to schedule the next one.
      this._emitMessage({ message: reason, variant: 'error', error })
      if (this._reconnectTriggered) {
        this._scheduleReconnect('Reconnecting')
        return
      }
      this._setDisconnected()
    } finally {
      this._connectInFlight = false
      this._socketOpen = undefined
      settle()
    }

    this._reconnectTriggered = false
  }

  //
  //
  // Disconnect
  private _disconnectTimeout: NodeJS.Timeout | undefined
  public disconnect = async (): Promise<void> => {
    this._shouldAutoReconnect = false
    this._connectGeneration++
    this._stopHearingSocket()
    // A failed reconnect returns with this still set. Left set after a cancel
    // between two attempts, the next connect the user presses would retry as
    // a reconnect.
    this._reconnectTriggered = false
    this._setConsecutiveReconnects(0)
    if (this._reconnectResetTimeout) clearTimeout(this._reconnectResetTimeout)
    if (this._reconnectTimeout) clearTimeout(this._reconnectTimeout)

    const wasConnected = this._clientState.connectState === 'connected'
    const wasConnecting = this._clientState.connectState === 'connecting'

    if (this._activeScan) this._activeScan.stoppedBy ??= 'disconnect'
    this._clientState.connectState = 'disconnecting'
    this._sendClientState()
    if (!this._client.isOpen) {
      // The binding released its fd but the stream may still relay close.
      // A manual disconnect can be the first observer of that loss.
      if (wasConnected && this._portProtocol === 'ModbusRtu') this._replaceBeforeOpen = true
      if (!wasConnecting) {
        this._emitMessage({ message: 'Already disconnected', variant: 'warning', error: null })
      }
      this._client.destroy(() => {})
      // Its `finally` releases the refusal in `connect`.
      const socketOpen = this._socketOpen
      if (socketOpen) {
        socketOpen.abandon()
        await socketOpen.settled
      }
      this._setDisconnected()
      return
    }

    try {
      const closing = this._client
      await new Promise<void>((resolve) => {
        const dropPort = (): void => {
          this._replaceClient()
          const message =
            this._portProtocol === 'ModbusRtu'
              ? 'Disconnect timeout, the port may stay open until ModKit closes'
              : 'Disconnect timeout, the connection was dropped'
          this._emitMessage({ message, variant: 'warning', error: null })
          resolve()
        }
        this._disconnectTimeout = setTimeout(dropPort, 5000)

        closePort(closing, this._portProtocol, () => {
          // A port a timeout already dropped, calling back late.
          if (this._client !== closing) return
          clearTimeout(this._disconnectTimeout)
          // modbus-serial's socket timeout calls back with an error and leaves
          // the socket open, when the device takes the FIN and sends none.
          if (closing.isOpen) dropPort()
          else resolve()
        })
      })
      this._emitMessage({
        message: 'Disconnected from server',
        variant: 'default',
        error: null
      })
      this._setDisconnected()
    } catch (error) {
      this._emitMessage({ message: errorText(error), variant: 'error', error: error })

      // The promise above takes `resolve` alone, so nothing rejects it and this
      // runs only if `ModbusRTU.close` throws where it stands. That leaves a
      // client whose close never started, which is a disconnect whatever the
      // port went on to do: the state it would otherwise keep is `connected`,
      // over a client nothing here can close.
      this._setDisconnected()
    }
  }

  //
  //
  // Read groups
  private _groupStatuses = new Map<string, ReadGroupStatus>()

  /** How each group's last read went, by group id. A group not read yet has none. */
  get groupStatuses(): Record<string, ReadGroupStatus> {
    return Object.fromEntries(this._groupStatuses)
  }

  /** A status is about one request, so a group that asks for another loses it. */
  private _forgetChangedGroups = (before: ReadGroups, after: ReadGroups): void => {
    for (const id of changedReadGroupIds(before, after, ['address', 'length'])) {
      this._groupStatuses.delete(id)
    }
  }

  /** The groups of a round, in the order they go out. */
  private _targets = (groupIds?: readonly string[]): ReadTarget[] =>
    READ_ORDER.flatMap((type) =>
      this._appState.readGroups[type]
        .filter(({ id }) => !groupIds || groupIds.includes(id))
        .map((group) => ({ type, group }))
    )

  private _sayNoGroups = (verb: string): void => {
    this._emitMessage({
      message: `There are no read groups to ${verb}`,
      variant: 'warning',
      error: null
    })
  }

  /**
   * One round over the groups, or over the ones `scope` names.
   *
   * `_clientOwner` is who holds the client, and a read in flight is one of the
   * five: `_readOwningTheClient` puts that state out before the first request
   * and takes it back after the last, and the caller that finds it set is
   * refused the way a caller during a poll is. The loops do not go through here,
   * so a poll blocks a read without a read ever blocking a poll.
   */
  public read = async (
    scope?: { groupIds: readonly string[] },
    onTransaction?: ReadRound['onTransaction']
  ): Promise<ReadOutcome> => {
    if (!this._requireClient('read')) return { read: false, reason: 'busy' }

    return this._readOwningTheClient({ groupIds: scope?.groupIds, onTransaction })
  }

  /**
   * `_read`, with `reading` around it.
   *
   * `read` asks whether it may and this does the owning, because a write reads
   * back what it wrote and that read is the write's rather than a caller's: it
   * passed the question once already, and asking again during its own write
   * would refuse it.
   */
  private _readOwningTheClient = async (round: ReadRound): Promise<ReadOutcome> => {
    this._clientState.reading = true
    this._sendClientState()
    try {
      return await this._read(round)
    } finally {
      this._clientState.reading = false
      this._sendClientState()
    }
  }

  private _read = async ({
    onTransaction,
    groupIds,
    pollGeneration,
    holdsWire = false,
    unitId = this._appState.connectionConfig.unitId
  }: ReadRound): Promise<ReadOutcome> => {
    if (!this._requireConnected('read', this._clientState.polling)) {
      return { read: false, reason: 'not_connected' }
    }

    const targets = this._targets(groupIds)
    if (targets.length === 0) {
      this._sayNoGroups(pollGeneration === undefined ? 'read' : 'poll')
      return { read: false, reason: 'no_groups' }
    }

    // What this read is addressed to, taken before the first request goes out.
    const readGeneration = this._appState.readGeneration
    const isSuperseded = (): boolean => this._appState.readGeneration !== readGeneration
    const isOver = (): boolean =>
      !this._connectionReady() ||
      (pollGeneration !== undefined && pollGeneration !== this._pollGeneration)

    const results: ReadGroupResult[] = []
    for (const target of targets) {
      const ask = (): Promise<ReadGroupResult | undefined> =>
        this._askWhenReady(
          { unitId, timeout: this._appState.registerConfig.timeout },
          // Asked again here, because a write can have held the wire in between.
          () => isOver() || isSuperseded(),
          () => this._readGroup(target, onTransaction)
        )
      const result = await (holdsWire ? ask() : this._holdingTheWire(ask))

      // A reply carries no group and no unit id, so only main knows that this
      // one answers for a configuration that is gone.
      if (isSuperseded()) return { read: false, reason: 'superseded' }
      if (!this._connectionReady()) return { read: false, reason: 'not_connected' }
      if (!result) break
      // The read back of a write to the unit before. The groups show another one now.
      if (unitId !== this._appState.connectionConfig.unitId) continue

      this._groupStatuses.set(result.groupId, result.status)
      this._windows.send('read_group_result', result, 'main')
      results.push(result)
    }
    return { read: true, results }
  }

  /** One group's request, or undefined where the connection went before the answer. */
  private _readGroup = async (
    { type, group }: ReadTarget,
    onTransaction?: ReadRound['onTransaction']
  ): Promise<ReadGroupResult | undefined> => {
    const previous = this._groupStatuses.get(group.id)
    const order = group.byteOrder ? byteOrderFlags(group.byteOrder) : this._appState.registerConfig
    const transactionIdKey = this._transactionLog.nextTransactionIdKey()
    const attemptedAt = Date.now()
    let errorMessage: string | undefined
    try {
      const rows = await this._readers[type](group.address, group.length, order, false)
      const answeredAt = Date.now()
      return {
        groupId: group.id,
        type,
        rows,
        status: {
          outcome: 'ok',
          attemptedAt,
          durationMs: answeredAt - attemptedAt,
          lastSuccessAt: answeredAt,
          consecutiveFailures: 0
        }
      }
    } catch (error) {
      errorMessage = errorText(error)
      if (error instanceof ConnectionLostError) return undefined
      const exceptionCode = exceptionCodeOf(error)
      return {
        groupId: group.id,
        type,
        rows: [],
        status: {
          outcome:
            exceptionCode !== undefined ? 'exception' : isTimeout(error) ? 'timeout' : 'error',
          exceptionCode,
          message: errorMessage,
          attemptedAt,
          durationMs: Date.now() - attemptedAt,
          lastSuccessAt: previous?.lastSuccessAt,
          consecutiveFailures: (previous?.consecutiveFailures ?? 0) + 1
        }
      }
    } finally {
      const logged = this._transactionLog.log(transactionIdKey, errorMessage)
      if (logged) onTransaction?.(logged)
    }
  }

  //
  //
  //
  //
  // Polling
  /**
   * Start a poll chain, unless one is already running.
   *
   * A chain is a read, a wait, and the next read, so a second chain is a second
   * read on one connection. Both callers can arrive while a read is in flight:
   * `start_polling` passes on whatever the renderer sends, and the reconnect
   * resume fires a second after the connect that scheduled it.
   */
  public startPolling = (): void => {
    if (this._clientState.polling) return
    if (!this._requireClient('poll')) return
    if (this._targets().length === 0) {
      this._sayNoGroups('poll')
      return
    }
    // Before the flag, because ending a poll also ends the one a reconnect owes.
    if (!this._requireConnected('poll', true)) return

    this._clientState.polling = true
    this._sendClientState()
    this._poll(++this._pollGeneration)
  }

  /** A stop outlasts a reconnect that would have resumed the poll. */
  public stopPolling = (): void => {
    this._pollStopGeneration++
    this._reconnectWasPolling = false
    clearTimeout(this._reconnectResumePollingTimeout)
    clearTimeout(this._pollTimeout)
    this._pollGeneration++
    this._recheckLine()
    this._clientState.polling = false
    this._sendClientState()
  }

  /**
   * The port, once the poll has let go of it.
   *
   * `stopPolling` ends the chain and returns, and the request the chain has out
   * is still on the wire. A scan that went ahead then would put its own beside
   * it, and on a serial port both file under transaction key 1, where the scan's
   * `TransactionLog.log` deletes the entry that read is waiting on. That is the
   * collision `_requireClient` exists to prevent, reached through the one
   * owner a scan does not refuse.
   *
   * Awaited rather than refused, because stopping a poll to scan is what the
   * Start button has always done.
   */
  private _pollReads = new Set<Promise<ReadOutcome>>()

  /** Every read a poll chain has on the wire, not only the newest chain's. */
  private _pollReadsSettled = async (): Promise<void> => {
    await Promise.allSettled([...this._pollReads])
  }

  /**
   * Concurrent starts share the same stop generation. Starting a running
   * poll is idempotent, but a later stop cancels all starts still waiting.
   */
  private _pollStopGeneration = 0

  /**
   * `stopPolling`, then the poll's last read. A caller that goes on to put its
   * own request on the client waits here, for the reason the scans do.
   */
  public stopPollingAndWait = async (): Promise<void> => {
    this.stopPolling()
    await this._pollReadsSettled()
  }

  /**
   * Start a poll once every read of an earlier poll has answered, unless a
   * stop has asked since. Answers whether it started.
   */
  public startPollingWhenSettled = async (): Promise<boolean> => {
    const generation = this._pollStopGeneration
    await this._pollReadsSettled()
    if (generation !== this._pollStopGeneration) return false
    this.startPolling()
    return this._clientState.polling
  }

  /**
   * Read, then arm the next read, as long as this chain is still the current one.
   *
   * `stopPolling` clears the handle a sleeping chain holds, and a chain that is
   * awaiting a read holds none, because `_pollTimeout` is assigned after the
   * await. It takes the generation instead: the read resolves into a number
   * that is no longer current, and the chain ends there rather than arming a
   * timer nothing can clear.
   */
  private _poll = async (generation: number): Promise<void> => {
    const pollRead = this._read({ pollGeneration: generation })
    this._pollReads.add(pollRead)
    let outcome: ReadOutcome
    try {
      outcome = await pollRead
    } finally {
      this._pollReads.delete(pollRead)
    }
    if (generation !== this._pollGeneration) return
    // The last group went while the poll ran, or the connection did without a
    // reconnect to resume it, and the next round would only find the same.
    if (!outcome.read && (outcome.reason === 'no_groups' || outcome.reason === 'not_connected')) {
      this.stopPolling()
      return
    }
    this._pollTimeout = setTimeout(
      () => this._poll(generation),
      this._appState.registerConfig.pollRate
    )
  }

  //
  //
  // Reading
  /**
   * The read each register type asks for, and the rows behind its reply.
   *
   * `_readGroup` and `_scanRegister` take the rows. The unit id scan takes the
   * same four functions and reads only whether the call threw. Each entry reaches
   * `this._client` when it runs rather than closing over it, because a
   * disconnect that times out replaces the client.
   *
   * modbus-serial answers a bit read with eight booleans per byte, so a read of
   * three comes back as eight and the row count has to come from the request.
   */
  private _readers: Record<RegisterType, ReadRegisters> = {
    coils: async (address, length, _order, isScanned) =>
      convertBitData(
        await this._answered(this._client.readCoils(address, length)),
        address,
        length,
        isScanned
      ),
    discrete_inputs: async (address, length, _order, isScanned) =>
      convertBitData(
        await this._answered(this._client.readDiscreteInputs(address, length)),
        address,
        length,
        isScanned
      ),
    input_registers: async (address, length, order, isScanned) =>
      convertRegisterData(
        await this._answered(this._client.readInputRegisters(address, length)),
        address,
        order,
        isScanned
      ),
    holding_registers: async (address, length, order, isScanned) =>
      convertRegisterData(
        await this._answered(this._client.readHoldingRegisters(address, length)),
        address,
        order,
        isScanned
      )
  }

  //
  //
  //
  //
  // Write
  public write = (parameters: WriteParameters): Promise<WriteOutcome> => {
    const { address, single } = parameters
    if (parameters.type === 'coils') {
      const { type, value } = parameters
      return this._writeOwningTheClient(
        { type, address, length: single ? 1 : value.length },
        (unitId) => this._writeCoil(unitId, address, value, single)
      )
    }
    const { type, value, dataType, byteOrder } = parameters
    const order = byteOrder ? byteOrderFlags(byteOrder) : this._appState.registerConfig
    return this._writeOwningTheClient(
      { type, address, length: registerWidth(dataType) },
      (unitId) => this._writeRegister(unitId, address, value, dataType, single, order)
    )
  }

  /**
   * `write` for a caller in main, with the words encoded by the caller, and
   * what happened answered.
   *
   * The MCP tool `client_write` encodes in the byte order it is asked for,
   * which need not be the client's, so it hands over words rather than a value
   * and a data type. Everything after the encoding is `write`'s: the guards,
   * the timeout, the transaction log and the read back.
   */
  public writeRaw = (
    request: RawWriteRequest,
    onFailure?: (transactions: LoggedTransaction[]) => void
  ): Promise<WriteOutcome> => {
    const { type, address, single } = request
    const length = request.type === 'coils' ? request.values.length : request.words.length
    return this._writeOwningTheClient(
      { type, address, length },
      (unitId) =>
        request.type === 'coils'
          ? this._writeCoil(unitId, address, request.values, single)
          : this._writeWords(unitId, address, request.words, single),
      onFailure
    )
  }

  /**
   * A write, and the read back of the groups it reached.
   *
   * During a poll it waits for the request on the wire and goes out before the
   * next group. A scan, a read and another write refuse it.
   *
   * The unit id is taken here, before the wait, because it is the one the user
   * confirmed. The timeout is taken once the write holds the wire: it says how
   * long to wait for an answer, and nothing about what is written or where.
   */
  private _writeOwningTheClient = async (
    written: WrittenRange,
    send: (unitId: number) => Promise<WriteAttempt>,
    onFailure?: (transactions: LoggedTransaction[]) => void
  ): Promise<WriteOutcome> => {
    // `writeFC5`, `writeFC6`, `writeFC15` and `writeFC16` answer a closed port
    // with a `PortNotOpenError` before they file a transaction, so a write down
    // a closed port has nothing of its own to log.
    if (!this._requireConnected('write')) return { written: false, reason: 'not_connected' }

    if (!this._requireClient('write', true)) return { written: false, reason: 'busy' }

    const { unitId } = this._appState.connectionConfig
    this._clientState.writing = true
    this._sendClientState()
    try {
      return await this._holdingTheWire(async () => {
        // A poll may finish while this write waits. Both boundaries must
        // sit inside the wire lock, including the write's own readback.
        const afterMark = this.transactionMark()
        const outcome = await this._writeAndReadBack(unitId, written, send)
        if (outcome.written && outcome.error !== undefined) {
          onFailure?.(this.transactions({ afterMark, failedOnly: true }))
        }
        return outcome
      })
    } finally {
      this._clientState.writing = false
      this._sendClientState()
    }
  }

  private _writeAndReadBack = async (
    unitId: number,
    written: WrittenRange,
    send: (unitId: number) => Promise<WriteAttempt>
  ): Promise<WriteOutcome> => {
    const attempt = await this._askWhenReady(
      { unitId, timeout: this._appState.registerConfig.timeout },
      // Asked again, because the connection can go while the write waits.
      () => !this._connectionReady(),
      () => send(unitId)
    )
    if (!attempt) {
      this._requireConnected('write')
      return { written: false, reason: 'not_connected' }
    }

    // A refused write has nothing to log and nothing to read back: every
    // `sent: false` emitted its own warning and put no request on the wire,
    // so the device holds what it held.
    if (!attempt.sent) return { written: false, reason: 'refused' }
    this._transactionLog.log(attempt.transactionIdKey, attempt.errorMessage)

    const answered: WriteOutcome =
      attempt.errorMessage === undefined
        ? { written: true }
        : {
            written: true,
            error: attempt.errorMessage,
            ...(attempt.exceptionCode !== undefined && { exceptionCode: attempt.exceptionCode })
          }
    // The write lost the connection, so there is nothing to read back from.
    if (this._clientState.connectState !== 'connected') return answered

    const groupIds = this._appState.readGroups[written.type]
      .filter(
        ({ address, length }) =>
          address < written.address + written.length && written.address < address + length
      )
      .map(({ id }) => id)
    if (groupIds.length > 0) await this._readOwningTheClient({ groupIds, holdsWire: true, unitId })

    return answered
  }

  /**
   * A `writeFCx` as a promise.
   *
   * `ModbusRTU.d.ts` gives FC5, FC6, FC15 and FC16 one signature apart from the
   * value: unit id, data address, the value, and a `NodeStyleCallback`. One
   * conversion rather than one per code, where the four copies differ in the
   * method name, the type argument and the value they pass. The caller hands
   * over a call with the callback still open, so `this._client` stays bound and
   * the method and its arguments stay where the reader is.
   */
  private _awaitWrite = <R>(write: (next: NodeStyleCallback<R>) => void): Promise<R> =>
    this._answered(
      new Promise<R>((resolve, reject) =>
        write((error, data) => {
          if (error) {
            reject(error)
            return
          }
          resolve(data)
        })
      )
    )

  private _writeCoil = async (
    unitId: number,
    address: number,
    value: boolean[],
    single: boolean
  ): Promise<WriteAttempt> => {
    // The schema accepts an empty list, and neither function code can carry
    // one. FC5 writes the first coil, which would be `undefined` on the wire.
    // FC15 writes `array.length` into the frame as the quantity of coils, so
    // an empty list asks a device to write none.
    const [first] = value
    if (first === undefined) {
      this._emitMessage({
        message: 'No coil value to write',
        variant: 'warning',
        error: undefined
      })
      return { sent: false }
    }

    const transactionIdKey = this._transactionLog.nextTransactionIdKey()

    try {
      if (single) {
        await this._awaitWrite<WriteCoilResult>((next) =>
          this._client.writeFC5(unitId, address, first, next)
        )
        return { sent: true, transactionIdKey, errorMessage: undefined }
      }
      // Write multiple coils
      await this._awaitWrite<WriteMultipleResult>((next) =>
        this._client.writeFC15(unitId, address, value, next)
      )
    } catch (error) {
      this._emitMessage({ message: errorText(error), variant: 'error', error })
      return {
        sent: true,
        transactionIdKey,
        errorMessage: errorText(error),
        exceptionCode: exceptionCodeOf(error)
      }
    }

    return { sent: true, transactionIdKey, errorMessage: undefined }
  }

  private _writeRegister = async (
    unitId: number,
    address: number,
    value: number,
    dataType: BaseDataType,
    single: boolean,
    order: ByteOrderFlags
  ): Promise<WriteAttempt> => {
    if (single && !['int16', 'uint16'].includes(dataType)) {
      this._emitMessage({
        message: 'Single register only supported for 16 bit values',
        variant: 'warning',
        error: undefined
      })
      return { sent: false }
    }

    // The dialog offers UTF-8 in the same list as the numbers, and a string is
    // written from its characters rather than from the value field. Asking
    // `createRegisters` for one wrote a single register of zero over it.
    if (dataType === 'utf8' || dataType === 'none') {
      this._emitMessage({
        message: `ModKit cannot write a value as ${dataType === 'utf8' ? 'UTF-8' : 'NONE'}`,
        variant: 'warning',
        error: undefined
      })
      return { sent: false }
    }

    return this._writeWords(unitId, address, createRegisters(dataType, value, order), single)
  }

  private _writeWords = async (
    unitId: number,
    address: number,
    registers: number[],
    single: boolean
  ): Promise<WriteAttempt> => {
    // FC6 carries one word and FC16 at least one, so an empty list, or more
    // than one word for FC6, has no request to go out as.
    const [first] = registers
    if (first === undefined || (single && registers.length > 1)) {
      this._emitMessage({
        message: single ? 'A single register write carries one word' : 'No register value to write',
        variant: 'warning',
        error: undefined
      })
      return { sent: false }
    }

    const transactionIdKey = this._transactionLog.nextTransactionIdKey()

    try {
      if (single) {
        // Write single register
        await this._awaitWrite<WriteRegisterResult>((next) =>
          this._client.writeFC6(unitId, address, first, next)
        )
        return { sent: true, transactionIdKey, errorMessage: undefined }
      }
      // Write multiple registers
      await this._awaitWrite<WriteMultipleResult>((next) =>
        this._client.writeFC16(unitId, address, registers, next)
      )
    } catch (error) {
      this._emitMessage({ message: errorText(error), variant: 'error', error: error })
      return {
        sent: true,
        transactionIdKey,
        errorMessage: errorText(error),
        exceptionCode: exceptionCodeOf(error)
      }
    }
    return { sent: true, transactionIdKey, errorMessage: undefined }
  }

  //
  //
  // Scanning
  //
  // Polling and scanning are two read loops over one port, so starting a scan
  // stops the poll. That is a consequence of scanning rather than something the
  // user asked for, so it is taken here and neither dialog does it.
  /**
   * Which scan is running.
   *
   * A stop gives the client up with the scan's last request still out, so the
   * next scan can set the same flag before the first one hears its answer. The
   * flag says that a scan runs and this says which one. The two kinds share it,
   * because `_requireClient` refuses either while the other runs.
   */
  private _activeScan?: ScanRun

  private _isStopped = (scan: ScanRun): boolean => scan !== this._activeScan

  /** Whether `scan` may send another request. */
  private _mayScan = (scan: ScanRun): boolean => !this._isStopped(scan) && this._connectionReady()

  /** A stop of a kind that is not running leaves the other kind alone. */
  private _stopScan = (flag: ScanFlag, deadlineFor?: ScanRun['params']): void => {
    const scan = this._activeScan
    if (!scan || !this._clientState[flag]) return
    // MCP parses a fresh parameters object per call. A late deadline belongs
    // only to that scan, even if a new scan has taken the same flag.
    if (deadlineFor && deadlineFor !== scan.params) return
    scan.stoppedBy ??= deadlineFor ? 'deadline' : 'user'
    this._clientState[flag] = false
    this._activeScan = undefined
    this._recheckLine()
  }

  /** The end of a scan's loop, which frees the client only where the scan still holds it. */
  private _endScan = (flag: ScanFlag, scan: ScanRun): void => {
    if (!this._isStopped(scan)) {
      this._clientState[flag] = false
      this._activeScan = undefined
    }
    this._sendClientState()
  }

  /**
   * Take the client for a scan once the poll has let go of it, or answer why not.
   *
   * The scan holds the client from before the wait. Set after it, the flag
   * leaves the client without an owner for as long as the poll's last read
   * takes, and a write asked for in that time goes out beside the scan.
   */
  private _claimForScan = async (
    flag: ScanFlag,
    params: ScanRun['params']
  ): Promise<ScanRun | 'busy' | 'not_connected'> => {
    if (!this._requireConnected('scan')) return 'not_connected'
    if (!this._requireClient('scan', true)) return 'busy'
    const scan: ScanRun = { params }
    this._activeScan = scan
    this._clientState[flag] = true
    this.stopPolling()
    await this._pollReadsSettled()
    // Asked again, because the connection can go while the scan waits.
    const connected = this._requireConnected('scan', this._isStopped(scan))
    if (connected && !this._isStopped(scan)) return scan
    this._endScan(flag, scan)
    return connected ? scan : 'not_connected'
  }

  // Scan Unit ID
  public scanUnitIds = async (params: ScanUnitIDParameters): Promise<ScanUnitIdsOutcome> => {
    const scan = await this._claimForScan('scanningUnitIds', params)
    if (typeof scan === 'string') return { scanned: false, reason: scan }
    if (this._isStopped(scan))
      return { scanned: true, stopped: true, stoppedBy: scan.stoppedBy, results: [] }

    const { range } = params

    this._totalScans = (range[1] - range[0] + 1) * params.registerTypes.length
    this._scansDone = 0
    this._scanProgressSentAt = 0

    const results: ScanUnitIDResult[] = []
    let stopped = false
    for (let id = range[0]; id <= range[1]; id++) {
      const result = await this._scanUnitIds({ scan, id, ...params })
      if (!result) {
        stopped = true
        break
      }
      results.push(result)
    }

    this._endScan('scanningUnitIds', scan)
    return { scanned: true, stopped, ...(stopped && { stoppedBy: scan.stoppedBy }), results }
  }

  public stopScanningUnitIds = (deadlineFor?: ScanUnitIDParameters): void =>
    this._stopScan('scanningUnitIds', deadlineFor)

  /** One unit, or undefined where the scan ended before it was done with it. */
  private _scanUnitIds: ScanUnitIdFn = async ({
    scan,
    address,
    id,
    length,
    registerTypes,
    timeout
  }) => {
    const result: ScanUnitIDResult = {
      id,
      registerTypes: [],
      refusedRegisterTypes: [],
      requestedRegisterTypes: registerTypes,
      errorMessage: {
        coils: '',
        discrete_inputs: '',
        input_registers: '',
        holding_registers: ''
      }
    }

    for (const registerType of registerTypes) {
      const ask = async (): Promise<true> => {
        let errorMessage: string | undefined
        const transactionIdKey = this._transactionLog.nextTransactionIdKey()
        try {
          await this._readers[registerType](address, length, this._appState.registerConfig, true)
          result.registerTypes.push(registerType)
        } catch (error) {
          // Keep the original diagnostic, without adding a guess about target presence.
          errorMessage = (error as Error).message ?? ''
          result.errorMessage[registerType] = errorMessage
          const exceptionCode = exceptionCodeOf(error)
          if (exceptionCode === 10 || exceptionCode === 11) {
            result.gatewayErrors ??= []
            result.gatewayErrors.push({ registerType, exceptionCode })
          } else if (exceptionCode !== undefined) {
            result.refusedRegisterTypes.push(registerType)
          }
        }
        this._transactionLog.log(transactionIdKey, errorMessage)
        return true
      }
      const asked = await this._holdingTheWire(() =>
        this._askWhenReady(
          { unitId: id, timeout },
          // Asked with the wire held, because the scan can end while it waits for it.
          () => !this._mayScan(scan),
          ask
        )
      )
      if (!asked || !this._mayScan(scan)) return undefined

      this._countScanStep()
    }

    this._sendUnitIdResult(result)
    return result
  }

  //
  //
  //
  //
  // Scan Registers
  public scanRegisters = async (params: ScanRegistersParameters): Promise<ScanRegistersOutcome> => {
    // Taken before the wait, because this is what the user asked to scan.
    const { unitId } = this._appState.connectionConfig
    const type = params.registerType ?? this._appState.registerConfig.type

    const scan = await this._claimForScan('scanningRegisters', params)
    if (typeof scan === 'string') return { scanned: false, reason: scan }
    if (this._isStopped(scan))
      return { scanned: true, stopped: true, stoppedBy: scan.stoppedBy, found: [], errors: [] }

    // The capped chunk sets the stride and progress divisor. Only the last
    // request can be shorter. `ScanRegistersParametersSchema`
    // takes any positive chunk size, and `ChunkSizeField`'s mask reads the
    // register type selected, so a chunk of 2000 typed under coils reaches this
    // with holding registers selected.
    const { addressRange, timeout } = params
    const length = Math.min(params.length, maxReadQuantity([type]))

    this._totalScans = Math.ceil((addressRange[1] - addressRange[0] + 1) / length)
    this._scansDone = 0
    this._scanProgressSentAt = 0

    this._sendScanStart({ type, range: addressRange })

    const found: RegisterData[] = []
    const errors: string[] = []
    let stopped = false
    for (let address = addressRange[0]; address <= addressRange[1]; address += length) {
      const quantity = Math.min(length, addressRange[1] - address + 1)
      const chunk = await this._holdingTheWire(() =>
        this._askWhenReady(
          { unitId, timeout },
          // Asked with the wire held, because the scan can end while it waits for it.
          () => !this._mayScan(scan),
          () => this._scanRegister(scan, address, quantity, type)
        )
      )
      if (!chunk) {
        stopped = true
        break
      }
      found.push(...chunk.rows)
      if (chunk.error) errors.push(chunk.error)
      this._countScanStep()
    }

    this._endScan('scanningRegisters', scan)
    return { scanned: true, stopped, ...(stopped && { stoppedBy: scan.stoppedBy }), found, errors }
  }

  /** One chunk, or undefined where the scan was stopped before the answer. */
  private _scanRegister = async (
    scan: ScanRun,
    address: number,
    length: number,
    type: RegisterType
  ): Promise<{ rows: RegisterData[]; error?: string } | undefined> => {
    let data: RegisterData[] | undefined
    let errorMessage: string | undefined

    const transactionIdKey = this._transactionLog.nextTransactionIdKey()
    try {
      data = await this._readers[type](address, length, this._appState.registerConfig, true)
    } catch (error) {
      errorMessage = errorText(error)
      if (!this._isStopped(scan)) {
        this._emitMessage({ message: errorMessage, variant: 'error', error })
      }
    }

    this._transactionLog.log(transactionIdKey, errorMessage)

    if (!this._mayScan(scan)) return undefined
    if (!data) return { rows: [], error: errorMessage }
    data = data.filter((row) => (isBooleanRegister(type) ? row.bit : row.hex !== '0000'))
    this._sendData(data)
    return { rows: data }
  }

  public stopScanningRegisters = (deadlineFor?: ScanRegistersParameters): void =>
    this._stopScan('scanningRegisters', deadlineFor)

  /** The serial ports this machine has, for the two RTU COM fields. */
  public listSerialPorts = (): Promise<{ path: string; manufacturer?: string }[]> =>
    serialPorts.listSerialPorts(this._emitMessage)

  /** Whether a path is one of the ports this machine has. */
  public validateSerialPort = (portPath: string): Promise<{ valid: boolean; message: string }> =>
    serialPorts.validateSerialPort(portPath, this._emitMessage)

  get state(): ClientState {
    return this._clientState
  }
}
