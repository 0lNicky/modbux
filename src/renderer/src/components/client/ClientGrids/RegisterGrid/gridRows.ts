import {
  isNumberRegister,
  type ByteOrder,
  type ReadGroup,
  type ReadGroupStatus,
  type RegisterData,
  type RegisterMapObject,
  type RegisterMapValue,
  type RegisterType
} from '@shared'

export interface GridHeaderRow {
  kind: 'header'
  id: string
  groupId: string
}

export interface GridPointRow {
  kind: 'point'
  id: string
  groupId: string
  address: number
  /** Undefined for a bit. */
  byteOrder: ByteOrder | undefined
  /** Undefined unless the last read of the group answered this address. */
  data: RegisterData | undefined
}

export type GridRow = GridHeaderRow | GridPointRow

/** The id of a group's header row, which is what the grid scrolls to. */
export const headerRowId = (groupId: string): string => `header:${groupId}`

/** One address can be in two groups, so its row id names the group as well. */
const pointRowId = (groupId: string, address: number): string => `${groupId}:${address}`

/** Whether the mapping makes a point of an address: by data type, or for a bit by comment. */
const isPoint = (type: RegisterType, entry: RegisterMapValue | undefined): boolean =>
  isNumberRegister(type)
    ? entry?.dataType !== undefined && entry.dataType !== 'none'
    : Boolean(entry?.comment?.trim())

/**
 * The visible groups as grid rows, in the order of the list, each under a
 * header.
 *
 * Every address of a group has a row, read or not, so a point can be mapped or
 * written before a read and after a failed one. Only the status says whether
 * the rows held for a group are its last answer, so nothing else lets a value
 * through.
 */
export const buildGridRows = ({
  type,
  groups,
  statuses,
  rowsByGroup,
  mapping,
  mappedPointsOnly
}: {
  type: RegisterType
  groups: readonly ReadGroup[]
  statuses: Record<string, ReadGroupStatus | undefined>
  rowsByGroup: Record<string, RegisterData[] | undefined>
  mapping: RegisterMapObject
  mappedPointsOnly: boolean
}): GridRow[] =>
  groups
    .filter(({ hidden }) => !hidden)
    .flatMap(({ id: groupId, address: start, length, byteOrder }): GridRow[] => {
      const answered = statuses[groupId]?.outcome === 'ok' ? (rowsByGroup[groupId] ?? []) : []
      const dataByAddress = new Map(answered.map((data) => [data.id, data]))

      const points = Array.from({ length }, (_, offset) => start + offset)
        .filter((address) => !mappedPointsOnly || isPoint(type, mapping[address]))
        .map(
          (address): GridPointRow => ({
            kind: 'point',
            id: pointRowId(groupId, address),
            groupId,
            address,
            byteOrder,
            data: dataByAddress.get(address)
          })
        )

      return [{ kind: 'header', id: headerRowId(groupId), groupId }, ...points]
    })

/** What a scan found, as rows. Temporary: Task 6 gives a scan a group of its own. */
export const buildScanRows = (
  found: readonly RegisterData[],
  byteOrder: ByteOrder | undefined
): GridPointRow[] =>
  found.map((data) => ({
    kind: 'point',
    id: pointRowId('scan', data.id),
    groupId: 'scan',
    address: data.id,
    byteOrder,
    data
  }))
