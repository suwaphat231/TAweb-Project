package teacher

import (
	"errors"
	"fmt"
	"labassist/database"
	"labassist/models"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const dateOnlyLayout = "2006-01-02"

// bangkokLoc is UTC+7 with no DST — matches Asia/Bangkok without requiring
// the system timezone database (safe in slim Docker images).
var bangkokLoc = time.FixedZone("Asia/Bangkok", 7*60*60)

// ownsCourse uses the same account-based authorization as course listings.
func ownsCourse(c *gin.Context, course models.Course) bool {
	instructorID, _ := c.Get("user_id")
	role, _ := c.Get("role")
	isAdmin := role.(string) == "admin"
	return database.InstructorOwnsCourse(course, instructorID.(uint), "", isAdmin)
}

func parseDeadline(s string) *time.Time {
	if s == "" {
		return nil
	}
	t, err := time.Parse(dateOnlyLayout, s)
	if err != nil {
		return nil
	}
	return &t
}

// recruiting reports whether a status counts as still accepting applicants —
// the states deadlinePassed is allowed to block.
func recruiting(status models.CourseStatus) bool {
	return status == models.StatusOpen || status == models.StatusClosingSoon
}

// deadlinePassed reports whether d's calendar date has fully elapsed in
// Bangkok time — a course stays open through the end of its deadline day.
func deadlinePassed(d *time.Time) bool {
	if d == nil {
		return false
	}
	dBangkok := d.In(bangkokLoc)
	endOfDeadline := time.Date(dBangkok.Year(), dBangkok.Month(), dBangkok.Day(), 23, 59, 59, 0, bangkokLoc)
	return time.Now().After(endOfDeadline)
}

// SectionInput is one teaching section (group) + time slot within a posting.
// A course commonly runs several sections at different times (e.g. sec 1 MWF
// 9-12, sec 2 MWF 13-16) — each becomes its own Course row sharing the same
// code/title/semester/year so students can apply to whichever time suits them.
type SectionInput struct {
	Section  int    `json:"section" example:"1"`
	Schedule string `json:"schedule,omitempty" example:"จ,พ,ศ 09:00-12:00"`
}

// courseCodeRe: course codes may be plain numeric (e.g. 517121) or include
// curriculum suffixes (e.g. 517101-165, or combined like 517121-165, -2560).
var courseCodeRe = regexp.MustCompile(`^[0-9]+(\s*-\s*[0-9]+)?(\s*,\s*-[0-9]+)*$`)

const courseCodeError = "รหัสวิชาไม่ถูกต้อง (เช่น 517101, 517101-165 หรือ 517121-165, -2560)"

// creditsRe is the registrar's credit notation, total (lecture-lab-self study),
// e.g. "3 (2-2-5)" — the same shape the Excel import stores, so lab hours
// are read the same way for manually added courses.
var creditsRe = regexp.MustCompile(`^\d+\s*\(\s*\d+\s*-\s*\d+\s*-\s*\d+\s*\)$`)

// CreateCourseRequest is the request body for creating a course
type CreateCourseRequest struct {
	Code         string `json:"code" binding:"required" example:"517121"`
	Title        string `json:"title" binding:"required" example:"Introduction to Programming"`
	Semester     string `json:"semester" binding:"required" example:"1"`
	AcademicYear int    `json:"academic_year" binding:"required" example:"2567"`
	// Credits is optional, in the registrar's notation "3 (2-2-5)".
	Credits      string              `json:"credits,omitempty" example:"3 (2-2-5)"`
	LabBoySlots  int                 `json:"labboy_slots" binding:"min=0" example:"2"`
	Status       models.CourseStatus `json:"status" binding:"omitempty,oneof=open closing_soon closed draft archived" example:"draft"`
	Description  *string             `json:"description,omitempty"`
	Requirements *string             `json:"requirements,omitempty"`
	Deadline     string              `json:"deadline,omitempty" binding:"omitempty,datetime=2006-01-02" example:"2026-08-01"`
	// RequireGradeProof: when true, applicants must attach an image of their
	// grade instead of just self-reporting it — guards against a typed-in
	// fake grade.
	RequireGradeProof bool `json:"require_grade_proof" example:"false"`
	// Sections lists the teaching sections/time slots for this posting. One
	// Course row is created per entry; when omitted, a single section with
	// no section number/schedule is created (unchanged single-section behavior).
	Sections []SectionInput `json:"sections,omitempty"`
	// InstructorID: admin-only. An instructor posting for themselves always
	// owns the course they create, but an admin adding a course on an
	// instructor's behalf (e.g. one they asked for that never made it into
	// the Excel import) needs to name who it actually belongs to. Ignored
	// for non-admin callers.
	InstructorID *uint `json:"instructor_id,omitempty" example:"5"`
}

// UpdateCourseRequest is the request body for updating a course
type UpdateCourseRequest struct {
	Code         *string `json:"code,omitempty" example:"517121"`
	Title        *string `json:"title,omitempty" example:"Introduction to Programming"`
	Semester     *string `json:"semester,omitempty" example:"1"`
	AcademicYear *int    `json:"academic_year,omitempty" example:"2567"`
	LabBoySlots  *int    `json:"labboy_slots,omitempty" binding:"omitempty,min=0" example:"2"`
	// AutoLabBoySlots: set each section's own slots from the formula (enrolled
	// ÷ 10 for year-1 courses, ÷ 20 for year 2+, rounded up). Sections with no
	// headcount keep LabBoySlots (or their current value).
	AutoLabBoySlots   *bool                `json:"auto_labboy_slots,omitempty"`
	Status            *models.CourseStatus `json:"status,omitempty" binding:"omitempty,oneof=open closing_soon closed draft archived" example:"open"`
	Description       *string              `json:"description,omitempty"`
	Requirements      *string              `json:"requirements,omitempty"`
	Deadline          *string              `json:"deadline,omitempty" example:"2026-08-01"`
	Section           *int                 `json:"section,omitempty" example:"1"`
	Schedule          *string              `json:"schedule,omitempty" example:"จ,พ,ศ 09:00-12:00"`
	RequireGradeProof *bool                `json:"require_grade_proof,omitempty" example:"false"`
	// PeerReportsEnabled: the course instructor's switch for letting this
	// course row's Lab Boys report each other (off by default). Only the
	// course's own instructors may set it; admin is refused.
	PeerReportsEnabled *bool `json:"peer_reports_enabled,omitempty" example:"false"`
}

// AddSectionRequest is the request body for adding another section/time slot
// to an existing posting
type AddSectionRequest struct {
	Section  int    `json:"section" example:"2"`
	Schedule string `json:"schedule,omitempty" example:"อ,พฤ 13:00-16:00"`
}

// UpdateCourseStatusRequest is the request body for updating course status only
type UpdateCourseStatusRequest struct {
	Status models.CourseStatus `json:"status" binding:"required,oneof=open closing_soon closed draft archived" example:"open"`
}

// InstructorList godoc
// @Summary      รายการวิชาของอาจารย์
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Success      200  {array}   models.Course
// @Failure      500  {object}  handlers.ErrorResponse
// @Router       /instructor/courses [get]
func (h *Handler) InstructorList(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	role, _ := c.Get("role")

	fullName := ""
	if u, ok := database.UserByID(instructorID.(uint)); ok {
		fullName = u.FullName
	}

	courses, err := database.InstructorCourses(instructorID.(uint), fullName, role.(string) == "admin", nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, courses)
}

// CourseCatalog godoc
// @Summary      รายวิชาที่อาจารย์คนนี้สอน (สำหรับ dropdown ตอนสร้างประกาศ)
// @Description  จับคู่ด้วยชื่ออาจารย์กับข้อมูลผู้สอนที่นำเข้าจากไฟล์ Excel เพื่อจำกัดตัวเลือกรหัสวิชาให้เหลือแค่วิชาที่ตัวเองสอนจริง
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Success      200  {array}   models.Course
// @Router       /instructor/course-catalog [get]
func (h *Handler) CourseCatalog(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	role, _ := c.Get("role")
	isAdmin := role.(string) == "admin"

	fullName := ""
	if u, ok := database.UserByID(instructorID.(uint)); ok {
		fullName = u.FullName
	}

	courses, err := database.CoursesTaughtBy(instructorID.(uint), fullName, isAdmin)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, courses)
}

