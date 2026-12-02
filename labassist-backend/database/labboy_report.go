package database

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"labassist/filestore"
	"labassist/models"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ErrStaleReport means the report changed (usually its status) between the
// caller loading it and trying to write — the caller should reload.
var ErrStaleReport = errors.New("report was changed by someone else")

// ErrDuplicateReport means an open report already covers the same Lab Boy
// job, incident date and category.
var ErrDuplicateReport = errors.New("duplicate report")

// ErrReporterDailyLimit means the student already sent a report today
// (Asia/Bangkok); a student may send only one per day.
var ErrReporterDailyLimit = errors.New("student already reported today")

// Student-filed report errors: both the reporter and the reported student
// must be accepted Lab Boys of the same course.
var (
	ErrPeerReporterNotAccepted = errors.New("reporter is not an accepted Lab Boy in the course")
	ErrPeerTargetNotAccepted   = errors.New("reported student is not an accepted Lab Boy in the course")
	// ErrPeerReportsDisabled: the course instructor has not opened
	// student-filed reports for this course row.
	ErrPeerReportsDisabled = errors.New("student reports are not enabled for this course")
	// ErrCourseNotReportReady: the course's Lab Boy roster is not confirmed
	// yet, or staff have not confirmed the work schedule.
	ErrCourseNotReportReady = errors.New("course roster or work schedule is not confirmed")
)

// CourseReportReady is whether Lab Boy reports are open for a course row:
// the instructor has confirmed the roster (sent to staff) and staff have
// confirmed the work schedule. Before that the Lab Boys have not started
// working, so there is nothing to report (user rule, 2026-11-29). The course
// must come from CourseByID, which fills these from the active posting.
func CourseReportReady(c models.Course) bool {
	return c.LabBoyRosterConfirmedAt != nil && c.LabBoyScheduleConfirmed
}

func courseReportReadyTx(tx *gorm.DB, courseID uint) (bool, error) {
	var n int64
	err := tx.Model(&models.Posting{}).
		Where("course_id = ? AND is_active = ? AND lab_boy_roster_confirmed_at IS NOT NULL AND lab_boy_schedule_confirmed = ?", courseID, true, true).
		Count(&n).Error
	return n > 0, err
}

// MinPeerReportLabBoys is the group size (accepted Lab Boys, the reporter
// included) below which the app warns that the reported student may be able
// to guess who sent a report. It is advice only: since 2026-11-29 the course
// instructor opens or closes student reports per course row, whatever its
// size.
const MinPeerReportLabBoys = 6

// AppealWindow is how long the reported student has, from the moment a
// report takes effect, to send their one appeal.
const AppealWindow = 7 * 24 * time.Hour

// Appeal errors.
var (
	ErrAppealClosed   = errors.New("appeal window is closed")
	ErrAlreadyAppealed = errors.New("report was already appealed")
)

// AcceptedLabBoyCount is how many accepted Lab Boys a course (one section
// row) has — what the student-report threshold is checked against.
func AcceptedLabBoyCount(courseID uint) (int64, error) {
	var n int64
	err := DB.Model(&models.Application{}).Where("course_id = ? AND status = ?", courseID, models.AppAccepted).Count(&n).Error
	return n, err
}


// peerReportsEnabledTx is whether the course instructor has opened
// student-filed reports for this course row. Off by default.
func peerReportsEnabledTx(tx *gorm.DB, courseID uint) (bool, error) {
	var s models.CoursePeerReportSetting
	err := tx.Where("course_id = ?", courseID).Limit(1).Find(&s).Error
	return s.Enabled, err
}

// PeerReportSetting returns a course row's switch (zero value = off).
func PeerReportSetting(courseID uint) (models.CoursePeerReportSetting, error) {
	var s models.CoursePeerReportSetting
	err := DB.Where("course_id = ?", courseID).Limit(1).Find(&s).Error
	s.CourseID = courseID
	return s, err
}

// SetPeerReportsEnabled turns student-filed reports on or off for one
// course row and records who did it, with the group size at that moment,
// in the append-only audit log. Turning it off only stops new reports;
// reports already sent stay reviewable and appeals are unaffected.
func SetPeerReportsEnabled(courseID uint, enabled bool, actorID uint) (models.CoursePeerReportSetting, error) {
	s := models.CoursePeerReportSetting{CourseID: courseID, Enabled: enabled, UpdatedByID: &actorID, UpdatedAt: time.Now()}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var old models.CoursePeerReportSetting
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("course_id = ?", courseID).Limit(1).Find(&old).Error; err != nil {
			return err
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "course_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"enabled", "updated_by_id", "updated_at"}),
		}).Create(&s).Error; err != nil {
			return err
		}
		var n int64
		if err := tx.Model(&models.Application{}).Where("course_id = ? AND status = ?", courseID, models.AppAccepted).Count(&n).Error; err != nil {
			return err
		}
		val := func(on bool) string { return fmt.Sprintf(`{"enabled":%t,"accepted_labboys":%d}`, on, n) }
		return tx.Create(&models.StaffAuditLog{
			EntityType: "course_peer_report_setting",
			EntityID:   courseID,
			Action:     map[bool]string{true: "enable_peer_reports", false: "disable_peer_reports"}[enabled],
			ActorID:    actorID,
			ActorName:  userName(actorID),
			OldValue:   val(old.Enabled),
			NewValue:   val(enabled),
		}).Error
	})
	return s, err
}

