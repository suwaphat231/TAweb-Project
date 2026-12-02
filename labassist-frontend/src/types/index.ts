export type UserRole = 'student' | 'instructor' | 'staff' | 'admin'
export type ApplicationStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn'
export type CourseStatus = 'open' | 'closing_soon' | 'closed' | 'draft' | 'archived'

export interface User {
  id: number
  username: string
  full_name: string
  full_name_en?: string
  /** Student's Thai title: 'นาย' | 'นางสาว'; '' until chosen. */
  name_prefix?: string
  /** name_prefix + ' ' + full_name, as the backend prints it ("นาย สมชาย ใจดี"). */
  display_name?: string
  avatar_url?: string
  email: string
  role: UserRole
  student_id?: string
  google_sub?: string
  gpa?: number
  faculty?: string
  year?: number
  /** Student's contact number, digits only. */
  phone?: string
  is_active: boolean
  /** False for accounts that have only signed in with Google. */
  has_password?: boolean
  created_at: string
  transcript_grades?: Record<string, string>
  /** Course names for transcript_grades, keyed by course code. */
  transcript_course_titles?: Record<string, string>
  /** Admin user list only, students only: status OCR read off the REG profile card (null = unread / not uploaded). */
  ocr_student_status?: string | null
  /** Admin user list only, students only: a REG profile card image was uploaded. */
  has_reg_card?: boolean
  /** Admin user list only, students only: national ID entered by an admin, all but the last 3 digits hidden. */
  national_id_masked?: string
  /** Admin user list only, students only: birth date (YYYY-MM-DD) entered by an admin. */
  birth_date?: string
  transcript_status?: 'pass' | 'needs_review' | 'fail'
  transcript_message?: string
  transcript_confidence?: number
  transcript_updated_at?: string
  /** What OCR originally read, keyed by course code — differs from transcript_grades where the student corrected it. */
  transcript_ocr_grades?: Record<string, string>
  /** Set once the student has checked the grades from the latest upload. */
  transcript_confirmed_at?: string
  /** Courses added after the grades were confirmed (read from a grade image attached to an application), keyed by code — only these still need checking. */
  transcript_pending_grades?: Record<string, string>
}

/** One course from the core_courses catalog paired with the grade OCR read. */
export interface CourseGrade {
  code: string
  title: string
  /** Absent when found is false. */
  grade?: string
  found: boolean
}

/** One row from GET /admin/core-courses — the department's required-course
 *  reference list (used for OCR transcript matching), not an imported class
 *  posting. */
export interface CoreCourse {
  id: number
  program: 'IT' | 'CS'
  code: string
  title: string
  credits?: string
}

/** A grade sheet the student uploaded for OCR (file fetched separately). */
export interface TranscriptImage {
  id: number
  file_name: string
  content_type: string
  uploaded_at: string
}

/** A background OCR upload that is still running or that failed. */
export interface OcrJobState {
  status: 'processing' | 'failed'
  error?: string
  started_at: string
}

export type OcrJobKind = 'transcript' | 'student_info'

/** GET /student/profile/ocr-jobs — null when nothing is pending for a kind. */
export type OcrJobs = Record<OcrJobKind, OcrJobState | null>

/** Payload of the "ocr_finished" WebSocket event. */
export interface OcrFinishedEvent {
  kind: OcrJobKind | 'calendar'
  status: 'done' | 'failed'
  error?: string
}

export interface Course {
	posting_id?: number
  id: number
  code: string
  title: string
  english_title?: string
  credits?: string
  section?: number
  /** Index of this row's meeting time within its section — each time is its own row. */
  slot?: number
  schedule?: string
  instructor_id: number | null
  instructor_name: string
  instructors_raw?: string
  applicant_count?: number
  semester: string
  academic_year: number
  labboy_slots: number
  /** สูตร: ลงทะเบียน ÷ 10 (วิชาปี 1) / ÷ 20 (ปี 2+) ปัดขึ้น; 0 = ไม่มีข้อมูล */
  suggested_labboy_slots?: number
  labboy_accepted: number
  status: CourseStatus
  deadline?: string
  description?: string
  requirements?: string
  // When true, applicants must attach an image of their grade instead of
  // just self-reporting it — set per posting by the instructor.
  require_grade_proof: boolean
  labboy_schedule_confirmed: boolean
  /** Set when the instructor confirmed the final Lab Boy roster; staff see the course only after this. */
  labboy_roster_confirmed_at?: string
  // Set by /student/courses and /student/dashboard when the course schedule
  // overlaps the student's confirmed term schedule. Empty / absent = no conflict.
  conflict_day?: string
  // Set by the same endpoints when the student hasn't saved a schedule for
  // this course's term yet — they can't apply until they do.
  schedule_missing?: boolean
  created_at: string
}

