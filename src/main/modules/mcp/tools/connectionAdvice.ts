import type { McpToolContext } from '../registry'

/** Read the live state even after a request has waited for the wire. */
export const connectionAdvice = (context: McpToolContext): string => {
  switch (context.client.state.connectState) {
    case 'connecting':
      return 'The client is connecting. Wait for the connection to finish.'
    case 'disconnecting':
      return 'The client is disconnecting. Wait for it to finish and check client_get_config.'
    case 'disconnected':
      return 'The client is not connected. Call client_connect first.'
    default:
      return 'The connection was interrupted. Check client_get_config before continuing.'
  }
}