const reportAuditEntity = "labboy_report"

func enrichReport(r models.LabBoyReport) models.LabBoyReport {
	if u, ok := UserByID(r.StudentID); ok {
		r.StudentName = u.DisplayName()
		if u.StudentID != nil {
			r.StudentCode = *u.StudentID
		}
	}
	if u, ok := UserByID(r.ReporterID); ok {
		r.ReporterName = u.FullName
		r.ReporterRole = string(u.Role)
	}
	if c, ok := CourseByID(r.CourseID); ok {
		r.CourseCode = c.Code
		r.CourseTitle = c.Title
		r.CourseSection = c.Section
		r.CourseSemester = c.Semester
		r.CourseYear = c.AcademicYear
	}
	return r
}

func userName(id uint) string {
	if u, ok := UserByID(id); ok {
		return u.DisplayName()
	}
	return ""
}

// writeReportAudit appends to the shared staff_audit_logs table — the same
// append-only trail the staff document workflow uses — so report activity
// is never stored somewhere that can be edited from the app.
func writeReportAudit(tx *gorm.DB, reportID uint, action string, actorID uint, oldValue, newValue, reason string) error {
	return tx.Create(&models.StaffAuditLog{
		EntityType: reportAuditEntity,
		EntityID:   reportID,
		Action:     action,
		ActorID:    actorID,
		ActorName:  userName(actorID),
		OldValue:   oldValue,
		NewValue:   newValue,
		Reason:     truncateRunes(reason, 500),
	}).Error
}

// LogSensitiveAccess records that a user looked at data that can affect a
// student's job applications (confirmed history, evidence files). It is
// best-effort like CreateActivityLog: a failed audit write must not block
// the read, so the error is returned for the caller to log.
func LogSensitiveAccess(entityType string, entityID uint, action string, actorID uint, detail string) error {
	return DB.Create(&models.StaffAuditLog{
		EntityType: entityType,
		EntityID:   entityID,
		Action:     action,
		ActorID:    actorID,
		ActorName:  userName(actorID),
		NewValue:   detail,
	}).Error
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func reportSnapshot(r models.LabBoyReport) string {
	b, _ := json.Marshal(map[string]any{
		"application_id": r.ApplicationID,
		"incident_date":  r.IncidentDate.Format("2006-01-02"),
		"category":       r.Category,
		"description":    r.Description,
		"impact":         r.Impact,
	})
	return string(b)
}

// hasOpenDuplicateTx reports whether another non-withdrawn report covers the
// same application, incident date and category.
func hasOpenDuplicateTx(tx *gorm.DB, r models.LabBoyReport) (bool, error) {
	var n int64
	err := tx.Model(&models.LabBoyReport{}).
		Where("application_id = ? AND incident_date = ? AND category = ? AND status <> ? AND id <> ?",
			r.ApplicationID, r.IncidentDate.Format("2006-01-02"), r.Category, models.ReportWithdrawn, r.ID).
		Count(&n).Error
	return n > 0, err
}

// CreateReportDraft saves a new DRAFT report with its first timeline entry
// and audit row, all or nothing.
func CreateReportDraft(r *models.LabBoyReport) error {
	r.ID = 0
	r.Status = models.ReportDraft
	r.SubmittedAt = nil
	return DB.Transaction(func(tx *gorm.DB) error {
		// Lock the application row so two concurrent creates for the same
		// incident cannot both pass the duplicate check.
		var app models.Application
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").First(&app, r.ApplicationID).Error; err != nil {
			return err
		}
		dup, err := hasOpenDuplicateTx(tx, *r)
		if err != nil {
			return err
		}
		if dup {
			return ErrDuplicateReport
		}
		if err := tx.Create(r).Error; err != nil {
			return err
		}
		if err := tx.Create(&models.LabBoyReportStatusHistory{
			ReportID: r.ID, ToStatus: models.ReportDraft, ActorID: r.ReporterID,
		}).Error; err != nil {
			return err
		}
		return writeReportAudit(tx, r.ID, "create_draft", r.ReporterID, "", reportSnapshot(*r), "")
	})
}