// CourseCatalogSections godoc
// @Summary      รายชื่อ section จริงของวิชา (สำหรับเลือกตอนเปิดรับสมัคร)
// @Description  ดึงจากข้อมูลที่แอดมินนำเข้าจากไฟล์ Excel เท่านั้น — section และเวลาเรียนมาจากไฟล์เสมอ ไม่ให้อาจารย์พิมพ์เอง เพื่อลดความผิดพลาด
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Param        code           query  string  true  "รหัสวิชา"
// @Param        semester       query  string  true  "ภาคเรียน"
// @Param        academic_year  query  int     true  "ปีการศึกษา"
// @Success      200  {array}   models.Course
// @Router       /instructor/course-catalog/sections [get]
func (h *Handler) CourseCatalogSections(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	role, _ := c.Get("role")
	isAdmin := role.(string) == "admin"

	fullName := ""
	if u, ok := database.UserByID(instructorID.(uint)); ok {
		fullName = u.FullName
	}

	academicYear, _ := strconv.Atoi(c.Query("academic_year"))
	sections, err := database.TaughtCourseSections(instructorID.(uint), fullName, isAdmin, c.Query("code"), c.Query("semester"), academicYear)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, sections)
}

// Create godoc
// @Summary      สร้างวิชาใหม่ (รองรับหลาย section/เวลาเรียนในประกาศเดียว)
// @Tags         instructor
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        body  body      CreateCourseRequest  true  "ข้อมูลวิชา"
// @Success      201   {array}   models.Course
// @Failure      400   {object}  handlers.ErrorResponse
// @Failure      500   {object}  handlers.ErrorResponse
// @Router       /instructor/courses [post]
func (h *Handler) Create(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	role, _ := c.Get("role")
	var body CreateCourseRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	body.Code = strings.TrimSpace(body.Code)
	if !courseCodeRe.MatchString(body.Code) {
		c.JSON(http.StatusBadRequest, gin.H{"error": courseCodeError})
		return
	}
	body.Credits = strings.TrimSpace(body.Credits)
	if body.Credits != "" && !creditsRe.MatchString(body.Credits) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "หน่วยกิตต้องอยู่ในรูปแบบ 3 (2-2-5)"})
		return
	}

	// Only an admin may assign the course to someone other than themselves —
	// an instructor's own InstructorID field in the request (if they somehow
	// sent one) is ignored so they can't post on another instructor's behalf.
	ownerID := instructorID.(uint)
	if role.(string) == "admin" && body.InstructorID != nil {
		ownerID = *body.InstructorID
	}

	status := body.Status
	if status == "" {
		status = models.StatusDraft
	}

	deadline := parseDeadline(body.Deadline)
	if recruiting(status) && deadlinePassed(deadline) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot open a course whose deadline has already passed"})
		return
	}

	sections := body.Sections
	if len(sections) == 0 {
		// Single-section posting — unchanged behavior for callers that don't
		// specify sections at all.
		sections = []SectionInput{{}}
	}

	for _, sec := range sections {
		if database.CourseExists(body.Code, body.Semester, body.AcademicYear, sec.Section) {
			msg := fmt.Sprintf("วิชา %s มีอยู่ในระบบแล้วในภาค %s/%d", body.Code, body.Semester, body.AcademicYear)
			if sec.Section > 0 {
				msg = fmt.Sprintf("วิชา %s กลุ่ม %d มีอยู่ในระบบแล้วในภาค %s/%d", body.Code, sec.Section, body.Semester, body.AcademicYear)
			}
			c.JSON(http.StatusConflict, gin.H{"error": msg})
			return
		}
	}

	// A section meeting on several days becomes one course row per day
	// (slot 0, 1, …), each with its own posting — as the Excel import does.
	created := make([]models.Course, 0, len(sections))
	for _, sec := range sections {
		for slot, schedule := range database.SplitScheduleDays(sec.Schedule) {
			course := database.CreateCourse(models.Course{
				Code:              body.Code,
				Title:             body.Title,
				Credits:           body.Credits,
				Section:           sec.Section,
				Slot:              slot,
				Schedule:          schedule,
				InstructorID:      &ownerID,
				Semester:          body.Semester,
				AcademicYear:      body.AcademicYear,
				LabBoySlots:       body.LabBoySlots,
				Status:            status,
				Description:       body.Description,
				Requirements:      body.Requirements,
				Deadline:          deadline,
				RequireGradeProof: body.RequireGradeProof,
			})
			if course.ID == 0 {
				c.JSON(http.StatusConflict, gin.H{"error": "cannot save course; check duplicate section or instructor"})
				return
			}
			created = append(created, course)
		}
	}
	c.JSON(http.StatusCreated, created)
}

