import type { ScanGroup } from '@renderer/context/data.zustand.types'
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

/** The group id of the rows a scan found, which are in no read group. */
export const SCAN_GROUP_ID = 'scan'

/** The id of a group's header row, which is what the grid scrolls to. */
export const headerRowId = (groupId: string): string => `header:${groupId}`

/** One address can be in two groups, so its row id names the group as well. */
const pointRowId = (groupId: string, address: number): string => `${groupId}:${address}`

/** Whether the mapping makes a point of an address: by data type, or for a bit by comment. */
const isPoint = (type: RegisterType, entry: RegisterMapValue | undefined): boolean =>
  isNumberRegister(type)
    ? entry?.dataType !== undefined && entry.dataType !== 'none'
    : Boolean(entry?.comment?.trim())

const scanRows = (scanGroup: ScanGroup | undefined, byteOrder: ByteOrder | undefined): GridRow[] =>
  scanGroup
    ? [
        { kind: 'header', id: headerRowId(SCAN_GROUP_ID), groupId: SCAN_GROUP_ID },
        ...scanGroup.rows.map(
          (data): GridPointRow => ({
            kind: 'point',
            id: pointRowId(SCAN_GROUP_ID, data.id),
            groupId: SCAN_GROUP_ID,
            address: data.id,
            byteOrder,
            data
          })
        )
      ]
    : []

/**
 * The visible groups as grid rows, in the order of the list, each under a
 * header, after what the last scan found.
 *
 * Every address of a group has a row, read or not, so a point can be mapped or
 * written before a read and after a failed one. Only the status says whether
 * the rows held for a group are its last answer, so nothing else lets a value
 * through.
 *
 * `mappedPointsOnly` leaves the rows of a scan alone: a scan looks for the
 * addresses that are not mapped yet.
 */
export const buildGridRows = ({
  type,
  groups,
  statuses,
  rowsByGroup,
  mapping,
  mappedPointsOnly,
  scanGroup,
  scanByteOrder
}: {
  type: RegisterType
  groups: readonly ReadGroup[]
  statuses: Record<string, ReadGroupStatus | undefined>
  rowsByGroup: Record<string, RegisterData[] | undefined>
  mapping: RegisterMapObject
  mappedPointsOnly: boolean
  scanGroup?: ScanGroup
  scanByteOrder?: ByteOrder
}): GridRow[] => [
  ...scanRows(scanGroup, scanByteOrder),
  ...groups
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
]