// CreateSubmittedPeerReport saves a report a student sent in about another
// Lab Boy of the same course. It goes straight to SUBMITTED — there is no
// student draft — and waits for the course instructor to confirm or reject
// it; until then it does not flag the student. The course's instructors are
// notified. The reported student is not.
func CreateSubmittedPeerReport(r *models.LabBoyReport) error {
	r.ID = 0
	r.Status = models.ReportSubmitted
	now := time.Now()
	r.SubmittedAt = &now
	r.CreatedAt = now
	r.UpdatedAt = now

	return DB.Transaction(func(tx *gorm.DB) error {
		var target models.Application
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&target, r.ApplicationID).Error; err != nil {
			return err
		}
		if target.Status != models.AppAccepted || target.StudentID == r.ReporterID {
			return ErrPeerTargetNotAccepted
		}
		var reporter models.Application
		err := tx.Where("course_id = ? AND student_id = ? AND status = ?", target.CourseID, r.ReporterID, models.AppAccepted).
			First(&reporter).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrPeerReporterNotAccepted
		}
		if err != nil {
			return err
		}

		if ready, err := courseReportReadyTx(tx, target.CourseID); err != nil {
			return err
		} else if !ready {
			return ErrCourseNotReportReady
		}
		if on, err := peerReportsEnabledTx(tx, target.CourseID); err != nil {
			return err
		} else if !on {
			return ErrPeerReportsDisabled
		}

		// One report per student per day. The reporter's application row is
		// locked above, so two concurrent sends cannot both pass this check.
		bangkok := time.FixedZone("Asia/Bangkok", 7*60*60)
		nowBKK := now.In(bangkok)
		dayStart := time.Date(nowBKK.Year(), nowBKK.Month(), nowBKK.Day(), 0, 0, 0, 0, bangkok)
		var sentToday int64
		if err := tx.Model(&models.LabBoyReport{}).
			Where("reporter_id = ? AND created_at >= ? AND created_at < ?", r.ReporterID, dayStart, dayStart.AddDate(0, 0, 1)).
			Count(&sentToday).Error; err != nil {
			return err
		}
		if sentToday > 0 {
			return ErrReporterDailyLimit
		}

		r.StudentID = target.StudentID
		r.CourseID = target.CourseID
		if dup, err := hasOpenDuplicateTx(tx, *r); err != nil {
			return err
		} else if dup {
			return ErrDuplicateReport
		}
		if err := tx.Create(r).Error; err != nil {
			return err
		}
		const note = "นักศึกษาส่งรายงาน รออาจารย์ผู้สอนตรวจสอบ"
		from := models.ReportDraft
		if err := tx.Create(&models.LabBoyReportStatusHistory{
			ReportID: r.ID, FromStatus: &from, ToStatus: models.ReportSubmitted,
			ActorID: r.ReporterID, Reason: note, CreatedAt: now,
		}).Error; err != nil {
			return err
		}
		if err := writeReportAudit(tx, r.ID, "submit_student_report", r.ReporterID, "", reportSnapshot(*r), note); err != nil {
			return err
		}

		courseName := ""
		var course models.Course
		if err := tx.First(&course, r.CourseID).Error; err == nil {
			courseName = strings.TrimSpace(course.Code + " " + course.Title)
		}
		var links []models.CourseInstructor
		if err := tx.Where("course_id = ? AND source = ? AND archived_at IS NULL",
			r.CourseID, models.CourseInstructorImported).Find(&links).Error; err != nil {
			return err
		}
		notifs := make([]models.Notification, 0, len(links))
		for _, link := range links {
			notifs = append(notifs, models.Notification{
				UserID: link.InstructorID, CourseID: &r.CourseID,
				Title: "มีรายงาน Lab Boy จากนักศึกษา รอการตรวจสอบ",
				Body:  "นักศึกษาส่งรายงานการปฏิบัติงานของ Lab Boy ในรายวิชา " + courseName + " กรุณาตรวจสอบและยืนยันหรือไม่รับรายงานที่เมนู \"รายงานนักศึกษา\"",
			})
		}
		return createNotificationsTx(tx, notifs)
	})
}


// UpdateReportDraft overwrites the editable fields of a report that is still
// a DRAFT. The previous values go to the audit log, so even draft edits
// leave a trail.
func UpdateReportDraft(id, actorID uint, apply func(r *models.LabBoyReport)) (models.LabBoyReport, error) {
	var out models.LabBoyReport
	err := DB.Transaction(func(tx *gorm.DB) error {
		var r models.LabBoyReport
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&r, id).Error; err != nil {
			return err
		}
		if r.Status != models.ReportDraft {
			return ErrStaleReport
		}
		before := reportSnapshot(r)
		apply(&r)
		dup, err := hasOpenDuplicateTx(tx, r)
		if err != nil {
			return err
		}
		if dup {
			return ErrDuplicateReport
		}
		if err := tx.Model(&models.LabBoyReport{}).Where("id = ? AND status = ?", id, models.ReportDraft).
			Updates(map[string]any{
				"application_id": r.ApplicationID,
				"student_id":     r.StudentID,
				"course_id":      r.CourseID,
				"incident_date":  r.IncidentDate,
				"category":       r.Category,
				"description":    r.Description,
				"impact":         r.Impact,
			}).Error; err != nil {
			return err
		}
		out = r
		return writeReportAudit(tx, id, "update_draft", actorID, before, reportSnapshot(r), "")
	})
	if err != nil {
		return models.LabBoyReport{}, err
	}
	return enrichReport(out), nil
}

func ReportByID(id uint) (models.LabBoyReport, bool) {
	var r models.LabBoyReport
	if DB.First(&r, id).Error != nil {
		return r, false
	}
	return enrichReport(r), true
}

// ReportTransition is one status change and everything that must be saved
// with it.
type ReportTransition struct {
	ReportID uint
	From     models.ReportStatus
	To       models.ReportStatus
	ActorID  uint
	Reason   string
	// Action names the audit entry (submit, confirm, ...).
	Action string
	// Review is saved when a reviewer made a decision.
	Review *models.ReviewDecision
	// ClearReconsideration resets the student's pending reconsideration
	// request (when a reviewer reopens or declines it).
	ClearReconsideration bool
	// AppealDeadline is stored when the report takes effect (→ CONFIRMED).
	AppealDeadline *time.Time
	Notifications  []models.Notification
}

