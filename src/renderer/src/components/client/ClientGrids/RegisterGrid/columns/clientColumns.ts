import { RegisterType } from '@shared'

/** A grid column the View menu can take away, under the name it is stored by. */
export type ClientColumn =
  | 'dataType'
  | 'scalingFactor'
  | 'interpolation'
  | 'hex'
  | 'binary'
  | 'comment'
  | 'write'
  | 'control'

export const CLIENT_COLUMN_NAMES: Record<ClientColumn, string> = {
  dataType: 'Data type',
  scalingFactor: 'Scaling',
  interpolation: 'Interpolation',
  hex: 'Hex',
  binary: 'Binary',
  comment: 'Comment',
  write: 'Write',
  control: 'Control'
}

const REGISTER_COLUMNS = [
  'dataType',
  'scalingFactor',
  'interpolation',
  'hex',
  'binary',
  'comment'
] as const satisfies readonly ClientColumn[]

/** The columns of each register type that can be taken away, in grid order. */
export const CLIENT_COLUMNS: Record<RegisterType, readonly ClientColumn[]> = {
  coils: ['comment', 'control'],
  discrete_inputs: ['comment'],
  input_registers: REGISTER_COLUMNS,
  holding_registers: [...REGISTER_COLUMNS, 'write']
}