// AddSection godoc
// @Summary      เพิ่ม section/เวลาเรียนใหม่ให้ประกาศที่มีอยู่
// @Description  คัดลอกข้อมูลที่ใช้ร่วมกัน (รหัสวิชา ชื่อวิชา ภาค ปีการศึกษา จำนวนรับ ฯลฯ) จากวิชาต้นแบบ แล้วสร้างแถวใหม่ด้วย section/เวลาที่ระบุ
// @Tags         instructor
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id    path  int                 true  "Course ID ของ section ใดๆ ในประกาศเดียวกัน (ใช้เป็นต้นแบบ)"
// @Param        body  body  AddSectionRequest   true  "section/เวลาใหม่ที่ต้องการเพิ่ม"
// @Success      201   {object}  models.Course
// @Failure      400   {object}  handlers.ErrorResponse
// @Failure      403   {object}  handlers.ErrorResponse
// @Failure      404   {object}  handlers.ErrorResponse
// @Router       /instructor/courses/{id}/sections [post]
func (h *Handler) AddSection(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))

	template, ok := database.CourseByID(uint(id))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	if !ownsCourse(c, template) {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}

	var body AddSectionRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if database.CourseExists(template.Code, template.Semester, template.AcademicYear, body.Section) {
		msg := fmt.Sprintf("วิชา %s กลุ่ม %d มีอยู่ในระบบแล้วในภาค %s/%d",
			template.Code, body.Section, template.Semester, template.AcademicYear)
		c.JSON(http.StatusConflict, gin.H{"error": msg})
		return
	}

	created := database.CreateCourse(models.Course{
		Code:              template.Code,
		Title:             template.Title,
		EnglishTitle:      template.EnglishTitle,
		Section:           body.Section,
		Schedule:          body.Schedule,
		InstructorID:      template.InstructorID,
		Semester:          template.Semester,
		AcademicYear:      template.AcademicYear,
		LabBoySlots:       template.LabBoySlots,
		Status:            template.Status,
		Description:       template.Description,
		Requirements:      template.Requirements,
		Deadline:          template.Deadline,
		RequireGradeProof: template.RequireGradeProof,
	})
	if created.ID == 0 {
		c.JSON(http.StatusConflict, gin.H{"error": "cannot save section; check duplicate section or instructor"})
		return
	}
	c.JSON(http.StatusCreated, created)
}

