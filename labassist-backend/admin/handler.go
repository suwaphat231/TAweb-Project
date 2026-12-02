// Package admin holds every backend endpoint under /api/v1/admin: user
// management, activity logs, system stats, and the course-import flow (in
// import.go). Keeping it separate from the other resource handlers means
// admin-only functionality always lives in one place.
package admin

import (
	"encoding/json"
	"errors"
	"fmt"
	"labassist/config"
	"labassist/database"
	"labassist/models"
	"labassist/piicrypto"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// CreateUserRequest is the request body for creating a user. Admins only set
// a name and a role — the account has no username/password/email yet;
// instructors fill in their own email themselves (via Google sign-in, wired
// up separately) rather than having an admin type it in for them.
type CreateUserRequest struct {
	FullName   string          `json:"full_name" binding:"required" example:"สมชาย ใจดี"`
	FullNameEn string          `json:"full_name_en" example:"Somchai Jaidee"`
	Role       models.UserRole `json:"role" binding:"required" example:"instructor"`

	// Student accounts only (role = student); ignored for other roles.
	NamePrefix string `json:"name_prefix" example:"นาย"`
	StudentID  string `json:"student_id" example:"660000000"`
	NationalID string `json:"national_id" example:"1101700230705"`
	Phone      string `json:"phone" example:"0812345678"`
	BirthDate  string `json:"birth_date" example:"2005-03-14"` // YYYY-MM-DD (ค.ศ.)
	// Email is optional: the student's @silpakorn.edu address links the
	// account exactly at first Google sign-in. Without it the account is
	// claimed only when the Google name matches full_name_en exactly.
	Email string `json:"email" example:"jaidee_s@silpakorn.edu"`
}

// UpdateUserRequest is the request body for editing a user's name/role
type UpdateUserRequest struct {
	FullName   *string          `json:"full_name,omitempty" example:"สมชาย ใจดี"`
	FullNameEn *string          `json:"full_name_en,omitempty" example:"Somchai Jaidee"`
	Role       *models.UserRole `json:"role,omitempty" example:"instructor"`
}

// UpdateUserStatusRequest is the request body for updating user active status
type UpdateUserStatusRequest struct {
	IsActive bool `json:"is_active" example:"true"`
}

// AdminStatsResponse is the response for admin stats endpoint
type AdminStatsResponse struct {
	TotalUsers           int64 `json:"total_users" example:"100"`
	TotalStudents        int64 `json:"total_students" example:"80"`
	TotalInstructors     int64 `json:"total_instructors" example:"10"`
	TotalCourses         int64 `json:"total_courses" example:"15"`
	OpenCourses          int64 `json:"open_courses" example:"5"`
	TotalApplications    int64 `json:"total_applications" example:"200"`
	AcceptedApplications int64 `json:"accepted_applications" example:"50"`
	PendingApplications  int64 `json:"pending_applications" example:"30"`
}

// DeleteCoursesByTermResponse is the response for the bulk term-delete endpoint
type DeleteCoursesByTermResponse struct {
	Deleted int `json:"deleted" example:"12"`
	// Skipped lists the courses kept because of open recruitment or records
	// that must be kept, each with the reason.
	Skipped []database.SkippedCourse `json:"skipped"`
}

type Handler struct {
	// ocrURL is the OCR service that reads academic-calendar PDFs.
	ocrURL string
}

func NewHandler(cfg *config.Config) *Handler { return &Handler{ocrURL: cfg.OCRServiceURL} }

// Stats godoc
// @Summary      สถิติภาพรวมของระบบ
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Success      200  {object}  AdminStatsResponse
// @Router       /admin/stats [get]
func (h *Handler) Stats(c *gin.Context) {
	var stats AdminStatsResponse
	counts := []struct {
		dst   *int64
		count func() (int64, error)
	}{
		{&stats.TotalUsers, database.CountUsers},
		{&stats.TotalStudents, func() (int64, error) { return database.CountUsersByRole(models.RoleStudent) }},
		{&stats.TotalInstructors, func() (int64, error) { return database.CountUsersByRole(models.RoleInstructor) }},
		{&stats.TotalCourses, database.CountCourses},
		{&stats.OpenCourses, database.CountOpenCourses},
		{&stats.TotalApplications, database.CountApplications},
		{&stats.AcceptedApplications, func() (int64, error) { return database.CountApplicationsByStatus(models.AppAccepted) }},
		{&stats.PendingApplications, func() (int64, error) { return database.CountApplicationsByStatus(models.AppPending) }},
	}
	for _, ct := range counts {
		n, err := ct.count()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
			return
		}
		*ct.dst = n
	}
	c.JSON(http.StatusOK, stats)
}

