import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { AddressGroup } from '@shared'
import { GridPointRow, SCAN_GROUP_ID } from '../gridRows'

/** The range of the group a row is in. A row a scan found is in none. */
export const rangeOfGroup = (groupId: string): AddressGroup | undefined => {
  const { readGroups, registerConfig } = useClientZustand.getState()
  const group = readGroups[registerConfig.type].find(({ id }) => id === groupId)
  return group && [group.address, group.length]
}

/** The registers from `address` on that the scan of the type on screen found, up to the first gap. */
const runInScan = (address: number): AddressGroup | undefined => {
  const { type } = useClientZustand.getState().registerConfig
  const rows = useDataZustand.getState().scanGroups[type]?.rows ?? []
  const found = new Set(rows.map(({ id }) => id))
  if (!found.has(address)) return undefined

  let end = address + 1
  while (found.has(end)) end++
  return [address, end - address]
}

/**
 * The range a string at a row can run over: its group, or for a row a scan
 * found the run of found registers it is in. A run is read off every row of
 * the scan, so ask for a row that holds a string.
 */
export const rangeOfRow = ({ groupId, address }: GridPointRow): AddressGroup | undefined =>
  groupId === SCAN_GROUP_ID ? runInScan(address) : rangeOfGroup(groupId)
