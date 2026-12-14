import Box from '@mui/material/Box'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import ReadGroupStatusIcon from '@renderer/components/client/ReadGroupList/ReadGroupStatusIcon'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { useDataZustand } from '@renderer/context/data.zustand'
import { ReadGroupTally, REGISTER_TYPE_NAMES, RegisterType, tallyReadGroups } from '@shared'
import { useCallback, useMemo } from 'react'

/** Bits before registers, which is the order a round reads them in. */
const TAB_ORDER: readonly RegisterType[] = [
  'coils',
  'discrete_inputs',
  'input_registers',
  'holding_registers'
]

const TITLES: Record<keyof ReadGroupTally, string> = {
  ok: 'read',
  exception: 'answered with an exception, or failed without a timeout',
  timeout: 'timed out',
  unread: 'not read yet'
}

/** The marks that count, the failures before all else. */
const marksOf = (tally: ReadGroupTally): (keyof ReadGroupTally)[] => {
  const failed = (['exception', 'timeout'] as const).filter((mark) => tally[mark] > 0)
  if (failed.length > 0) return failed
  if (tally.unread > 0) return ['unread']
  return tally.ok > 0 ? ['ok'] : []
}

const TypeLabel = meme(({ type }: { type: RegisterType }) => {
  const groups = useClientZustand((z) => z.readGroups[type])
  const statuses = useDataZustand((z) => z.groupStatuses)
  const tally = useMemo(() => tallyReadGroups(groups, statuses), [groups, statuses])

  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
      {REGISTER_TYPE_NAMES[type]}
      {marksOf(tally).map((mark) => (
        <Box
          key={mark}
          component="span"
          title={`Groups ${TITLES[mark]}: ${tally[mark]}`}
          data-testid={`type-tab-${type}-${mark}`}
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
        >
          <ReadGroupStatusIcon mark={mark} />
          {tally[mark]}
        </Box>
      ))}
    </Box>
  )
})

/** The register type the list and the grid show, and how the groups of each stand. */
const TypeTabs = meme(() => {
  const type = useClientZustand((z) => z.registerConfig.type)

  // A scan fills the grid with rows of the type it started on. Another type
  // would draw its groups over them, and put the rest of the scan under it.
  const scanning = useDataZustand((z) => z.clientState.scanningRegisters)

  const handleChange = useCallback((_event: unknown, value: RegisterType): void => {
    void useClientZustand.getState().setType(value)
  }, [])

  return (
    <Tabs value={type} onChange={handleChange} variant="scrollable" scrollButtons={false}>
      {TAB_ORDER.map((option) => (
        <Tab
          key={option}
          value={option}
          disabled={scanning}
          label={<TypeLabel type={option} />}
          data-testid={`type-tab-${option}`}
        />
      ))}
    </Tabs>
  )
})

export default TypeTabs
