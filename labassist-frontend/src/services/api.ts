import axios, { CanceledError } from 'axios'
import { useAuthStore } from '../store/authStore'
import type {
  User, Course, Application, LoginCredentials, GoogleAuthPayload,
  CreateCoursePayload, ApplyPayload, ReviewPayload, BulkReviewPayload, BulkReviewResult,
  AdminStats, CourseStatus, Transcript, Notification,
  CreateUserPayload, UpdateUserPayload, ImportCoursesResponse, ImportCourseFields,
  FormReview, StaffDocument, CreateStaffDocumentPayload, OcrJobs, CoreCourse, WorkDaySlot,
  WorkSession, TermSchedule, TermOption, ScheduleSlot, TermScheduleStatus,
  LabBoyAssignment, CourseRelation, StudentInfoUploadResult,
  StaffCaseResponse, ScheduleGroup, CalendarDate, HolidaySyncStatus, HolidaySyncRun, WorkOccurrence, MonthlyPeriodResponse, StaffAuditLog,
  UpdateCasePayload, AddScheduleGroupPayload, UpdateScheduleGroupPayload, CreateCalendarDatePayload, GenerateOccurrencesPayload,
  ScheduleGroupMonth, AddGroupMonthPayload, MonthOccurrenceSummary,
  GroupMonthPlan, AddGroupMonthOccurrencePayload, PatchOccurrencePayload, HiringNoticePlanSnapshot,
  LabBoyReport, ReportDetail, ReportPage, ReportListParams, ReportInput, ReportAction, ReportEvidence,
  StudentRecord, PeerReportEligibility, PeerReportSetting,
  ConfirmedRecord, DocumentWorkflowResponse, CreateWorkflowStepPayload, DocType,
  CalendarImportEntry, CalendarImportResponse, SkippedCourse,
  CourseEditRequest, CourseEditRequestPayload, CourseEditRequestStatus,
  TranscriptImage, ClassSchedule, ClassScheduleUpload,
  CourseTeachingDates,
} from '../types'

// Keep API calls on the same origin by default. This works both behind the
// frontend nginx proxy and through Vite's /api proxy, and avoids pointing
// browsers on other computers at their own localhost.
const BASE_URL = import.meta.env.VITE_API_URL || '/api/v1'

export const api = axios.create({ baseURL: BASE_URL, withCredentials: false })

export async function getApiErrorMessage(error: unknown, fallback: string): Promise<string> {
  const response = (error as { response?: { data?: unknown } })?.response
  const data = response?.data
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text()) as { error?: unknown }
      if (typeof parsed.error === 'string' && parsed.error) return parsed.error
    } catch {
      // Keep the caller's fallback for non-JSON error bodies.
    }
  } else if (data && typeof data === 'object' && 'error' in data) {
    const message = (data as { error?: unknown }).error
    if (typeof message === 'string' && message) return message
  }
  return fallback
}

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (res) => {
    const authorization = res.config.headers.Authorization
    if (authorization && authorization !== `Bearer ${useAuthStore.getState().token}`) {
      throw new CanceledError('Session changed')
    }
    return res
  },
  (err) => {
    const authorization = err.config?.headers?.Authorization
    if (authorization && authorization !== `Bearer ${useAuthStore.getState().token}`) {
      return Promise.reject(new CanceledError('Session changed'))
    }
    if (err.response?.status === 401 && authorization) {
      useAuthStore.getState().logout()
      if (!window.location.pathname.startsWith('/login')) window.location.href = '/login'
    }
    // Blob responses (file downloads) never carry parsed JSON in
    // err.response.data, so the "no .data.error" check below would always
    // be true and swallow the real status code callers need (e.g. a 501
    // "not supported yet" vs. a genuine server error) — leave those alone.
    if (err.response?.status >= 500 && err.config?.responseType !== 'blob' && !err.response?.data?.error) {
      return Promise.reject(new Error('เกิดข้อผิดพลาดจากเซิร์ฟเวอร์ กรุณาลองใหม่อีกครั้ง'))
    }
    return Promise.reject(err)
  }
)

export const authApi = {
  login: (creds: LoginCredentials) =>
    api.post<{ token: string; user: User }>('/auth/login', creds).then((r) => r.data),
  google: (payload: GoogleAuthPayload) =>
    api.post<{ token: string; user: User; is_new_user: boolean }>('/auth/google', payload).then((r) => r.data),
  devLogin: (username: string) =>
    api.post<{ token: string; user: User }>('/auth/dev-login', { username }).then((r) => r.data),
  me: () => api.get<{ user: User }>('/auth/me').then((r) => r.data.user),
  logout: () => api.post('/auth/logout'),
  setPassword: (data: { new_password: string }) =>
    api.post<{ message: string }>('/auth/password/set', data).then((r) => r.data),
  changePassword: (data: { current_password: string; new_password: string }) =>
    api.post<{ message: string }>('/auth/password/change', data).then((r) => r.data),
  forgotPassword: () =>
    api.post<{ email: string }>('/auth/password/forgot').then((r) => r.data),
  resetPassword: (data: { code: string; new_password: string }) =>
    api.post<{ message: string }>('/auth/password/reset', data).then((r) => r.data),
}