// ApplyReportTransition moves a report from t.From to t.To in one
// transaction: the status update only succeeds if the report is still in
// t.From (so two reviewers clicking at once cannot both win), and the
// timeline, review, audit row and notifications are saved with it or not at
// all. From == To is allowed for decisions that do not change the status
// (declining a reconsideration request); then no timeline row is written.
func ApplyReportTransition(t ReportTransition) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{"status": t.To, "updated_at": time.Now()}
		if t.From == models.ReportDraft && t.To != models.ReportWithdrawn {
			updates["submitted_at"] = time.Now()
		}
		if t.ClearReconsideration {
			updates["reconsideration_requested_at"] = nil
		}
		if t.AppealDeadline != nil {
			updates["appeal_deadline"] = *t.AppealDeadline
		}
		res := tx.Model(&models.LabBoyReport{}).Where("id = ? AND status = ?", t.ReportID, t.From).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrStaleReport
		}
		if t.From != t.To {
			from := t.From
			if err := tx.Create(&models.LabBoyReportStatusHistory{
				ReportID: t.ReportID, FromStatus: &from, ToStatus: t.To, ActorID: t.ActorID, Reason: t.Reason,
			}).Error; err != nil {
				return err
			}
		}
		if t.Review != nil {
			if err := tx.Create(&models.LabBoyReportReview{
				ReportID: t.ReportID, ReviewerID: t.ActorID, Decision: *t.Review, Reason: t.Reason,
			}).Error; err != nil {
				return err
			}
		}
		if err := writeReportAudit(tx, t.ReportID, t.Action, t.ActorID, string(t.From), string(t.To), t.Reason); err != nil {
			return err
		}
		return createNotificationsTx(tx, t.Notifications)
	})
}

func createNotificationsTx(tx *gorm.DB, notifs []models.Notification) error {
	if len(notifs) == 0 {
		return nil
	}
	for i := range notifs {
		notifs[i].ID = 0
		notifs[i].CreatedAt = time.Now()
	}
	return tx.Create(&notifs).Error
}

// NewReportResponse is a response plus its attachments and the side effects
// it triggers.
type NewReportResponse struct {
	Response models.LabBoyReportResponse
	Files    []models.LabBoyReportEvidence
	// ExpectStatus guards against the report moving on while the author was
	// typing; the insert fails with ErrStaleReport if it did.
	ExpectStatus models.ReportStatus
	// ResumeReview moves AWAITING_RESPONSE back to UNDER_REVIEW now that the
	// requested information has arrived.
	ResumeReview bool
	// RequestReconsideration flags a CONFIRMED report for another look: the
	// reported student's appeal. Only once per report, and only until its
	// AppealDeadline.
	RequestReconsideration bool
	Notifications          []models.Notification
}

// AddReportResponse saves an append-only response with its files, and the
// status change it implies, in one transaction.
func AddReportResponse(n NewReportResponse) (models.LabBoyReportResponse, error) {
	resp := n.Response
	keys, err := storeEvidenceFiles(n.Files)
	if err != nil {
		return models.LabBoyReportResponse{}, err
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		var r models.LabBoyReport
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&r, resp.ReportID).Error; err != nil {
			return err
		}
		if r.Status != n.ExpectStatus {
			return ErrStaleReport
		}
		if n.RequestReconsideration {
			if r.StudentID != resp.AuthorID {
				return ErrStaleReport
			}
			if r.AppealDeadline == nil || time.Now().After(*r.AppealDeadline) {
				return ErrAppealClosed
			}
			// One appeal per report, ever: the pending marker is cleared
			// once decided, so check the appeal row itself.
			var prior int64
			if err := tx.Model(&models.LabBoyReportResponse{}).
				Where("report_id = ? AND kind = ?", r.ID, models.ResponseReconsideration).Count(&prior).Error; err != nil {
				return err
			}
			if prior > 0 || r.ReconsiderationRequestedAt != nil {
				return ErrAlreadyAppealed
			}
		}
		resp.ID = 0
		if err := tx.Create(&resp).Error; err != nil {
			return err
		}
		for i := range n.Files {
			f := n.Files[i]
			f.ID = 0
			f.ReportID = resp.ReportID
			f.UploadedByID = resp.AuthorID
			f.ResponseID = &resp.ID
			if err := tx.Create(&f).Error; err != nil {
				return err
			}
		}
		if err := writeReportAudit(tx, r.ID, "add_response", resp.AuthorID, "", fmt.Sprintf("%s (%d files)", resp.Kind, len(n.Files)), ""); err != nil {
			return err
		}
		if n.RequestReconsideration {
			if err := tx.Model(&models.LabBoyReport{}).Where("id = ?", r.ID).
				Update("reconsideration_requested_at", time.Now()).Error; err != nil {
				return err
			}
			if err := writeReportAudit(tx, r.ID, "request_reconsideration", resp.AuthorID, "", "", resp.Message); err != nil {
				return err
			}
		}
		if n.ResumeReview && r.Status == models.ReportAwaitingResponse {
			if err := tx.Model(&models.LabBoyReport{}).Where("id = ?", r.ID).
				Updates(map[string]any{"status": models.ReportUnderReview, "updated_at": time.Now()}).Error; err != nil {
				return err
			}
			from := models.ReportAwaitingResponse
			if err := tx.Create(&models.LabBoyReportStatusHistory{
				ReportID: r.ID, FromStatus: &from, ToStatus: models.ReportUnderReview, ActorID: resp.AuthorID,
				Reason: "ได้รับข้อมูลเพิ่มเติมแล้ว",
			}).Error; err != nil {
				return err
			}
			if err := writeReportAudit(tx, r.ID, "resume_review", resp.AuthorID, string(from), string(models.ReportUnderReview), ""); err != nil {
				return err
			}
		}
		return createNotificationsTx(tx, n.Notifications)
	})
	if err != nil {
		removeFiles(keys)
		return models.LabBoyReportResponse{}, err
	}
	resp.AuthorName = userName(resp.AuthorID)
	return resp, nil
}

