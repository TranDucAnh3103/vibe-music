package oxmail

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestBrandedEmailHasPlainTextAndHTML(t *testing.T) {
	sender, err := New("smtp.example.test:465", "vibe@example.test", "credential", "vibe@example.test")
	if err != nil {
		t.Fatal(err)
	}
	message, err := sender.message("listener@gmail.com", localizedContent("reset", "013526", "vi"))
	if err != nil {
		t.Fatal(err)
	}
	email, err := mail.ReadMessage(bytes.NewReader(message))
	if err != nil {
		t.Fatal(err)
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(email.Header.Get("Subject"))
	if err != nil || !strings.HasPrefix(subject, "Đặt lại mật khẩu Vibe Music · ") || !strings.Contains(subject, "#") {
		t.Fatalf("unexpected unique subject %q (%v)", subject, err)
	}
	if strings.Contains(subject, "013526") {
		t.Fatalf("subject must not expose secret OTP code: %q", subject)
	}
	if email.Header.Get("X-Entity-Ref-ID") == "" {
		t.Fatal("missing X-Entity-Ref-ID anti-threading header")
	}
	if email.Header.Get("Auto-Submitted") != "auto-generated" {
		t.Fatalf("unexpected Auto-Submitted header: %q", email.Header.Get("Auto-Submitted"))
	}
	secondMsg, err := sender.message("listener@gmail.com", localizedContent("reset", "654321", "vi"))
	if err != nil {
		t.Fatal(err)
	}
	email2, err := mail.ReadMessage(bytes.NewReader(secondMsg))
	if err != nil {
		t.Fatal(err)
	}
	if email2.Header.Get("Message-ID") == email.Header.Get("Message-ID") ||
		email2.Header.Get("X-Entity-Ref-ID") == email.Header.Get("X-Entity-Ref-ID") ||
		email2.Header.Get("Subject") == email.Header.Get("Subject") {
		t.Fatal("expected distinct Message-ID, X-Entity-Ref-ID, and Subject per email")
	}
	msgID := email.Header.Get("Message-ID")
	if !strings.HasPrefix(msgID, "<") || !strings.HasSuffix(msgID, "@example.test>") {
		t.Fatalf("expected RFC 5322 Message-ID, got %q", msgID)
	}
	mediaType, params, err := mime.ParseMediaType(email.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/related" {
		t.Fatalf("unexpected content type %q (%v)", mediaType, err)
	}
	related := multipart.NewReader(email.Body, params["boundary"])
	alternatives, err := related.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	mediaType, params, err = mime.ParseMediaType(alternatives.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" {
		t.Fatal("missing text alternatives")
	}
	reader := multipart.NewReader(alternatives, params["boundary"])
	for _, expected := range []string{"text/plain", "text/html"} {
		part, err := reader.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(part)
		if err != nil {
			t.Fatal(err)
		}
		if err := part.Close(); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(part.Header.Get("Content-Type"), expected) || !bytes.Contains(body, []byte("013526")) ||
			!bytes.Contains(body, []byte("Vibe Music")) || bytes.Contains(body, []byte("credential")) {
			t.Fatalf("unexpected %s message", expected)
		}
		if expected == "text/html" && !bytes.Contains(body, []byte("cid:vibe-music-logo")) {
			t.Fatal("HTML missing logo reference")
		}
	}
	if err := alternatives.Close(); err != nil {
		t.Fatal(err)
	}
	logo, err := related.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	image, err := io.ReadAll(base64.NewDecoder(base64.StdEncoding, logo))
	if err != nil || logo.Header.Get("Content-ID") != "<vibe-music-logo>" || !bytes.Equal(image, brandLogo) {
		t.Fatal("inline logo missing or incorrect")
	}
	if err := logo.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestSMTPAuthenticatesAndDeliversOverTLS(t *testing.T) {
	certServer := httptest.NewTLSServer(http.NotFoundHandler())
	defer certServer.Close()
	roots := x509.NewCertPool()
	roots.AddCert(certServer.Certificate())
	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		MinVersion: tls.VersionTLS12, Certificates: certServer.TLS.Certificates,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = listener.Close() }()
	delivered := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			delivered <- err
			return
		}
		defer func() { _ = conn.Close() }()
		delivered <- receiveTestMessage(conn)
	}()
	sender, err := New(listener.Addr().String(), "vibe@example.test", "fixture-mail-password", "vibe@example.test")
	if err != nil {
		t.Fatal(err)
	}
	sender.implicitTLS, sender.roots = true, roots
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if err := sender.SendCode(ctx, "listener@example.test", "reset", "003921", "en"); err != nil {
		t.Fatalf("SMTP delivery failed: %v", err)
	}
	if err := <-delivered; err != nil {
		t.Fatal(err)
	}
}