export type CourseInstructorSource = 'imported' | 'self_added'

/** One row from GET /instructor/my-courses — a course linked to the instructor
 *  via the M:N course_instructors table, with a source badge. */
export interface CourseRelation {
  id: number
  course: Course
  source: CourseInstructorSource
  created_at: string
}

export type CourseEditRequestStatus = 'pending' | 'approved' | 'rejected'

/** An instructor's proposed course details, applied only once an admin approves.
 *  The plain fields are the proposed values; old_* snapshot the course at request time. */
export interface CourseEditRequest {
  id: number
  course_id: number
  requested_by: number
  title: string
  english_title: string
  credits: string
  schedule: string
  note: string
  old_title: string
  old_english_title: string
  old_credits: string
  old_schedule: string
  status: CourseEditRequestStatus
  reject_reason?: string
  reviewed_at?: string
  created_at: string
  course_code?: string
  course_section?: number
  course_semester?: string
  course_academic_year?: number
  requester_name?: string
}

// Instructors may only change the meeting time; the name and credits stay as imported.
export interface CourseEditRequestPayload {
  schedule: string
  note: string
}

export interface LabBoyAssignment {
  course_id: number
  course_code: string
  course_title: string
  course_section: number
  course_schedule: string
  semester: string
  academic_year: number
}

export interface Notification {
  id: number
  user_id: number
  course_id?: number
  title: string
  body: string
  is_read: boolean
  created_at: string
}

export interface Application {
	posting_id?: number
	posting_active?: boolean
	withdraw_open?: boolean
  id: number
  student_id: number
  student_name: string
  student_code: string
  student_gpa: number
  student_email?: string
  student_faculty?: string
  student_year?: number
  course_id: number
  course_code: string
  course_title: string
  course_english_title?: string
  course_section?: number
  course_schedule?: string
  /** Roster and work schedule confirmed — Lab Boy reports are open for this course. */
  course_report_ready?: boolean
  role_applied: 'labboy'
  status: ApplicationStatus
  grade?: string
  has_grade_proof?: boolean
  /** Grade came from the student's grade-check transcript, standing in for a grade proof image. */
  grade_from_transcript?: boolean
  require_grade_proof?: boolean
  applied_at: string
  reviewed_at?: string
  reviewed_by_name?: string
  note?: string
  withdrawal_reason?: string
  withdraw_requested?: boolean
  withdraw_requested_at?: string
  /** Number of CONFIRMED performance reports — only set on the instructor applicants list. */
  confirmed_record_count?: number
}

export interface AuthState {
  user: User | null
  token: string | null
  isAuthenticated: boolean
  login: (token: string, user: User) => void
  logout: () => void
  setUser: (user: User) => void
}

export interface LoginCredentials {
  username: string
  password: string
}

export interface GoogleAuthPayload {
  credential: string
}

export interface ReviewPayload {
  status: 'accepted' | 'rejected'
  note?: string
}

export interface BulkReviewPayload {
  application_ids: number[]
  status: 'accepted' | 'rejected'
  note?: string
}

export interface BulkReviewResult {
  updated: number
  notified: number
  skipped_full: number
  skipped_no_proof: number
}

export interface CreateUserPayload {
  full_name: string
  full_name_en?: string
  role: UserRole
  // Student accounts only.
  name_prefix?: string
  student_id?: string
  /** 13 digits; dashes allowed. Stored encrypted, never returned in full. */
  national_id?: string
  phone?: string
  /** YYYY-MM-DD (ค.ศ.). Stored encrypted. */
  birth_date?: string
  /** Optional @silpakorn.edu address; links the account at first Google sign-in. */
  email?: string
}

export interface UpdateUserPayload {
  full_name?: string
  full_name_en?: string
  role?: UserRole
}

