/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { create } from 'zustand'
import { mutative } from 'zustand-mutative'
import { persist } from 'zustand/middleware'
import { deepEqual } from 'fast-equals'
import { enqueueSnackbar } from 'notistack'
import { v4 } from 'uuid'
import {
  ClientSet,
  PersistedClientZustand,
  PersistedClientZustandSchema,
  ClientZustand
} from './client.zustand.types'
import {
  byteOrderFlags,
  byteOrderOf,
  changedReadGroupIds,
  defaultConnectionConfig,
  defaultRegisterConfig,
  CURRENT_CLIENT_ZUSTAND_VERSION,
  migrateClientState,
  carryFormerClientState,
  CLIENT_ZUSTAND_STORAGE_KEY,
  dropUnreadableReadGroups,
  emptyReadGroups,
  emptyRegisterMapping,
  groupsFromAddresses,
  groupsFromMapping,
  isConnectionAddressGiven,
  isNumberRegister,
  MAX_READ_GROUPS_PER_TYPE,
  ReadGroup,
  readGroupName,
  ReadGroupsSchema,
  RegisterConfig,
  RegisterMapping,
  RegisterType,
  SerialPortOptions
} from '@shared'
import { useDataZustand } from './data.zustand'
import { loadSerialPorts } from './serialPorts'
import { repairPersistedStore } from './repairPersistedStore'
import { useUndoZustand } from './undo.zustand'
import { clientFieldReaders, clientFieldSteps } from './undo.zustand.helpers'
import { ClientField, ClientFieldValues, ClientRegisterConfigFields } from './undo.zustand.types'

/**
 * The version the blob on disk carried, set by `migrate` and read once below.
 *
 * persist calls `migrate` for any version that is not the current one, the ones
 * above it included, and that call is the only place the number is offered.
 */
let persistedVersion: number | undefined

// Debounced IPC sync — avoids flooding the main process on rapid cell edits
let _ipcTimer: ReturnType<typeof setTimeout> | null = null
function syncRegisterMappingToMain(): void {
  if (_ipcTimer) clearTimeout(_ipcTimer)
  _ipcTimer = setTimeout(() => {
    _ipcTimer = null
    // Nothing waits on a cell edit reaching main, so the answer has nobody to
    // stop. A refusal reports itself as a `backend_message` and costs main the
    // edit, and the next edit sends the whole mapping again.
    void window.api.setRegisterMapping(useClientZustand.getState().registerMapping)
  }, 150)
}

/**
 * Sends `registerMapping` now instead of in 150 ms, and answers whether main
 * took it.
 *
 * It takes the mapping rather than reading the store, because a caller that
 * writes only once main has it has nothing in the store to send yet.
 */
export const flushRegisterMappingToMain = async (
  registerMapping: RegisterMapping
): Promise<boolean> => {
  if (_ipcTimer) clearTimeout(_ipcTimer)
  _ipcTimer = null
  return (await window.api.setRegisterMapping(registerMapping)) ?? false
}

/**
 * Drops what another device answered: every group status, every row and every
 * scan. The unit id, the protocol, the host, the TCP port and the COM port each
 * name the device, and main forgets its statuses on the same five.
 */
const forgetFormerDevice = (): void => {
  const { clearGroupStatuses, clearRegisterData } = useDataZustand.getState()
  clearGroupStatuses()
  clearRegisterData()
}

/**
 * The host and the COM port main holds, kept while the field shows a value it
 * was never sent. The value before a valid one is then not main's, and
 * clearing the host and typing the one there was reaches the same device.
 */
const heldByMain: { host?: string; com?: string } = {}

/**
 * Whether a connection field may change, which is while no connection stands.
 *
 * Five setters ask it: `setSerialOption` for the four serial options, and
 * `setProtocol`, `setPort`, `setHost` and `setCom`. `connectState` lives in
 * `data.zustand` with the rest of what main pushes, so they read it there
 * rather than out of the state they are writing.
 */
