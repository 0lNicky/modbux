import { Socket } from 'net'
import ModbusRTU from 'modbus-serial'

/** The port of a client, which modbus-serial does not declare. */
interface PortedClient extends ModbusRTU {
  _port?: { _client?: unknown }
}

/**
 * The socket under the port of `client`, or undefined where there is none.
 *
 * `tcpport.js` and `telnetport.js` keep their `net.Socket` in `_client`, and
 * `rtubufferedport.js` keeps its `SerialPort` there, which is not one.
 */
export const socketOf = (client: ModbusRTU): Socket | undefined => {
  const socket = (client as PortedClient)._port?._client
  return socket instanceof Socket ? socket : undefined
}