func receiveTestMessage(conn net.Conn) error {
	r := bufio.NewReader(conn)
	write := func(line string) error {
		_, err := io.WriteString(conn, line+"\r\n")
		return err
	}
	if err := write("220 fixture ESMTP ready"); err != nil {
		return err
	}
	steps := []struct{ command, reply string }{
		{"EHLO ", "250-fixture\r\n250 AUTH PLAIN"},
		{"AUTH PLAIN ", "235 credentials accepted"},
		{"MAIL FROM:<vibe@example.test>", "250 sender accepted"},
		{"RCPT TO:<listener@example.test>", "250 recipient accepted"},
		{"DATA", "354 end message with a dot"},
	}
	for _, step := range steps {
		line, err := r.ReadString('\n')
		if err != nil {
			return err
		}
		if !strings.HasPrefix(line, step.command) {
			return fmt.Errorf("SMTP fixture expected %q", step.command)
		}
		if err := write(step.reply); err != nil {
			return err
		}
	}
	var data strings.Builder
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return err
		}
		if line == ".\r\n" {
			break
		}
		data.WriteString(line)
	}
	if !strings.Contains(data.String(), "003921") || !strings.Contains(data.String(), "Reset your Vibe Music password") {
		return fmt.Errorf("SMTP payload missing reset content")
	}
	if err := write("250 delivered to test mailbox"); err != nil {
		return err
	}
	quitLine, err := r.ReadString('\n')
	if err == nil && strings.HasPrefix(strings.ToUpper(quitLine), "QUIT") {
		return write("221 bye")
	}
	return nil
}

func TestGmailAppPasswordStripsSpacesAndNonGmailPreserves(t *testing.T) {
	gmailSender, err := New("smtp.gmail.com:465", "user@gmail.com", "abcd efgh ijkl mnop", "user@gmail.com")
	if err != nil {
		t.Fatal(err)
	}
	if gmailSender.password != "abcdefghijklmnop" || !gmailSender.implicitTLS {
		t.Fatalf("unexpected gmail sender config: implicitTLS=%t pwLen=%d", gmailSender.implicitTLS, len(gmailSender.password))
	}

	otherSender, err := New("mail.example.test:587", "user@example.test", "keep spaces", "user@example.test")
	if err != nil {
		t.Fatal(err)
	}
	if otherSender.password != "keep spaces" || otherSender.implicitTLS {
		t.Fatalf("unexpected non-gmail sender config: implicitTLS=%t pw=%q", otherSender.implicitTLS, otherSender.password)
	}
}

func TestSendCodeChecksStartTLSAndWrapsAuthError(t *testing.T) {
	// 1. Non-465 server without STARTTLS must fail cleanly at stage=starttls.
	ln1, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ln1.Close() }()
	go func() {
		conn, err := ln1.Accept()
		if err != nil {
			return
		}
		defer func() { _ = conn.Close() }()
		r := bufio.NewReader(conn)
		_, _ = io.WriteString(conn, "220 plain ESMTP\r\n")
		_, _ = r.ReadString('\n')
		_, _ = io.WriteString(conn, "250 plain\r\n")
		_, _ = r.ReadString('\n')
	}()
	s1, err := New(ln1.Addr().String(), "u@example.test", "secret-pw-1", "u@example.test")
	if err != nil {
		t.Fatal(err)
	}
	err = s1.SendCode(context.Background(), "to@example.test", "login", "123456", "en")
	var smtpErr *Error
	if err == nil || !errors.As(err, &smtpErr) || smtpErr.Stage != "starttls" {
		t.Fatalf("expected starttls *Error, got %v", err)
	}

	// 2. Auth failure returns stage=auth and code=535 without leaking password.
	certServer := httptest.NewTLSServer(http.NotFoundHandler())
	defer certServer.Close()
	roots := x509.NewCertPool()
	roots.AddCert(certServer.Certificate())
	ln2, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		MinVersion: tls.VersionTLS12, Certificates: certServer.TLS.Certificates,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ln2.Close() }()
	go func() {
		conn, err := ln2.Accept()
		if err != nil {
			return
		}
		defer func() { _ = conn.Close() }()
		r := bufio.NewReader(conn)
		_, _ = io.WriteString(conn, "220 fixture ESMTP\r\n")
		_, _ = r.ReadString('\n')
		_, _ = io.WriteString(conn, "250-fixture\r\n250 AUTH PLAIN\r\n")
		_, _ = r.ReadString('\n')
		_, _ = io.WriteString(conn, "535 5.7.8 Username and Password not accepted\r\n")
	}()
	s2, err := New(ln2.Addr().String(), "u@example.test", "super-secret-pw", "u@example.test")
	if err != nil {
		t.Fatal(err)
	}
	s2.implicitTLS, s2.roots = true, roots
	err = s2.SendCode(context.Background(), "to@example.test", "login", "123456", "en")
	if err == nil || !errors.As(err, &smtpErr) || smtpErr.Stage != "auth" || smtpErr.Code != 535 {
		t.Fatalf("expected auth code 535 *Error, got %v", err)
	}
	if strings.Contains(err.Error(), "super-secret-pw") {
		t.Fatalf("password leaked in error: %v", err)
	}
}
