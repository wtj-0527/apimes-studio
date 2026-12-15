export const ITEM_FILE_MAX_MIB = 256
export const ITEM_FILE_DEFAULT_MIB = 50

export function itemFileLimitMiB(value?: number): number {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= ITEM_FILE_MAX_MIB
    ? value
    : ITEM_FILE_DEFAULT_MIB
}