export const coursesAPI = {
  getAll: (params?: { status?: CourseStatus; q?: string; has_lab?: boolean }) =>
    api.get<Course[]>('/courses', { params }).then((r) => r.data),
  getById: (id: number) => api.get<Course>(`/courses/${id}`).then((r) => r.data),
  update: (id: number, data: Partial<CreateCoursePayload>) =>
    api.put<Course>(`/instructor/courses/${id}`, data).then((r) => r.data),
  updateStatus: (id: number, status: CourseStatus) =>
    api.put<Course>(`/instructor/courses/${id}/status`, { status }).then((r) => r.data),
  remove: (id: number) => api.delete(`/instructor/courses/${id}`).then(() => undefined),
  confirmRoster: (id: number) =>
    api.put<Course>(`/instructor/courses/${id}/labboy-roster/confirm`).then((r) => r.data),
  reopenRoster: (id: number) =>
    api.delete<Course>(`/instructor/courses/${id}/labboy-roster/confirm`).then((r) => r.data),
}

export const applicationsAPI = {
  getMyApplications: () => api.get<Application[]>('/student/applications').then((r) => r.data),
  apply: (data: ApplyPayload) => api.post<Application>('/student/applications', data).then((r) => r.data),
  withdraw: (id: number, reason: string) =>
    api.put<Application>(`/student/applications/${id}/withdraw`, { reason }).then((r) => r.data),
  getCourseApplicants: (courseId: number) =>
    api.get<Application[]>(`/instructor/courses/${courseId}/applicants`).then((r) => r.data),
  review: (id: number, data: ReviewPayload) =>
    api.put<Application>(`/instructor/applications/${id}/review`, data).then((r) => r.data),
  bulkReview: (data: BulkReviewPayload) =>
    api.put<BulkReviewResult>('/instructor/applications/bulk-review', data).then((r) => r.data),
  resolveWithdraw: (id: number, approve: boolean) =>
    api.put<Application>(`/instructor/applications/${id}/withdraw-request`, { approve }).then((r) => r.data),
  uploadGradeProof: (applicationId: number, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api
      .post<Application | { application: Application; ocr_warning: string }>(
        `/student/applications/${applicationId}/grade-proof`,
        formData,
      )
      .then((r) => r.data)
  },
  // Grade-proof images need the Bearer token like any other request, so a
  // plain <img src> can't hit these directly — fetch as a blob through the
  // authenticated axios instance and let the caller build an object URL.
  gradeProof: (applicationId: number) =>
    api.get(`/student/applications/${applicationId}/grade-proof`, { responseType: 'blob' }).then((r) => r.data as Blob),
  instructorGradeProof: (applicationId: number) =>
    api.get(`/instructor/applications/${applicationId}/grade-proof`, { responseType: 'blob' }).then((r) => r.data as Blob),
}

export const studentAPI = {
  getDashboard: () =>
    api.get<{
      recent_applications: Application[]
      recent_courses: Course[]
      stats: { open_courses: number; applied: number }
    }>('/student/dashboard').then((r) => r.data),
  getProfile: () => api.get<User>('/student/profile').then((r) => r.data),
  updateProfile: (data: Partial<User>) => api.put<User>('/student/profile', data).then((r) => r.data),
  // Starts a background OCR of the grade sheet; the grades land on the profile
  // and an "ocr_finished" WebSocket event follows (see ocrJobs).
  uploadTranscript: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<{ status: 'processing' }>('/student/profile/transcript', formData).then((r) => r.data)
  },
  // Background OCR uploads still running or that failed.
  ocrJobs: () => api.get<OcrJobs>('/student/profile/ocr-jobs').then((r) => r.data),
  // Confirms the OCR-read grades, with any the student corrected by hand.
  confirmTranscriptGrades: (grades: Record<string, string>) =>
    api.put<User>('/student/profile/transcript/confirm', { grades }).then((r) => r.data),
  // Grade sheets uploaded for OCR, newest first, so the student can compare.
  transcriptImages: () =>
    api.get<TranscriptImage[]>('/student/profile/transcript/images').then((r) => r.data),
  transcriptImageFile: (id: number) =>
    api.get(`/student/profile/transcript/images/${id}`, { responseType: 'blob' }).then((r) => r.data as Blob),
  // Timetable image: stored with the student's consent and read by OCR into draft slots.
  uploadClassSchedule: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('consent', 'true')
    return api.post<ClassScheduleUpload>('/student/profile/class-schedule', formData).then((r) => r.data)
  },
  // 404 when no image has been uploaded yet.
  classSchedule: () => api.get<ClassSchedule>('/student/profile/class-schedule').then((r) => r.data),
  classScheduleImageFile: () =>
    api.get('/student/profile/class-schedule/file', { responseType: 'blob' }).then((r) => r.data as Blob),
}