// storeEvidenceFiles puts the files' bytes in object storage before their rows
// are inserted. If the insert then fails, the caller drops the returned keys.
func storeEvidenceFiles(files []models.LabBoyReportEvidence) ([]string, error) {
	keys := make([]string, 0, len(files))
	for i := range files {
		key, blob, err := filestore.Save("report-evidence", files[i].Data, files[i].ContentType)
		if err != nil {
			removeFiles(keys)
			return nil, err
		}
		files[i].DataKey, files[i].Data = key, blob
		if key != "" {
			keys = append(keys, key)
		}
	}
	return keys, nil
}

func removeFiles(keys []string) {
	for _, k := range keys {
		filestore.Remove(k)
	}
}

// AddReportEvidence attaches the reporter's files while the report is still
// in one of the allowed statuses.
func AddReportEvidence(reportID, actorID uint, allowed []models.ReportStatus, files []models.LabBoyReportEvidence) error {
	keys, err := storeEvidenceFiles(files)
	if err != nil {
		return err
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		var r models.LabBoyReport
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&r, reportID).Error; err != nil {
			return err
		}
		ok := false
		for _, s := range allowed {
			if r.Status == s {
				ok = true
			}
		}
		if !ok {
			return ErrStaleReport
		}
		names := make([]string, 0, len(files))
		for i := range files {
			f := files[i]
			f.ID = 0
			f.ReportID = reportID
			f.UploadedByID = actorID
			if err := tx.Create(&f).Error; err != nil {
				return err
			}
			names = append(names, f.FileName)
		}
		return writeReportAudit(tx, reportID, "add_evidence", actorID, "", strings.Join(names, ", "), "")
	})
	if err != nil {
		removeFiles(keys)
	}
	return err
}

// CountReportEvidence is used to cap how many files one report can hold.
func CountReportEvidence(reportID uint) (int64, error) {
	var n int64
	err := DB.Model(&models.LabBoyReportEvidence{}).Where("report_id = ?", reportID).Count(&n).Error
	return n, err
}

// ReportEvidenceList returns the file metadata (never the bytes).
func ReportEvidenceList(reportID uint) ([]models.LabBoyReportEvidence, error) {
	rows := make([]models.LabBoyReportEvidence, 0)
	if err := DB.Omit("data").Where("report_id = ?", reportID).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].UploadedByName = userName(rows[i].UploadedByID)
	}
	return rows, nil
}

// ReportEvidenceFile loads one file, only if it belongs to the given report
// — so a caller authorized for report A cannot fetch report B's file by
// changing the evidence ID.
func ReportEvidenceFile(reportID, evidenceID uint) (models.LabBoyReportEvidence, bool) {
	var e models.LabBoyReportEvidence
	if DB.Where("id = ? AND report_id = ?", evidenceID, reportID).First(&e).Error != nil {
		return e, false
	}
	data, err := filestore.Load(e.DataKey, e.Data)
	if err != nil {
		log.Printf("load report evidence %d: %v", e.ID, err)
		return e, false
	}
	e.Data = data
	return e, true
}

func ReportResponses(reportID uint) ([]models.LabBoyReportResponse, error) {
	rows := make([]models.LabBoyReportResponse, 0)
	if err := DB.Where("report_id = ?", reportID).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		if u, ok := UserByID(rows[i].AuthorID); ok {
			rows[i].AuthorName = u.DisplayName()
			rows[i].AuthorRole = string(u.Role)
		}
	}
	return rows, nil
}

func ReportReviews(reportID uint) ([]models.LabBoyReportReview, error) {
	rows := make([]models.LabBoyReportReview, 0)
	if err := DB.Where("report_id = ?", reportID).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].ReviewerName = userName(rows[i].ReviewerID)
	}
	return rows, nil
}

func ReportStatusHistory(reportID uint) ([]models.LabBoyReportStatusHistory, error) {
	rows := make([]models.LabBoyReportStatusHistory, 0)
	if err := DB.Where("report_id = ?", reportID).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].ActorName = userName(rows[i].ActorID)
	}
	return rows, nil
}