// Update godoc
// @Summary      แก้ไขข้อมูลวิชา
// @Tags         instructor
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id    path  int                 true  "Course ID"
// @Param        body  body  UpdateCourseRequest  true  "ข้อมูลที่ต้องการแก้ไข"
// @Success      200   {object}  models.Course
// @Failure      403   {object}  handlers.ErrorResponse
// @Failure      404   {object}  handlers.ErrorResponse
// @Router       /instructor/courses/{id} [put]
func (h *Handler) Update(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))

	course, ok := database.CourseByID(uint(id))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	if !ownsCourse(c, course) {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}

	var body UpdateCourseRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if body.Code != nil {
		code := strings.TrimSpace(*body.Code)
		if !courseCodeRe.MatchString(code) {
			c.JSON(http.StatusBadRequest, gin.H{"error": courseCodeError})
			return
		}
		body.Code = &code
	}

	if body.Deadline != nil && *body.Deadline != "" && parseDeadline(*body.Deadline) == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid deadline; use YYYY-MM-DD"})
		return
	}
	if body.AutoLabBoySlots != nil && *body.AutoLabBoySlots && course.SuggestedLabBoySlots > 0 {
		suggested := course.SuggestedLabBoySlots
		body.LabBoySlots = &suggested
	}
	// Where the formula applies it is a ceiling: the instructor may ask for fewer
	// Lab Boys but not more (an unchanged legacy value stays editable so other
	// fields can still be saved).
	if body.LabBoySlots != nil && course.SuggestedLabBoySlots > 0 &&
		*body.LabBoySlots > course.SuggestedLabBoySlots && *body.LabBoySlots != course.LabBoySlots {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("จำนวน Lab Boy ของวิชานี้ต้องไม่เกิน %d คน ตามสูตร (ลงทะเบียน ÷ 10 วิชาปี 1, ÷ 20 ปี 2 ขึ้นไป)", course.SuggestedLabBoySlots)})
		return
	}
	if body.LabBoySlots != nil && *body.LabBoySlots < course.LabBoyAccepted {
		c.JSON(http.StatusBadRequest, gin.H{"error": "slots cannot be less than accepted applicants"})
		return
	}

	effectiveStatus := course.Status
	if body.Status != nil {
		effectiveStatus = *body.Status
	}
	effectiveDeadline := course.Deadline
	if body.Deadline != nil {
		effectiveDeadline = parseDeadline(*body.Deadline)
	}
	if recruiting(effectiveStatus) && deadlinePassed(effectiveDeadline) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot open a course whose deadline has already passed"})
		return
	}
	actorID, _ := c.Get("user_id")
	if body.PeerReportsEnabled != nil && !database.InstructorOwnsCourse(course, actorID.(uint), "", false) {
		c.JSON(http.StatusForbidden, gin.H{"error": "เปิด/ปิดการรายงานโดยนักศึกษาได้เฉพาะอาจารย์ผู้สอนของรายวิชานี้"})
		return
	}

	updated, saved := database.UpdateCourse(uint(id), func(cs *models.Course) {
		if body.Code != nil {
			cs.Code = *body.Code
		}
		if body.Title != nil {
			cs.Title = *body.Title
		}
		if body.Semester != nil {
			cs.Semester = *body.Semester
		}
		if body.AcademicYear != nil {
			cs.AcademicYear = *body.AcademicYear
		}
		if body.LabBoySlots != nil {
			cs.LabBoySlots = *body.LabBoySlots
		}
		if body.Status != nil {
			cs.Status = *body.Status
			// Track whether the course was closed intentionally by the instructor
			// (vs deadline-based auto-close which leaves ClosedByInstructor=false).
			cs.ClosedByInstructor = *body.Status == models.StatusClosed
		}
		if body.Description != nil {
			cs.Description = body.Description
		}
		if body.Requirements != nil {
			cs.Requirements = body.Requirements
		}
		if body.Deadline != nil {
			cs.Deadline = parseDeadline(*body.Deadline)
		}
		if body.Section != nil {
			cs.Section = *body.Section
		}
		if body.Schedule != nil {
			cs.Schedule = *body.Schedule
		}
		if body.RequireGradeProof != nil {
			cs.RequireGradeProof = *body.RequireGradeProof
		}
	})
	if !saved {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save course"})
		return
	}
	if body.PeerReportsEnabled != nil {
		// Only write (and audit) an actual change, so re-saving the posting
		// form does not add a log row each time.
		cur, err := database.PeerReportSetting(uint(id))
		if err == nil && cur.Enabled != *body.PeerReportsEnabled {
			_, err = database.SetPeerReportsEnabled(uint(id), *body.PeerReportsEnabled, actorID.(uint))
		}
		if err != nil {
			log.Printf("set peer reports for course %d: %v", id, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "บันทึกประกาศแล้ว แต่บันทึกการตั้งค่าการรายงานไม่สำเร็จ กรุณาลองใหม่"})
			return
		}
	}
	c.JSON(http.StatusOK, updated)
}