// Users godoc
// @Summary      รายการผู้ใช้ทั้งหมด
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        role    query  string  false  "กรองตาม role" Enums(student, instructor, staff, admin)
// @Param        search  query  string  false  "ค้นหาด้วยชื่อหรืออีเมล"
// @Param        limit   query  int     false  "จำนวนต่อหน้า (default 100)"
// @Param        offset  query  int     false  "ออฟเซ็ต (default 0)"
// @Success      200     {array}   models.User
// @Router       /admin/users [get]
func (h *Handler) Users(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))

	if limit < 1 || limit > 200 {
		limit = 100
	}

	users, err := database.ListUsers(c.Query("role"), c.Query("search"), limit, offset)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	rows, err := withRegCards(users)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, rows)
}

// StudentPersonalData godoc
// @Summary      ดูเลขประจำตัวประชาชนเต็มและวันเกิดของนักศึกษา (แอดมินเท่านั้น)
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        id  path  int  true  "User ID"
// @Success      200  {object}  map[string]string
// @Failure      404  {object}  handlers.ErrorResponse
// @Router       /admin/users/{id}/personal-data [get]
func (h *Handler) StudentPersonalData(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	u, ok := database.UserByID(uint(id))
	if !ok || u.Role != models.RoleStudent {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบนักศึกษา"})
		return
	}
	out := gin.H{"national_id": "", "birth_date": ""}
	for key, enc := range map[string]*string{"national_id": u.NationalIDEnc, "birth_date": u.BirthDateEnc} {
		if enc == nil {
			continue
		}
		v, err := piicrypto.Decrypt(*enc)
		if errors.Is(err, piicrypto.ErrNoKey) {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "ระบบยังไม่ได้ตั้งค่ากุญแจเข้ารหัส (PII_ENCRYPTION_KEY)"})
			return
		}
		if err != nil {
			log.Printf("decrypt %s of user %d: %v", key, u.ID, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ถอดรหัสข้อมูลไม่ได้ (กุญแจเข้ารหัสอาจถูกเปลี่ยน)"})
			return
		}
		if key == "national_id" && len(v) == 13 {
			v = v[0:1] + "-" + v[1:5] + "-" + v[5:10] + "-" + v[10:12] + "-" + v[12:]
		}
		out[key] = v
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, out)
}

// addPersonalData puts the admin-entered national ID (masked) and birth
// date on an admin user-list row. A value that cannot be decrypted (no key,
// or a key that changed) is left out rather than failing the whole list.
func addPersonalData(row map[string]any, u models.User) {
	if u.NationalIDEnc != nil {
		if id, err := piicrypto.Decrypt(*u.NationalIDEnc); err == nil {
			row["national_id_masked"] = maskNationalID(id)
		}
	}
	if u.BirthDateEnc != nil {
		if d, err := piicrypto.Decrypt(*u.BirthDateEnc); err == nil {
			row["birth_date"] = d
		}
	}
}

// withRegCards adds, for students, the status OCR read off their REG card
// (ocr_student_status) and whether the card image exists (has_reg_card), so
// the admin can spot students who are no longer ปกติ and suspend them.
// models.User has its own MarshalJSON, so the fields are merged into its
// JSON object rather than added by embedding.
func withRegCards(users []models.User) ([]map[string]any, error) {
	ids := make([]uint, 0, len(users))
	for _, u := range users {
		if u.Role == models.RoleStudent {
			ids = append(ids, u.ID)
		}
	}
	cards, err := database.StudentRegCardsByUserIDs(ids)
	if err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(users))
	for _, u := range users {
		raw, err := json.Marshal(u)
		if err != nil {
			return nil, err
		}
		row := map[string]any{}
		if err := json.Unmarshal(raw, &row); err != nil {
			return nil, err
		}
		if u.Role == models.RoleStudent {
			card := cards[u.ID]
			row["ocr_student_status"] = card.OcrStudentStatus
			row["has_reg_card"] = card.HasImage
			addPersonalData(row, u)
		}
		out = append(out, row)
	}
	return out, nil
}

