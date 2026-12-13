import {
  ByteOrder,
  Protocol,
  RegisterType,
  ModbusBaudRate,
  Parity,
  RegisterMapping,
  RegisterMapValue,
  RegisterMappingSchema,
  ConnectionConfigSchema,
  ReadGroup,
  ReadGroups,
  ReadGroupsSchema,
  RegisterConfigSchema,
  SerialPortInfo,
  SerialPortValidationResult,
  ConfigReset,
  DataBits,
  StopBits
} from '@shared'
import z from 'zod'

interface Valid {
  host: boolean
  com: boolean
}

export const PersistedClientZustandSchema = z.object({
  name: z.string(),
  registerMapping: RegisterMappingSchema,
  connectionConfig: ConnectionConfigSchema,
  registerConfig: RegisterConfigSchema,
  readGroups: ReadGroupsSchema
})
export type PersistedClientZustand = z.infer<typeof PersistedClientZustandSchema>

/** A group as the user fills it in. Without a byte order it gets the default. */
export interface ReadGroupDraft {
  name: string
  address: number
  length: number
  byteOrder?: ByteOrder
}

/** Whether new groups take the place of the ones there are, or go after them. */
export type ReadGroupsMode = 'replace' | 'append'

export type ClientZustand = {
  ready: boolean
  valid: Valid
  setName: (name: string) => void
  // Register mapping
  setRegisterMapping: <K extends keyof RegisterMapValue, V extends RegisterMapValue[K]>(
    register: number,
    key: K,
    value: V
  ) => void
  /**
   * Puts one register's entry back whole, or removes it, under the type named
   * rather than the one on screen. What an undo of a mapping edit replays.
   */
  setMappingEntry: (
    type: RegisterType,
    register: number,
    entry: RegisterMapValue | undefined
  ) => void
  /** Answers once main has the mapping, because the store writes it after that. */
  replaceRegisterMapping: (registerMapping: RegisterMapping) => Promise<boolean>
  clearRegisterMapping: () => Promise<boolean>
  /** What the persisted config lost on the way in, or undefined when it lost nothing. */
  configReset: ConfigReset | undefined
  /** Called once the reset has been reported, so it is reported once. */
  acknowledgeConfigReset: () => void
  // Config
  init: () => void
  // Configuration actions, each one waiting on the boundary before it writes.
  // Each answers whether main holds the value afterwards: `false` on every
  // refusal, `true` once it is written or when it was already there.
  setProtocol: (protocol: Protocol) => Promise<boolean>
  setPort: AsyncMaskSetFn
  setHost: AsyncMaskSetFn
  setUnitId: AsyncMaskSetFn
  setType: (type: RegisterType) => Promise<boolean>
  setCom: AsyncMaskSetFn
  setBaudRate: (baudRate: ModbusBaudRate) => Promise<boolean>
  setParity: (parity: Parity) => Promise<boolean>
  setDataBits: (dataBits: DataBits) => Promise<boolean>
  setStopBits: (stopBits: StopBits) => Promise<boolean>
  setPollRate: (pollRate: number) => Promise<boolean>
  setTimeout: (timeout: number) => Promise<boolean>
  /** The byte order a new register group starts with. Each group keeps its own. */
  setByteOrder: (byteOrder: ByteOrder) => Promise<boolean>

  // Layout configuration settings (i want them to be persistent)
  setAddressBase: (addressBase: '0' | '1') => Promise<boolean>
  setAdvancedMode: (advancedMode: boolean) => Promise<boolean>
  setShow64BitValues: (show64BitValues: boolean) => Promise<boolean>

  /**
   * Writes once main has the groups, and answers whether it took them. It
   * records no undo step; the edits below do.
   */
  setReadGroups: (next: ReadGroups) => Promise<boolean>

  // Edits of the read groups, each one step to undo. Each answers whether main
  // holds the result, so an edit that changes nothing answers true.
  /** A blank name gets the one made from the range. */
  addReadGroup: (type: RegisterType, draft: ReadGroupDraft) => Promise<boolean>
  updateReadGroup: (
    type: RegisterType,
    id: string,
    changes: Partial<Omit<ReadGroup, 'id'>>
  ) => Promise<boolean>
  removeReadGroup: (type: RegisterType, id: string) => Promise<boolean>
  setReadGroupHidden: (type: RegisterType, id: string, hidden: boolean) => Promise<boolean>
  /** Hides each group whose last read failed. */
  hideFailedReadGroups: (type: RegisterType) => Promise<boolean>
  showAllReadGroups: (type: RegisterType) => Promise<boolean>
  replaceReadGroups: (
    type: RegisterType,
    groups: ReadGroup[],
    mode: ReadGroupsMode
  ) => Promise<boolean>
  /** Makes the groups from the points the mapping holds for `type`. */
  autoGroupFromMapping: (type: RegisterType, mode: ReadGroupsMode) => Promise<boolean>
  /**
   * Adds read groups over what the last scan of `type` found, after the ones
   * there are, and takes the scan group away. Answers false and keeps it when
   * the scan found nothing or main refuses the groups.
   */
  convertScanGroup: (type: RegisterType) => Promise<boolean>
  // Version

  // Serial port discovery
  serialPorts: SerialPortInfo[]
  serialPortsLoading: boolean
  serialPortValidating: boolean
  refreshSerialPorts: () => Promise<void>
  validateSerialPort: (portPath: string) => Promise<SerialPortValidationResult>
} & PersistedClientZustand

export type ClientSet = (recipe: (state: ClientZustand) => void) => void

export type MaskSetFn<V extends string = string> = (value: V, valid?: boolean) => void

/** A masked setter that waits on the backend before the value settles. */
export type AsyncMaskSetFn<V extends string = string> = (
  value: V,
  valid?: boolean
) => Promise<boolean>