// UpdateStatus godoc
// @Summary      อัพเดตสถานะวิชา
// @Tags         instructor
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id    path  int                        true  "Course ID"
// @Param        body  body  UpdateCourseStatusRequest  true  "สถานะใหม่"
// @Success      200   {object}  models.Course
// @Failure      403   {object}  handlers.ErrorResponse
// @Failure      404   {object}  handlers.ErrorResponse
// @Router       /instructor/courses/{id}/status [put]
func (h *Handler) UpdateStatus(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))

	course, ok := database.CourseByID(uint(id))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	if !ownsCourse(c, course) {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}

	var body UpdateCourseStatusRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if recruiting(body.Status) && deadlinePassed(course.Deadline) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot open a course whose deadline has already passed"})
		return
	}
	updated, saved := database.UpdateCourse(uint(id), func(cs *models.Course) {
		cs.Status = body.Status
		cs.ClosedByInstructor = body.Status == models.StatusClosed
	})
	if !saved {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save course"})
		return
	}
	c.JSON(http.StatusOK, updated)
}

// Delete godoc
// @Summary      ลบวิชา (แอดมิน) หรือปิดประกาศ (อาจารย์)
// @Description  แอดมินลบ row ทิ้งจริง ใช้ล้างข้อมูลนำเข้าที่ผิดพลาด — อาจารย์ลบประกาศของตัวเองแค่รีเซ็ตกลับเป็นฉบับร่างและลบใบสมัครที่ยื่นไว้ ตัว section (รหัสวิชา/กลุ่ม/เวลาเรียน) ยังอยู่ เลือกเปิดรับสมัครใหม่ได้อีกภายหลังโดยไม่ต้อง import ซ้ำ
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Param        id  path  int  true  "Course ID"
// @Success      204
// @Failure      403  {object}  handlers.ErrorResponse
// @Failure      404  {object}  handlers.ErrorResponse
// @Router       /instructor/courses/{id} [delete]
func (h *Handler) Delete(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))

	course, ok := database.CourseByID(uint(id))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	if !ownsCourse(c, course) {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}

	role, _ := c.Get("role")
	if role.(string) == "admin" {
		if err := database.DeleteCourse(uint(id)); err != nil {
			var blocked *database.CourseDeleteBlockedError
			if errors.As(err, &blocked) {
				c.JSON(http.StatusConflict, gin.H{"error": blocked.Error()})
				return
			}
			log.Printf("delete course %d: %v", id, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ลบรายวิชาไม่สำเร็จ กรุณาลองใหม่"})
			return
		}
	} else {
		if course.LabBoyRosterConfirmedAt != nil {
			c.JSON(http.StatusConflict, gin.H{"error": "ยืนยันรายชื่อ Lab Boy แล้ว ลบประกาศไม่ได้ — ยกเลิกการยืนยันรายชื่อก่อน"})
			return
		}
		if _, ok := database.ResetCourseToDraft(uint(id)); !ok {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot archive posting"})
			return
		}
	}
	c.Status(http.StatusNoContent)
}

