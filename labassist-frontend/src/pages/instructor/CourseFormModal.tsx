import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { instructorApi, reportsApi } from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { ToggleSwitch } from '../../components/ui/ToggleSwitch'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { CourseCodeAutocomplete } from '../../components/course/CourseCodeAutocomplete'
import { SectionCatalogPicker } from '../../components/course/SectionCatalogPicker'
import { TeachingDatesConfirmModal } from '../../components/course/TeachingDatesConfirmModal'
import { GRADE_OPTIONS } from './_courseFormShared'
import type { CreateCoursePayload } from '../../types'
import { formatSchedule } from '../../utils/schedule'

function FormSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <h3 style={{
        margin: 0, paddingBottom: 6, borderBottom: '1px solid var(--line-soft)',
        fontSize: 13, fontWeight: 700, color: 'var(--ink-700)',
      }}>
        {title}
      </h3>
      {children}
    </section>
  )
}

/** Today's date (YYYY-MM-DD) in Bangkok time — matches the backend's deadlinePassed check. */
function todayBangkok(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
}

interface Props {
  isOpen: boolean
  onClose: () => void
  editId: number | null
  /** Sections covered by this edit ("Sec 1, 2") when it spans several times. */
  editSectionLabel?: string
  form: CreateCoursePayload
  setForm: (fn: (f: CreateCoursePayload) => CreateCoursePayload) => void
  minGrade: string
  setMinGrade: (v: string) => void
  sectionIds: number[]
  setSectionIds: (ids: number[]) => void
  onSubmit: (e: React.FormEvent) => void
  loading: boolean
}