export const transcriptAPI = {
  get: () => api.get<Transcript>('/student/transcript').then((r) => r.data),
  upload: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    // Let the browser set Content-Type itself so it includes the multipart boundary.
    return api.post<Transcript>('/student/transcript', formData).then((r) => r.data)
  },
  // The download route needs the Bearer token like any other request, so a
  // plain <a href> can't hit it directly — fetch the PDF as a blob through
  // the authenticated axios instance and let the caller open/save it.
  download: () => api.get('/student/transcript/file', { responseType: 'blob' }).then((r) => r.data as Blob),
}

export const adminAPI = {
  stats: () => api.get<AdminStats>('/admin/stats').then((r) => r.data),
  users: (params?: { limit?: number; offset?: number; role?: string; search?: string }) =>
    api.get<User[]>('/admin/users', { params }).then((r) => r.data),
  createUser: (data: CreateUserPayload) =>
    api.post<User>('/admin/users', data).then((r) => r.data),
  updateUser: (id: number, data: UpdateUserPayload) =>
    api.put<User>(`/admin/users/${id}`, data).then((r) => r.data),
  updateUserStatus: (id: number, is_active: boolean) =>
    api.put<User>(`/admin/users/${id}/status`, { is_active }).then((r) => r.data),
  deleteUser: (id: number) => api.delete(`/admin/users/${id}`).then(() => undefined),
  userCourses: (id: number) => api.get<Course[]>(`/admin/users/${id}/courses`).then((r) => r.data),
  /** Full national ID and birth date of a student — admin only, decrypted on request. */
  studentPersonalData: (id: number) =>
    api.get<{ national_id: string; birth_date: string }>(`/admin/users/${id}/personal-data`).then((r) => r.data),
  studentRegCard: (id: number) =>
    api.get(`/admin/users/${id}/student-info/file`, { responseType: 'blob' }).then((r) => r.data as Blob),
  // For courses an instructor asked for, or that just aren't in the Excel
  // import — admin can add one directly and assign it to any instructor.
  createCourse: (data: CreateCoursePayload) =>
    api.post<Course[]>('/instructor/courses', data).then((r) => r.data),
  importCourses: (file: File, semester: string, academicYear: number) => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('semester', semester)
    formData.append('academic_year', String(academicYear))
    // Let the browser set Content-Type itself so it includes the multipart boundary.
    return api.post<ImportCoursesResponse>('/admin/courses/import', formData).then((r) => r.data)
  },
  resolveImportConflicts: (updates: { course_id: number; fields: ImportCourseFields }[]) =>
    api.post<{ updated: number }>('/admin/courses/import/resolve', { updates }).then((r) => r.data),
  deleteCoursesByTerm: (semester: string, academicYear: number) =>
    api.delete<{ deleted: number; skipped: SkippedCourse[] }>('/admin/courses/term', { params: { semester, academic_year: academicYear } }).then((r) => r.data),
  // The department's required-course reference list (core_courses, used for
  // OCR transcript matching) — separate from the Excel-imported course
  // postings above. Backs the code-suggestion dropdown in "เพิ่มวิชาเอง".
  coreCourseCatalog: () => api.get<CoreCourse[]>('/admin/core-courses').then((r) => r.data),
  courseEditRequests: (status?: CourseEditRequestStatus) =>
    api.get<CourseEditRequest[]>('/admin/course-edit-requests', { params: { status } }).then((r) => r.data),
  approveCourseEditRequest: (id: number) =>
    api.post<CourseEditRequest>(`/admin/course-edit-requests/${id}/approve`).then((r) => r.data),
  rejectCourseEditRequest: (id: number, reason: string) =>
    api.post<CourseEditRequest>(`/admin/course-edit-requests/${id}/reject`, { reason }).then((r) => r.data),
  // Academic calendar PDF for a whole year: read it for review, then save
  // the entries the admin kept as semester holidays / no-class days.
  previewCalendarImport: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    // The server reads the file in the background and answers 202 at once.
    return api.post<{ status: string }>('/admin/calendar/import/preview', formData).then((r) => r.data)
  },
  calendarJob: () => api.get<import('../types').CalendarJob | null>('/admin/calendar/import/job').then((r) => r.data),
  clearCalendarJob: () => api.delete('/admin/calendar/import/job').then(() => undefined),
  importCalendar: (academicYear: number, entries: CalendarImportEntry[], terms: import('../types').CalendarImportTerm[] = [], events: import('../types').CalendarImportEvent[] = []) =>
    api.post<CalendarImportResponse>('/admin/calendar/import', { academic_year: academicYear, entries, terms, events }).then((r) => r.data),
  // วันเปิด-ปิดภาคเรียนที่บันทึกไว้ ของปีการศึกษา (พ.ศ.) ที่ระบุ
  listAcademicTerms: (years: number[]) =>
    api.get<import('../types').AcademicTerm[]>('/admin/calendar/terms', { params: { years: years.join(',') } }).then((r) => r.data),
  // กิจกรรมวิชาการที่บันทึกไว้ (ลงทะเบียน สอบ กำหนดส่ง ฯลฯ)
  listAcademicEvents: (years: number[]) =>
    api.get<import('../types').AcademicEvent[]>('/admin/calendar/events', { params: { years: years.join(',') } }).then((r) => r.data),
  // วันหยุดทั้งหมดของปี ค.ศ. (ซิงก์อัตโนมัติ + เจ้าหน้าที่ + นำเข้าจาก PDF)
  listYearHolidays: (year: number) =>
    api.get<import('../types').CalendarDate[]>('/admin/calendar/holidays', { params: { year } }).then((r) => r.data),
  getHolidaySyncStatus: () =>
    api.get<import('../types').HolidaySyncStatus>('/admin/holiday-sync').then((r) => r.data),
  runHolidaySync: () =>
    api.post<{ runs: import('../types').HolidaySyncRun[] }>('/admin/holiday-sync').then((r) => r.data),
}