// StudentRegCardFile godoc
// @Summary      รูปบัตรโปรไฟล์ REG ของนักศึกษา (แอดมิน)
// @Tags         admin
// @Produce      image/png
// @Security     BearerAuth
// @Param        id  path  int  true  "User ID ของนักศึกษา"
// @Router       /admin/users/{id}/student-info/file [get]
func (h *Handler) StudentRegCardFile(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	u, ok := database.UserByID(uint(id))
	if !ok || u.Role != models.RoleStudent {
		c.JSON(http.StatusNotFound, gin.H{"error": "ไม่พบนักศึกษา"})
		return
	}
	fileName, data, ok := database.StudentInfoImageByUserID(u.ID)
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "นักศึกษายังไม่ได้อัปโหลดบัตร REG"})
		return
	}
	contentType := http.DetectContentType(data)
	if !strings.HasPrefix(contentType, "image/") {
		contentType = "application/octet-stream"
	}
	c.Header("Content-Disposition", fmt.Sprintf(`inline; filename=%q`, fileName))
	c.Data(http.StatusOK, contentType, data)
}

// CreateUser godoc
// @Summary      สร้างผู้ใช้ใหม่ (ชื่อ + บทบาทเท่านั้น)
// @Tags         admin
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        body  body      CreateUserRequest  true  "ข้อมูลผู้ใช้"
// @Success      201   {object}  models.User
// @Failure      400   {object}  handlers.ErrorResponse
// @Router       /admin/users [post]
func (h *Handler) CreateUser(c *gin.Context) {
	var body CreateUserRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	switch body.Role {
	case models.RoleStudent, models.RoleInstructor, models.RoleStaff:
	case models.RoleAdmin:
		c.JSON(http.StatusForbidden, gin.H{"error": "ไม่สามารถสร้างบัญชีผู้ดูแลระบบ (Admin) จากหน้านี้ได้"})
		return
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "บทบาทไม่ถูกต้อง"})
		return
	}
	u := models.User{
		FullName:   strings.TrimSpace(body.FullName),
		FullNameEn: strings.TrimSpace(body.FullNameEn),
		Role:       body.Role,
	}
	if u.FullName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "กรุณากรอกชื่อ-นามสกุล"})
		return
	}
	if body.Role == models.RoleStudent {
		status, msg := fillStudentFields(&u, body)
		if status != 0 {
			c.JSON(status, gin.H{"error": msg})
			return
		}
	}

	user, err := database.CreateUser(u)
	if err != nil {
		if errors.Is(err, database.ErrConflict) {
			c.JSON(http.StatusConflict, gin.H{"error": "ข้อมูลซ้ำกับบัญชีที่มีอยู่แล้ว (รหัสนักศึกษาหรืออีเมล)"})
			return
		}
		log.Printf("create user: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่"})
		return
	}
	c.JSON(http.StatusCreated, user)
}

