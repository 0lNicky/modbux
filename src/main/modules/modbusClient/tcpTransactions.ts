import type ModbusRTU from 'modbus-serial'

interface TcpClient extends ModbusRTU {
  _port: { _transactionIdWrite: number }
}

/**
 * One pool per socket. The wire is held until the request settles, so only
 * the current id can fail. Never recycle an unanswered id on this socket,
 * even after a full MBAP wrap. tcpport.js advances modulo 256 after write,
 * so set the id before both the log and modbus-serial capture it.
 */
export class TcpTransactions {
  private readonly retired = new Set<number>()
  private current = 0

  public prepare(client: ModbusRTU): boolean {
    if (this.retired.size === 65536) return false
    do {
      this.current = (this.current + 1) & 0xffff
    } while (this.retired.has(this.current))
    ;(client as TcpClient)._port._transactionIdWrite = this.current
    return true
  }

  public retire(): void {
    this.retired.add(this.current)
  }
}