export interface CreateCoursePayload {
  code: string
  title: string
  semester: string
  academic_year: number
  labboy_slots: number
  /** ให้ backend ตั้งจำนวนตามสูตรของแต่ละ section เอง */
  auto_labboy_slots?: boolean
  status?: CourseStatus
  deadline?: string
  description?: string
  requirements?: string
  require_grade_proof?: boolean
  /** Course instructor's switch for student-filed Lab Boy reports (default off). */
  peer_reports_enabled?: boolean
  // Read-only, display-only — always sourced from the admin's Excel import,
  // never typed by the instructor. Only meaningful when editing one existing
  // section; opening new sections happens by picking imported rows instead.
  section?: number
  schedule?: string
  /** Registrar notation "3 (2-2-5)": total (lecture-lab-self study). */
  credits?: string
  /** One entry per section; a multi-day schedule is split into one course per day. */
  sections?: { section: number; schedule: string }[]
  // Admin-only: which instructor this manually-added course belongs to
  // (e.g. one an instructor asked for that never made it into the Excel
  // import). Ignored by the backend for non-admin callers.
  instructor_id?: number
}

export interface ApplyPayload {
  course_id: number
  role_applied: 'labboy'
  grade: string
}

export interface Transcript {
  file_name: string
  file_size: number
  uploaded_at: string
}

export interface ImportCourseResult {
  row: number
  code: string
  title: string
  instructor: string
}

export interface ImportSkippedRow {
  row: number
  reason: string
}

export interface ImportCourseFields {
  title: string
  english_title: string
  credits: string
  schedule: string
  capacity: number
  enrolled: number
  instructors_raw: string
}

export interface ImportDuplicate {
  row: number
  code: string
  section: number
  title: string
}

export interface ImportConflict {
  row: number
  course_id: number
  code: string
  section: number
  old: ImportCourseFields
  new: ImportCourseFields
  different: (keyof ImportCourseFields)[]
}

export interface ImportCoursesResponse {
  created: ImportCourseResult[]
  skipped: ImportSkippedRow[]
  duplicates: ImportDuplicate[]
  conflicts: ImportConflict[]
}

export type ReviewStatus = 'pending' | 'verified' | 'returned'
export type DocType = 'hiring_notice' | 'approval_memo' | 'lab_notice' | 'payment_evidence' | 'payment_request' | 'work_report'
export type DocStatus = 'draft' | 'pending' | 'approved' | 'generated' | 'awaiting_signature' | 'signed' | 'cancelled' | 'superseded'

export interface FormReview {
	posting_id?: number
  id: number
  course_id: number
  reviewer_id: number
  status: ReviewStatus
  note?: string
  updated_at: string
  course_code: string
  course_title: string
  section: number
  /** The meeting day/time; a section meeting on several days has one entry per day. */
  schedule?: string
  semester: string
  academic_year: number
  instructor_name: string
  labboy_slots: number
  labboy_accepted: number
  /** The instructor confirmed the final Lab Boy roster; the staff home lists only these. */
  labboy_roster_confirmed: boolean
  submitted_at: string
}

export interface WorkDaySlot {
  day: string
  time_start: string
  time_end: string
}

export interface RosterEntry {
  student_id: number
  student_name: string
  student_code: string
  hours: number
  amount: number
}

export interface DocumentPeriod {
  month: number
  year: number
}

export interface StaffDocument {
	posting_id?: number
  id: number
  name: string
  type: DocType
  course_ref: string
  course_id?: number
  staff_id: number
  status: DocStatus
  note?: string
  period?: DocumentPeriod
  session_dates?: number[]
  hours_per_session?: number
  rate?: number
  roster?: RosterEntry[]
  total_amount?: number
  work_day?: string
  work_time_start?: string
  work_time_end?: string
  work_schedule?: WorkDaySlot[]
  sessions_per_month?: number
  ref_number?: string
  prior_memo_ref?: string
  prior_memo_date?: string
  dept_head_name?: string
  dean_name?: string
  staff_officer_name?: string
  version?: number
  superseded_by_id?: number
  based_on_document_id?: number
  created_at: string
}

export interface HiringNoticePlanSnapshot {
  work_schedule: WorkDaySlot[]
  sessions_per_month: number
  rate_per_hour_baht: number
  total_valid_days: number
  can_create: boolean
  blocking_reasons: string[]
}

export interface CreateStaffDocumentPayload {
  type: DocType
  course_ref: string
  note?: string
  course_id?: number
  staff_case_id?: number
  month?: number
  year?: number
  session_dates?: number[]
  hours_per_session?: number
  rate?: number
  excluded_student_ids?: number[]
  work_day?: string
  work_time_start?: string
  work_time_end?: string
  work_schedule?: WorkDaySlot[]
  sessions_per_month?: number
  ref_number?: string
  prior_memo_ref?: string
  prior_memo_date?: string
  dept_head_name?: string
  dean_name?: string
  staff_officer_name?: string
}

export interface AdminStats {
  total_users: number
  total_students: number
  total_instructors: number
  total_courses: number
  open_courses: number
  total_applications: number
  accepted_applications: number
  pending_applications: number
}

