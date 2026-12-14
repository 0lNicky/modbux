import AccessTime from '@mui/icons-material/AccessTime'
import CheckCircle from '@mui/icons-material/CheckCircle'
import ErrorIcon from '@mui/icons-material/Error'
import RadioButtonUnchecked from '@mui/icons-material/RadioButtonUnchecked'
import { meme } from '@renderer/components/shared/inputs/meme'
import { ReadGroupOutcome } from '@shared'

/** How a group stands: what its last read came to, or that it had none. */
export type ReadGroupMark = ReadGroupOutcome | 'unread'

const ReadGroupStatusIcon = meme(({ mark }: { mark: ReadGroupMark }): JSX.Element => {
  switch (mark) {
    case 'ok':
      return <CheckCircle fontSize="small" color="success" />
    case 'timeout':
      return <AccessTime fontSize="small" color="warning" />
    case 'unread':
      return <RadioButtonUnchecked fontSize="small" color="disabled" />
    case 'exception':
    case 'error':
      return <ErrorIcon fontSize="small" color="error" />
  }
})

export default ReadGroupStatusIcon