const isDisconnected = (): boolean =>
  useDataZustand.getState().clientState.connectState === 'disconnected'

/**
 * Records the value a field had, when a write left the store holding another.
 *
 * Called after the `set`, including where an invalid value is kept and never
 * sent: clearing the host and typing a new one is one run, and the run starts
 * from the host there was before the field was cleared.
 */
const recordField = <Field extends ClientField>(
  field: Field,
  before: ClientFieldValues[Field],
  after: ClientFieldValues[Field]
): void => {
  if (before === after) return
  useUndoZustand.getState().recordClient(clientFieldSteps[field](before))
}

/**
 * One serial option, sent and then written where main took it.
 *
 * `baudRate`, `parity`, `dataBits` and `stopBits` differ in nothing but the
 * key. All four describe the line a connect opens, so all four are refused
 * while one stands. `setCom` is not this shape: it carries a validity flag.
 */
const setSerialOption = async <Key extends keyof SerialPortOptions>(
  set: ClientSet,
  get: () => ClientZustand,
  key: Key,
  value: SerialPortOptions[Key]
): Promise<boolean> => {
  if (!get().ready) return false
  if (!isDisconnected()) return false

  const before = clientFieldReaders[key](get())
  if (!(await window.api.updateConnectionConfig({ rtu: { options: { [key]: value } } })))
    return false

  set((state) => {
    state.connectionConfig.rtu.options[key] = value
  })
  recordField<keyof SerialPortOptions>(key, before, clientFieldReaders[key](get()))
  return true
}

/**
 * One register config field, sent and then written where main took it.
 *
 * `addressBase`, `show64BitValues`, `advancedMode`, `pollRate` and `timeout`
 * differ in nothing but the key. The type draws the grid again and the byte
 * order is two flags, so neither is here.
 */
const setRegisterConfigField = async <Key extends keyof ClientRegisterConfigFields>(
  set: ClientSet,
  get: () => ClientZustand,
  key: Key,
  value: RegisterConfig[Key]
): Promise<boolean> => {
  if (!get().ready) return false
  const before = get().registerConfig[key]
  if (!(await window.api.updateRegisterConfig({ [key]: value }))) return false

  set((state) => {
    state.registerConfig[key] = value
  })
  recordField<keyof ClientRegisterConfigFields>(key, before, value)
  return true
}

/**
 * One edit of the groups of `type`, sent, written and recorded as one step.
 *
 * Every edit goes through here. Main's schema refuses a type over the limit
 * too, and all it can say is that the request was invalid, so the limit is
 * asked first and named. An edit that leaves the groups as they are is not
 * sent, and is no step to undo.
 */
const editReadGroups = async (
  get: () => ClientZustand,
  type: RegisterType,
  groups: ReadGroup[]
): Promise<boolean> => {
  const before = get().readGroups
  if (deepEqual(groups, before[type])) return true

  if (groups.length > MAX_READ_GROUPS_PER_TYPE) {
    enqueueSnackbar({
      message: `One register type holds at most ${MAX_READ_GROUPS_PER_TYPE} read groups`,
      variant: 'error'
    })
    return false
  }

  if (!(await get().setReadGroups({ ...before, [type]: groups }))) return false
  useUndoZustand.getState().recordClient({ kind: 'readGroups', value: before })
  return true
}

/** The same group where it is hidden, or shown, as asked already. */
const withHidden = (group: ReadGroup, hidden: boolean): ReadGroup =>
  (group.hidden ?? false) === hidden ? group : { ...group, hidden }

carryFormerClientState(localStorage)

export const useClientZustand = create<
  ClientZustand,
  [['zustand/persist', PersistedClientZustand], ['zustand/mutative', never]]