// ─── Staff course management ──────────────────────────────────────────────────
export type CourseDocStatus = 'waiting' | 'in_progress' | 'completed'
export type DocStepStatus = 'not_reached' | 'waiting' | 'created' | 'in_review' | 'approved' | 'awaiting_signature' | 'signed' | 'completed'

export interface Instructor {
  id?: number
  name: string
  email?: string
  isMain?: boolean
}

export interface SelectedLabBoy {
  studentId: number
  studentCode: string
  studentName: string
  studentEmail?: string
}

export interface CourseOffering {
  courseId: number
  academicYear: number
  semester: string
  courseCode: string
  sectionNo: number
  courseTitle: string
  credits?: string
  schedule?: string
  room?: string
  instructors: Instructor[]
  selectedLabBoys: SelectedLabBoy[]
  labboySlots: number
  labboyAccepted: number
  docStatus: CourseDocStatus
  /** Pre-work docs (hiring_notice, approval_memo, lab_notice) signed/completed */
  preWorkCompleted: number
  preWorkTotal: number
  /** Legacy total — kept for progress bar in StaffCourseDetail header */
  completedDocs: number
  totalDocs: number
  reviewStatus: ReviewStatus
}

export interface DocumentWorkflowItem {
  step: number
  label: string
  docType: DocType | null
  status: DocStepStatus
  documentId?: number
  documentName?: string
  createdAt?: string
}

// ─── Student info OCR ────────────────────────────────────────────────────────

export interface StudentInfoDocument {
  id: number
  user_id: number
  /** REG profile-card image ('' until attached). */
  file_name: string
  ocr_student_id?: string
  ocr_full_name_th?: string
  ocr_full_name_en?: string
  ocr_education_level?: string
  ocr_curriculum?: string
  ocr_faculty?: string
  ocr_campus?: string
  ocr_student_status?: string
  confidence: number
  confirmed_at?: string
  created_at: string
  updated_at: string
}

export interface StudentInfoFieldStr {
  ocr: string | null
  current: string | null
  match: boolean
}

export interface StudentInfoComparison {
  student_id: StudentInfoFieldStr
  full_name_th: StudentInfoFieldStr
  full_name_en: StudentInfoFieldStr
  education_level: StudentInfoFieldStr
  curriculum: StudentInfoFieldStr
  faculty: StudentInfoFieldStr
  campus: StudentInfoFieldStr
  student_status: StudentInfoFieldStr
}

export interface StudentInfoUploadResult {
  document: StudentInfoDocument
  comparison: StudentInfoComparison
}

/** One time slot parsed from a class timetable image. */
export interface ScheduleSlot {
  day: string        // MON TUE WED THU FRI SAT SUN
  start_time: string // HH:MM
  end_time: string   // HH:MM
}

/** The timetable image a student attached, with the slots OCR read from it. */
export interface ClassSchedule {
  file_name: string
  slots: ScheduleSlot[]
  updated_at: string
  /** Null until the student consents; set when the image is uploaded. */
  pdpa_consent_at: string | null
}

/** Answer to uploading a timetable image. Slots are a draft for the student to check. */
export interface ClassScheduleUpload {
  id: number
  file_name: string
  updated_at: string
  slots: ScheduleSlot[]
  /** Set when OCR could not read the image; the image is still stored. */
  ocr_error?: string
}

/** Status of a student's term schedule entry. */
export type TermScheduleStatus = 'unset' | 'set' | 'no_class'

/** A student's manually-entered class schedule for one academic term. */
export interface TermSchedule {
  id?: number
  user_id?: number
  semester: string
  academic_year: number
  slots: ScheduleSlot[]
  status: TermScheduleStatus
  /** True once the term's add/drop period has ended: the schedule is read-only. */
  add_drop_closed?: boolean
  /** Last day of the add/drop period (YYYY-MM-DD), when the calendar has one. */
  add_drop_end?: string
  updated_at?: string
}

/** A distinct (semester, academic_year) pair from the courses table. */
export interface TermOption {
  semester: string
  academic_year: number
}

// ─── Staff Case workflow ──────────────────────────────────────────────────────

export type StaffCaseStatus = 'open' | 'plan_locked' | 'done'

export interface StaffCase {
  id: number
  posting_id: number
  course_id: number
  semester: string
  academic_year: number
  status: StaffCaseStatus
  labboy_count: number
  hours_per_session: number
  rate_per_hour_satang: number
  work_start_date?: string
  work_end_date?: string
  confirmed_by_instructor_at?: string
  plan_locked_at?: string
  created_by_id: number
  created_at: string
  updated_at: string
}