// MyCourses godoc
// @Summary      รายการวิชาที่อาจารย์เชื่อมโยงไว้ (M:N) พร้อม source badge
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Success      200  {array}   database.CourseRelation
// @Router       /instructor/my-courses [get]
func (h *Handler) MyCourses(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	rels, err := database.MyCourseRelations(instructorID.(uint))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, rels)
}

// CourseCandidatesList godoc
// @Summary      วิชาที่ยังไม่ได้เชื่อมโยง (สำหรับ picker เพิ่มวิชา)
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Param        semester       query  string  false  "ภาคเรียน"
// @Param        academic_year  query  int     false  "ปีการศึกษา"
// @Param        q              query  string  false  "ค้นหา"
// @Success      200  {array}   models.Course
// @Router       /instructor/course-candidates [get]
func (h *Handler) CourseCandidatesList(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	academicYear, _ := strconv.Atoi(c.Query("academic_year"))
	candidates, err := database.CourseCandidates(
		instructorID.(uint),
		c.Query("semester"),
		academicYear,
		c.Query("q"),
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, candidates)
}

type addMyCourseRequest struct {
	CourseID uint `json:"course_id" binding:"required"`
}

// AddMyCourse godoc
// @Summary      เพิ่มวิชาเข้ารายการ (self_added — ดูเท่านั้น ไม่ได้สิทธิ์จัดการ)
// @Description  สร้าง course_instructors row ที่มี source='self_added' เพื่อให้อาจารย์
//               ติดตามวิชาได้จากหน้า "วิชาของฉัน" เท่านั้น  self_added ไม่ผ่าน
//               InstructorOwnsCourse ดังนั้นจะไม่ได้สิทธิ์ใด ๆ เพิ่มเติม เช่น
//               ดูผู้สมัคร อนุมัติใบสมัคร หรือแก้ประกาศ
// @Tags         instructor
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        body  body  addMyCourseRequest  true  "course_id"
// @Success      201  {object}  models.CourseInstructor
// @Failure      400  {object}  handlers.ErrorResponse
// @Failure      404  {object}  handlers.ErrorResponse
// @Router       /instructor/my-courses [post]
func (h *Handler) AddMyCourse(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	var body addMyCourseRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if _, ok := database.CourseByID(body.CourseID); !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	rel, ok := database.AddCourseRelation(body.CourseID, instructorID.(uint))
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not add course"})
		return
	}
	c.JSON(http.StatusCreated, rel)
}

