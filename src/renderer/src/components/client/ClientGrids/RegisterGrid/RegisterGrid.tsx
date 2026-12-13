import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { useClientZustand } from '@renderer/context/client.zustand'
import { DateTime } from 'luxon'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useDataZustand } from '@renderer/context/data.zustand'
import { useCallback, useEffect, useMemo } from 'react'
import useRegisterGridColumns from './columns'
import RegisterGridToolbar from './RegisterGridToolbar/RegisterGridToolbar'
import { useGridApiRef } from '@mui/x-data-grid'
import { DataGrid } from '@mui/x-data-grid/DataGrid'
import { GridFooterContainer, GridPagination, GridRowProps } from '@mui/x-data-grid/components'
import {
  gridExpandedSortedRowIdsSelector,
  gridPageSizeSelector,
  gridRowsMetaSelector
} from '@mui/x-data-grid/hooks'
import { GridRowHeightParams, GridRowHeightReturnValue } from '@mui/x-data-grid/models'
import {
  BITMAP_DATATYPE,
  byteOrderOf,
  isNumberRegister,
  RegisterMapValue,
  scalableDataTypes
} from '@shared'
import { alpha } from '@mui/material/styles'
import BitMapRow from './BitMapRow'
import GroupHeaderRow, { ScanGroupHeaderRow } from './GroupHeaderRow'
import { buildGridRows, GridPointRow, GridRow, headerRowId, SCAN_GROUP_ID } from './gridRows'
import { useBitMapZustand } from '@renderer/context/bitmap.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { COMPACT_ROW_HEIGHT, ROW_HEIGHT } from './rowHeight'
import { useStepOverHeaders } from './useStepOverHeaders'
//
//
//
//
// Footer
const Footer = meme(() => {
  const time = useDataZustand((z) => z.lastSuccessfulTransactionMillis)
  return (
    <GridFooterContainer sx={{ px: 1.5, justifyContent: 'space-between' }}>
      <Typography variant="caption" sx={{ opacity: 0.5 }}>
        Last transaction time:{' '}
        <strong>
          {time ? `${DateTime.fromMillis(time).toFormat('yyyy-MM-dd HH:mm:ss')}` : 'n/a'}
        </strong>
      </Typography>
      <GridPagination />
    </GridFooterContainer>
  )
})

//
//
//
//
// Row: the header of a read group or of a scan, or one of its points
const RegisterGridRow = meme((props: GridRowProps): JSX.Element => {
  const row = props.row as GridRow
  if (row.kind === 'point') return <BitMapRow {...props} point={row} />

  const { rowId, index, rowHeight, columnsTotalWidth } = props
  const place = { rowId, index, rowHeight, columnsTotalWidth }
  if (row.groupId === SCAN_GROUP_ID) return <ScanGroupHeaderRow {...place} />
  return <GroupHeaderRow {...place} groupId={row.groupId} />
})

//
//
//
//
// DataGrid
const useRows = (): GridRow[] => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const groups = useClientZustand((z) => z.readGroups[z.registerConfig.type])
  const mapping = useClientZustand((z) => z.registerMapping[z.registerConfig.type])
  const scanByteOrder = useClientZustand((z) =>
    isNumberRegister(z.registerConfig.type) ? byteOrderOf(z.registerConfig) : undefined
  )
  const statuses = useDataZustand((z) => z.groupStatuses)
  const rowsByGroup = useDataZustand((z) => z.groupRows)
  const scanGroup = useDataZustand((z) => z.scanGroups[type])
  const mappedPointsOnly = useLayoutZustand((z) => z.mappedPointsOnly)

  return useMemo(
    () =>
      buildGridRows({
        type,
        groups,
        statuses,
        rowsByGroup,
        mapping,
        mappedPointsOnly,
        scanGroup,
        scanByteOrder
      }),
    [type, groups, statuses, rowsByGroup, mapping, mappedPointsOnly, scanGroup, scanByteOrder]
  )
}

