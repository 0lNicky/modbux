import { CSSObject, Theme } from '@mui/material/styles'
import { meme } from '@renderer/components/shared/inputs/meme'
import { StyledSvg, StyledSvgProps } from './util'

const ModKit = meme(({ sx }: StyledSvgProps): JSX.Element => {
  return (
    <StyledSvg
      sx={[
        (theme: Theme): CSSObject => ({
          '& .mk-primary': {
            fill: 'none',
            stroke: theme.palette.primary.main,
            strokeLinecap: 'round',
            strokeLinejoin: 'round'
          },
          '& .mk-accent': {
            fill: 'none',
            stroke: theme.palette.info.main,
            strokeLinecap: 'round',
            strokeLinejoin: 'round'
          }
        }),
        ...(Array.isArray(sx) ? sx : [sx])
      ]}
      viewBox="0 0 180 180"
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        className="mk-primary"
        x="14"
        y="14"
        width="152"
        height="152"
        rx="34"
        strokeWidth="14"
      />
      <path className="mk-primary" strokeWidth="18" d="M 46 132 V 48 L 80 94 L 102 64" />
      <path className="mk-primary" strokeWidth="18" d="M 102 48 V 132" />
      <path className="mk-accent" strokeWidth="18" d="M 140 52 L 106 90 L 142 132" />
    </StyledSvg>
  )
})
export default ModKit