// RemoveMyCourse godoc
// @Summary      ยกเลิกการเชื่อมโยงวิชาที่เพิ่มเอง
// @Description  ทำได้เฉพาะ source='self_added' เท่านั้น — วิชาจากตารางสอน (imported) ลบออกไม่ได้
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Param        id  path  int  true  "CourseInstructor relation ID"
// @Success      204
// @Failure      404  {object}  handlers.ErrorResponse
// @Router       /instructor/my-courses/{id} [delete]
func (h *Handler) RemoveMyCourse(c *gin.Context) {
	instructorID, _ := c.Get("user_id")
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	if !database.RemoveCourseRelation(uint(id), instructorID.(uint)) {
		c.JSON(http.StatusNotFound, gin.H{"error": "relation not found or not removable (imported courses cannot be unlinked)"})
		return
	}
	c.Status(http.StatusNoContent)
}

// Applicants godoc
// @Summary      รายชื่อผู้สมัครของวิชา
// @Tags         instructor
// @Produce      json
// @Security     BearerAuth
// @Param        id           path   int     true   "Course ID"
// @Param        role_applied query  string  false  "กรองตามประเภทที่สมัคร" Enums(labboy)
// @Param        status       query  string  false  "กรองตามสถานะ" Enums(pending, accepted, rejected, withdrawn)
// @Param        search       query  string  false  "ค้นหาด้วยชื่อหรือรหัสนักศึกษา"
// @Success      200          {array}   models.Application
// @Failure      403          {object}  handlers.ErrorResponse
// @Failure      404          {object}  handlers.ErrorResponse
// @Router       /instructor/courses/{id}/applicants [get]
func (h *Handler) Applicants(c *gin.Context) {
	role, _ := c.Get("role")
	courseID, _ := strconv.Atoi(c.Param("id"))

	course, ok := database.CourseByID(uint(courseID))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}
	if role.(string) != "staff" && !ownsCourse(c, course) {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}

	apps, err := database.ApplicantsForCourse(uint(courseID), c.Query("role_applied"), c.Query("status"), c.Query("search"))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	// Only instructors (and admin) see that an applicant was reported; staff
	// open this list for document work and never see reports.
	if role.(string) != "staff" {
		if err := attachConfirmedRecordCounts(apps, course.AcademicYear); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
			return
		}
	}
	c.JSON(http.StatusOK, apps)
}

// attachConfirmedRecordCounts flags applicants who have CONFIRMED Lab Boy
// performance reports, so the reviewer knows to open the details (which go
// through the audited performance-records endpoint). Only reports still in
// force for academicYear (the course's) count.
func attachConfirmedRecordCounts(apps []models.Application, academicYear int) error {
	ids := make([]uint, 0, len(apps))
	for _, a := range apps {
		ids = append(ids, a.StudentID)
	}
	counts, err := database.ConfirmedRecordCounts(ids, academicYear)
	if err != nil {
		return err
	}
	for i := range apps {
		apps[i].ConfirmedRecordCount = counts[apps[i].StudentID]
	}
	return nil
}
