package identity

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestHasherRoundTripAndDummyVerify(t *testing.T) {
	h := NewHasher()
	ctx := context.Background()

	hash, err := h.Hash(ctx, "correct-horse-battery-staple")
	if err != nil {
		t.Fatalf("Hash failed: %v", err)
	}
	ok, err := h.Verify(ctx, "correct-horse-battery-staple", hash)
	if err != nil || !ok {
		t.Fatalf("expected valid password match, ok=%v err=%v", ok, err)
	}
	ok, err = h.Verify(ctx, "wrong-password", hash)
	if err != nil || ok {
		t.Fatalf("expected mismatch for wrong password, ok=%v err=%v", ok, err)
	}
	if err := h.DummyVerify(ctx, "anything"); err != nil {
		t.Fatalf("DummyVerify failed: %v", err)
	}
}

func TestHasherSemaphoreCapsConcurrencyAndTimesOut(t *testing.T) {
	// Small memory in unit test to test semaphore saturation deterministically and fast.
	h := NewHasherWithOptions(8192, 1, 1, 2, 25*time.Millisecond)

	// Hold both semaphore slots manually.
	h.sem <- struct{}{}
	h.sem <- struct{}{}

	var busyCount atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := h.Hash(context.Background(), "pw")
			if errors.Is(err, ErrHasherBusy) {
				busyCount.Add(1)
			}
		}()
	}
	wg.Wait()
	<-h.sem
	<-h.sem

	if busyCount.Load() != 4 {
		t.Fatalf("expected all 4 saturated calls to return ErrHasherBusy, got %d", busyCount.Load())
	}
}

func TestTokenAndCSRFHelpers(t *testing.T) {
	raw := "random-csrf-token"
	hash := HashToken(raw)
	if hash == raw {
		t.Fatal("HashToken must not return raw token")
	}
	if !VerifyCSRFToken(raw, hash) {
		t.Fatal("expected valid CSRF token")
	}
	if VerifyCSRFToken("wrong", hash) {
		t.Fatal("expected invalid CSRF token rejected")
	}
}
