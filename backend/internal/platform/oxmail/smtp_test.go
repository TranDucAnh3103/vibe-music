package oxmail

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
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
	if err != nil || subject != "Đặt lại mật khẩu Vibe Music" {
		t.Fatalf("unexpected subject %q (%v)", subject, err)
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
	return write("250 delivered to test mailbox")
}
