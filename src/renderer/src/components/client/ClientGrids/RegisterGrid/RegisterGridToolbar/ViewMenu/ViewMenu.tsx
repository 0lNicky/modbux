import Tune from '@mui/icons-material/Tune'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import FormGroup from '@mui/material/FormGroup'
import MenuItem from '@mui/material/MenuItem'
import Popover from '@mui/material/Popover'
import Select, { SelectChangeEvent } from '@mui/material/Select'
import Typography from '@mui/material/Typography'
import AddressBaseToggle from '@renderer/components/shared/inputs/AddressBaseToggle'
import { BYTE_ORDER_OPTIONS } from '@renderer/components/shared/inputs/byteOrderOptions'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useLayoutZustand } from '@renderer/context/layout.zustand'
import { ByteOrder, byteOrderOf, isNumberRegister, REGISTER_TYPE_NAMES } from '@shared'
import { ChangeEvent, MouseEvent, ReactNode, useCallback, useState } from 'react'
import { CLIENT_COLUMN_NAMES, CLIENT_COLUMNS, ClientColumn } from '../../columns/clientColumns'

const SectionTitle = meme(({ children }: { children: string }) => (
  <Typography variant="overline" color="textSecondary">
    {children}
  </Typography>
))

interface OptionProps {
  label: string
  /** What the option covers, where the label does not say. */
  hint?: string
  checked: boolean
  disabled?: boolean
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  testId: string
}

const Option = meme(({ label, hint, checked, disabled, onChange, testId }: OptionProps) => (
  <FormControlLabel
    disabled={disabled}
    control={
      <Checkbox
        size="small"
        sx={{ py: 0.5 }}
        checked={checked}
        onChange={onChange}
        data-testid={testId}
      />
    }
    label={
      <>
        {label}
        {hint && (
          <Typography variant="caption" color="textSecondary" sx={{ display: 'block' }}>
            {hint}
          </Typography>
        )}
      </>
    }
  />
))

//
//
// What a new register group starts with
const DefaultByteOrder = meme(() => {
  const byteOrder = useClientZustand((z) => byteOrderOf(z.registerConfig))

  const handleChange = useCallback((event: SelectChangeEvent<ByteOrder>): void => {
    const clientZustand = useClientZustand.getState()
    void clientZustand.setByteOrder(event.target.value as ByteOrder)
  }, [])

  return (
    <>
      <SectionTitle>Default byte order (new groups)</SectionTitle>
      <Select
        size="small"
        value={byteOrder}
        onChange={handleChange}
        aria-label="Default byte order"
        data-testid="view-default-byte-order-select"
      >
        {BYTE_ORDER_OPTIONS.map(({ order, title }) => (
          <MenuItem key={order} value={order}>
            {order} · {title}
          </MenuItem>
        ))}
      </Select>
      <Divider sx={{ my: 1 }} />
    </>
  )
})

//
//
// Which columns the type on screen has
const ColumnOption = meme(({ column }: { column: ClientColumn }) => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const shown = useLayoutZustand((z) => z.clientColumns[type][column] ?? true)

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      const layoutZustand = useLayoutZustand.getState()
      layoutZustand.setClientColumn(type, column, event.target.checked)
    },
    [type, column]
  )

  return (
    <Option
      label={CLIENT_COLUMN_NAMES[column]}
      checked={shown}
      onChange={handleChange}
      testId={`view-column-${column}`}
    />
  )
})

const Columns = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)

  return (
    <>
      <SectionTitle>{`${REGISTER_TYPE_NAMES[type]} columns`}</SectionTitle>
      {CLIENT_COLUMNS[type].map((column) => (
        <ColumnOption key={column} column={column} />
      ))}
      <Divider sx={{ my: 1 }} />
    </>
  )
})

//
//
// Every register read as every type
const DecodedColumns = meme(() => {
  const advancedMode = useClientZustand((z) => z.registerConfig.advancedMode)
  const show64BitValues = useClientZustand((z) => z.registerConfig.show64BitValues)

  const handleAdvancedChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    const clientZustand = useClientZustand.getState()
    void clientZustand.setAdvancedMode(event.target.checked)
  }, [])

  const handle64BitChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    const clientZustand = useClientZustand.getState()
    void clientZustand.setShow64BitValues(event.target.checked)
  }, [])

  return (
    <>
      <SectionTitle>Decoded columns (Advanced mode)</SectionTitle>
      <Option
        label="Show all 16/32-bit types"
        hint="int16, uint16, int32, uint32, float"
        checked={advancedMode}
        onChange={handleAdvancedChange}
        testId="view-advanced-mode"
      />
      <Option
        label="Include 64-bit types"
        hint="int64, uint64, double"
        checked={show64BitValues}
        disabled={!advancedMode}
        onChange={handle64BitChange}
        testId="view-64bit"
      />
      <Divider sx={{ my: 1 }} />
    </>
  )
})

//
//
// What the cells and the rows show
const RawValues = meme(() => {
  const showRawValues = useLayoutZustand((z) => z.showClientRawValues)
  const toggle = useLayoutZustand.getState().toggleShowClientRawValues

  return (
    <Option
      label="Raw values (ignore scaling)"
      checked={showRawValues}
      onChange={toggle}
      testId="view-raw-values"
    />
  )
})

const MappedPointsOnly = meme(() => {
  const registers = useClientZustand((z) => isNumberRegister(z.registerConfig.type))
  const mappedPointsOnly = useLayoutZustand((z) => z.mappedPointsOnly)
  const toggle = useLayoutZustand.getState().toggleMappedPointsOnly

  return (
    <Option
      label="Mapped points only"
      hint={registers ? 'Only rows with a data type' : 'Only rows with a comment'}
      checked={mappedPointsOnly}
      onChange={toggle}
      testId="view-mapped-only"
    />
  )
})

/** The settings the type on screen has. A bit has no byte order, decoding or scaling. */
const ViewMenuContent = meme((): ReactNode => {
  const registers = useClientZustand((z) => isNumberRegister(z.registerConfig.type))

  return (
    <FormGroup>
      <SectionTitle>Address base</SectionTitle>
      <AddressBaseToggle baseTestId="view-address-base" />
      <Divider sx={{ my: 1 }} />
      {registers && <DefaultByteOrder />}
      <Columns />
      {registers && <DecodedColumns />}
      <SectionTitle>Display</SectionTitle>
      {registers && <RawValues />}
      <MappedPointsOnly />
    </FormGroup>
  )
})

const ViewMenu = meme((): JSX.Element => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  // Opening the write dialog switches raw values on and leaves them on, so the
  // button says so while the menu is closed.
  const raw = useLayoutZustand((z) => z.showClientRawValues)
  const registers = useClientZustand((z) => isNumberRegister(z.registerConfig.type))
  const showsRaw = raw && registers

  const open = useCallback(
    (event: MouseEvent<HTMLElement>): void => setAnchor(event.currentTarget),
    []
  )
  const close = useCallback(() => setAnchor(null), [])

  return (
    <>
      <Button
        size="small"
        variant={showsRaw ? 'contained' : 'outlined'}
        color={showsRaw ? 'warning' : 'primary'}
        title={showsRaw ? 'View: raw values are on' : 'View'}
        startIcon={<Tune />}
        onClick={open}
        data-testid="view-menu-btn"
      >
        View
      </Button>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ horizontal: 'left', vertical: 'bottom' }}
        sx={{ mt: 1 }}
        slotProps={{ paper: { sx: { px: 2, py: 1 } } }}
      >
        <ViewMenuContent />
      </Popover>
    </>
  )
})

export default ViewMenu
