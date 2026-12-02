// Package piicrypto encrypts sensitive personal data (national ID, birth
// date) before it is stored, with AES-256-GCM and a key from the
// PII_ENCRYPTION_KEY environment variable (base64 of 32 random bytes).
//
// There is no plaintext fallback: without a valid key, Encrypt returns
// ErrNoKey and the caller must refuse to save the field.
package piicrypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
)

// ErrNoKey means PII_ENCRYPTION_KEY is unset or not a valid 32-byte key.
var ErrNoKey = errors.New("PII_ENCRYPTION_KEY is not set or invalid")

var (
	mu     sync.RWMutex
	loaded bool
	aead   cipher.AEAD
)

// SetKey installs a key directly (tests use it). A nil key clears it.
func SetKey(key []byte) error {
	mu.Lock()
	defer mu.Unlock()
	loaded = true
	aead = nil
	if key == nil {
		return nil
	}
	a, err := newAEAD(key)
	if err != nil {
		return err
	}
	aead = a
	return nil
}

func newAEAD(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("%w: key must be 32 bytes, got %d", ErrNoKey, len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func current() (cipher.AEAD, error) {
	mu.RLock()
	if loaded {
		a := aead
		mu.RUnlock()
		if a == nil {
			return nil, ErrNoKey
		}
		return a, nil
	}
	mu.RUnlock()

	mu.Lock()
	defer mu.Unlock()
	if !loaded {
		loaded = true
		if raw := strings.TrimSpace(os.Getenv("PII_ENCRYPTION_KEY")); raw != "" {
			if key, err := base64.StdEncoding.DecodeString(raw); err == nil {
				aead, _ = newAEAD(key)
			}
		}
	}
	if aead == nil {
		return nil, ErrNoKey
	}
	return aead, nil
}

// Enabled reports whether a valid key is configured.
func Enabled() bool {
	_, err := current()
	return err == nil
}

// Encrypt returns base64(nonce || ciphertext).
func Encrypt(plain string) (string, error) {
	a, err := current()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, a.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := a.Seal(nonce, nonce, []byte(plain), nil)
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// Decrypt reverses Encrypt.
func Decrypt(enc string) (string, error) {
	a, err := current()
	if err != nil {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(enc)
	if err != nil {
		return "", err
	}
	if len(raw) < a.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	plain, err := a.Open(nil, raw[:a.NonceSize()], raw[a.NonceSize():], nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
