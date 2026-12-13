import Edit from '@mui/icons-material/Edit'
import { useGridApiContext } from '@mui/x-data-grid'
import { GridActionsColDef } from '@mui/x-data-grid/models'
import { GridActionsCellItem } from '@mui/x-data-grid/components'
import WriteModal from '@renderer/components/client/ClientGrids/RegisterGrid/columns/WriteModal/WriteModal'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useDataZustand } from '@renderer/context/data.zustand'
import { ByteOrder } from '@shared'
import { ReactElement, useCallback, useState } from 'react'
import { GridPointRow, SCAN_GROUP_ID } from '../gridRows'

interface ActionProps {
  rowId: string
  groupId: string
  address: number
  byteOrder: ByteOrder
}

const Action = meme(({ rowId, groupId, address, byteOrder }: ActionProps): JSX.Element => {
  const [open, setOpen] = useState(false)
  const apiRef = useGridApiContext()
  const disabled = useDataZustand((z) => z.clientState.connectState !== 'connected')

  const handleOpen = useCallback((): void => {
    apiRef.current.selectRow(rowId, true, true)
    setOpen(true)
  }, [apiRef, rowId])
  const handleClose = useCallback((): void => setOpen(false), [])

  return (
    <>
      <GridActionsCellItem
        disabled={disabled}
        icon={<Edit fontSize="small" />}
        title="Write Register"
        label={''}
        data-testid={`write-action-${address}`}
        onClick={handleOpen}
        color="primary"
      />
      {open && (
        <WriteModal
          onClose={handleClose}
          groupId={groupId}
          address={address}
          byteOrder={byteOrder}
        />
      )}
    </>
  )
})

/** The pencil of a holding register. A row a scan found is in no group to write from. */
export const writeActionColumn: GridActionsColDef<GridPointRow> = {
  field: 'actions',
  type: 'actions',
  headerName: '',
  minWidth: 40,
  maxWidth: 40,
  getActions: ({ row: { id, groupId, address, byteOrder } }): ReactElement[] =>
    groupId === SCAN_GROUP_ID || byteOrder === undefined
      ? []
      : [
          <Action
            key={`write_action_${id}`}
            rowId={id}
            groupId={groupId}
            address={address}
            byteOrder={byteOrder}
          />
        ]
}