/**
 * A point as an edit hands it over: the edited cell sits on it under the
 * column's name. `isCellEditable` takes no header.
 */
type EditedPoint = GridPointRow & Pick<RegisterMapValue, 'dataType' | 'scalingFactor' | 'comment'>

const RegisterGridContent = meme((): JSX.Element => {
  const rows = useRows()
  const registerMapping = useClientZustand((z) => z.registerMapping[z.registerConfig.type])
  const columns = useRegisterGridColumns()

  const apiRef = useGridApiRef()
  useStepOverHeaders(apiRef)

  // While a scan fills the grid, the rows are there to watch, not to work on:
  // a cell put into edit mode or a column menu opened over data that is still
  // arriving is a fight nobody wins. Scrolling and paging stay.
  const scanning = useDataZustand((z) => z.clientState.scanningRegisters)

  // An expanded bitmap row is taller by whatever its detail panel measures, and
  // the grid places every row below it from this answer.
  //
  // An address stops being a bitmap while its panel is open: the type cell is
  // editable, the register type switches, a config loads over it. `BitMapRow`
  // takes its fast path then and draws no panel, so the height has to go with
  // it or an empty gap is left where no control remains to close it.
  const expandedRowId = useBitMapZustand((z) => z.expandedRowId)
  const detailHeight = useBitMapZustand((z) => z.detailHeight)
  const expandedBitmap = useMemo(() => {
    const row = rows.find(({ id }) => id === expandedRowId)
    const isBitmap =
      row?.kind === 'point' && registerMapping[row.address]?.dataType === BITMAP_DATATYPE
    return isBitmap ? expandedRowId : null
  }, [rows, expandedRowId, registerMapping])

  // `null` is the grid's own word for "use rowHeight".
  const getRowHeight = useCallback(
    ({ id, densityFactor }: GridRowHeightParams): GridRowHeightReturnValue =>
      id === expandedBitmap ? ROW_HEIGHT * densityFactor + detailHeight : null,
    [expandedBitmap, detailHeight]
  )

  // The grid caches what `getRowHeight` answered, and a new function alone does
  // not tell it to ask again.
  useEffect(() => {
    apiRef.current?.resetRowHeights()
  }, [apiRef, expandedBitmap, detailHeight])

  // A press on a group in the list. The header goes to the top, so the group
  // fills the grid below it.
  const scrollToGroupId = useLayoutZustand((z) => z.scrollToGroupId)
  useEffect(() => {
    if (scrollToGroupId === undefined) return
    useLayoutZustand.getState().requestScrollToGroup(undefined)

    const rowIndex = gridExpandedSortedRowIdsSelector(apiRef).indexOf(headerRowId(scrollToGroupId))
    if (rowIndex === -1) return
    const pageSize = gridPageSizeSelector(apiRef)
    const firstOnPage = rowIndex - (rowIndex % pageSize)
    apiRef.current?.setPage(firstOnPage / pageSize)

    // The rows of another page have no position until the grid has drawn it.
    requestAnimationFrame(() => {
      // The view can be left within the frame.
      if (!apiRef.current) return
      const top = gridRowsMetaSelector(apiRef).positions[rowIndex - firstOnPage]
      apiRef.current.scroll({ top })
    })
  }, [apiRef, scrollToGroupId])

  const handleRowUpdate = useCallback((updated: GridRow, former: GridRow): GridRow => {
    const newRow = updated as EditedPoint
    const oldRow = former as EditedPoint
    const clientZustand = useClientZustand.getState()

    // Update datatype
    if (newRow['dataType'] && newRow['dataType'] !== oldRow['dataType']) {
      clientZustand.setRegisterMapping(newRow.address, 'dataType', newRow['dataType'])
    }

    // Update scaling factor
    // This will ignore zero too, if you don't want to ignore zero compare with undefined
    if (newRow['scalingFactor'] && newRow['scalingFactor'] !== oldRow['scalingFactor']) {
      clientZustand.setRegisterMapping(newRow.address, 'scalingFactor', newRow['scalingFactor'])
    }

    // Update comment
    if (typeof newRow['comment'] === 'string' && newRow['comment'] !== oldRow['comment']) {
      clientZustand.setRegisterMapping(newRow.address, 'comment', newRow['comment'])
    }

    return newRow
  }, [])

  return (
    <DataGrid
      // A class rather than a testid: the DataGrid root does not forward one.
      // The transaction log is a second grid, so a spec reaching for the
      // register grid's scroller needs to say which.
      className="register-grid"
      apiRef={apiRef}
      rows={rows}
      columns={columns}
      autoHeight={false}
      density="compact"
      rowHeight={ROW_HEIGHT}
      getRowHeight={getRowHeight}
      columnHeaderHeight={48}
      hideFooterPagination
      getRowClassName={(params) =>
        [
          params.row.kind === 'point' && params.row.data?.error ? 'register-error-row' : '',
          params.id === expandedBitmap ? 'bitmap-expanded-row' : ''
        ]
          .filter(Boolean)
          .join(' ')
      }
      editMode="cell"
      isCellEditable={({ colDef: { field }, row }) => {
        if (scanning || row.kind === 'header') return false
        if (field === 'comment') return true
        const dataType = registerMapping[row.address]?.dataType ?? 'none'

        if (field === 'scalingFactor' && !scalableDataTypes.includes(dataType)) {
          return false
        }

        return dataType !== 'none' || field === 'dataType'
      }}
      sx={(theme) => ({
        ...(scanning && {
          '& .MuiDataGrid-cell, & .MuiDataGrid-columnHeader': { pointerEvents: 'none' }
        }),
        // x-data-grid v8 moved the column headers inside the virtual scroller
        // for column virtualisation, so scoping monospace to the scroller now
        // catches the headers too. Target the data rows instead.
        '& .MuiDataGrid-row': {
          fontFamily: 'monospace',
          fontSize: '0.95em'
        },
        '& .MuiToolbar-root, .MuiDataGrid-footerContainer': {
          minHeight: 36,
          height: 36,
          overflow: 'hidden'
        },
        // `getRowHeight` answers for the row and its panel together, and MUI
        // writes that height onto the row element itself, over anything passed
        // in its style. The panel is a sibling of the row inside the slot, so
        // without this it is counted twice and the slot comes out that much
        // too tall.
        '& .bitmap-expanded-row': {
          minHeight: `${COMPACT_ROW_HEIGHT}px !important`,
          maxHeight: `${COMPACT_ROW_HEIGHT}px !important`,
          '--height': `${COMPACT_ROW_HEIGHT}px !important`
        },
        '& .register-error-row': {
          backgroundColor: alpha(theme.palette.error.main, 0.08),
          '&:hover': {
            backgroundColor: alpha(theme.palette.error.main, 0.12)
          }
        },
        '& .MuiDataGrid-filler > div': {
          borderTop: 'none',
          borderBottom: 'none'
        }
      })}
      localeText={{
        noRowsLabel: 'No read group to show'
      }}
      // Registers are read in address order and that order carries meaning, so
      // nothing here is sortable. Set on the grid rather than per column: the
      // value columns come out of a factory that never carried the flag, so
      // eight of them were sortable by accident.
      disableColumnSorting
      // x-data-grid v8 no longer renders the toolbar slot implicitly; without
      // showToolbar the whole RegisterGridToolbar silently disappears.
      showToolbar
      slots={{ toolbar: RegisterGridToolbar, footer: Footer, row: RegisterGridRow }}
      // Which columns there are is the View menu's, and it is kept.
      disableColumnSelector
      //
      //
      // Row update
      processRowUpdate={handleRowUpdate}
    />
  )
})

//
//
//
//
// DataGrid paper
const RegisterGrid = meme((): JSX.Element => {
  return (
    <Paper sx={{ flexShrink: 1, flexGrow: 1, minHeight: 0, height: '100%' }}>
      <RegisterGridContent />
    </Paper>
  )
})

export default RegisterGrid
