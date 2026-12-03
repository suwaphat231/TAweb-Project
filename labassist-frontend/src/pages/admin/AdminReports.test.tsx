import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastContext } from '../../hooks/useToast'
import { clearResult, selectedShown } from '../../components/reports/selection'
import type { LabBoyReport } from '../../types'
import AdminReports from './AdminReports'

// No DOM test environment (see InstructorMyCourses.test.tsx): markup is
// rendered on the server, the selection rules are tested as plain functions.
const row = (id: number, status: LabBoyReport['status']) =>
  ({ id, status, student_name: `นักศึกษา${id}`, category: 'ABSENCE', incident_date: '2026-11-01', updated_at: '2026-11-02' }) as LabBoyReport

describe('admin clearing reports', () => {
  it('offers a checkbox only for reports in force', () => {
    const qc = new QueryClient()
    const params = { status: 'CONFIRMED', q: '', category: '', course_id: 0, date_from: '', date_to: '', page: 1, limit: 20 }
    qc.setQueryData(['admin-reports', params], { data: [row(1, 'CONFIRMED'), row(2, 'WITHDRAWN')], total: 2 })
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <ToastContext.Provider value={{ show: () => {} }}><AdminReports /></ToastContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    )
    expect(html).toContain('aria-label="เลือกรายงานของ นักศึกษา1"')
    expect(html).not.toContain('aria-label="เลือกรายงานของ นักศึกษา2"')
    expect(html).toContain('aria-label="เลือกทั้งหมด"')
  })

  it('never keeps a hidden or no longer clearable report selected', () => {
    const rows = [row(1, 'CONFIRMED'), row(2, 'WITHDRAWN')]
    expect(selectedShown(rows, new Set([1, 2, 99]))).toEqual([1])
  })

  it('reports how many of the requests failed', () => {
    const ok = { status: 'fulfilled', value: null } as const
    const bad = { status: 'rejected', reason: null } as const
    expect(clearResult([ok, ok])).toEqual({ message: 'ล้างแล้ว 2 รายการ', type: 'success' })
    expect(clearResult([ok, bad])).toEqual({ message: 'ล้างแล้ว 1 รายการ ไม่สำเร็จ 1 รายการ', type: 'error' })
  })
})