>(
  persist(
    mutative((set, get) => ({
      // Config
      init: () => {
        const { connectionConfig, registerConfig, readGroups } = get()

        window.api.updateConnectionConfig(connectionConfig)
        window.api.updateRegisterConfig(registerConfig)
        window.api.setReadGroups(readGroups)

        set((state) => {
          state.ready = true

          // `partialize` persists `connectionConfig` and not `valid`, so a
          // blank COM port typed before a quit comes back in the field with
          // the flag reading true, and Connect took a press on it. The flag is
          // read off the value rather than stored, because it is what the two
          // fields decide about a value and a value is what disk carries.
          state.valid.host = isConnectionAddressGiven(connectionConfig.tcp.host)
          state.valid.com = isConnectionAddressGiven(connectionConfig.rtu.com)
        })
      },
      connectionConfig: defaultConnectionConfig,
      registerConfig: defaultRegisterConfig,
      name: '',
      setName: (name) => {
        const before = get().name
        set((state) => {
          state.name = name
        })
        recordField('name', before, name)
      },
      configReset: undefined,
      acknowledgeConfigReset: () =>
        set((state) => {
          state.configReset = undefined
        }),
      registerMapping: emptyRegisterMapping(),
      setRegisterMapping: (register, key, value) => {
        const type = get().registerConfig.type
        const before = get().registerMapping[type][register]

        set((state) => {
          // Remove register from mapping when data type is set to 'none'
          if (key === 'dataType' && value === 'none') {
            delete state.registerMapping[type][register]
            return
          }

          if (!state.registerMapping[type][register]) {
            state.registerMapping[type][register] = { [key]: value }
            return
          }

          if (!state.registerMapping[type][register][key]) {
            state.registerMapping[type][register][key] = value
            return
          }

          state.registerMapping[type][register][key] = value
        })

        if (get().registerMapping[type][register] !== before) {
          useUndoZustand
            .getState()
            .recordClient({ kind: 'mapping', type, register, column: key, value: before })
        }
        syncRegisterMappingToMain()
      },
      setMappingEntry: (type, register, entry) => {
        set((state) => {
          if (entry === undefined) delete state.registerMapping[type][register]
          else state.registerMapping[type][register] = entry
        })
        syncRegisterMappingToMain()
      },
      replaceRegisterMapping: async (registerMapping) => {
        // Main keeps the mapping it had when it refuses one, so a write here
        // would leave the grid showing registers main is not holding.
        if (!(await flushRegisterMappingToMain(registerMapping))) return false

        set((state) => {
          state.registerMapping = registerMapping
        })
        return true
      },
      clearRegisterMapping: () => get().replaceRegisterMapping(emptyRegisterMapping()),

      // State
      ready: false,

      // Read groups
      readGroups: emptyReadGroups(),
      setReadGroups: async (next) => {
        if (!get().ready) return false
        if (!(await window.api.setReadGroups(next))) return false

        const before = get().readGroups
        set((state) => {
          state.readGroups = next
        })
        // The rows were read at the range and in the byte order the group had.
        useDataZustand
          .getState()
          .forgetGroups(changedReadGroupIds(before, next, ['address', 'length', 'byteOrder']))
        return true
      },
      addReadGroup: async (type, { name, address, length, byteOrder }) => {
        const { readGroups, registerConfig } = get()
        const group: ReadGroup = {
          id: v4(),
          name: name.trim()
            ? name
            : readGroupName(type, address, length, registerConfig.addressBase),
          address,
          length,
          ...(isNumberRegister(type) && { byteOrder: byteOrder ?? byteOrderOf(registerConfig) })
        }
        return editReadGroups(get, type, [...readGroups[type], group])
      },
      updateReadGroup: async (type, id, changes) => {
        const groups = get().readGroups[type]
        if (!groups.some((group) => group.id === id)) return false
        return editReadGroups(
          get,
          type,
          groups.map((group) => (group.id === id ? { ...group, ...changes } : group))
        )
      },
      removeReadGroup: async (type, id) => {
        const groups = get().readGroups[type]
        if (!groups.some((group) => group.id === id)) return false
        return editReadGroups(
          get,
          type,
          groups.filter((group) => group.id !== id)
        )
      },
      setReadGroupHidden: async (type, id, hidden) => {
        const groups = get().readGroups[type]
        if (!groups.some((group) => group.id === id)) return false
        return editReadGroups(
          get,
          type,
          groups.map((group) => (group.id === id ? withHidden(group, hidden) : group))
        )
      },
      hideFailedReadGroups: (type) => {
        const { groupStatuses } = useDataZustand.getState()
        const failed = ({ id }: ReadGroup): boolean => {
          const outcome = groupStatuses[id]?.outcome
          return outcome !== undefined && outcome !== 'ok'
        }
        return editReadGroups(
          get,
          type,
          get().readGroups[type].map((group) => (failed(group) ? withHidden(group, true) : group))
        )
      },
      showAllReadGroups: (type) =>
        editReadGroups(
          get,
          type,
          get().readGroups[type].map((group) => withHidden(group, false))
        ),
      replaceReadGroups: (type, groups, mode) =>
        editReadGroups(
          get,
          type,
          mode === 'append' ? [...get().readGroups[type], ...groups] : groups
        ),
      autoGroupFromMapping: (type, mode) => {
        const { registerConfig, registerMapping, replaceReadGroups } = get()
        const groups = groupsFromMapping(type, registerMapping[type], {
          byteOrder: byteOrderOf(registerConfig),
          addressBase: registerConfig.addressBase,
          createId: () => v4()
        })
        return replaceReadGroups(type, groups, mode)
      },
      convertScanGroup: async (type) => {
        const { registerConfig, replaceReadGroups } = get()
        const found = useDataZustand.getState().scanGroups[type]?.rows ?? []
        if (found.length === 0) return false

        const groups = groupsFromAddresses(
          type,
          found.map(({ id }) => id),
          {
            byteOrder: byteOrderOf(registerConfig),
            addressBase: registerConfig.addressBase,
            createId: () => v4()
          }
        )
        if (!(await replaceReadGroups(type, groups, 'append'))) return false
        useDataZustand.getState().clearScanGroup(type)
        return true
      },

      // Configuration actions
      valid: {
        host: true,
        com: true
      },
      //
      //
      // Protocol
      //
      // Every setter below sends first and writes only what main took, so a
      // payload the schemas refuse leaves both sides on the value they had.
      // `1,5` in a mask field is `NaN`, `UnitIdSchema` refuses it, and a store
      // that wrote it persisted `null` and lost the whole config on the next
      // launch. A round trip is shorter than the gap between two keystrokes, so
      // no field waits on the answer. The exception is a field carrying a
      // validity flag, which sends nothing while that flag is false; the host
      // and the COM port each say why where they stand.
      //
      // Nine of them differ in nothing but a key under `rtu.options` or under
      // `registerConfig`, and those are one line each over `setSerialOption`
      // or `setRegisterConfigField` above. Every setter still written out
      // below has its own reason: a payload of another shape, a string to
      // convert, a validity flag, a grid to clear or to draw again.
      setProtocol: async (protocol) => {
        if (!get().ready) return false
        if (!isDisconnected()) return false

        const before = get().connectionConfig.protocol
        if (!(await window.api.updateConnectionConfig({ protocol }))) return false

        set((state) => {
          state.connectionConfig.protocol = protocol
        })
        recordField('protocol', before, protocol)
        if (protocol !== before) forgetFormerDevice()
        return true
      },
      //
      //
      // TCP
      setPort: async (port) => {
        if (!get().ready) return false
        if (!isDisconnected()) return false

        const newPort = Number(port)
        const before = get().connectionConfig.tcp.options.port
        if (!(await window.api.updateConnectionConfig({ tcp: { options: { port: newPort } } })))
          return false

        set((state) => {
          state.connectionConfig.tcp.options.port = newPort
        })
        recordField('port', before, newPort)
        if (newPort !== before) forgetFormerDevice()
        return true
      },
      setHost: async (host, valid) => {
        if (!get().ready) return false
        if (!isDisconnected()) return false

        const before = get().connectionConfig.tcp.host

        // The field reads its text from the store, so an invalid host is kept
        // here and never sent. What the boundary never sees needs no answer.
        if (!valid) {
          if (get().valid.host) heldByMain.host = before
          set((state) => {
            state.valid.host = false
            state.connectionConfig.tcp.host = host
          })
          recordField('host', before, host)
          return false
        }

        if (!(await window.api.updateConnectionConfig({ tcp: { host } }))) return false

        const previous = get().valid.host ? before : heldByMain.host
        set((state) => {
          state.valid.host = true
          state.connectionConfig.tcp.host = host
        })
        recordField('host', before, host)
        if (host !== previous) forgetFormerDevice()
        return true
      },
      //
      //
      // RTU
      setCom: async (com, valid) => {
        if (!get().ready) return false
        if (!isDisconnected()) return false

        // The field reads its text from the store, so a blank port name is
        // kept here and never sent. `ConnectionConfigRtuSchema` types `com` as
        // a string and takes a blank one, so the boundary had nothing to refuse
        // and main held a connection config naming no port.
        const before = get().connectionConfig.rtu.com
        if (!valid) {
          if (get().valid.com) heldByMain.com = before
          set((state) => {
            state.valid.com = false
            state.connectionConfig.rtu.com = com
          })
          recordField('com', before, com)
          return false
        }

        if (!(await window.api.updateConnectionConfig({ rtu: { com } }))) return false

        const previous = get().valid.com ? before : heldByMain.com
        set((state) => {
          state.valid.com = true
          state.connectionConfig.rtu.com = com
        })
        recordField('com', before, com)
        if (com !== previous) forgetFormerDevice()
        return true
      },
      setBaudRate: (baudRate) => setSerialOption(set, get, 'baudRate', baudRate),
      setParity: (parity) => setSerialOption(set, get, 'parity', parity),
      setDataBits: (dataBits) => setSerialOption(set, get, 'dataBits', dataBits),
      setStopBits: (stopBits) => setSerialOption(set, get, 'stopBits', stopBits),
      //
      //
      // Layout configuration settings
      setAddressBase: (addressBase) => setRegisterConfigField(set, get, 'addressBase', addressBase),
      setShow64BitValues: (show64BitValues) =>
        setRegisterConfigField(set, get, 'show64BitValues', show64BitValues),
      setAdvancedMode: (advancedMode) =>
        setRegisterConfigField(set, get, 'advancedMode', advancedMode),
      // Addressing
      setUnitId: async (unitId) => {
        const currentState = get()
        if (!currentState.ready) return false

        // `UnitIdInput` is an `IMaskInput`, which fires `accept` when the value
        // it is handed differs from the empty mask it mounts with, so every
        // mount of the toolbar field and of the scan dialog's calls this with
        // the id the store already holds. The rows below would go with it.
        const newUnitId = Number(unitId)
        if (newUnitId === currentState.connectionConfig.unitId) return true

        if (!(await window.api.updateConnectionConfig({ unitId: newUnitId }))) return false

        set((state) => {
          state.connectionConfig.unitId = newUnitId
        })
        recordField('unitId', currentState.connectionConfig.unitId, newUnitId)
        forgetFormerDevice()
        return true
      },
      setType: async (type) => {
        if (!get().ready) return false
        const before = get().registerConfig.type
        if (!(await window.api.updateRegisterConfig({ type }))) return false

        set((state) => {
          state.registerConfig.type = type
        })
        recordField('type', before, type)
        return true
      },
      setByteOrder: async (byteOrder) => {
        if (!get().ready) return false
        const before = byteOrderOf(get().registerConfig)
        const { littleEndian, byteSwap } = byteOrderFlags(byteOrder)
        if (!(await window.api.updateRegisterConfig({ littleEndian, byteSwap }))) return false

        set((state) => {
          state.registerConfig.littleEndian = littleEndian
          state.registerConfig.byteSwap = byteSwap
        })
        recordField('byteOrder', before, byteOrder)
        return true
      },
      // Reading
      setPollRate: (pollRate) => setRegisterConfigField(set, get, 'pollRate', pollRate),
      setTimeout: (timeout) => setRegisterConfigField(set, get, 'timeout', timeout),

      // Serial port discovery
      serialPorts: [],
      serialPortsLoading: false,
      serialPortValidating: false,
      refreshSerialPorts: () => loadSerialPorts(set),
      validateSerialPort: async (portPath) => {
        set((state) => {
          state.serialPortValidating = true
        })
        try {
          return await window.api.validateSerialPort(portPath)
        } finally {
          set((state) => {
            state.serialPortValidating = false
          })
        }
      }
    })),
    {
      name: CLIENT_ZUSTAND_STORAGE_KEY,
      version: CURRENT_CLIENT_ZUSTAND_VERSION,
      migrate: (state, version) => {
        persistedVersion = version
        return migrateClientState(state, version) as PersistedClientZustand
      },
      partialize: (state) => ({
        name: state.name,
        connectionConfig: state.connectionConfig,
        registerConfig: state.registerConfig,
        registerMapping: state.registerMapping,
        readGroups: state.readGroups
      })
    }
  )
)

