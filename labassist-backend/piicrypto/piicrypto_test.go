package piicrypto

import (
	"errors"
	"strings"
	"testing"
)

func TestEncryptRoundTripAndNoPlaintext(t *testing.T) {
	if err := SetKey([]byte(strings.Repeat("k", 32))); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { SetKey(nil) })
	enc, err := Encrypt("1101700230705")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(enc, "1101700230705") {
		t.Fatalf("ciphertext leaks the plaintext: %q", enc)
	}
	enc2, _ := Encrypt("1101700230705")
	if enc == enc2 {
		t.Fatal("two encryptions of the same value must differ (random nonce)")
	}
	got, err := Decrypt(enc)
	if err != nil || got != "1101700230705" {
		t.Fatalf("Decrypt = %q, %v", got, err)
	}
	// A different key must not open it.
	SetKey([]byte(strings.Repeat("x", 32)))
	if _, err := Decrypt(enc); err == nil {
		t.Fatal("decrypt with the wrong key succeeded")
	}
}

func TestNoKeyRefuses(t *testing.T) {
	SetKey(nil)
	if _, err := Encrypt("x"); !errors.Is(err, ErrNoKey) {
		t.Fatalf("Encrypt without key: err = %v, want ErrNoKey", err)
	}
	if err := SetKey([]byte("short")); !errors.Is(err, ErrNoKey) {
		t.Fatalf("short key: err = %v, want ErrNoKey", err)
	}
}
