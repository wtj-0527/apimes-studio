import type { SqlRow } from '../database/database.js'
import { RelayStoreError } from './relay-store-error.js'

export function number(row: SqlRow, field: string): number {
  const value = Number(row[field])
  if (!Number.isSafeInteger(value)) {
    throw new RelayStoreError(`invalid_${field}`)
  }
  return value
}

export function optionalNumber(row: SqlRow, field: string): number | undefined {
  return row[field] === null || row[field] === undefined ? undefined : number(row, field)
}

export function string(row: SqlRow, field: string): string {
  const value = row[field]
  if (typeof value !== 'string') {
    throw new RelayStoreError(`invalid_${field}`)
  }
  return value
}