const clientZustand = useClientZustand.getState()

/**
 * The window this module may call main from, the question its siblings ask.
 * `layout.zustand`, `server.zustand` and `data.zustand` each read it too, and
 * `data.zustand`'s tail is the other one that calls main from module scope.
 *
 * `App.tsx` imports `containers/Client` statically and `Client.tsx:11` imports
 * this file, so `out/renderer/assets/` holds one js file and both windows
 * evaluate this module scope. Without the guard, opening the split out server
 * window ran `init`, which hands main the config and the read groups this window
 * loaded, over the ones the main window has edited since. `init`'s own `set`
 * writes `CLIENT_ZUSTAND_STORAGE_KEY` as well, because persist wraps `setState`,
 * so the split window overwrote the shared key on every open.
 *
 * Every call this tail makes to main is inside the guard now. The app version
 * was the one outside it, and `layout.zustand` fetches it instead, beside the
 * field it fills and in both windows. What is left unguarded asks main nothing:
 * the repair below. Its `setState` still writes the shared key, for the same
 * reason `init`'s does.
 */
const isServerWindow = window.api.isServerWindow

// Group by group first, because the repair below takes or resets a field whole
// and one bad group would cost all of them. `migrate` does the same for a blob
// of another version, and persist does not call it for one of this version.
const readGroupsAreReadable = ReadGroupsSchema.safeParse(clientZustand.readGroups).success

// Keep the fields that parsed and default the rest, then say which went.
const repair = repairPersistedStore(useClientZustand, PersistedClientZustandSchema, {
  storageKey: CLIENT_ZUSTAND_STORAGE_KEY,
  persistedVersion,
  currentVersion: CURRENT_CLIENT_ZUSTAND_VERSION,
  state: { ...clientZustand, readGroups: dropUnreadableReadGroups(clientZustand.readGroups) },
  alsoReset: readGroupsAreReadable ? [] : ['readGroups']
})

if (repair) useClientZustand.setState({ ...repair.state, configReset: repair.reset })

// Sync the main process state with the front end
if (!isServerWindow) clientZustand.init()

//
//
// Stop scanning when reloaded, shouldn't be a problem with the build app,
// but just in case and for development, stop scanning when the frontend is reloaded
//
// The catch is what a module tail owes: nothing awaits this call, and a
// rejection with nothing behind it is an unhandled one. Main reports its own
// failures through `backend_message`, so a rejected invoke carries the channel
// name and nothing the user can act on.
if (!isServerWindow) {
  window.api
    .stopScanningUnitIds()
    .catch((error) => console.error('A running scan was not stopped:', error))
}
