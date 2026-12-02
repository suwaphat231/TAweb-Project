package admin

import (
	"testing"
	"time"
)

func TestNormalizeNationalID(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"1234567890121", "1234567890121", true},
		{"1-2345-67890-12-1", "1234567890121", true},
		{"1101700230708", "1101700230708", true},
		{"1234567890122", "", false}, // wrong check digit
		{"110170023070", "", false},  // 12 digits
		{"11017002307a5", "", false},
		{"", "", false},
	}
	for _, c := range cases {
		got, ok := normalizeNationalID(c.in)
		if got != c.want || ok != c.ok {
			t.Errorf("normalizeNationalID(%q) = %q, %v; want %q, %v", c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestMaskNationalID(t *testing.T) {
	if got := maskNationalID("1234567890121"); got != "x-xxxx-xxxxx-12-1" {
		t.Fatalf("mask = %q", got)
	}
}

func TestNormalizeBirthDate(t *testing.T) {
	now := time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC)
	if d, ok := normalizeBirthDate("2005-03-14", now); !ok || d != "2005-03-14" {
		t.Fatalf("valid date rejected: %q %v", d, ok)
	}
	for _, bad := range []string{"2025-01-01", "1900-01-01", "14/03/2005", "2548-03-14", ""} {
		if _, ok := normalizeBirthDate(bad, now); ok {
			t.Errorf("normalizeBirthDate(%q) accepted", bad)
		}
	}
}

func TestNormalizeUniversityEmail(t *testing.T) {
	if e, ok := normalizeUniversityEmail(" Jaidee_S@Silpakorn.edu "); !ok || e != "jaidee_s@silpakorn.edu" {
		t.Fatalf("got %q %v", e, ok)
	}
	if e, ok := normalizeUniversityEmail(""); !ok || e != "" {
		t.Fatal("empty email must be allowed")
	}
	for _, bad := range []string{"a@gmail.com", "@silpakorn.edu", "a@b@silpakorn.edu"} {
		if _, ok := normalizeUniversityEmail(bad); ok {
			t.Errorf("accepted %q", bad)
		}
	}
}
