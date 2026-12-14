import { ByteOrder, byteOrderFlags, createRegisters, EncodableDataType } from '@shared'

/** The registers a value goes out as in `order`, such as `3F80 0000`. */
export const valueInHex = (dataType: EncodableDataType, value: number, order: ByteOrder): string =>
  createRegisters(dataType, value, byteOrderFlags(order))
    .map((register) => register.toString(16).toUpperCase().padStart(4, '0'))
    .join(' ')
