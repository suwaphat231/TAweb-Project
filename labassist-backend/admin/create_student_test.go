package admin

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"labassist/database"
	"labassist/models"
	"labassist/piicrypto"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// An admin can create a student account in advance with the student's ID,
// name, national ID, phone and birth date. The national ID and birth date
// are stored encrypted, never returned in full, and the account is claimed
// by the student's Google sign-in through the English name.
func TestAdminCreatesStudent(t *testing.T) {
	dsn := os.Getenv("LABASSIST_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("set LABASSIST_TEST_MYSQL_DSN to an empty disposable MySQL database")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	if err != nil {
		t.Fatal(err)
	}
	old := database.DB
	database.DB = db
	t.Cleanup(func() { database.DB = old })
	tables := []any{&models.User{}, &models.StudentInfoDocument{}}
	if err := db.Migrator().DropTable(tables...); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Migrator().DropTable(tables...) })
	if err := db.AutoMigrate(tables...); err != nil {
		t.Fatal(err)
	}
	if err := piicrypto.SetKey([]byte(strings.Repeat("k", 32))); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { piicrypto.SetKey(nil) })

	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.POST("/admin/users", h.CreateUser)
	r.GET("/admin/users", h.Users)
	r.GET("/admin/users/:id/personal-data", h.StudentPersonalData)
	post := func(body map[string]any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/admin/users", bytes.NewReader(raw)))
		return w
	}
	student := map[string]any{
		"role": "student", "full_name": "สมชาย ใจดี", "full_name_en": "Somchai Jaidee",
		"name_prefix": "นาย", "student_id": "660000001", "national_id": "1-2345-67890-12-1",
		"phone": "081-234-5678", "birth_date": "2005-03-14",
	}

	w := post(student)
	if w.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	if strings.Contains(w.Body.String(), "1234567890121") || strings.Contains(w.Body.String(), "2005-03-14") {
		t.Fatalf("create response leaks personal data: %s", w.Body.String())
	}

	var row struct {
		NationalIDEnc, BirthDateEnc, Phone, StudentID string
	}
	db.Raw("SELECT national_id_enc, birth_date_enc, phone, student_id FROM users WHERE student_id = ?", "660000001").Scan(&row)
	if row.NationalIDEnc == "" || strings.Contains(row.NationalIDEnc, "1234567890121") || strings.Contains(row.BirthDateEnc, "2005") {
		t.Fatalf("national ID / birth date not encrypted in DB: %+v", row)
	}
	if row.Phone != "0812345678" {
		t.Fatalf("phone = %q", row.Phone)
	}

	// The admin list shows the ID masked and the birth date.
	lw := httptest.NewRecorder()
	r.ServeHTTP(lw, httptest.NewRequest(http.MethodGet, "/admin/users?role=student", nil))
	var list []map[string]any
	json.Unmarshal(lw.Body.Bytes(), &list)
	if len(list) != 1 || list[0]["national_id_masked"] != "x-xxxx-xxxxx-12-1" || list[0]["birth_date"] != "2005-03-14" {
		t.Fatalf("list row = %v", list)
	}
	if strings.Contains(lw.Body.String(), "1234567890121") {
		t.Fatal("list leaks the full national ID")
	}

	// The admin can reveal the full number on request.
	pw := httptest.NewRecorder()
	r.ServeHTTP(pw, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/admin/users/%v/personal-data", list[0]["id"]), nil))
	var pd map[string]string
	json.Unmarshal(pw.Body.Bytes(), &pd)
	if pw.Code != http.StatusOK || pd["national_id"] != "1-2345-67890-12-1" || pd["birth_date"] != "2005-03-14" {
		t.Fatalf("personal-data: %d %v", pw.Code, pd)
	}

	// Same student ID again → 409 with a specific message.
	if w := post(student); w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "รหัสนักศึกษา") {
		t.Fatalf("duplicate: %d %s", w.Code, w.Body.String())
	}
	// Bad check digit → 400.
	bad := map[string]any{}
	for k, v := range student {
		bad[k] = v
	}
	bad["student_id"], bad["national_id"] = "660000002", "1234567890122"
	if w := post(bad); w.Code != http.StatusBadRequest {
		t.Fatalf("bad national ID: %d %s", w.Code, w.Body.String())
	}
	// Without a key nothing is stored in plaintext: the request is refused.
	piicrypto.SetKey(nil)
	bad["national_id"] = "1101700230708"
	if w := post(bad); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("no key: %d %s", w.Code, w.Body.String())
	}
	var n int64
	db.Model(&models.User{}).Where("student_id = ?", "660000002").Count(&n)
	if n != 0 {
		t.Fatal("account created without encryption key")
	}

	// Admin accounts cannot be created here.
	if w := post(map[string]any{"role": "admin", "full_name": "แอดมิน ใหม่"}); w.Code != http.StatusForbidden {
		t.Fatalf("create admin: %d %s", w.Code, w.Body.String())
	}

	// First Google sign-in sends the English name: the account is claimed.
	claimed, ok := database.UnclaimedUserByName("Somchai Jaidee")
	if !ok || claimed.StudentID == nil || *claimed.StudentID != "660000001" {
		t.Fatalf("student not claimable by English name: %+v %v", claimed, ok)
	}
}
