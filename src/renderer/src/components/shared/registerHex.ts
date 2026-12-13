import { ByteOrder, byteOrderFlags, reorderBytes } from '@shared'

/**
 * A value's registers as they go out in `order`, such as `3F80 0000`, from its
 * big endian bytes.
 *
 * Not `createRegisters`, which lays out the same registers: it needs `Buffer`,
 * and the renderer has none.
 */
export const registersInHex = (bytes: Uint8Array, order: ByteOrder): string =>
  Array.from(reorderBytes(bytes, byteOrderFlags(order)), (byte) =>
    byte.toString(16).toUpperCase().padStart(2, '0')
  )
    .join('')
    .replace(/(.{4})(?=.)/g, '$1 ')

/** The registers a float32 goes out as in `order`. */
export const floatInHex = (value: number, order: ByteOrder): string => {
  const view = new DataView(new ArrayBuffer(4))
  view.setFloat32(0, value)
  return registersInHex(new Uint8Array(view.buffer), order)
}