// ReportFilter narrows ListReports. Scope fields (ReporterID, StudentID,
// ExcludeDraft) are set by the handler from the caller's account, never
// from the request.
type ReportFilter struct {
	ReporterID   *uint
	StudentID    *uint
	ExcludeDraft bool
	// ReviewerID limits the list to reports sent in by students for courses
	// this instructor teaches — the instructor's review queue.
	ReviewerID *uint
	// AppealReviewerID limits the list to reports this user confirmed that
	// the reported student appealed — the appeal queue. The one who confirmed
	// decides the appeal (user rule, 2026-11-28).
	AppealReviewerID *uint
	Statuses     []models.ReportStatus
	Category     models.ReportCategory
	CourseID     uint
	Search       string
	DateFrom     *time.Time
	DateTo       *time.Time
	Page         int
	Limit        int
}

// ListReports returns one page of reports matching f, newest activity first,
// with the total count for pagination.
func ListReports(f ReportFilter) ([]models.LabBoyReport, int64, error) {
	q := DB.Model(&models.LabBoyReport{})
	if f.ReporterID != nil {
		q = q.Where("labboy_reports.reporter_id = ?", *f.ReporterID)
	}
	if f.StudentID != nil {
		q = q.Where("labboy_reports.student_id = ?", *f.StudentID)
	}
	if f.ExcludeDraft {
		q = q.Where("labboy_reports.status <> ?", models.ReportDraft)
	}
	if f.ReviewerID != nil {
		q = q.Where("labboy_reports.status <> ?", models.ReportDraft).
			Where("labboy_reports.reporter_id IN (SELECT id FROM users WHERE role = ?)", models.RoleStudent).
			Where("labboy_reports.course_id IN (SELECT course_id FROM course_instructors WHERE instructor_id = ? AND source = 'imported' AND archived_at IS NULL)", *f.ReviewerID)
	}
	if f.AppealReviewerID != nil {
		appealed := DB.Model(&models.LabBoyReportResponse{}).Select("report_id").Where("kind = ?", models.ResponseReconsideration)
		q = q.Where("labboy_reports.id IN (?)", appealed).
			Where("labboy_reports.id IN (?)", confirmedBy(*f.AppealReviewerID))
	}
	if len(f.Statuses) > 0 {
		q = q.Where("labboy_reports.status IN ?", f.Statuses)
	}
	if f.Category != "" {
		q = q.Where("labboy_reports.category = ?", f.Category)
	}
	if f.CourseID != 0 {
		q = q.Where("labboy_reports.course_id = ?", f.CourseID)
	}
	if f.DateFrom != nil {
		q = q.Where("labboy_reports.incident_date >= ?", f.DateFrom.Format("2006-01-02"))
	}
	if f.DateTo != nil {
		q = q.Where("labboy_reports.incident_date <= ?", f.DateTo.Format("2006-01-02"))
	}
	if s := strings.TrimSpace(f.Search); s != "" {
		like := "%" + s + "%"
		q = q.Joins("JOIN users su ON su.id = labboy_reports.student_id").
			Where("su.full_name LIKE ? OR su.student_id LIKE ?", like, like)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]models.LabBoyReport, 0)
	if err := q.Select("labboy_reports.*").Order("labboy_reports.updated_at DESC, labboy_reports.id DESC").
		Offset((f.Page - 1) * f.Limit).Limit(f.Limit).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	for i := range rows {
		rows[i] = enrichReport(rows[i])
	}
	return rows, total, nil
}

// activeConfirmedReports scopes a labboy_reports query to CONFIRMED reports
// that still flag the student for a course in academicYear (พ.ศ.). A
// confirmed report flags the student only for the rest of the academic year
// of the course it was about: from the next academic year on it no longer
// shows. The report itself is kept for staff/admin either way.
func activeConfirmedReports(academicYear int) *gorm.DB {
	return DB.Model(&models.LabBoyReport{}).
		Joins("JOIN courses ON courses.id = labboy_reports.course_id").
		Where("labboy_reports.status = ? AND courses.academic_year >= ?", models.ReportConfirmed, academicYear)
}

// confirmedBy selects the IDs of reports whose step into CONFIRMED was taken
// by userID: the instructor who submitted their own report, or the course
// instructor who confirmed a student's.
func confirmedBy(userID uint) *gorm.DB {
	return DB.Model(&models.LabBoyReportStatusHistory{}).Select("report_id").
		Where("to_status = ? AND actor_id = ?", models.ReportConfirmed, userID)
}

// ReportConfirmation is who made a report take effect, and when. Read from
// the timeline, which both paths into CONFIRMED write — updated_at moves on
// every later change, so it cannot be used.
func ReportConfirmation(reportID uint) (actorID uint, at time.Time, ok bool) {
	var h models.LabBoyReportStatusHistory
	if DB.Where("report_id = ? AND to_status = ?", reportID, models.ReportConfirmed).Order("id DESC").First(&h).Error != nil {
		return 0, time.Time{}, false
	}
	return h.ActorID, h.CreatedAt, true
}