export interface LabBoyInfo {
  student_id: number
  student_code: string
  student_name: string
}

// CourseScheduleSlot is one parsed day-and-time slot from the course schedule string.
export interface CourseScheduleSlot {
  weekday: number    // 0=Sun 1=Mon 2=Tue 3=Wed 4=Thu 5=Fri 6=Sat
  start_time: string // HH:MM
  end_time: string   // HH:MM
}

export interface StaffCaseResponse extends StaffCase {
  course_code: string
  course_title: string
  section: number
  schedule: string
  course_schedule_slots: CourseScheduleSlot[]
  instructor_name: string
  lab_boys: LabBoyInfo[]
  next_task: string
  instructor_confirmed: boolean
}

// GroupWeekDaySlot is one day-time working slot within a ScheduleGroup.
// Multiple slots are serialised as a JSON array in ScheduleGroup.week_days_json.
export interface GroupWeekDaySlot {
  day: string        // MON TUE WED THU FRI SAT SUN
  start_time: string // HH:MM
  end_time: string   // HH:MM
}

export interface ScheduleGroup {
  id: number
  staff_case_id: number
  group_name?: string
  week_day: string
  start_time: string
  end_time: string
  // week_days_json: JSON string containing GroupWeekDaySlot[].
  // When present, use this for multi-day display; otherwise fall back to week_day/start_time/end_time.
  week_days_json?: string
  hours_per_session: number
  rate_per_hour_satang: number
  work_start_date?: string
  work_end_date?: string
  note?: string
  locked_at?: string
  locked_by_id?: number
  assigned_students: LabBoyInfo[]
  created_at: string
}

// ScheduleGroupMonth records one calendar month that a schedule group is active in.
export interface ScheduleGroupMonth {
  id: number
  schedule_group_id: number
  year: number   // CE year
  month: number  // 1–12
  month_start_date?: string // YYYY-MM-DD, overrides first day of month
  month_end_date?: string   // YYYY-MM-DD, overrides last day of month
  is_manual?: boolean
  created_at: string
}

// MonthOccurrenceSummary is the server-computed summary for one month.
export interface MonthOccurrenceSummary {
  year: number
  month: number
  total: number
  cancelled_holiday: number
  cancelled_other: number
  rescheduled: number
  valid: number
  valid_minutes: number
  valid_hours: number
  lab_boy_count: number
  rate_per_hour_baht: number
  pay_per_person_baht: number
  total_pay_baht: number
}

export type CalendarDateType = 'public_holiday' | 'university_holiday' | 'no_class' | 'case_exception' | 'makeup'
export type CalendarDateScope = 'global' | 'semester' | 'case'

export interface TeachingDate {
  date: string
  start_time: string
  end_time: string
  holiday: boolean
  holiday_name?: string
}

export interface CourseTeachingDates {
  course_id: number
  section: number
  schedule: string
  /** false when the semester open/close dates have not been set yet. */
  term_known: boolean
  /** true when the dates are the instructor's own saved plan. */
  edited: boolean
  /** Calendar holidays that stop work, to flag a day added by hand. */
  holidays: { date: string; name: string }[]
  semester: string
  academic_year: number
  /** Dates the admin's academic calendar holds for this semester (YYYY-MM-DD). */
  open_date?: string
  close_date?: string
  dates: TeachingDate[]
}

export interface CalendarDate {
  id: number
  date: string
  name: string
  date_type: CalendarDateType
  scope: CalendarDateScope
  semester?: string
  academic_year?: number
  staff_case_id?: number
  affects_work: boolean
  original_date_id?: number
  /** 'external' = imported by the holiday sync; 'manual' = made by staff. */
  source: 'manual' | 'external'
  /** Type given by the data source, e.g. substitution_holiday. */
  external_type?: string
  /** Last time the sync saw this holiday in the source. */
  synced_at?: string
  created_by_id: number
  edit_reason?: string
  created_at: string
  updated_at: string
}

export type HolidaySyncRunStatus = 'success' | 'no_data' | 'failed'

export interface HolidaySyncRun {
  id: number
  /** Calendar year (ค.ศ.). */
  year: number
  status: HolidaySyncRunStatus
  trigger: 'scheduled' | 'manual'
  message?: string
  total: number
  created: number
  updated: number
  unchanged: number
  skipped_manual: number
  skipped_deleted: number
  missing: number
  started_at: string
  finished_at: string
}

