import type { RawTransaction } from '@shared'
import type ModbusRTU from 'modbus-serial'
import crc16 from 'modbus-serial/utils/crc16'

interface ReceivingClient extends ModbusRTU {
  _port: { _transactionIdRead: number }
  _transactions: Record<
    number,
    | (RawTransaction & {
        _timeoutHandle?: NodeJS.Timeout
        next: (error: Error) => void
      })
    | undefined
  >
  _onReceive: (frame: Buffer) => void
}

function mismatch(request: Uint8Array, frame: Buffer): string | undefined {
  const code = frame[1]
  // modbus-serial accepts exceptions before checking unit and length.
  // A scan counts an exception as evidence that the requested unit exists.
  if (
    request[1] !== undefined &&
    code === (0x80 | request[1]) &&
    (frame[0] !== request[0] || frame.length !== 5)
  ) {
    return 'Invalid exception response unit or length'
  }
  if (frame[0] !== request[0] || code !== request[1]) return
  if (code === 1 || code === 2 || code === 3 || code === 4) {
    const quantity = Buffer.from(request).readUInt16BE(4)
    const expected = code <= 2 ? Math.ceil(quantity / 8) : quantity * 2
    // The decoder trusts byte count even when it extends into the CRC.
    if (frame[2] !== expected || frame.length !== expected + 5) {
      return `FC${code} expected ${expected} data bytes for quantity ${quantity}, got byte count ${frame[2]}`
    }
  }
  // The four echo bytes are address + raw value (FC05/06) or quantity
  // (FC15/16). FC05's decoder turns every non-FF00 word into false.
  if (code === 5 || code === 6 || code === 15 || code === 16) {
    if (!frame.subarray(2, 6).equals(request.subarray(2, 6))) {
      return `FC${code} write echo does not match requested address and value or quantity`
    }
  }
  return undefined
}

/**
 * Install once before open, so close/destroy remove the same listener.
 * modbus-serial supplies RTU-shaped frames even on TCP. Its debug request
 * is a Uint8Array. Leave ordinary frame length errors to the library.
 */
export function validateResponses(client: ModbusRTU): void {
  const receiver = client as ReceivingClient
  const receive = receiver._onReceive
  receiver._onReceive = (frame): void => {
    const transaction = receiver._transactions[receiver._port._transactionIdRead]
    if (
      transaction?.request &&
      !transaction._timeoutFired &&
      (frame.length === transaction.nextLength ||
        (frame.length >= 5 && frame[1] === (0x80 | transaction.nextCode)))
    ) {
      const error = mismatch(transaction.request, frame)
      // Only intercept a semantic mismatch on an intact frame. Otherwise
      // let modbus-serial report and record its original CRC error.
      if (error && frame.readUInt16LE(frame.length - 2) === crc16(frame.subarray(0, -2))) {
        clearTimeout(transaction._timeoutHandle)
        transaction._timeoutHandle = undefined
        transaction.responses?.push(Buffer.from(frame))
        transaction.next(new Error(error))
        return
      }
    }
    receive(frame)
  }
}
