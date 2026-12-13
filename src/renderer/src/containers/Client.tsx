import { meme } from '@renderer/components/shared/inputs/meme'
import Box from '@mui/material/Box'
import Fade from '@mui/material/Fade'
import MessageReceiver from '@renderer/components/shared/MessageReceiver'
import HomeButton from '@renderer/components/shared/HomeButton'
import ClientGrids from '@renderer/components/client/ClientGrids/ClientGrids'
import ConnectionConfig from '@renderer/components/client/ConnectionConfig/ConnectionConfig'
import ConnectionIndicator from '@renderer/components/client/ConnectionIndicator/ConnectionIndicator'
import ReadGroupList from '@renderer/components/client/ReadGroupList/ReadGroupList'
import ScanRegisters from '@renderer/components/client/ScanRegisters/ScanRegisters'
import ScanUnitIds from '@renderer/components/client/ScanUnitIds/ScanUnitIds'
import TypeTabs from '@renderer/components/client/TypeTabs/TypeTabs'
import WriteCoilsDialog from '@renderer/components/client/WriteCoilsDialog/WriteCoilsDialog'
import { useClientZustand } from '@renderer/context/client.zustand'

const Client = meme(() => {
  const ready = useClientZustand((z) => z.ready)
  return (
    <Fade in={ready} timeout={500}>
      <Box
        sx={{
          p: 3,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          width: '100%',
          height: '100%'
        }}
      >
        <MessageReceiver />
        <Box sx={{ display: 'flex', gap: 2 }}>
          <Box sx={{ display: 'flex', width: '100%', gap: 2, flexWrap: 'wrap' }}>
            <HomeButton />
            {/* Keeps the fields after it at the far end of the bar. */}
            <Box sx={{ display: 'flex', alignItems: 'center', marginRight: 'auto' }}>
              <ConnectionIndicator />
            </Box>
            <ConnectionConfig />
          </Box>
        </Box>
        <TypeTabs />
        <Box sx={{ display: 'flex', gap: 2, flex: 1, minHeight: 0 }}>
          <ReadGroupList />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <ClientGrids />
          </Box>
        </Box>
        <ScanRegisters />
        <ScanUnitIds />
        <WriteCoilsDialog />
      </Box>
    </Fade>
  )
})
export default Client