export interface HolidaySyncStatus {
  enabled: boolean
  interval_hours: number
  last_success_at: string | null
  runs: HolidaySyncRun[]
}

export type OccurrenceStatus = 'scheduled' | 'cancelled_holiday' | 'rescheduled' | 'completed' | 'absent' | 'cancelled_other'

export interface WorkOccurrence {
  id: number
  staff_case_id: number
  schedule_group_id?: number
  scheduled_date: string
  start_time: string
  end_time: string
  status: OccurrenceStatus
  calendar_date_id?: number
  rescheduled_to_date?: string
  rescheduled_to_start?: string
  rescheduled_to_end?: string
  rescheduled_from_occurrence_id?: number
  reason?: string
  actual_hours?: number
  updated_by_id?: number
  updated_at: string
  created_at: string
}

export type MonthlyPeriodStatus = 'open' | 'closed'

export interface MonthlyPeriod {
  id: number
  staff_case_id: number
  month: number
  year: number
  status: MonthlyPeriodStatus
  closed_at?: string
  closed_by_id?: number
  created_at: string
  updated_at: string
}

export interface MonthlyPeriodResponse extends MonthlyPeriod {
  total_sessions: number
  completed_sessions: number
  absent_sessions: number
  cancelled_sessions: number
  total_hours: number
  total_amount_satang: number
}

export interface StaffAuditLog {
  id: number
  staff_case_id?: number
  entity_type: string
  entity_id: number
  action: string
  actor_id: number
  actor_name?: string
  old_value?: string
  new_value?: string
  reason?: string
  created_at: string
}

export interface UpdateCasePayload {
  hours_per_session?: number
  rate_per_hour?: number
  work_start_date?: string
  work_end_date?: string
}

export interface AddScheduleGroupPayload {
  group_name?: string
  week_day?: string
  start_time?: string
  end_time?: string
  week_day_slots?: GroupWeekDaySlot[]
  hours_per_session?: number
  rate_per_hour_satang?: number
  work_start_date?: string
  work_end_date?: string
  note?: string
}

export interface UpdateScheduleGroupPayload {
  group_name?: string
  week_day?: string
  start_time?: string
  end_time?: string
  week_day_slots?: GroupWeekDaySlot[]
  hours_per_session?: number
  rate_per_hour_satang?: number
  work_start_date?: string
  work_end_date?: string
  note?: string
}

export interface AddGroupMonthPayload {
  year: number
  month: number
  month_start_date?: string
  month_end_date?: string
}

export interface CreateCalendarDatePayload {
  date: string
  name: string
  date_type: CalendarDateType
  scope: CalendarDateScope
  semester?: string
  academic_year?: number
  staff_case_id?: number
  affects_work: boolean
  original_date_id?: number
  reason?: string
}

/** A course "ลบทั้งเทอม" kept, with the reason (open recruitment or records to keep). */
export interface SkippedCourse {
  id: number
  code: string
  section: number
  title: string
  reason: string
}

// Academic-calendar import (admin): only holidays are taken from the file.
export type CalendarImportType = 'public_holiday' | 'university_holiday'

export interface CalendarPreviewEntry {
  start_date: string
  end_date: string
  name: string
  semester: string
  date_type: CalendarImportType
  include: boolean
  page: number
  /** Every day of the entry is already in the system. */
  exists: boolean
}

export interface CalendarPreviewResponse {
  academic_year: number
  detected_academic_year?: number
  used_ocr: boolean
  entries: CalendarPreviewEntry[]
  /** Always the three semesters (1, 2, S). */
  terms: CalendarPreviewTerm[]
  /** Other rows of the calendar (registration, exams, deadlines, ...). */
  activities: CalendarPreviewActivity[]
  /** Academic events already saved for the year; importing replaces them. */
  saved_events: number
}

export type AcademicEventCategory = 'registration' | 'exam' | 'deadline' | 'other'

/** A non-holiday row of the calendar PDF, offered for review. */
export interface CalendarPreviewActivity {
  start_date: string
  end_date: string
  name: string
  semester: string
  category: AcademicEventCategory
  page: number
}

export interface CalendarImportEvent {
  start_date: string
  end_date: string
  name: string
  semester: string
  category: AcademicEventCategory
}

/** A saved academic event shown on the admin calendar. */
export interface AcademicEvent {
  id: number
  academic_year: number
  semester: string
  start_date: string
  end_date: string
  name: string
  category: AcademicEventCategory
}

