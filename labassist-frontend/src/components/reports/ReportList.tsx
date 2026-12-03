import { useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { FilterChips } from '../ui/FilterChips'
import { Skeleton } from '../ui/Skeleton'
import { Button } from '../ui/Button'
import { ErrorState } from '../ui/ErrorState'
import { ReportStatusBadge } from './ReportStatusBadge'
import { selectedShown } from './selection'
import { categoryLabel, categoryOptions, formatDate } from './reportLabels'
import type { LabBoyReport, ReportListParams, ReportPage, ReportCategory } from '../../types'
import { DateInput } from '../ui/DateInput'

const PAGE_SIZE = 20

const controlStyle: React.CSSProperties = {
  height: 38, padding: '0 10px', border: '1px solid var(--line)', borderRadius: 'var(--radius-input)',
  fontSize: 13, color: 'var(--ink-900)', outline: 'none', background: '#fff',
}

interface Props {
  queryKey: string
  fetchPage: (params: ReportListParams) => Promise<ReportPage>
  /** Status chips; value may be a comma-separated list. */
  statusOptions: { value: string; label: string }[]
  courseOptions?: { value: number; label: string }[]
  showSearch?: boolean
  showReporter?: boolean
  showStudent?: boolean
  emptyText: string
  toolbarExtra?: ReactNode
  /** Turns on checkboxes for CONFIRMED rows and renders the action for them. */
  selectionAction?: (ids: number[]) => ReactNode
}

// ReportList is the shared, server-paginated report table used by the
// instructor, reviewer and student pages. Filtering happens on the server so
// pages and totals stay correct.
export function ReportList({
  queryKey, fetchPage, statusOptions, courseOptions, showSearch = true,
  showReporter, showStudent = true, emptyText, toolbarExtra,
  selectionAction,
}: Props) {
  const navigate = useNavigate()
  const [status, setStatus] = useState(statusOptions[0]?.value ?? '')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<ReportCategory | ''>('')
  const [courseId, setCourseId] = useState(0)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)

  const params: ReportListParams = {
    status, q: search.trim(), category, course_id: courseId, date_from: dateFrom, date_to: dateTo,
    page, limit: PAGE_SIZE,
  }
  const { data, isLoading, isError, refetch, isPlaceholderData } = useQuery({
    queryKey: [queryKey, params],
    queryFn: () => fetchPage(params),
    placeholderData: keepPreviousData,
  })
  const rows = data?.data ?? []
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const [selected, setSelected] = useState<Set<number>>(new Set())
  const clearable = rows.filter((r) => r.status === 'CONFIRMED').map((r) => r.id)
  const picked = selectedShown(rows, selected)
  function toggle(id: number) {
    const next = new Set(picked)
    if (!next.delete(id)) next.add(id)
    setSelected(next)
  }
  // A selection never survives a change of what is on screen.
  function goTo(p: number) { setPage(p); setSelected(new Set()) }

  // Any filter change goes back to the first page.
  function withReset<T>(set: (v: T) => void) {
    return (v: T) => { set(v); goTo(1) }
  }

  const hasFilters = !!(search || category || courseId || dateFrom || dateTo)
  function clearFilters() {
    setSearch(''); setCategory(''); setCourseId(0); setDateFrom(''); setDateTo(''); goTo(1)
  }
  const showToolbar = statusOptions.length > 1 || !!toolbarExtra

  // คอลัมน์: คนที่ถูกรายงานมาก่อน → วิชา → เรื่อง → (ผู้รายงาน) → วันที่ → สถานะ
  const headers = [
    ...(selectionAction ? [(
      <input type="checkbox" aria-label="เลือกทั้งหมด" disabled={isPlaceholderData || clearable.length === 0}
        checked={clearable.length > 0 && picked.length === clearable.length}
        onChange={(e) => setSelected(new Set(e.target.checked ? clearable : []))} />
    )] : []),
    ...(showStudent ? ['นักศึกษา'] : []), 'รายวิชา', 'เรื่องที่รายงาน',
    ...(showReporter ? ['ผู้รายงาน'] : []), 'วันที่เกิดเหตุ', 'สถานะ', '',
  ]

  return (
    <div>
      {showToolbar && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          {statusOptions.length > 1 && <FilterChips options={statusOptions} value={status} onChange={withReset(setStatus)} />}
          <div style={{ flex: 1 }} />
          {toolbarExtra}
        </div>
      )}

      {/* ตัวกรอง */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        {showSearch && (
          <label style={{ position: 'relative', flex: '1 1 220px', maxWidth: 300 }}>
            <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-400)' }}>
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              value={search}
              onChange={(e) => withReset(setSearch)(e.target.value)}
              placeholder="ค้นหาชื่อหรือรหัสนักศึกษา"
              aria-label="ค้นหานักศึกษา"
              style={{ ...controlStyle, width: '100%', paddingLeft: 32, boxSizing: 'border-box' }}
            />
          </label>
        )}
        <select aria-label="ประเภทเหตุการณ์" value={category} onChange={(e) => withReset(setCategory)(e.target.value as ReportCategory | '')} style={controlStyle}>
          <option value="">ทุกเรื่อง</option>
          {categoryOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {courseOptions && courseOptions.length > 0 && (
          <select aria-label="รายวิชา" value={courseId} onChange={(e) => withReset(setCourseId)(Number(e.target.value))} style={{ ...controlStyle, maxWidth: 260 }}>
            <option value={0}>ทุกรายวิชา</option>
            {courseOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ink-500)' }}>
          <DateInput aria-label="ตั้งแต่วันที่" value={dateFrom} onChange={(e) => withReset(setDateFrom)(e.target.value)} style={controlStyle} />
          <span aria-hidden>–</span>
          <DateInput aria-label="ถึงวันที่" value={dateTo} onChange={(e) => withReset(setDateTo)(e.target.value)} style={controlStyle} />
        </div>
        {hasFilters && (
          <button type="button" onClick={clearFilters} style={{
            border: 'none', background: 'none', cursor: 'pointer', padding: '6px 4px',
            fontSize: 13, fontWeight: 600, color: 'var(--primary)',
          }}>
            ล้างตัวกรอง
          </button>
        )}
      </div>

      {selectionAction && <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>{selectionAction(picked)}</div>}

      {isError ? (
        <ErrorState onRetry={() => refetch()} />
      ) : (
        <div style={{ background: '#fff', borderRadius: 12, overflow: 'auto', border: '1px solid var(--line)' }}>
          <table className="report-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i} scope="col" style={{
                    padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600,
                    color: 'var(--ink-400)', whiteSpace: 'nowrap', borderBottom: '1px solid var(--line)',
                    width: h === '' ? 40 : undefined,
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={headers.length} style={{ padding: 24 }}><Skeleton lines={4} height={14} /></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={headers.length} style={{ padding: '56px 24px', textAlign: 'center', fontSize: 14, color: 'var(--ink-400)' }}>
                  {hasFilters ? 'ไม่พบรายการที่ตรงกับตัวกรอง' : emptyText}
                </td></tr>
              ) : rows.map((r: LabBoyReport) => (
                <tr key={r.id}
                  tabIndex={0}
                  aria-label={`เปิดรายงานของ ${r.student_name}`}
                  onClick={() => navigate(`/reports/${r.id}`)}
                  onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/reports/${r.id}`) }}
                >
                  {selectionAction && (
                    <td onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      {r.status === 'CONFIRMED' && (
                        <input type="checkbox" aria-label={`เลือกรายงานของ ${r.student_name}`}
                          disabled={isPlaceholderData} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                      )}
                    </td>
                  )}
                  {showStudent && (
                    <td>
                      <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-900)' }}>{r.student_name}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-400)', fontVariantNumeric: 'tabular-nums' }}>{r.student_code || '—'}</div>
                    </td>
                  )}
                  <td>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-900)' }}>
                      {r.course_code}
                      {r.course_section ? <span style={{ color: 'var(--ink-400)', fontWeight: 400 }}> · Sec {r.course_section}</span> : null}
                    </div>
                    <div style={{ color: 'var(--ink-500)', fontSize: 12, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.course_title}</div>
                  </td>
                  <td style={{ fontSize: 13, color: 'var(--ink-700)', maxWidth: 240 }}>{categoryLabel[r.category]}</td>
                  {showReporter && <td style={{ fontSize: 13, color: 'var(--ink-600)' }}>{r.reporter_name}</td>}
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ fontSize: 13, color: 'var(--ink-900)' }}>{formatDate(r.incident_date)}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-400)' }}>อัปเดต {formatDate(r.updated_at)}</div>
                  </td>
                  <td>
                    <ReportStatusBadge status={r.status} />
                  </td>
                  <td aria-hidden style={{ color: 'var(--ink-400)', textAlign: 'right' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 12, fontSize: 13, color: 'var(--ink-500)' }}>
          <span>ทั้งหมด {total} รายการ</span>
          {pages > 1 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => goTo(page - 1)}>ก่อนหน้า</Button>
              <span>หน้า {page} / {pages}</span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => goTo(page + 1)}>ถัดไป</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
