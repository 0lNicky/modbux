import Edit from '@mui/icons-material/Edit'
import { useGridApiContext } from '@mui/x-data-grid'
import { GridActionsColDef } from '@mui/x-data-grid/models'
import { GridActionsCellItem } from '@mui/x-data-grid/components'
import WriteModal from '@renderer/components/client/ClientGrids/RegisterGrid/columns/WriteModal/WriteModal'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { RegisterType } from '@shared'
import { ReactElement, useEffect, useRef, useState } from 'react'
import { GridPointRow } from '../gridRows'

interface ActionProps {
  rowId: string
  address: number
  type: RegisterType
}

const Action = meme(({ rowId, address, type }: ActionProps): JSX.Element => {
  const [open, setOpen] = useState(false)

  const text = type === 'coils' ? 'Write Coil' : 'Write Register'
  const actionCellRef = useRef<HTMLButtonElement>(null)
  const apiRef = useGridApiContext()

  const disabled = useDataZustand((z) => {
    return z.clientState.polling || z.clientState.connectState !== 'connected'
  })

  // The dialog writes the unscaled value, so the grid shows that one beside it.
  // It stays on after the dialog, and the View button turns yellow to say so.
  useEffect(() => {
    if (!open) return
    const showRawValues = useLayoutZustand.getState().showClientRawValues
    if (!showRawValues) useLayoutZustand.getState().toggleShowClientRawValues()
  }, [open])

  return (
    <>
      <GridActionsCellItem
        ref={actionCellRef}
        disabled={disabled}
        icon={<Edit fontSize="small" />}
        title={text}
        label={''}
        data-testid={`write-action-${address}`}
        onClick={() => {
          apiRef.current.selectRow(rowId, true, true)
          setOpen(true)
        }}
        color="primary"
      />
      {open && (
        <WriteModal
          open={open}
          onClose={() => setOpen(false)}
          address={address}
          actionCellRef={actionCellRef}
          type={type}
        />
      )}
    </>
  )
})

export const writeActionColumn = (type: RegisterType): GridActionsColDef<GridPointRow> => ({
  field: 'actions',
  type: 'actions',
  headerName: '',
  minWidth: 40,
  maxWidth: 40,
  getActions: ({ row }): ReactElement[] => {
    return row.data?.isScanned
      ? []
      : [<Action key={`write_action_${row.id}`} rowId={row.id} address={row.address} type={type} />]
  }
})