/** Open/close date of one semester read from the calendar PDF (empty = not found). */
export interface CalendarPreviewTerm {
  semester: string
  open_date?: string
  close_date?: string
  /** The calendar rows the dates were read from. */
  open_name?: string
  close_name?: string
  page?: number
  /** Dates already saved for this semester. */
  saved_open_date?: string
  saved_close_date?: string
}

/** The admin's background calendar-PDF job (GET /admin/calendar/import/job); null when none. */
export interface CalendarJob {
  status: 'processing' | 'failed' | 'done'
  error?: string
  started_at: string
  meta?: { file_name: string; academic_year: number }
  /** Present when status is 'done': what was read, waiting for review. */
  result?: CalendarPreviewResponse
}

export interface CalendarImportTerm {
  semester: string
  open_date: string
  close_date: string
}

/** Saved open/close date of a semester (dates are RFC3339 from the API; use the first 10 chars). */
export interface AcademicTerm {
  id: number
  academic_year: number
  semester: string
  open_date: string | null
  close_date: string | null
}

export interface CalendarImportEntry {
  start_date: string
  end_date: string
  name: string
  semester: string
  date_type: CalendarImportType
  affects_work: boolean
}

export interface CalendarImportResponse {
  created: number
  terms_saved: number
  events_saved: number
  skipped: number
  warning?: string
}

export interface GenerateOccurrencesPayload {
  week_day: string
  start_time: string
  end_time: string
  start_date: string
  end_date: string
}

export interface GenerateGroupOccurrencesPayload {
  start_date: string
  end_date: string
}

export interface AddGroupMonthOccurrencePayload {
  date: string
  start_time: string
  end_time: string
}

export interface PatchOccurrencePayload {
  date?: string
  start_time?: string
  end_time?: string
  status?: OccurrenceStatus
  reason?: string
}

export interface GroupMonthPlanEntry {
  month: ScheduleGroupMonth
  occurrences: WorkOccurrence[]
  summary: MonthOccurrenceSummary
}

export interface GroupMonthPlan {
  group: ScheduleGroup
  months: GroupMonthPlanEntry[]
}

// ─── (legacy) One lab-assistant work session derived from a StaffDocument. ───

/** One lab-assistant work session derived from a StaffDocument. */
export interface WorkSession {
  course_id: number
  course_code: string
  course_title: string
  course_section: number
  semester: string
  academic_year: number
  /** ISO date string YYYY-MM-DD (Common Era) */
  session_date: string
  /** MON..SUN */
  work_day: string
  work_time_start: string
  work_time_end: string
  status: 'scheduled' | 'completed' | 'absent'
  /** A day added to make up for a work day that fell on a holiday. */
  hours_per_session: number
}

// ── Lab Boy performance reports ──────────────────────────────────────────────
// A report is only an allegation until a reviewer confirms it; only
// CONFIRMED reports are ever shown as work-performance history.

export type ReportStatus =
  | 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'AWAITING_RESPONSE'
  | 'CONFIRMED' | 'NOT_SUBSTANTIATED' | 'WITHDRAWN'

export type ReportCategory =
  | 'ABSENCE' | 'LATE_NOTICE' | 'DUTY_NEGLECT' | 'UNPROFESSIONAL_CONDUCT' | 'OTHER'

// The instructor who files a report confirms it by submitting; a student's
// report waits for the course instructor. Once a report takes effect the
// reported student may appeal once, and whoever confirmed it decides
// (appeal_uphold / appeal_overturn). Admin can only look.
export type ReportAction = 'submit' | 'withdraw' | 'confirm' | 'not_substantiated' | 'appeal_uphold' | 'appeal_overturn'

export interface LabBoyReport {
  id: number
  application_id: number
  student_id: number
  course_id: number
  reporter_id?: number  // omitted for the student the report is about
  incident_date: string
  category: ReportCategory
  description: string
  impact?: string
  status: ReportStatus
  submitted_at?: string
  /** Set while the reported student's appeal waits for a decision. */
  reconsideration_requested_at?: string
  /** Set when the report took effect; the student may appeal until then. */
  appeal_deadline?: string
  created_at: string
  updated_at: string
  student_name: string
  student_code: string
  reporter_name: string
  /** 'student' when a fellow Lab Boy sent it in (waits for the course instructor). */
  reporter_role?: string
  course_code: string
  course_title: string
  course_section?: number
  course_semester?: string
  course_academic_year?: number
}

export interface ReportEvidence {
  id: number
  report_id: number
  uploaded_by_id?: number
  uploaded_by_name: string
  response_id?: number
  file_name: string
  content_type: string
  size_bytes: number
  created_at: string
}

