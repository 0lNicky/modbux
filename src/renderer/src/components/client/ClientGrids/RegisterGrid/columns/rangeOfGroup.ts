import { useClientZustand } from '@renderer/context/client.zustand'
import { AddressGroup } from '@shared'

/** The range of the group a row is in. A row a scan found is in none. */
export const rangeOfGroup = (groupId: string): AddressGroup | undefined => {
  const { readGroups, registerConfig } = useClientZustand.getState()
  const group = readGroups[registerConfig.type].find(({ id }) => id === groupId)
  return group && [group.address, group.length]
}
