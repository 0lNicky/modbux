import {
  ClientState,
  ConnectionHealth,
  ReadGroupResult,
  ReadGroupStatus,
  RegisterData,
  RegisterType,
  ScanStart,
  ScanUnitIDResult,
  Transaction
} from '@shared'

/** What the last register scan of a type found. It is no read group, so nothing polls it. */
export interface ScanGroup {
  type: RegisterType
  /** The first and the last address scanned. */
  range: [number, number]
  scannedAt: number
  rows: RegisterData[]
}

/** How the last write from a read group went. */
export interface WriteResult {
  ok: boolean
  message: string
  at: number
}

export interface DataZustand {
  // Register scans
  scanGroups: Record<RegisterType, ScanGroup | undefined>
  /** Puts an empty scan group in the place of the last one of its type. */
  startScanGroup: (scan: ScanStart) => void
  /** Adds what the scan of `type` found, unless its group was cleared since. */
  addScanRows: (type: RegisterType, rows: RegisterData[]) => void
  clearScanGroup: (type: RegisterType) => void

  /** Forgets every value there is, those the scans found included. */
  clearRegisterData: () => void

  // Read groups, by group id
  groupStatuses: Record<string, ReadGroupStatus>
  groupRows: Record<string, RegisterData[]>
  /** Forgets the values of the read groups, and keeps what the scans found. */
  clearGroupRows: () => void
  setGroupResult: (result: ReadGroupResult) => void
  /** Drops what is known about these groups, as if they were never read. */
  forgetGroups: (ids: readonly string[]) => void
  /** Takes main's statuses for the groups this store has none of. */
  adoptGroupStatuses: (statuses: Record<string, ReadGroupStatus>) => void
  clearGroupStatuses: () => void

  // Writes, by the id of the group they were made from
  writeResults: Record<string, WriteResult | undefined>
  /** Replaces the result of the group, and takes it away after ten seconds. */
  setWriteResult: (groupId: string, result: Omit<WriteResult, 'at'>) => void
  dismissWriteResult: (groupId: string) => void

  // Connection health
  connectionHealth: ConnectionHealth
  setConnectionHealth: (health: ConnectionHealth) => void

  // State
  clientState: ClientState
  setClientState: (clientState: ClientState) => void

  // Transaction log
  transactions: Transaction[]
  addTransactions: (transactions: Transaction[]) => void
  clearTransactions: () => void
  lastSuccessfulTransactionMillis: number | null
  setLastSuccessfulTransactionMillis: (value: number | null) => void

  // Unit ID scanning
  scanUnitIdResults: ScanUnitIDResult[]
  addScanUnitIdResults: (scanUnitIdResults: ScanUnitIDResult[]) => void
  clearScanUnitIdResults: () => void

  // Scan progress
  scanProgress: number
  setScanProgress: (scanProgress: number) => void
}