export const notificationApi = {
  list: () => api.get<Notification[]>('/student/notifications').then((r) => r.data),
  markRead: (id: number) => api.put(`/student/notifications/${id}/read`).then((r) => r.data),
  markAllRead: () => api.put('/student/notifications/read-all').then((r) => r.data),
  notifyCourse: (courseId: number) =>
    api.post<{ sent: number; message?: string }>(`/instructor/courses/${courseId}/notify`).then((r) => r.data),
}

export const courseApi = { list: coursesAPI.getAll, get: coursesAPI.getById }
export const studentApi = {
  uploadAvatar: (file: File) => {
    const body = new FormData()
    body.append('file', file)
    return api.post<User>('/student/profile/avatar', body).then((r) => r.data)
  },
  dashboard: studentAPI.getDashboard,
  applications: applicationsAPI.getMyApplications,
  apply: applicationsAPI.apply,
  withdraw: applicationsAPI.withdraw,
  profile: studentAPI.getProfile,
  updateProfile: studentAPI.updateProfile,
  transcript: transcriptAPI.get,
  uploadTranscript: transcriptAPI.upload,
  // Stores the PDF (above) vs. runs OCR and matches core_courses (below).
  ocrTranscript: studentAPI.uploadTranscript,
  ocrJobs: studentAPI.ocrJobs,
  confirmTranscriptGrades: studentAPI.confirmTranscriptGrades,
  transcriptImages: studentAPI.transcriptImages,
  transcriptImageFile: studentAPI.transcriptImageFile,
  downloadTranscript: transcriptAPI.download,
  uploadGradeProof: applicationsAPI.uploadGradeProof,
  gradeProof: applicationsAPI.gradeProof,
  workSchedule: () => api.get<WorkSession[]>('/student/work-schedule').then((r) => r.data),
  laboyAssignments: () => api.get<LabBoyAssignment[]>('/student/labboy-assignments').then((r) => r.data),
  uploadClassSchedule: studentAPI.uploadClassSchedule,
  classSchedule: studentAPI.classSchedule,
  classScheduleImageFile: studentAPI.classScheduleImageFile,
  // Per-term manual schedule
  getTermSchedule: (semester: string, academicYear: number) =>
    api.get<TermSchedule>('/student/profile/term-schedule', { params: { semester, academic_year: academicYear } }).then((r) => r.data),
  saveTermSchedule: (data: { semester: string; academic_year: number; slots: ScheduleSlot[]; status: TermScheduleStatus }) =>
    api.put<TermSchedule>('/student/profile/term-schedule', data).then((r) => r.data),
  getAvailableTerms: () =>
    api.get<TermOption[]>('/student/available-terms').then((r) => r.data),
  courses: (params?: { status?: string; q?: string }) =>
    api.get<Course[]>('/student/courses', { params }).then((r) => r.data),
  // Student info document (OCR)
  uploadStudentInfo: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<{ status: 'processing' }>('/student/profile/student-info', formData).then((r) => r.data)
  },
  getStudentInfo: () =>
    api.get<StudentInfoUploadResult>('/student/profile/student-info').then((r) => r.data),
  confirmStudentInfo: () =>
    api.post<StudentInfoUploadResult>('/student/profile/student-info/confirm').then((r) => r.data),
  getStudentInfoFile: () =>
    api.get('/student/profile/student-info/file', { responseType: 'blob' }).then((r) => r.data as Blob),
}
export const instructorApi = {
  courses: (params?: { has_lab?: boolean }) =>
    api.get<Course[]>('/instructor/courses', { params }).then((r) => r.data),
  // M:N course relations — used by InstructorMyCourses page
  myCourses: () => api.get<CourseRelation[]>('/instructor/my-courses').then((r) => r.data),
  addMyCourse: (courseId: number) =>
    api.post('/instructor/my-courses', { course_id: courseId }).then((r) => r.data),
  removeMyCourse: (relationId: number) =>
    api.delete(`/instructor/my-courses/${relationId}`).then((r) => r.data),
  // Course detail changes wait for admin approval before touching the course.
  requestCourseEdit: (courseId: number, data: CourseEditRequestPayload) =>
    api.post<CourseEditRequest>(`/instructor/courses/${courseId}/edit-requests`, data).then((r) => r.data),
  myCourseEditRequests: () =>
    api.get<CourseEditRequest[]>('/instructor/course-edit-requests').then((r) => r.data),
  cancelCourseEditRequest: (id: number) =>
    api.delete(`/instructor/course-edit-requests/${id}`).then(() => undefined),
  courseCandidates: (params?: { semester?: string; academic_year?: number; q?: string }) =>
    api.get<Course[]>('/instructor/course-candidates', { params }).then((r) => r.data),
  courseCatalog: () => api.get<Course[]>('/instructor/course-catalog').then((r) => r.data),
  // Real sections (with their real Sec number + schedule, straight from the
  // admin's Excel import) available for a given code/semester/year — the
  // only source instructors pick sections from, so they never type one in.
  courseCatalogSections: (params: { code: string; semester: string; academic_year: number }) =>
    api.get<Course[]>('/instructor/course-catalog/sections', { params }).then((r) => r.data),
  // For a course of their own that never made it into the admin's Excel
  // import (or doesn't exist in the catalog at all) — the instructor posts
  // it directly instead of picking from SectionCatalogPicker.
  createCourse: (data: CreateCoursePayload) =>
    api.post<Course[]>('/instructor/courses', data).then((r) => r.data),
  // Every class day of the given course rows (semester open→close, weekday
  // from the schedule), holidays flagged — shown before opening a posting.
  // `auto` ignores the instructor's saved plan and recalculates from the calendar.
  teachingDates: (courseIds: number[], opts?: { auto?: boolean }) =>
    api.get<CourseTeachingDates[]>('/instructor/teaching-dates', {
      params: { course_ids: courseIds.join(','), ...(opts?.auto ? { auto: 1 } : {}) },
    }).then((r) => r.data),
  // Saves the class days the instructor edited; an empty list goes back to
  // the days worked out from the schedule and academic calendar.
  saveTeachingPlan: (courseId: number, dates: { date: string; start_time: string; end_time: string }[]) =>
    api.put(`/instructor/courses/${courseId}/teaching-plan`, { dates }).then((r) => r.data),
  updateCourse: coursesAPI.update,
  updateCourseStatus: coursesAPI.updateStatus,
  deleteCourse: coursesAPI.remove,
  confirmRoster: coursesAPI.confirmRoster,
  reopenRoster: coursesAPI.reopenRoster,
  applicants: applicationsAPI.getCourseApplicants,
  review: applicationsAPI.review,
  bulkReview: applicationsAPI.bulkReview,
  resolveWithdraw: applicationsAPI.resolveWithdraw,
  gradeProof: applicationsAPI.instructorGradeProof,
  notifyCourse: notificationApi.notifyCourse,
  // The instructor's own inbox (e.g. "a student just applied") — separate
  // from notifyCourse above, which is the instructor sending notifications
  // out to accepted students.
  notifications: () => api.get<Notification[]>('/instructor/notifications').then((r) => r.data),
  markNotificationRead: (id: number) => api.put(`/instructor/notifications/${id}/read`).then((r) => r.data),
  markAllNotificationsRead: () => api.put('/instructor/notifications/read-all').then((r) => r.data),
  profile: () => api.get<User>('/instructor/profile').then((r) => r.data),
  updateProfile: (data: { full_name?: string; email?: string; faculty?: string; username?: string }) =>
    api.put<User>('/instructor/profile', data).then((r) => r.data),
}
export const staffApi = {
  profile: () => api.get<User>('/staff/profile').then((r) => r.data),
  updateProfile: (data: { full_name?: string; email?: string; faculty?: string }) =>
    api.put<User>('/staff/profile', data).then((r) => r.data),

  // Form reviews
  listReviews: (params?: { status?: string; q?: string }) =>
    api.get<FormReview[]>('/staff/reviews', { params }).then((r) => r.data),

  // Documents
  listDocuments: (params?: { type?: string; status?: string; q?: string }) =>
    api.get<StaffDocument[]>('/staff/documents', { params }).then((r) => r.data),
  createDocument: (data: CreateStaffDocumentPayload) =>
    api.post<StaffDocument>('/staff/documents', data).then((r) => r.data),
  // Cancels the document (kept for history, hidden from the list).
  deleteDocument: (id: number, reason?: string) =>
    api.delete(`/staff/documents/${id}`, { params: reason ? { reason } : undefined }).then((r) => r.data),
  // Staff confirm the Lab Boy schedule after the instructor accepts; this
  // opens the staff case and notifies the accepted students.
  confirmSchedule: (courseId: number) =>
    api.post<{ confirmed: boolean; notified: number; accepted_count: number }>(`/staff/courses/${courseId}/confirm-schedule`).then((r) => r.data),
  documentWorkflow: (courseId: number) =>
    api.get<DocumentWorkflowResponse>(`/staff/courses/${courseId}/document-workflow`).then((r) => r.data),
  createWorkflowStep: (courseId: number, type: DocType, data: CreateWorkflowStepPayload = {}) =>
    api.post<StaffDocument>(`/staff/courses/${courseId}/document-workflow/${type}`, data).then((r) => r.data),
  updateDocumentStatus: (id: number, status: string) =>
    api.put<StaffDocument>(`/staff/documents/${id}/status`, { status }).then((r) => r.data),
  updateDocumentSchedule: (id: number, data: { work_schedule?: WorkDaySlot[]; sessions_per_month?: number }) =>
    api.put<StaffDocument>(`/staff/documents/${id}/schedule`, data).then((r) => r.data),
  // Review verification (inline from course detail page)

  // Staff Cases
  initCase: (courseId: number) =>
    api.post<StaffCaseResponse>('/staff/cases/init', { course_id: courseId }).then((r) => r.data),
  listCases: (params?: { status?: string }) =>
    api.get<StaffCaseResponse[]>('/staff/cases', { params }).then((r) => r.data),
  getCase: (id: number) =>
    api.get<StaffCaseResponse>(`/staff/cases/${id}`).then((r) => r.data),
  updateCase: (id: number, data: UpdateCasePayload) =>
    api.put<StaffCaseResponse>(`/staff/cases/${id}`, data).then((r) => r.data),
  lockPlan: (id: number) =>
    api.post<StaffCaseResponse>(`/staff/cases/${id}/lock-plan`).then((r) => r.data),
  getCaseAuditLog: (id: number) =>
    api.get<StaffAuditLog[]>(`/staff/cases/${id}/audit`).then((r) => r.data),

  // Schedule groups
  getCaseScheduleGroups: (caseId: number) =>
    api.get<ScheduleGroup[]>(`/staff/cases/${caseId}/schedule-groups`).then((r) => r.data),
  addScheduleGroup: (caseId: number, data: AddScheduleGroupPayload) =>
    api.post<ScheduleGroup>(`/staff/cases/${caseId}/schedule-groups`, data).then((r) => r.data),
  updateScheduleGroup: (caseId: number, groupId: number, data: UpdateScheduleGroupPayload) =>
    api.put<ScheduleGroup>(`/staff/cases/${caseId}/schedule-groups/${groupId}`, data).then((r) => r.data),
  deleteScheduleGroup: (caseId: number, groupId: number) =>
    api.delete(`/staff/cases/${caseId}/schedule-groups/${groupId}`).then((r) => r.data),
  lockScheduleGroup: (caseId: number, groupId: number) =>
    api.post<import('../types').ScheduleGroup>(`/staff/cases/${caseId}/schedule-groups/${groupId}/lock`).then((r) => r.data),
  assignGroupStudents: (caseId: number, groupId: number, studentIds: number[]) =>
    api.put<import('../types').ScheduleGroup>(`/staff/cases/${caseId}/schedule-groups/${groupId}/students`, { student_ids: studentIds }).then((r) => r.data),
  listGroupOccurrences: (caseId: number, groupId: number) =>
    api.get<WorkOccurrence[]>(`/staff/cases/${caseId}/schedule-groups/${groupId}/occurrences`).then((r) => r.data),
  generateGroupOccurrences: (caseId: number, groupId: number, data: { start_date: string; end_date: string }) =>
    api.post<WorkOccurrence[]>(`/staff/cases/${caseId}/schedule-groups/${groupId}/generate-occurrences`, data).then((r) => r.data),

  // Schedule group months
  listGroupMonths: (caseId: number, groupId: number) =>
    api.get<ScheduleGroupMonth[]>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months`).then((r) => r.data),
  addGroupMonth: (caseId: number, groupId: number, data: AddGroupMonthPayload) =>
    api.post<ScheduleGroupMonth>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months`, data).then((r) => r.data),
  deleteGroupMonth: (caseId: number, groupId: number, year: number, month: number) =>
    api.delete(`/staff/cases/${caseId}/schedule-groups/${groupId}/months/${year}/${month}`).then((r) => r.data),
  generateMonthOccurrences: (caseId: number, groupId: number, year: number, month: number) =>
    api.post<WorkOccurrence[]>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months/${year}/${month}/generate`).then((r) => r.data),
  getGroupMonthSummary: (caseId: number, groupId: number, year: number, month: number) =>
    api.get<MonthOccurrenceSummary>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months/${year}/${month}/summary`).then((r) => r.data),

  // Calendar dates
  // Class days the instructor saved when opening the posting (empty = none).
  teachingPlan: (courseId: number) =>
    api.get<{ date: string; start_time: string; end_time: string }[]>(`/staff/courses/${courseId}/teaching-plan`).then((r) => r.data),
  listCalendarDatesBySemester: (semester: string, academicYear: number) =>
    api.get<CalendarDate[]>('/staff/calendar-dates', { params: { semester, academic_year: academicYear } }).then((r) => r.data),
  listCalendarDates: (caseId: number) =>
    api.get<CalendarDate[]>(`/staff/cases/${caseId}/calendar-dates`).then((r) => r.data),
  createCalendarDate: (data: CreateCalendarDatePayload) =>
    api.post<CalendarDate>('/staff/calendar-dates', data).then((r) => r.data),
  deleteCalendarDate: (id: number) =>
    api.delete(`/staff/calendar-dates/${id}`).then((r) => r.data),
  // Thai public holidays imported automatically from a JSON source
  getHolidaySyncStatus: () =>
    api.get<HolidaySyncStatus>('/staff/holiday-sync').then((r) => r.data),
  runHolidaySync: () =>
    api.post<{ runs: HolidaySyncRun[] }>('/staff/holiday-sync').then((r) => r.data),
  listImportedHolidays: (year: number) =>
    api.get<CalendarDate[]>('/staff/holiday-sync/holidays', { params: { year } }).then((r) => r.data),

  // Work occurrences
  listOccurrences: (caseId: number) =>
    api.get<WorkOccurrence[]>(`/staff/cases/${caseId}/occurrences`).then((r) => r.data),
  generateOccurrences: (caseId: number, data: GenerateOccurrencesPayload) =>
    api.post<WorkOccurrence[]>(`/staff/cases/${caseId}/generate-occurrences`, data).then((r) => r.data),
  updateOccurrence: (id: number, status: string, reason?: string) =>
    api.put<WorkOccurrence>(`/staff/occurrences/${id}`, { status, reason }).then((r) => r.data),
  rescheduleOccurrence: (id: number, new_date: string, new_start: string, new_end: string, reason?: string) =>
    api.post<WorkOccurrence>(`/staff/occurrences/${id}/reschedule`, { new_date, new_start, new_end, reason }).then((r) => r.data),

  // Monthly periods
  listMonthlyPeriods: (caseId: number) =>
    api.get<MonthlyPeriodResponse[]>(`/staff/cases/${caseId}/monthly-periods`).then((r) => r.data),
  openMonthlyPeriod: (caseId: number, month: number, year: number) =>
    api.post<MonthlyPeriodResponse>(`/staff/cases/${caseId}/monthly-periods`, { month, year }).then((r) => r.data),
  closeMonthlyPeriod: (periodId: number) =>
    api.post<MonthlyPeriodResponse>(`/staff/monthly-periods/${periodId}/close`).then((r) => r.data),
  getMonthlyOccurrences: (periodId: number) =>
    api.get<WorkOccurrence[]>(`/staff/monthly-periods/${periodId}/occurrences`).then((r) => r.data),

  generateMonthlyDocument: (
    periodId: number,
    type: 'work_report' | 'payment_request',
    extras?: {
      schedule_group_id?: number
      ref_number?: string
      prior_memo_ref?: string
      prior_memo_date?: string
      dept_head_name?: string
      dean_name?: string
      staff_officer_name?: string
    },
  ) =>
    api.post<import('../types').StaffDocument>(`/staff/monthly-periods/${periodId}/documents`, {
      type,
      ...extras,
    }).then((r) => r.data),

  downloadDocument: (id: number) =>
    api.get(`/staff/documents/${id}/file`, { responseType: 'blob' }).then((r) => r.data as Blob),
  // ใบขวาง (หลักฐานการจ่ายเงิน) that goes with a payment_request document.
  downloadEvidenceFile: (id: number) =>
    api.get(`/staff/documents/${id}/evidence-file`, { responseType: 'blob' }).then((r) => r.data as Blob),

  // Monthly plan aggregate
  getMonthlyPlan: (caseId: number) =>
    api.get<GroupMonthPlan[]>(`/staff/cases/${caseId}/monthly-plan`).then((r) => r.data),
  getHiringNoticeSnapshot: (caseId: number) =>
    api.get<HiringNoticePlanSnapshot>(`/staff/cases/${caseId}/hiring-notice-snapshot`).then((r) => r.data),
  setGroupMonthDates: (caseId: number, groupId: number, year: number, month: number, dates: string[]) =>
    api.post<WorkOccurrence[]>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months/${year}/${month}/set-dates`, { dates }).then((r) => r.data),
  addGroupMonthOccurrence: (caseId: number, groupId: number, year: number, month: number, data: AddGroupMonthOccurrencePayload) =>
    api.post<WorkOccurrence>(`/staff/cases/${caseId}/schedule-groups/${groupId}/months/${year}/${month}/occurrences`, data).then((r) => r.data),
  patchOccurrence: (id: number, data: PatchOccurrencePayload) =>
    api.patch<WorkOccurrence>(`/staff/occurrences/${id}`, data).then((r) => r.data),
  deleteOccurrence: (id: number) =>
    api.delete(`/staff/occurrences/${id}`),
}
export const adminApi = adminAPI

// Lab Boy performance reports. Every call is re-authorized on the server
// against the report itself; the UI only hides what the server would refuse.
function cleanParams(p?: ReportListParams) {
  if (!p) return undefined
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v !== undefined && v !== 0))
}

function filesForm(files: File[]) {
  const body = new FormData()
  for (const f of files) body.append('files', f)
  return body
}

export const reportsApi = {
  mine: (params?: ReportListParams) =>
    api.get<ReportPage>('/instructor/reports', { params: cleanParams(params) }).then((r) => r.data),
  /** Reports students sent in for courses I teach — my review queue. */
  reviewList: (params?: ReportListParams) =>
    api.get<ReportPage>('/instructor/reports/review', { params: cleanParams(params) }).then((r) => r.data),
  /** Reports I (a student) sent in, with the instructor's decision. */
  studentMine: (params?: ReportListParams) =>
    api.get<ReportPage>('/student/reports', { params: cleanParams(params) }).then((r) => r.data),
  studentCreate: (data: ReportInput) => api.post<LabBoyReport>('/student/reports', data).then((r) => r.data),
  /** Whether students of a course may report each other (opened by the course instructor). */
  reportEligibility: (courseId: number) =>
    api.get<PeerReportEligibility>(`/student/courses/${courseId}/report-eligibility`).then((r) => r.data),
  /** The course instructor's switch for student reports in one course row. */
  peerReportSetting: (courseId: number) =>
    api.get<PeerReportSetting>(`/instructor/courses/${courseId}/peer-reports`).then((r) => r.data),
  setPeerReportSetting: (courseId: number, enabled: boolean) =>
    api.put<PeerReportSetting>(`/instructor/courses/${courseId}/peer-reports`, { enabled }).then((r) => r.data),
  /** Records that took effect against me, without who filed them. */
  studentRecords: () => api.get<StudentRecord[]>('/student/reports/about-me').then((r) => r.data),
  /** My one appeal against a record, with optional evidence files. */
  studentAppeal: (reportId: number, message: string, files: File[]) => {
    const body = filesForm(files)
    body.append('message', message)
    return api.post<StudentRecord>(`/student/reports/about-me/${reportId}/appeal`, body).then((r) => r.data)
  },
  /** Appeals against reports I confirmed — mine to decide. */
  appealList: (params?: ReportListParams) =>
    api.get<ReportPage>('/instructor/reports/appeals', { params: cleanParams(params) }).then((r) => r.data),
  /** Accepted Lab Boys of a course, for a student picking whom to report. */
  coursePeers: (courseId: number) =>
    api.get<Array<{
      application_id: number
      student_id: number
      student_name: string
      student_code: string
      role_applied: string
      status: string
      is_self: boolean
    }>>(`/student/courses/${courseId}/peers`).then((r) => r.data),
  /** Every submitted report, for admin (read-only). */
  adminList: (params?: ReportListParams) =>
    api.get<ReportPage>('/admin/reports', { params: cleanParams(params) }).then((r) => r.data),
  create: (data: ReportInput) => api.post<LabBoyReport>('/instructor/reports', data).then((r) => r.data),
  updateDraft: (id: number, data: ReportInput) =>
    api.put<LabBoyReport>(`/instructor/reports/${id}`, data).then((r) => r.data),
  uploadEvidence: (id: number, files: File[]) =>
    api.post<ReportEvidence[]>(`/instructor/reports/${id}/evidence`, filesForm(files)).then((r) => r.data),
  detail: (id: number) => api.get<ReportDetail>(`/reports/${id}`).then((r) => r.data),
  act: (id: number, action: ReportAction, reason = '') =>
    api.post<LabBoyReport>(`/reports/${id}/actions`, { action, reason }).then((r) => r.data),
  evidenceFile: (id: number, evidenceId: number) =>
    api.get(`/reports/${id}/evidence/${evidenceId}`, { responseType: 'blob' }).then((r) => r.data as Blob),
  confirmedHistory: (applicationId: number) =>
    api.get<ConfirmedRecord[]>(`/instructor/applications/${applicationId}/performance-records`).then((r) => r.data),
}
