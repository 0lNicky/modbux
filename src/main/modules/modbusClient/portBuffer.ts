import ModbusRTU from 'modbus-serial'

/** The buffer of a port that takes RTU frames, which modbus-serial does not declare. */
interface RtuFramedClient extends ModbusRTU {
  _port: { _buffer: Buffer }
}

/**
 * Discard what the port of `client` received and gave to no request.
 *
 * `telnetport.js` and `rtubufferedport.js` keep received bytes in `_buffer`
 * and hand on the first frame in it that fits the request that is out. Neither
 * empties it when a request goes out, and neither has a method that does.
 * Reopening the port would drop the bytes too, and the connection with them.
 * `lateAnswers.test.ts` runs both ports and fails where this stops working.
 */
export const discardReceived = (client: ModbusRTU): void => {
  ;(client as RtuFramedClient)._port._buffer = Buffer.alloc(0)
}
