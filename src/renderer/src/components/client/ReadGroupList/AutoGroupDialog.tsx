import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import { meme } from '@renderer/components/shared/inputs/meme'
import { useClientZustand } from '@renderer/context/client.zustand'
import { ReadGroupsMode } from '@renderer/context/client.zustand.types'
import { groupsFromMapping, isNumberRegister, REGISTER_TYPE_NAMES } from '@shared'
import { useCallback, useMemo } from 'react'

interface AutoGroupDialogProps {
  onClose: () => void
}

/** Asks what becomes of the groups there are before the mapping makes new ones. */
const AutoGroupDialog = meme(({ onClose }: AutoGroupDialogProps): JSX.Element => {
  const type = useClientZustand((z) => z.registerConfig.type)
  const mapping = useClientZustand((z) => z.registerMapping[z.registerConfig.type])
  const existing = useClientZustand((z) => z.readGroups[z.registerConfig.type].length)

  // How many there will be depends on neither the byte order nor the base.
  const made = useMemo(
    () =>
      groupsFromMapping(type, mapping, { byteOrder: 'ABCD', addressBase: '0', createId: () => '' })
        .length,
    [type, mapping]
  )

  const group = useCallback(
    async (mode: ReadGroupsMode): Promise<void> => {
      const { autoGroupFromMapping } = useClientZustand.getState()
      if (await autoGroupFromMapping(type, mode)) onClose()
    },
    [type, onClose]
  )
  const replace = useCallback(() => void group('replace'), [group])
  const append = useCallback(() => void group('append'), [group])

  const name = REGISTER_TYPE_NAMES[type].toLowerCase()
  const point = isNumberRegister(type) ? 'a data type' : 'a comment'

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Group {name} from the mapping?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          {made === 0
            ? `No address of the ${name} has ${point}, so there is nothing to group.`
            : `The addresses with ${point} make ${made} ${made === 1 ? 'group' : 'groups'}. ` +
              `${existing === 1 ? 'There is 1 group' : `There are ${existing} groups`} now.`}
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="text" onClick={onClose} data-testid="group-auto-cancel-btn">
          Cancel
        </Button>
        <Button
          variant="outlined"
          disabled={made === 0}
          onClick={append}
          data-testid="group-auto-append-btn"
        >
          Add after
        </Button>
        <Button disabled={made === 0} onClick={replace} data-testid="group-auto-replace-btn">
          Replace
        </Button>
      </DialogActions>
    </Dialog>
  )
})

export default AutoGroupDialog
