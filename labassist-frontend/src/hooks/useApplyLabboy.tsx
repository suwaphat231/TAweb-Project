import { useState, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { studentApi } from '../services/api'
import { Modal } from '../components/ui/Modal'
import { Select } from '../components/ui/Select'
import { Button } from '../components/ui/Button'
import { useToast } from '../hooks/useToast'
import { GRADE_OPTIONS } from '../utils/grades'
import { cleanCourseTitle } from '../utils/courseTitle'
import { getAppliedSections, groupSectionsByTime, timeOptionSecLabel, type CourseGroup } from '../utils/courseGrouping'
import { formatSchedule } from '../utils/schedule'
import { termLabel } from '../utils/termSchedule'

// The shared list starts with a "-" (no grade) entry for instructors' minimum
// grade; students must pick a real grade, so swap it for a prompt.
const STUDENT_GRADE_OPTIONS = [{ value: '', label: '— เลือกเกรด —' }, ...GRADE_OPTIONS.filter((o) => o.value)]

const MAX_FILE_SIZE = 5 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png']

// Shared "สมัคร Lab Boy" modal flow (pick one or more times, the grade the
// student got in the course — required — then confirm) so any page showing a CourseCard — the apply-to-courses page and
// the student home dashboard alike — can open the same modal via onApply.
export function useApplyLabboy() {
  const [applyTarget, setApplyTarget] = useState<CourseGroup | null>(null)
  // One section id per picked time — a student may apply to several times
  // of the same course, each becoming its own application.
  const [selectedSectionIds, setSelectedSectionIds] = useState<number[]>([])
  // Sections already applied to when the modal opened; they stay listed but
  // can't be picked again.
  const [appliedIds, setAppliedIds] = useState<Set<number>>(new Set())
  const [grade, setGrade] = useState('')
  // Show the "required" error only after the student tries to submit.
  const [gradeTouched, setGradeTouched] = useState(false)
  const [gradeProofFile, setGradeProofFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  // Progress of a multi-time submission keyed by course_id, so a retry after
  // a partial failure doesn't re-apply what already went through: an app id
  // means the application exists but its grade-proof upload is still owed,
  // null means that section is fully done.
  const submittedRef = useRef<Map<number, number | null>>(new Map())
  const qc = useQueryClient()
  const showToast = useToast()

  const { data: myApps = [] } = useQuery({
    queryKey: ['my-applications'],
    queryFn: studentApi.applications,
  })

  // Grades the student submitted on the grade-check page, keyed by course code.
  const { data: profile } = useQuery({
    queryKey: ['student-profile'],
    queryFn: studentApi.profile,
  })

  const applyMutation = useMutation({
    mutationFn: async (vars: { course_ids: number[]; grade: string; gradeProofFile: File | null }) => {
      let ocrWarning: string | undefined
      for (const course_id of vars.course_ids) {
        const prior = submittedRef.current.get(course_id)
        if (prior === null) continue
        let appId = prior
        if (appId === undefined) {
          const app = await studentApi.apply({ course_id, role_applied: 'labboy', grade: vars.grade })
          appId = app.id
          // Record before the upload so a failed upload is retried alone.
          submittedRef.current.set(course_id, vars.gradeProofFile ? appId : null)
        }
        if (vars.gradeProofFile) {
          const result = await studentApi.uploadGradeProof(appId, vars.gradeProofFile)
          submittedRef.current.set(course_id, null)
          if (result && typeof result === 'object' && 'ocr_warning' in result) {
            ocrWarning = (result as { ocr_warning: string }).ocr_warning
          }
        }
      }
      return { ocrWarning, count: vars.course_ids.length }
    },
    onSuccess: ({ ocrWarning, count }) => {
      const code = applyTarget?.code ?? ''
      if (ocrWarning) {
        showToast(ocrWarning, 'warning')
      } else {
        showToast(`ส่งใบสมัคร Lab Boy วิชา ${code}${count > 1 ? ` ${count} ช่วงเวลา` : ''} เรียบร้อย รออาจารย์พิจารณา`, 'success')
      }
      setApplyTarget(null)
      setSelectedSectionIds([])
      setGrade('')
      setGradeProofFile(null)
      submittedRef.current = new Map()
    },
    // Refresh even after a partial failure so cards reflect what went through.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['my-applications'] })
      qc.invalidateQueries({ queryKey: ['student-dashboard'] })
      // A grade read from an attached image is kept on the grade-check page.
      qc.invalidateQueries({ queryKey: ['student-profile'] })
    },
    onError: (err: { response?: { data?: { error?: string }; status?: number } }) => {
      showToast(err?.response?.data?.error ?? 'เกิดข้อผิดพลาด กรุณาลองใหม่', 'error')
    },
  })

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null
    if (file) {
      if (file.size > MAX_FILE_SIZE) {
        setFileError('ไฟล์ต้องมีขนาดไม่เกิน 5MB')
        setGradeProofFile(null)
        e.target.value = ''
        return
      }
      if (!ALLOWED_TYPES.includes(file.type)) {
        setFileError('รองรับเฉพาะไฟล์ .jpg และ .png')
        setGradeProofFile(null)
        e.target.value = ''
        return
      }
    }
    setFileError(null)
    setGradeProofFile(file)
  }

  function openApply(group: CourseGroup) {
    setGrade('')
    setGradeTouched(false)
    setGradeProofFile(null)
    setFileError(null)
    submittedRef.current = new Map()
    setAppliedIds(new Set(getAppliedSections(group, myApps).map((s) => s.id)))
    // With several times to choose from the student ticks them explicitly;
    // a single-time posting is preselected as before.
    const options = groupSectionsByTime(group.sections)
    setSelectedSectionIds(options.length === 1 && group.sections[0] ? [group.sections[0].id] : [])
    setApplyTarget(group)
  }

  function toggleSection(id: number) {
    setSelectedSectionIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  function confirmApply() {
    if (selectedSectionIds.length === 0) return
    if (scheduleMissing) return
    const finalGrade = storedGrade ?? grade
    if (!finalGrade) {
      setGradeTouched(true)
      return
    }
    if (requireGradeProof && !gradeProofFile) return
    if (fileError) return
    applyMutation.mutate({ course_ids: selectedSectionIds, grade: finalGrade, gradeProofFile: requireGradeProof ? gradeProofFile : null })
  }

  const selectedSections = applyTarget?.sections.filter((s) => selectedSectionIds.includes(s.id)) ?? []
  // Single-time postings show that one section's schedule/conflict inline.
  const selectedSection = selectedSections.length === 1 ? selectedSections[0] : null
  const timeOptions = applyTarget ? groupSectionsByTime(applyTarget.sections) : []
  // On postings that require grade proof, a grade already submitted on the
  // grade-check page is used as is; otherwise the student attaches an image.
  const storedGrade = applyTarget?.sections.some((s) => s.require_grade_proof)
    ? profile?.transcript_grades?.[applyTarget.code] || undefined
    : undefined
  const requireGradeProof = !storedGrade && selectedSections.some((s) => s.require_grade_proof)
  // A posting's sections share one term; the student needs a schedule for it.
  const scheduleMissing = !!applyTarget?.sections.some((s) => s.schedule_missing)
  const targetTerm = applyTarget?.sections[0] ? termLabel(applyTarget.sections[0].semester) : ''

  const modal = (
    <Modal
      isOpen={!!applyTarget}
      onClose={() => setApplyTarget(null)}
      title={`สมัคร Lab Boy — ${applyTarget?.code ?? ''}`}
      size="sm"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {applyTarget && (
          <div style={{ padding: '14px 16px', borderRadius: 10, background: 'var(--primary-50)' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-900)', lineHeight: 1.45 }}>{cleanCourseTitle(applyTarget.title)}</div>
            {applyTarget.english_title && (
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-500)', textTransform: 'uppercase', letterSpacing: '.03em', marginTop: 2 }}>
                {applyTarget.english_title}
              </div>
            )}
            <dl className="apply-facts">
              <dt>ผู้สอน</dt>
              <dd>{applyTarget.instructor_name}</dd>
              {timeOptions.length <= 1 && selectedSection?.schedule && (
                <>
                  <dt>เวลาเรียน</dt>
                  <dd style={{ whiteSpace: 'pre-line' }}>{formatSchedule(selectedSection.schedule)}</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {scheduleMissing && (
          <div style={{ padding: '12px 14px', borderRadius: 8, background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: 13 }}>
            กรุณากรอกและบันทึกตารางเรียน{targetTerm}ในหน้าโปรไฟล์ก่อนสมัครวิชานี้
            <a href="/student/profile" style={{ display: 'inline-block', marginTop: 6, color: 'var(--primary)', fontWeight: 700 }}>
              ไปกรอกตารางเรียน
            </a>
          </div>
        )}

        {timeOptions.length > 1 ? (
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-700)', marginBottom: 8 }}>
              เลือกช่วงเวลาที่ว่าง <span style={{ fontWeight: 400, color: 'var(--ink-400)' }}>(เลือกได้มากกว่า 1 ช่วงเวลา)</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {timeOptions.map((opt) => {
                // Secs merged into one time keep their own slot counts; the
                // application goes to the first sec at this time with room.
                const sectionFull = (s: (typeof opt.sections)[number]) => s.labboy_slots > 0 && s.labboy_accepted >= s.labboy_slots
                const target = opt.sections.find((s) => !sectionFull(s) && !s.conflict_day)
                const isApplied = opt.sections.some((s) => appliedIds.has(s.id))
                const isFull = !isApplied && opt.sections.every(sectionFull)
                const isConflict = !isApplied && !isFull && !target && opt.sections.some((s) => !!s.conflict_day)
                const isDisabled = isApplied || !target
                const selectedId = opt.sections.find((s) => selectedSectionIds.includes(s.id))?.id
                const isSelected = selectedId !== undefined
                const accepted = opt.sections.reduce((n, s) => n + s.labboy_accepted, 0)
                const slots = opt.sections.reduce((n, s) => n + s.labboy_slots, 0)
                const secLabel = timeOptionSecLabel(opt)
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={isDisabled}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (selectedId !== undefined) toggleSection(selectedId)
                      else if (target) toggleSection(target.id)
                    }}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: isSelected ? '2px solid var(--primary)' : isConflict ? '1.5px solid var(--amber)' : '1.5px solid var(--line)',
                      background: isSelected ? 'var(--primary-50)' : isConflict ? 'var(--amber-bg)' : isFull || isApplied ? '#F5F5F5' : '#fff',
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                      textAlign: 'left',
                      opacity: isFull || isApplied ? 0.6 : 1,
                      transition: 'border .15s, background .15s',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <span style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <input type="checkbox" checked={isSelected || isApplied} disabled={isDisabled} readOnly tabIndex={-1} style={{ marginTop: 2, pointerEvents: 'none' }} />
                        <span style={{ fontSize: 13, fontWeight: 700, color: isSelected ? 'var(--primary)' : isConflict ? 'var(--amber)' : 'var(--ink-900)', whiteSpace: 'pre-line' }}>
                          {formatSchedule(opt.schedule) || secLabel}
                        </span>
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--ink-500)', flexShrink: 0 }}>{accepted} / {slots} คน</span>
                    </div>
                    <div style={{ fontSize: 12, color: isConflict ? 'var(--amber)' : 'var(--ink-500)', marginTop: 2, paddingLeft: 21 }}>
                      {!!opt.schedule && secLabel}
                      {isApplied && <span style={{ marginLeft: 6, color: 'var(--green)' }}>สมัครแล้ว</span>}
                      {isFull && <span style={{ marginLeft: 6, color: 'var(--red)' }}>เต็มแล้ว</span>}
                      {isConflict && <span style={{ marginLeft: 6 }}>ชนตาราง</span>}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ) : selectedSection?.conflict_day ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--amber)', fontWeight: 600,
            padding: '8px 12px', background: 'var(--amber-bg)', borderRadius: 8 }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            ชนกับช่วงเวลาที่ติดเรียน ไม่สามารถสมัครได้
          </div>
        ) : null}

        {storedGrade ? (
          <div style={{ padding: '12px 14px', borderRadius: 8, background: 'var(--green-bg)', fontSize: 13, color: 'var(--ink-700)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-500)', marginBottom: 4 }}>เกรดที่เคยได้ในวิชานี้</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--ink-900)' }}>{storedGrade}</div>
            <div style={{ marginTop: 4 }}>ดึงจากใบเกรดที่ยื่นไว้ในหน้าตรวจสอบเกรด ไม่ต้องแนบรูปภาพเกรดเพิ่ม</div>
          </div>
        ) : (
        <Select
          label="เกรดที่เคยได้ในวิชานี้ *"
          value={grade}
          onChange={(e) => setGrade(e.target.value)}
          onBlur={() => setGradeTouched(true)}
          options={STUDENT_GRADE_OPTIONS}
          required
          aria-required="true"
          error={gradeTouched && !grade ? 'กรุณาเลือกเกรดที่เคยได้ในวิชานี้' : undefined}
          hint="อาจารย์ใช้เกรดนี้ตรวจกับเกรดขั้นต่ำของวิชา"
        />
        )}

        {requireGradeProof && (
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-700)', marginBottom: 6 }}>แนบรูปภาพเกรด *</div>
            <label className={`apply-upload${fileError ? ' is-error' : ''}`}>
              <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={handleFileChange} />
              <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)', maxWidth: '100%', overflowWrap: 'anywhere' }}>
                {gradeProofFile ? gradeProofFile.name : 'เลือกรูปภาพ'}
              </span>
              <span style={{ fontSize: 12, color: 'var(--ink-500)' }}>
                {gradeProofFile ? 'กดเพื่อเปลี่ยนรูป' : '.jpg หรือ .png ไม่เกิน 5MB · เช่น ภาพจาก MyReg'}
              </span>
            </label>
            {fileError && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>{fileError}</div>}
            <div style={{ fontSize: 12, color: 'var(--ink-500)', marginTop: 8, lineHeight: 1.6 }}>
              วิชานี้ต้องแนบเพื่อยืนยันเกรด เกรดที่ระบบอ่านได้จะถูกเก็บไว้ ครั้งหน้าไม่ต้องแนบซ้ำ
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 16, borderTop: '1px solid var(--line)' }}>
          <Button variant="ghost" onClick={() => setApplyTarget(null)}>ยกเลิก</Button>
          <Button
            onClick={confirmApply}
            loading={applyMutation.isPending}
            disabled={scheduleMissing || selectedSectionIds.length === 0 || selectedSections.some((s) => !!s.conflict_day) || (requireGradeProof && !gradeProofFile) || !!fileError}
          >
            ยืนยันสมัคร{selectedSectionIds.length > 1 ? ` (${selectedSectionIds.length} ช่วงเวลา)` : ''}
          </Button>
        </div>
      </div>
    </Modal>
  )

  return { openApply, modal }
}
