package identity

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"golang.org/x/crypto/argon2"
)

// Locked Argon2id parameters per ADR-0005 / G-003 (peak <= 64 MiB with MaxConcurrent=2).
const (
	Argon2MemoryKiB     uint32 = 32768 // 32 MiB per hash
	Argon2Iterations    uint32 = 2
	Argon2Parallelism   uint8  = 1
	Argon2SaltLen              = 16
	Argon2KeyLen        uint32 = 32
	DefaultMaxConcHash         = 2
	DefaultHashWaitTime        = 2 * time.Second
)

// ErrHasherBusy is returned when the global Argon2id semaphore cannot be acquired in time.
var ErrHasherBusy = errors.New("password hasher saturated")

// ErrInvalidHashFormat indicates a malformed PHC Argon2id hash string.
var ErrInvalidHashFormat = errors.New("invalid argon2id hash format")

// Hasher wraps Argon2id hashing and verification behind a global concurrency semaphore
// to prevent multi-IP OOM-kill DoS inside a 512M backend container (ADR-0005 / G-003).
type Hasher struct {
	memory      uint32
	iterations  uint32
	parallelism uint8
	saltLen     int
	keyLen      uint32
	waitTimeout time.Duration
	sem         chan struct{}
	dummyHash   string
}

// NewHasher creates a Hasher with the locked ADR-0005 / G-003 parameters.
func NewHasher() *Hasher {
	return NewHasherWithOptions(Argon2MemoryKiB, Argon2Iterations, Argon2Parallelism, DefaultMaxConcHash, DefaultHashWaitTime)
}

// NewHasherWithOptions allows tests to tune concurrency/timeouts cleanly.
func NewHasherWithOptions(memoryKiB, iterations uint32, parallelism uint8, maxConcurrent int, waitTimeout time.Duration) *Hasher {
	if maxConcurrent < 1 {
		maxConcurrent = 1
	}
	if waitTimeout <= 0 {
		waitTimeout = DefaultHashWaitTime
	}
	h := &Hasher{
		memory:      memoryKiB,
		iterations:  iterations,
		parallelism: parallelism,
		saltLen:     Argon2SaltLen,
		keyLen:      Argon2KeyLen,
		waitTimeout: waitTimeout,
		sem:         make(chan struct{}, maxConcurrent),
	}
	// Pre-compute deterministic dummy salt for unknown-user timing defense (never real credentials).
	dummySalt := make([]byte, Argon2SaltLen)
	dummyKey := argon2.IDKey([]byte("dummy-timing-guard"), dummySalt, iterations, memoryKiB, parallelism, Argon2KeyLen)
	h.dummyHash = encodePHC(memoryKiB, iterations, parallelism, dummySalt, dummyKey)
	return h
}

// Hash derives an Argon2id PHC string while holding one semaphore slot.
func (h *Hasher) Hash(ctx context.Context, password string) (string, error) {
	if err := h.acquire(ctx); err != nil {
		return "", err
	}
	defer h.release()

	salt := make([]byte, h.saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	key := argon2.IDKey([]byte(password), salt, h.iterations, h.memory, h.parallelism, h.keyLen)
	return encodePHC(h.memory, h.iterations, h.parallelism, salt, key), nil
}

// Verify checks password against an Argon2id PHC hash string while holding one semaphore slot.
func (h *Hasher) Verify(ctx context.Context, password, encodedHash string) (bool, error) {
	mem, iter, par, salt, expected, err := decodePHC(encodedHash)
	if err != nil {
		return false, err
	}
	if err := h.acquire(ctx); err != nil {
		return false, err
	}
	defer h.release()

	actual := argon2.IDKey([]byte(password), salt, iter, mem, par, uint32(len(expected)))
	return subtle.ConstantTimeCompare(actual, expected) == 1, nil
}

// DummyVerify consumes comparable CPU/memory time when a username is not found
// to defend against timing-based user enumeration (ADR-0005).
func (h *Hasher) DummyVerify(ctx context.Context, password string) error {
	_, err := h.Verify(ctx, password, h.dummyHash)
	return err
}

func (h *Hasher) acquire(ctx context.Context) error {
	timer := time.NewTimer(h.waitTimeout)
	defer timer.Stop()

	select {
	case h.sem <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return ErrHasherBusy
	}
}

func (h *Hasher) release() {
	<-h.sem
}

func encodePHC(mem, iter uint32, par uint8, salt, key []byte) string {
	b64Salt := base64.RawStdEncoding.EncodeToString(salt)
	b64Key := base64.RawStdEncoding.EncodeToString(key)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, mem, iter, par, b64Salt, b64Key)
}

func decodePHC(encoded string) (mem, iter uint32, par uint8, salt, key []byte, err error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return 0, 0, 0, nil, nil, ErrInvalidHashFormat
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return 0, 0, 0, nil, nil, ErrInvalidHashFormat
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &mem, &iter, &par); err != nil || mem == 0 || iter == 0 || par == 0 {
		return 0, 0, 0, nil, nil, ErrInvalidHashFormat
	}
	salt, err = base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) == 0 {
		return 0, 0, 0, nil, nil, ErrInvalidHashFormat
	}
	key, err = base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(key) == 0 {
		return 0, 0, 0, nil, nil, ErrInvalidHashFormat
	}
	return mem, iter, par, salt, key, nil
}
