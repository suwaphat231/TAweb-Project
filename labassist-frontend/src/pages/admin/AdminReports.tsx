import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { reportsApi } from '../../services/api'
import { useToast } from '../../hooks/useToast'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { ReportList } from '../../components/reports/ReportList'
import { ReportPageHeader } from '../../components/reports/ReportPageHeader'
import { clearResult } from '../../components/reports/selection'

const STATUS_OPTIONS = [
  { value: 'CONFIRMED', label: 'รายงานแล้ว' },
  { value: 'WITHDRAWN', label: 'ถอนแล้ว' },
  { value: '', label: 'ทั้งหมด' },
]

// Admin sees every report instructors have submitted. The one thing admin can
// do is clear a report in force; filing and confirming stay with instructors.
export default function AdminReports() {
  const qc = useQueryClient()
  const showToast = useToast()
  // The ids being confirmed in the dialog; null when it is closed.
  const [pending, setPending] = useState<number[] | null>(null)

  const clearMut = useMutation({
    mutationFn: (ids: number[]) => Promise.allSettled(ids.map((id) => reportsApi.act(id, 'admin_clear'))),
    onSuccess: (results) => {
      const { message, type } = clearResult(results)
      showToast(message, type)
      setPending(null)
      qc.invalidateQueries({ queryKey: ['admin-reports'] })
      qc.invalidateQueries({ queryKey: ['report-detail'] })
    },
  })

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <ReportPageHeader
        title="นักศึกษาที่ถูกรายงาน"
        subtitle="รายงานพฤติกรรม Lab Boy ที่อาจารย์ส่งแล้ว — แอดมินล้างรายงานที่ไม่มีมูลได้ การยืนยันรายงานเป็นของอาจารย์"
      />
      <ReportList
        queryKey="admin-reports"
        fetchPage={reportsApi.adminList}
        statusOptions={STATUS_OPTIONS}
        showReporter
        emptyText="ยังไม่มีนักศึกษาที่ถูกรายงาน"
        selectionAction={(ids) => (
          <Button variant="danger" size="sm" disabled={ids.length === 0} onClick={() => setPending(ids)}>
            ล้างที่เลือก ({ids.length})
          </Button>
        )}
      />
      <Modal isOpen={!!pending} onClose={() => !clearMut.isPending && setPending(null)} title="ล้างรายงาน" size="sm"
        footer={pending && <>
          <Button variant="outline" onClick={() => setPending(null)} disabled={clearMut.isPending}>ยกเลิก</Button>
          <Button variant="danger" loading={clearMut.isPending} onClick={() => clearMut.mutate(pending)}>ยืนยัน</Button>
        </>}
      >
        {pending && (
          <p style={{ fontSize: 14, color: 'var(--ink-700)', lineHeight: 1.6 }}>
            ล้างรายงาน {pending.length} รายการ — รายงานจะไม่มีผลต่อนักศึกษาอีก ประวัติยังถูกเก็บไว้ กู้คืนไม่ได้
          </p>
        )}
      </Modal>
    </div>
  )
}