export function CourseFormModal({
  isOpen, onClose, editId, editSectionLabel, form, setForm, minGrade, setMinGrade, sectionIds, setSectionIds, onSubmit, loading,
}: Props) {
  function set(k: keyof CreateCoursePayload) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const value = e.target.type === 'number' ? Number(e.target.value) : e.target.value
      setForm(f => ({ ...f, [k]: value }))
    }
  }

  // ห้ามเลือกวันปิดรับสมัครที่ผ่านมาแล้ว — แต่ตอนแก้ไขวิชาที่ deadline เดิมผ่านไปแล้ว
  // ยังคงค่าเดิมไว้ได้ เพื่อไม่ให้ฟอร์มส่งไม่ได้เพียงเพราะไม่ได้แตะช่องวันที่
  const [initialDeadline, setInitialDeadline] = useState('')
  const [slotsStr, setSlotsStr] = useState('')
  const [slotsTouched, setSlotsTouched] = useState(false)
  const [showDatesConfirm, setShowDatesConfirm] = useState(false)
  // จำนวน Lab Boy ตามสูตร (ลงทะเบียน ÷ 10 ปี 1 / ÷ 20 ปี 2+ ปัดขึ้น) ของ section ที่เลือก
  const { data: catalog = [] } = useQuery({
    queryKey: ['course-catalog-sections', form.code, form.semester, form.academic_year],
    queryFn: () => instructorApi.courseCatalogSections({ code: form.code, semester: form.semester, academic_year: form.academic_year }),
    enabled: isOpen && !editId && !!form.code && !!form.semester && !!form.academic_year,
  })
  const suggestions = catalog
    .filter((s) => sectionIds.includes(s.id) && (s.suggested_labboy_slots ?? 0) > 0)
    .map((s) => ({ sec: s.section ?? 0, n: s.suggested_labboy_slots as number }))
  const suggestedMax = suggestions.reduce((m, s) => Math.max(m, s.n), 0)
  // เพดานที่ทุก section ที่เลือกรับได้ = ค่าสูตรที่น้อยที่สุด (0 = ไม่มีเพดาน)
  const slotCap = suggestions.reduce((m, s) => (m === 0 ? s.n : Math.min(m, s.n)), 0)
  const suggestionKey = suggestions.map((s) => `${s.sec}:${s.n}`).join(',')

  // ยังไม่ได้แก้ช่องเอง → เติมค่าจากสูตรให้ และให้ backend คำนวณแยกแต่ละ section
  useEffect(() => {
    if (!isOpen || editId || slotsTouched) return
    if (suggestedMax > 0) {
      // These effects initialize editable form state from the selected catalog sections.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSlotsStr(String(suggestedMax))
      setForm((f) => ({ ...f, labboy_slots: suggestedMax, auto_labboy_slots: true }))
    } else {
      setForm((f) => ({ ...f, auto_labboy_slots: false }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editId, slotsTouched, suggestionKey])

  useEffect(() => {
    if (isOpen) {
      // This effect resets the editable form state when the modal opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInitialDeadline(editId ? form.deadline ?? '' : '')
      setSlotsTouched(false)
      if (editId) {
        setSlotsStr(form.labboy_slots !== undefined && form.labboy_slots !== null ? String(form.labboy_slots) : '')
      } else {
        setSlotsStr(form.labboy_slots > 0 ? String(form.labboy_slots) : '')
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editId])

  const handleSlotsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    // Strip everything except digits: no '-', '+', '.', 'e', etc.
    const sanitized = raw.replace(/[^0-9]/g, '')
    setSlotsStr(sanitized)
    setSlotsTouched(true)
    let num = sanitized === '' ? 0 : parseInt(sanitized, 10)
    if (!editId && slotCap > 0 && num > slotCap) {
      num = slotCap
      setSlotsStr(String(slotCap))
    }
    setForm(f => ({ ...f, labboy_slots: Math.max(0, num), auto_labboy_slots: false }))
  }

  const handleNonNegativeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (['-', '+', 'e', 'E', '.'].includes(e.key)) {
      e.preventDefault()
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (form.labboy_slots < 0 || missing.length > 0) {
      return
    }
    // Creating a posting: show every teaching date for a final check first.
    if (!editId) {
      setShowDatesConfirm(true)
      return
    }
    onSubmit(e)
  }

  function confirmOpen() {
    setShowDatesConfirm(false)
    onSubmit({ preventDefault() {} } as React.FormEvent)
  }

  // Creating a posting needs every field filled in; only the grade-proof
  // checkbox is optional. (Editing an existing posting keeps its old rules.)
  const missing: string[] = []
  if (!editId) {
    if (!form.code?.trim()) missing.push('รหัสวิชา')
    if (!form.title?.trim()) missing.push('ชื่อวิชา')
    if (!form.semester) missing.push('ภาคเรียน')
    if (!form.academic_year) missing.push('ปีการศึกษา')
    if (sectionIds.length === 0) missing.push('ตอนเรียน')
    if (!(Number(slotsStr) > 0)) missing.push('Lab Boy Slots')
    if (!form.deadline) missing.push('วันปิดรับสมัคร')
    if (!minGrade) missing.push('เกรดเฉลี่ยขั้นต่ำ')
  }

  // Student-filed reports switch. Only the course's instructors set it (the
  // server refuses admin), so admin does not see it. When editing, the
  // current value is loaded once per opening; gcTime 0 so a reopen never
  // starts from a stale cached value.
  const { user } = useAuth()
  const canSetPeerReports = user?.role !== 'admin'
  const { data: peerSetting, isFetching: peerFetching } = useQuery({
    queryKey: ['peer-report-setting', editId],
    queryFn: () => reportsApi.peerReportSetting(editId as number),
    enabled: isOpen && !!editId && canSetPeerReports,
    gcTime: 0,
  })
  useEffect(() => {
    if (!isOpen || !peerSetting || peerFetching || form.peer_reports_enabled !== undefined) return
    setForm((f) => ({ ...f, peer_reports_enabled: peerSetting.allowed }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, peerSetting, peerFetching])
  const peerOn = !!form.peer_reports_enabled
  // At posting time nobody is accepted yet, so judge the group by its size:
  // accepted Lab Boys when editing, otherwise the slots asked for.
  const peerMin = peerSetting?.min_required ?? 6
  const groupSize = editId && peerSetting ? Math.max(peerSetting.accepted_count, Number(slotsStr) || 0) : Number(slotsStr) || 0
  const smallGroup = groupSize > 0 && groupSize < peerMin

  const today = todayBangkok()
  const minDeadline = initialDeadline && initialDeadline < today ? initialDeadline : today

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editId ? `แก้ไขวิชา — ${form.code}` : 'สร้างประกาศรับสมัคร'}
      size="lg"
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        <FormSection title="ข้อมูลวิชา">
          <div className={editId ? 'course-form-row' : undefined}>
            <CourseCodeAutocomplete
              value={form.code}
              onChange={(v) => { setForm(f => ({ ...f, code: v })); setSectionIds([]) }}
              onSelect={(c) => {
                setForm(f => ({
                  ...f,
                  code: c.code,
                  title: c.title,
                  semester: c.semester,
                  academic_year: c.academic_year,
                }))
                setSectionIds([])
              }}
              disabled={!!editId}
            />
            {editId && (
              <Input label="ปีการศึกษา *" type="number" min="0" value={form.academic_year} onChange={set('academic_year')} onKeyDown={handleNonNegativeKeyDown} required />
            )}
          </div>
          <Input label="ชื่อวิชา *" value={form.title} onChange={set('title')} placeholder="การโปรแกรมคอมพิวเตอร์" required />
          {editId ? (
            <Select label="ภาคเรียน" value={form.semester} onChange={set('semester')}
              options={[{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }]} />
          ) : (
            <div className="course-form-row">
              <Select
                label="ภาคเรียน *"
                value={form.semester}
                onChange={(e) => { set('semester')(e); setSectionIds([]) }}
                options={[{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }]}
              />
              <Input
                label="ปีการศึกษา *"
                type="number"
                min="0"
                value={form.academic_year}
                onChange={(e) => { set('academic_year')(e); setSectionIds([]) }}
                onKeyDown={handleNonNegativeKeyDown}
                required
              />
            </div>
          )}
        </FormSection>

        <FormSection title="ตอนเรียนและตารางสอน">
          {editId ? (
            // Editing one existing, already-open section — Sec/เวลาเรียนมาจากไฟล์นำเข้า
            // เสมอ แสดงเป็นข้อมูลอย่างเดียว แก้ไขไม่ได้ เพื่อลดโอกาสพิมพ์ผิด
            <div className="course-form-row course-form-row--wide">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-700)', marginBottom: 5 }}>Sec</div>
                <div style={{ fontSize: 14, color: 'var(--ink-900)', padding: '9px 12px', background: 'var(--bg)', borderRadius: 'var(--radius-input)' }}>
                  {editSectionLabel?.replace(/^Sec /, '') || form.section || '—'}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-700)', marginBottom: 5 }}>วันและเวลาสอน</div>
                <div style={{ fontSize: 14, color: 'var(--ink-900)', padding: '9px 12px', background: 'var(--bg)', borderRadius: 'var(--radius-input)', whiteSpace: 'pre-line' }}>
                  {formatSchedule(form.schedule) || '—'}
                </div>
              </div>
            </div>
          ) : form.code && form.semester && form.academic_year ? (
            <SectionCatalogPicker
              code={form.code}
              semester={form.semester}
              academicYear={form.academic_year}
              selectedIds={sectionIds}
              onChange={setSectionIds}
            />
          ) : (
            <div style={{ fontSize: 13, color: 'var(--ink-500)' }}>
              เลือกรหัสวิชาก่อน แล้วจึงเลือกตอนเรียนและวัน–เวลาสอนจากตารางที่นำเข้า
            </div>
          )}
        </FormSection>

        <FormSection title="เงื่อนไขการสมัคร">
          <div className="course-form-row">
            {/* A text box, not type="number": React does not always write the
                sanitized value back into a number input, so "-1" stayed on screen. */}
            <Input
              label="Lab Boy Slots (คน) *"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              placeholder="เช่น 2"
              value={slotsStr}
              onChange={handleSlotsChange}
              onKeyDown={handleNonNegativeKeyDown}
              required
              hint={!editId && suggestions.length > 0
                ? `สูงสุดตามสูตร: ${suggestions.map((s) => `${s.sec ? `Sec ${s.sec} ` : ''}${s.n} คน`).join(' · ')}`
                : undefined}
            />
            <Input label={editId ? 'วันปิดรับสมัคร' : 'วันปิดรับสมัคร *'} type="date" min={minDeadline} value={form.deadline ?? ''} onChange={set('deadline')} required={!editId} />
          </div>
          {editId && (
            <Select label="สถานะ" value={form.status ?? 'draft'} onChange={set('status')}
              options={[{ value: 'draft', label: 'ร่าง' }, { value: 'open', label: 'เปิดรับสมัคร' }, { value: 'closing_soon', label: 'ใกล้ปิด' }, { value: 'closed', label: 'ปิดรับ' }]} />
          )}
          <Select label={editId ? 'เกรดเฉลี่ยขั้นต่ำ' : 'เกรดเฉลี่ยขั้นต่ำ *'} value={minGrade} onChange={(e) => setMinGrade(e.target.value)} options={GRADE_OPTIONS} required={!editId}
            hint="ผู้สมัครต้องมีเกรดเฉลี่ยไม่ต่ำกว่าเกณฑ์ที่กำหนด" />

          <div
            title="นักศึกษาต้องแนบรูปเกรด (เช่น ภาพจาก MyReg) ตอนสมัคร แทนการกรอกเกรดเอง"
            style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: '10px 12px', borderRadius: 10,
              border: form.require_grade_proof ? '2px solid var(--primary)' : '1.5px solid var(--line)',
              background: form.require_grade_proof ? 'var(--primary-50)' : 'var(--bg-card)',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div id="grade-proof-label" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-900)' }}>ต้องแนบรูปภาพเกรดยืนยัน</div>
              <div id="grade-proof-desc" style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 2 }}>เช่น ภาพเกรดจาก MyReg</div>
            </div>
            <ToggleSwitch
              checked={!!form.require_grade_proof}
              onChange={(v) => setForm(f => ({ ...f, require_grade_proof: v }))}
              labelledBy="grade-proof-label"
              describedBy="grade-proof-desc"
            />
          </div>

          {canSetPeerReports && (
            <div style={{
              padding: '10px 12px', borderRadius: 10,
              border: peerOn ? '2px solid var(--primary)' : '1.5px solid var(--line)',
              background: peerOn ? 'var(--primary-50)' : 'var(--bg-card)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div id="peer-report-label" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-900)' }}>เปิดให้ Lab Boy รายงานพฤติกรรมกันเอง</div>
                  <div id="peer-report-desc" style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 2 }}>
                    รายงานจากนักศึกษาจะมีผลเมื่ออาจารย์ยืนยันเท่านั้น · ปิดภายหลังได้ รายงานที่ส่งมาแล้วยังตรวจสอบได้
                  </div>
                </div>
                <ToggleSwitch
                  checked={peerOn}
                  onChange={(v) => setForm((f) => ({ ...f, peer_reports_enabled: v }))}
                  labelledBy="peer-report-label"
                  describedBy="peer-report-desc"
                  disabled={!!editId && peerFetching && form.peer_reports_enabled === undefined}
                />
              </div>
              {peerOn && (
                <div role="note" style={{
                  marginTop: 10, fontSize: 12, lineHeight: 1.6, borderRadius: 8, padding: '8px 10px',
                  ...(smallGroup
                    ? { background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }
                    : { background: 'var(--bg-card)', border: '1px solid var(--line)', color: 'var(--ink-600)' }),
                }}>
                  <strong>หมายเหตุ:</strong> ระบบจะไม่แสดงชื่อผู้รายงานให้นักศึกษาที่ถูกรายงานเห็น แต่หากรายวิชามี Lab Boy จำนวนน้อย นักศึกษาที่ถูกรายงานอาจคาดเดาได้ว่าใครเป็นผู้รายงาน
                  {smallGroup && ` — รายวิชานี้มี Lab Boy ${groupSize} คน (น้อยกว่า ${peerMin} คน) จึงมีโอกาสนี้สูง`}
                </div>
              )}
            </div>
          )}

        </FormSection>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
          {missing.length > 0 && (
            <span style={{ fontSize: 12, color: 'var(--ink-500)', marginRight: 'auto' }}>
              ยังขาด: {missing.join(', ')}
            </span>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" loading={loading} disabled={missing.length > 0}>
            {editId ? 'บันทึก' : 'เปิดรับสมัคร'}
          </Button>
        </div>
      </form>
      <TeachingDatesConfirmModal
        isOpen={showDatesConfirm}
        courseIds={sectionIds}
        courseCode={form.code}
        courseTitle={form.title}
        semester={form.semester}
        loading={loading}
        onClose={() => setShowDatesConfirm(false)}
        onConfirm={confirmOpen}
      />
    </Modal>
  )
}