export interface ReportResponse {
  id: number
  report_id: number
  author_id?: number
  author_name: string
  author_role: UserRole
  kind: 'EXPLANATION' | 'RECONSIDERATION' | 'REPORTER_INFO'
  message: string
  created_at: string
}

export interface ReportReview {
  id: number
  report_id: number
  reviewer_id: number
  reviewer_name: string
  decision: 'REQUEST_INFO' | 'CONFIRM' | 'NOT_SUBSTANTIATED' | 'REOPEN' | 'DECLINE_RECONSIDERATION'
  reason: string
  created_at: string
}

export interface ReportStatusHistory {
  id: number
  report_id: number
  from_status?: ReportStatus
  to_status: ReportStatus
  actor_id?: number
  actor_name: string
  reason?: string
  created_at: string
}

export interface ReportDetail {
  report: LabBoyReport
  evidence: ReportEvidence[]
  responses: ReportResponse[]
  reviews: ReportReview[]
  history: ReportStatusHistory[]
  allowed_actions: ReportAction[]
  can_edit: boolean
  can_add_evidence: boolean
}

export interface ReportPage {
  data: LabBoyReport[]
  total: number
  page: number
  limit: number
}

export interface ReportListParams {
  q?: string
  status?: string
  category?: ReportCategory | ''
  course_id?: number
  date_from?: string
  date_to?: string
  page?: number
  limit?: number
}

export interface ReportInput {
  application_id: number
  incident_date: string
  category: ReportCategory
  description: string
  impact: string
}

export interface ConfirmedRecord {
  report_id: number
  category: ReportCategory
  incident_date: string
  course_code: string
  course_title: string
  course_semester?: string
  course_academic_year?: number
  description: string
  confirmed_at: string
  review_reason: string
  student_responded: boolean
  appeal_pending: boolean
}

/** A record that took effect against me (the reported student), redacted:
 *  nothing says who filed it or whether it came from a student. */
export interface StudentRecord {
  report_id: number
  course_code: string
  course_title: string
  course_section?: number
  course_semester?: string
  course_academic_year?: number
  category: ReportCategory
  incident_date: string
  description: string
  status: 'CONFIRMED' | 'NOT_SUBSTANTIATED' | 'WITHDRAWN'
  confirmed_at?: string
  appeal_deadline?: string
  can_appeal: boolean
  appeal?: {
    message: string
    submitted_at: string
    outcome: 'pending' | 'upheld' | 'overturned'
    decided_at?: string
    reason?: string
  }
}

/** Whether students of a course row may report each other. The course
 *  instructor opens/closes it; `small_group` (fewer than `min_required`
 *  Lab Boys) only adds a warning that the reporter may be guessed. */
export interface PeerReportEligibility {
  allowed: boolean
  accepted_count: number
  min_required: number
  small_group: boolean
  warning?: string
  /** Roster and work schedule are confirmed; `allowed` is false until then. */
  course_ready: boolean
}

/** Instructor's view of a course row's student-report switch. */
export interface PeerReportSetting extends PeerReportEligibility {
  course_id: number
  updated_at?: string
  updated_by_name?: string
}

// ── Staff per-course document workflow (GET /staff/courses/:id/document-workflow) ──

export interface WorkflowCourse {
  course_id: number
  posting_id: number
  code: string
  title: string
  english_title?: string
  section: number
  semester: string
  academic_year: number
  instructors: string[]
  labboy_count: number
  review_status: ReviewStatus
  staff_case_id?: number
  plan_status?: string
  /** True once staff have confirmed the Lab Boy schedule. */
  schedule_confirmed: boolean
  /** What still blocks confirming the schedule; empty means staff can confirm. */
  confirm_blocked_reasons: string[]
}

export interface WorkflowStepView {
  step: number
  type: DocType
  label: string
  /** The step's current (not cancelled / superseded) document. */
  document?: StaffDocument
  /** Earlier versions and cancelled documents of this step. */
  history: StaffDocument[]
  can_create: boolean
  blocked_reasons: string[]
  /** Why the existing document no longer matches its source data. */
  stale_reasons: string[]
  has_template: boolean
}

export interface DocumentWorkflowResponse {
  course: WorkflowCourse
  steps: WorkflowStepView[]
  monthly_documents: StaffDocument[]
}

export interface CreateWorkflowStepPayload {
  replace?: boolean
  reason?: string
  note?: string
  ref_number?: string
  dept_head_name?: string
  staff_officer_name?: string
}