// fillStudentFields validates the student-only fields of a create request
// and copies them onto u, encrypting the national ID and birth date. It
// returns a non-zero HTTP status and a Thai message when something is wrong.
func fillStudentFields(u *models.User, body CreateUserRequest) (int, string) {
	if !models.IsValidNamePrefix(body.NamePrefix) {
		return http.StatusBadRequest, "กรุณาเลือกคำนำหน้า (นาย / นางสาว)"
	}
	studentID, ok := normalizeStudentID(body.StudentID)
	if !ok {
		return http.StatusBadRequest, "รหัสนักศึกษาต้องเป็นตัวเลข 8-10 หลัก"
	}
	nationalID, ok := normalizeNationalID(body.NationalID)
	if !ok {
		return http.StatusBadRequest, "เลขประจำตัวประชาชนไม่ถูกต้อง (ต้องมี 13 หลักและเลขตรวจสอบถูกต้อง)"
	}
	phone, ok := normalizePhone(body.Phone)
	if !ok {
		return http.StatusBadRequest, "เบอร์โทรศัพท์ต้องเป็นตัวเลข 9-10 หลัก"
	}
	birthDate, ok := normalizeBirthDate(body.BirthDate, time.Now())
	if !ok {
		return http.StatusBadRequest, "วันเกิดไม่ถูกต้อง"
	}
	email, ok := normalizeUniversityEmail(body.Email)
	if !ok {
		return http.StatusBadRequest, "อีเมลต้องเป็นอีเมลมหาวิทยาลัย (@silpakorn.edu)"
	}
	if email == "" && u.FullNameEn == "" {
		return http.StatusBadRequest, "กรุณากรอกชื่อภาษาอังกฤษหรืออีเมลมหาวิทยาลัย เพื่อให้ระบบผูกบัญชีตอนนักศึกษาเข้าสู่ระบบด้วย Google"
	}

	if taken, err := database.StudentIDTaken(studentID); err != nil {
		log.Printf("create student: check student_id: %v", err)
		return http.StatusInternalServerError, "สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่"
	} else if taken {
		return http.StatusConflict, "รหัสนักศึกษานี้มีบัญชีอยู่แล้ว (รวมถึงบัญชีที่ถูกลบ)"
	}
	if email != "" {
		if taken, err := database.EmailTaken(email); err != nil {
			log.Printf("create student: check email: %v", err)
			return http.StatusInternalServerError, "สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่"
		} else if taken {
			return http.StatusConflict, "อีเมลนี้มีบัญชีอยู่แล้ว"
		}
	}

	nidEnc, err := piicrypto.Encrypt(nationalID)
	if err == nil {
		var bdEnc string
		if bdEnc, err = piicrypto.Encrypt(birthDate); err == nil {
			u.NationalIDEnc = &nidEnc
			u.BirthDateEnc = &bdEnc
		}
	}
	if errors.Is(err, piicrypto.ErrNoKey) {
		return http.StatusServiceUnavailable, "ระบบยังไม่ได้ตั้งค่ากุญแจเข้ารหัส (PII_ENCRYPTION_KEY) จึงบันทึกเลขประจำตัวประชาชนและวันเกิดไม่ได้ กรุณาติดต่อผู้ดูแลเซิร์ฟเวอร์"
	}
	if err != nil {
		log.Printf("create student: encrypt: %v", err)
		return http.StatusInternalServerError, "สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่"
	}

	u.NamePrefix = body.NamePrefix
	u.StudentID = &studentID
	u.Phone = &phone
	u.Email = email
	return 0, ""
}

// UpdateUser godoc
// @Summary      แก้ไขชื่อ/บทบาทผู้ใช้
// @Tags         admin
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id    path  int                 true  "User ID"
// @Param        body  body  UpdateUserRequest  true  "ข้อมูลที่ต้องการแก้ไข"
// @Success      200   {object}  models.User
// @Failure      404   {object}  handlers.ErrorResponse
// @Router       /admin/users/{id} [put]
func (h *Handler) UpdateUser(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var body UpdateUserRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Prevent an admin from changing their own role — avoids accidental
	// lock-out and enforces the principle that role changes require another
	// admin to approve.
	callerID, _ := c.Get("user_id")
	if body.Role != nil && callerID != nil && uint(id) == callerID.(uint) {
		c.JSON(http.StatusForbidden, gin.H{"error": "ไม่สามารถเปลี่ยนบทบาทของตัวเองได้"})
		return
	}

	updated, ok := database.UpdateUser(uint(id), func(u *models.User) {
		if body.FullName != nil {
			u.FullName = *body.FullName
		}
		if body.FullNameEn != nil {
			u.FullNameEn = strings.TrimSpace(*body.FullNameEn)
		}
		if body.Role != nil {
			u.Role = *body.Role
		}
	})
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	c.JSON(http.StatusOK, updated)
}

// UpdateUserStatus godoc
// @Summary      อัพเดตสถานะผู้ใช้ (เปิด/ปิด)
// @Tags         admin
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id    path  int                      true  "User ID"
// @Param        body  body  UpdateUserStatusRequest  true  "สถานะใหม่"
// @Success      200   {object}  models.User
// @Failure      404   {object}  handlers.ErrorResponse
// @Router       /admin/users/{id}/status [put]
func (h *Handler) UpdateUserStatus(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var body UpdateUserStatusRequest
	c.ShouldBindJSON(&body)

	updated, ok := database.UpdateUser(uint(id), func(u *models.User) {
		u.IsActive = body.IsActive
	})
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	c.JSON(http.StatusOK, updated)
}