// ReportAppeal returns the reported student's appeal on a report, if any.
func ReportAppeal(reportID uint) (models.LabBoyReportResponse, bool) {
	var resp models.LabBoyReportResponse
	if DB.Where("report_id = ? AND kind = ?", reportID, models.ResponseReconsideration).Order("id").First(&resp).Error != nil {
		return resp, false
	}
	return resp, true
}

// StudentRecords lists the reports that took effect against a student — the
// ones they were told about — in the redacted shape the student may see.
func StudentRecords(studentID uint) ([]models.StudentRecord, error) {
	var reports []models.LabBoyReport
	if err := DB.Where("student_id = ? AND appeal_deadline IS NOT NULL AND status IN ?", studentID,
		[]models.ReportStatus{models.ReportConfirmed, models.ReportNotSubstantiated, models.ReportWithdrawn}).
		Order("incident_date DESC, id DESC").Find(&reports).Error; err != nil {
		return nil, err
	}
	now := time.Now()
	out := make([]models.StudentRecord, 0, len(reports))
	for _, r := range reports {
		r = enrichReport(r)
		rec := models.StudentRecord{
			ReportID: r.ID, CourseCode: r.CourseCode, CourseTitle: r.CourseTitle, CourseSection: r.CourseSection,
			CourseSemester: r.CourseSemester, CourseYear: r.CourseYear, Category: r.Category,
			IncidentDate: r.IncidentDate, Description: r.Description, Status: r.Status, AppealDeadline: r.AppealDeadline,
		}
		if _, at, ok := ReportConfirmation(r.ID); ok {
			rec.ConfirmedAt = &at
		}
		appeal, appealed := ReportAppeal(r.ID)
		if appealed {
			a := &models.StudentAppeal{Message: appeal.Message, SubmittedAt: appeal.CreatedAt, Outcome: "pending"}
			// The decision on the appeal is the first review after it.
			var rev models.LabBoyReportReview
			if DB.Where("report_id = ? AND created_at >= ? AND decision IN ?", r.ID, appeal.CreatedAt,
				[]models.ReviewDecision{models.DecisionDeclineReconsideration, models.DecisionNotSubstantiated}).
				Order("id").First(&rev).Error == nil {
				a.Outcome = "upheld"
				if rev.Decision == models.DecisionNotSubstantiated {
					a.Outcome = "overturned"
				}
				decided := rev.CreatedAt
				a.DecidedAt, a.Reason = &decided, rev.Reason
			}
			rec.Appeal = a
		}
		rec.CanAppeal = !appealed && r.Status == models.ReportConfirmed && r.AppealDeadline != nil && now.Before(*r.AppealDeadline)
		out = append(out, rec)
	}
	return out, nil
}

// ConfirmedRecordsForStudent returns only CONFIRMED reports still in force
// for a course in academicYear — the history another course's instructor may
// see. Anything still under review, not substantiated or withdrawn is never
// included.
func ConfirmedRecordsForStudent(studentID uint, academicYear int) ([]models.ConfirmedRecord, error) {
	var reports []models.LabBoyReport
	if err := activeConfirmedReports(academicYear).Select("labboy_reports.*").
		Where("labboy_reports.student_id = ?", studentID).
		Order("labboy_reports.incident_date DESC").Find(&reports).Error; err != nil {
		return nil, err
	}
	out := make([]models.ConfirmedRecord, 0, len(reports))
	for _, r := range reports {
		r = enrichReport(r)
		rec := models.ConfirmedRecord{
			ReportID:       r.ID,
			Category:       r.Category,
			IncidentDate:   r.IncidentDate,
			CourseCode:     r.CourseCode,
			CourseTitle:    r.CourseTitle,
			CourseSemester: r.CourseSemester,
			CourseYear:     r.CourseYear,
			Description:    r.Description,
			ConfirmedAt:    r.UpdatedAt,
			AppealPending:  r.ReconsiderationRequestedAt != nil,
		}
		if _, at, ok := ReportConfirmation(r.ID); ok {
			rec.ConfirmedAt = at
		}
		// The latest CONFIRM decision carries the reviewer's reasoning.
		var rev models.LabBoyReportReview
		if DB.Where("report_id = ? AND decision = ?", r.ID, models.DecisionConfirm).Order("id DESC").First(&rev).Error == nil {
			rec.ReviewReason = rev.Reason
		}
		var n int64
		DB.Model(&models.LabBoyReportResponse{}).Where("report_id = ? AND author_id = ?", r.ID, r.StudentID).Count(&n)
		rec.StudentResponded = n > 0
		out = append(out, rec)
	}
	return out, nil
}

// ConfirmedRecordCounts maps student ID → number of CONFIRMED reports still
// in force for a course in academicYear, for flagging applicants in one query.
func ConfirmedRecordCounts(studentIDs []uint, academicYear int) (map[uint]int, error) {
	out := make(map[uint]int)
	if len(studentIDs) == 0 {
		return out, nil
	}
	var rows []struct {
		StudentID uint
		N         int
	}
	if err := activeConfirmedReports(academicYear).Select("labboy_reports.student_id, COUNT(*) AS n").
		Where("labboy_reports.student_id IN ?", studentIDs).
		Group("labboy_reports.student_id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.StudentID] = r.N
	}
	return out, nil
}

