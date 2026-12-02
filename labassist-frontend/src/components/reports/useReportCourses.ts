import { useQuery } from '@tanstack/react-query'
import { instructorApi } from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { groupCourseSections } from '../../utils/courseGrouping'
import type { CourseGroup } from '../../utils/courseGrouping'
import type { Course } from '../../types'

/** A section is open for Lab Boy reports once the instructor has confirmed
 *  its roster (sent to staff) and staff have confirmed the work schedule —
 *  before that the Lab Boys have not started working. */
export const isReportReady = (c: Course) => !!c.labboy_roster_confirmed_at && c.labboy_schedule_confirmed

// Keeps only ready sections, and only courses that still have one.
function readyOnly(groups: CourseGroup[]): CourseGroup[] {
  return groups
    .map((g) => {
      const sections = g.sections.filter(isReportReady)
      return sections.length === g.sections.length ? g : {
        ...g,
        sections,
        totalSlots: sections.reduce((n, c) => n + c.labboy_slots, 0),
        totalAccepted: sections.reduce((n, c) => n + c.labboy_accepted, 0),
      }
    })
    .filter((g) => g.sections.length > 0)
}

// useReportCourses lists the courses an instructor may file Lab Boy reports
// for — only the ones linked from the official class list ("imported"),
// which is what the server checks — grouped so all sections of one course
// show as a single menu item. Admins may report on any course.
// With readyOnly, only sections whose roster and work schedule are both
// confirmed are kept (the course cards and the per-course page); without it,
// every course is returned (e.g. course filters on report lists, where a
// report may predate confirmation).
export function useReportCourses({ readyOnly: onlyReady = false }: { readyOnly?: boolean } = {}) {
  const { user } = useAuth()
  return useQuery<CourseGroup[], Error, CourseGroup[]>({
    queryKey: ['report-courses', user?.role],
    queryFn: async () => {
      const courses = user?.role === 'admin'
        ? await instructorApi.courses()
        : (await instructorApi.myCourses()).filter((r) => r.source === 'imported').map((r) => r.course)
      return groupCourseSections(courses).sort((a, b) =>
        b.academic_year - a.academic_year || b.semester.localeCompare(a.semester) || a.code.localeCompare(b.code))
    },
    select: onlyReady ? readyOnly : undefined,
  })
}
