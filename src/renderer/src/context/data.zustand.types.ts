import {
  ClientState,
  ConnectionHealth,
  ReadGroupResult,
  ReadGroupStatus,
  RegisterData,
  ScanUnitIDResult,
  Transaction
} from '@shared'

export interface DataZustand {
  // Register data
  registerData: RegisterData[]
  setRegisterData: (data: RegisterData[]) => void
  appendRegisterData: (data: RegisterData[]) => void
  /** Empties the grid, and forgets the rows it would be drawn from again. */
  clearRegisterData: () => void

  // Read groups, by group id
  groupStatuses: Record<string, ReadGroupStatus>
  groupRows: Record<string, RegisterData[]>
  setGroupResult: (result: ReadGroupResult) => void
  /** Drops what is known about these groups, as if they were never read. */
  forgetGroups: (ids: readonly string[]) => void
  /** Takes main's statuses for the groups this store has none of. */
  adoptGroupStatuses: (statuses: Record<string, ReadGroupStatus>) => void
  clearGroupStatuses: () => void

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