// AppealCategoryLabel is the Thai name of a report category, for messages
// sent to the reported student.
var AppealCategoryLabel = map[models.ReportCategory]string{
	models.CategoryAbsence:               "ขาดการปฏิบัติงาน",
	models.CategoryLateNotice:            "ไม่แจ้งล่วงหน้า / แจ้งล่าช้า",
	models.CategoryDutyNeglect:           "ไม่ปฏิบัติหน้าที่ตามที่ได้รับมอบหมาย",
	models.CategoryUnprofessionalConduct: "พฤติกรรมไม่เหมาะสมระหว่างปฏิบัติงาน",
	models.CategoryOther:                 "อื่น ๆ",
}

// RecordTakenEffectNotice is the one message the reported student gets when
// a report takes effect. It is the same whether a fellow student or an
// instructor filed it, and never names the reporter.
func RecordTakenEffectNotice(r models.LabBoyReport, deadline time.Time) models.Notification {
	course := ""
	if c, ok := CourseByID(r.CourseID); ok {
		course = strings.TrimSpace(c.Code + " " + c.Title)
	}
	bkk := time.FixedZone("Asia/Bangkok", 7*60*60)
	body := fmt.Sprintf("รายวิชา %s: มีบันทึกการปฏิบัติงานเรื่อง \"%s\" (วันที่เกิดเหตุ %s) ซึ่งมีผลแล้ว "+
		"หากเห็นว่าไม่ถูกต้อง ยื่นอุทธรณ์ได้ 1 ครั้งภายใน %s ที่เมนู รายงานแลปบอย > บันทึกเกี่ยวกับฉัน",
		course, AppealCategoryLabel[r.Category], r.IncidentDate.Format("02/01/2006"), deadline.In(bkk).Format("02/01/2006 15:04"))
	courseID := r.CourseID
	return models.Notification{UserID: r.StudentID, CourseID: &courseID, Title: "คุณได้รับบันทึกการปฏิบัติงาน", Body: body}
}

// openAppealsForExistingRecords gives reports that took effect before the
// appeal step existed the same chance: the student is told now and has
// AppealWindow from now (user decision, 2026-11-28). Only rows without a
// deadline are touched, so it runs once per report however often the
// server starts.
func openAppealsForExistingRecords(db *gorm.DB) error {
	if !db.Migrator().HasColumn(&models.LabBoyReport{}, "appeal_deadline") {
		return nil
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var rows []models.LabBoyReport
		if err := tx.Where("status = ? AND appeal_deadline IS NULL", models.ReportConfirmed).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		deadline := time.Now().Add(AppealWindow)
		ids := make([]uint, len(rows))
		notifs := make([]models.Notification, 0, len(rows))
		for i, r := range rows {
			ids[i] = r.ID
			n := RecordTakenEffectNotice(r, deadline)
			n.ID = 0
			n.CreatedAt = time.Now()
			notifs = append(notifs, n)
		}
		if err := tx.Model(&models.LabBoyReport{}).Where("id IN ?", ids).
			UpdateColumn("appeal_deadline", deadline).Error; err != nil {
			return err
		}
		if err := tx.Create(&notifs).Error; err != nil {
			return err
		}
		log.Printf("opened a %v appeal window for %d existing Lab Boy record(s)", AppealWindow, len(rows))
		return nil
	})
}

// confirmOpenReports finishes reports filed before the review step was
// removed: anything still SUBMITTED / UNDER_REVIEW / AWAITING_RESPONSE was
// already sent by its instructor, so it becomes CONFIRMED (the instructor's
// submission is the confirmation). A timeline row records the change. Safe
// to run on every start. Reports sent in by students are skipped: those
// wait for the course instructor to confirm or reject them.
func confirmOpenReports(db *gorm.DB) error {
	if !db.Migrator().HasTable(&models.LabBoyReport{}) {
		return nil
	}
	open := []models.ReportStatus{models.ReportSubmitted, models.ReportUnderReview, models.ReportAwaitingResponse}
	return db.Transaction(func(tx *gorm.DB) error {
		var rows []models.LabBoyReport
		studentFiled := tx.Model(&models.User{}).Select("id").Where("role = ?", models.RoleStudent)
		if err := tx.Where("status IN ? AND reporter_id NOT IN (?)", open, studentFiled).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		now := time.Now()
		for _, r := range rows {
			from := r.Status
			if err := tx.Create(&models.LabBoyReportStatusHistory{
				ReportID: r.ID, FromStatus: &from, ToStatus: models.ReportConfirmed, ActorID: r.ReporterID,
				Reason: "ยกเลิกขั้นตอนตรวจสอบ — รายงานที่อาจารย์ส่งแล้วมีผลทันที", CreatedAt: now,
			}).Error; err != nil {
				return err
			}
		}
		ids := make([]uint, len(rows))
		for i, r := range rows {
			ids[i] = r.ID
		}
		if err := tx.Model(&models.LabBoyReport{}).Where("id IN ?", ids).
			Updates(map[string]any{"status": models.ReportConfirmed, "reconsideration_requested_at": nil, "updated_at": now}).Error; err != nil {
			return err
		}
		log.Printf("confirmed %d Lab Boy report(s) left open by the removed review step", len(rows))
		return nil
	})
}
