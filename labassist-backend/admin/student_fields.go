package admin

import (
	"strings"
	"time"
)

// digitsOnly strips the spaces and dashes people type ("1-2345-67890-12-3").
func digitsOnly(s string) string {
	return strings.NewReplacer(" ", "", "-", "").Replace(strings.TrimSpace(s))
}

func allDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// normalizeNationalID returns the 13 digits of a Thai national ID, or false
// when the length or the mod-11 check digit is wrong.
func normalizeNationalID(s string) (string, bool) {
	d := digitsOnly(s)
	if len(d) != 13 || !allDigits(d) {
		return "", false
	}
	sum := 0
	for i := range 12 {
		sum += int(d[i]-'0') * (13 - i)
	}
	if (11-sum%11)%10 != int(d[12]-'0') {
		return "", false
	}
	return d, true
}

// maskNationalID keeps only the last three digits, in the printed 1-4-5-2-1
// grouping: "1234567890121" → "x-xxxx-xxxxx-12-1".
func maskNationalID(id string) string {
	if len(id) != 13 {
		return ""
	}
	return "x-xxxx-xxxxx-" + id[10:12] + "-" + id[12:]
}

// normalizeStudentID accepts an 8-10 digit university student ID.
func normalizeStudentID(s string) (string, bool) {
	d := digitsOnly(s)
	if len(d) < 8 || len(d) > 10 || !allDigits(d) {
		return "", false
	}
	return d, true
}

// normalizePhone accepts a 9-10 digit phone number.
func normalizePhone(s string) (string, bool) {
	d := digitsOnly(s)
	if len(d) < 9 || len(d) > 10 || !allDigits(d) {
		return "", false
	}
	return d, true
}

// normalizeBirthDate accepts YYYY-MM-DD in the Gregorian calendar (what an
// <input type="date"> sends) for someone aged 10-100 at now.
func normalizeBirthDate(s string, now time.Time) (string, bool) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(s))
	if err != nil {
		return "", false
	}
	if t.After(now.AddDate(-10, 0, 0)) || t.Before(now.AddDate(-100, 0, 0)) {
		return "", false
	}
	return t.Format("2006-01-02"), true
}

// normalizeUniversityEmail lower-cases an @silpakorn.edu address; an empty
// string is allowed (the account is then claimed by name at first sign-in).
func normalizeUniversityEmail(s string) (string, bool) {
	e := strings.ToLower(strings.TrimSpace(s))
	if e == "" {
		return "", true
	}
	if strings.Count(e, "@") != 1 || !strings.HasSuffix(e, "@silpakorn.edu") || len(e) <= len("@silpakorn.edu") {
		return "", false
	}
	return e, true
}
