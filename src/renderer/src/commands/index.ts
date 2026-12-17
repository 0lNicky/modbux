import { useDataZustand } from '@renderer/context/data.zustand'
import { onEvent, sendEvent } from '@renderer/events'
import { createSerialRunner, dispatchRendererCommand } from './dispatchRendererCommand'
import { createRendererCommandHandlers } from './rendererCommandHandlers'

/**
 * The main window answers the commands main sends it; the split out server
 * window installs nothing. Main addresses `renderer_command` to the main window
 * alone, and `RendererCommands.receive` drops a reply from any other.
 */
if (!window.api.isServerWindow) {
  let serverViewSplitOut = false
  onEvent('window_update', ({ server }) => {
    serverViewSplitOut = server
  })

  const handlers = createRendererCommandHandlers({ serverViewSplitOut: () => serverViewSplitOut })

  // One at a time, in the order main sent them. A command main has given up
  // on still runs to its end, which is why its timeout says to check.
  const runInOrder = createSerialRunner()
  let connecting = false
  let cancellation: Promise<void> | undefined
  onEvent('renderer_command', (request) => {
    const answer = async (): Promise<void> => {
      const reply = await dispatchRendererCommand(request, handlers)
      if (reply) sendEvent('renderer_command_result', reply)
    }

    // Only a cancellation may interrupt the running connect. Keep the queue
    // occupied until both replies have been sent.
    if (
      request.name === 'client_disconnect' &&
      connecting &&
      !cancellation &&
      useDataZustand.getState().clientState.connectState === 'connecting'
    ) {
      cancellation = answer()
      return
    }

    void runInOrder(async () => {
      if (request.name !== 'client_connect') return answer()
      connecting = true
      try {
        await answer()
      } finally {
        connecting = false
        const pending = cancellation
        cancellation = undefined
        await pending
      }
    })
  })
}
