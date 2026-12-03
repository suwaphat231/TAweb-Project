import type { LabBoyReport } from '../../types'

/** Selected reports that are on screen and still clearable (CONFIRMED). */
export const selectedShown = (rows: LabBoyReport[], selected: Set<number>) =>
  rows.filter((r) => r.status === 'CONFIRMED' && selected.has(r.id)).map((r) => r.id)

export function clearResult(results: PromiseSettledResult<unknown>[]) {
  const failed = results.filter((r) => r.status === 'rejected').length
  const message = `ล้างแล้ว ${results.length - failed} รายการ` + (failed ? ` ไม่สำเร็จ ${failed} รายการ` : '')
  return { message, type: failed ? 'error' as const : 'success' as const }
}