// DeleteUser godoc
// @Summary      ลบผู้ใช้
// @Description  ลบแบบซ่อน: ผู้ใช้จะหายจากรายการและเข้าสู่ระบบไม่ได้ แต่ใบสมัคร วิชาที่สอน รายงาน และประวัติอื่นๆ ยังคงอยู่
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        id  path  int  true  "User ID"
// @Success      204
// @Failure      404  {object}  handlers.ErrorResponse
// @Failure      409  {object}  handlers.ErrorResponse
// @Router       /admin/users/{id} [delete]
func (h *Handler) DeleteUser(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if uint(id) == c.GetUint("user_id") {
		c.JSON(http.StatusConflict, gin.H{"error": "ลบบัญชีของตัวเองไม่ได้"})
		return
	}

	if err := database.DeleteUser(uint(id)); err != nil {
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		default:
			log.Printf("delete user %d: %v", id, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "ลบผู้ใช้ไม่สำเร็จ กรุณาลองใหม่"})
		}
		return
	}
	c.Status(http.StatusNoContent)
}

// Logs godoc
// @Summary      ดู activity log
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        user_id  query  int     false  "กรองตาม user ID"
// @Param        method   query  string  false  "กรองตาม HTTP method" Enums(GET, POST, PUT, DELETE)
// @Param        page     query  int     false  "หน้า (default 1)"
// @Param        limit    query  int     false  "จำนวนต่อหน้า (default 50)"
// @Success      200      {object}  handlers.LogsResponse
// @Router       /admin/logs [get]
func (h *Handler) Logs(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	offset := (page - 1) * limit

	logs, total, err := database.ListActivityLogs(c.Query("user_id"), c.Query("method"), offset, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data":  logs,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

// InstructorCourses godoc
// @Summary      รายวิชาที่อาจารย์คนนี้สอน
// @Description  จับคู่ด้วย ID บัญชีโดยตรง และด้วยชื่อกับข้อมูลผู้สอนที่นำเข้าจากไฟล์ Excel (ครอบคลุมทั้งผู้สอนหลักและผู้ร่วมสอน)
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        id  path  int  true  "User ID"
// @Success      200  {array}   models.Course
// @Failure      404  {object}  handlers.ErrorResponse
// @Router       /admin/users/{id}/courses [get]
func (h *Handler) InstructorCourses(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	user, ok := database.UserByID(uint(id))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	courses, err := database.CoursesTaughtBy(user.ID, user.FullName, false)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, courses)
}

// CoreCourseCatalog godoc
// @Summary      รายวิชาหลักของภาควิชา (สำหรับช่วยพิมพ์ตอนเพิ่มวิชาเอง)
// @Description  ดึงจากตาราง core_courses ซึ่งเป็นรายวิชาที่ใช้จับคู่กับ OCR ทรานสคริปต์ ไม่ใช่รายวิชาที่นำเข้าจาก Excel
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Success      200  {array}   models.CoreCourse
// @Router       /admin/core-courses [get]
func (h *Handler) CoreCourseCatalog(c *gin.Context) {
	catalog, err := database.CoreCourseCatalog()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		return
	}
	c.JSON(http.StatusOK, catalog)
}

// DeleteCoursesByTerm godoc
// @Summary      ลบวิชาทั้งหมดของภาคการศึกษาที่ระบุ
// @Description  ใช้เพื่อล้างข้อมูลที่นำเข้าผิดพลาด เช่น หลังจากอัปโหลดไฟล์ Excel ผิดเทอม
// @Tags         admin
// @Produce      json
// @Security     BearerAuth
// @Param        semester      query  string  true  "ภาคการศึกษา"
// @Param        academic_year query  int     true  "ปีการศึกษา"
// @Success      200  {object}  DeleteCoursesByTermResponse
// @Failure      400  {object}  handlers.ErrorResponse
// @Router       /admin/courses/term [delete]
func (h *Handler) DeleteCoursesByTerm(c *gin.Context) {
	semester := c.Query("semester")
	academicYear, yearErr := strconv.Atoi(c.Query("academic_year"))
	if semester == "" || yearErr != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "semester and academic_year are required"})
		return
	}

	deleted, skipped, err := database.DeleteCoursesByTerm(semester, academicYear)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ลบรายวิชาไม่สำเร็จ กรุณาลองใหม่"})
		return
	}
	c.JSON(http.StatusOK, DeleteCoursesByTermResponse{Deleted: deleted, Skipped: skipped})
}

