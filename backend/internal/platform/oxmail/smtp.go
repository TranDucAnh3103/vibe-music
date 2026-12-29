package oxmail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

//go:embed vibe-mail-logo.png
var brandLogo []byte

// Error wraps an SMTP delivery failure with its protocol stage and optional
// numeric reply code so callers can log diagnostics without exposing secrets.
type Error struct {
	Stage string
	Code  int
	Err   error
}

func (e *Error) Error() string {
	if e.Code > 0 {
		return fmt.Sprintf("smtp %s failed (code %d)", e.Stage, e.Code)
	}
	return fmt.Sprintf("smtp %s failed: %v", e.Stage, e.Err)
}

func (e *Error) Unwrap() error { return e.Err }

func wrapStage(stage string, err error) error {
	if err == nil {
		return nil
	}
	var tpErr *textproto.Error
	code := 0
	if errors.As(err, &tpErr) {
		code = tpErr.Code
	}
	return &Error{Stage: stage, Code: code, Err: err}
}

type Sender struct {
	address, host, username, password, from string
	roots                                   *x509.CertPool
	implicitTLS                             bool
}

func New(address, username, password, from string) (*Sender, error) {
	address = strings.TrimSpace(address)
	username = strings.TrimSpace(username)
	from = strings.TrimSpace(from)
	host, port, err := net.SplitHostPort(address)
	portNumber, portErr := strconv.Atoi(port)
	if err != nil || portErr != nil || host == "" || portNumber < 1 || portNumber > 65535 || username == "" || password == "" {
		return nil, fmt.Errorf("oxmail requires a valid SMTP address, username and password")
	}
	sender, err := mail.ParseAddress(from)
	if err != nil || !strings.EqualFold(sender.Address, from) {
		return nil, fmt.Errorf("OXMAIL_SMTP_FROM must be a single email address")
	}
	// Google displays 16-char App Passwords in space-separated groups; strip
	// whitespace only for Gmail SMTP hosts so non-Gmail passwords stay intact.
	if strings.EqualFold(host, "smtp.gmail.com") || strings.EqualFold(host, "smtp.googlemail.com") {
		password = strings.Join(strings.Fields(password), "")
	}
	if password == "" {
		return nil, fmt.Errorf("oxmail requires a valid SMTP address, username and password")
	}
	return &Sender{address: address, host: host, username: username, password: password, from: sender.Address, implicitTLS: port == "465"}, nil
}

type content struct {
	Language, Heading, Subject, Instructions, Notice, Code string
}

func makeMailRef() string {
	var raw [2]byte
	_, _ = rand.Read(raw[:])
	return strings.ToUpper(hex.EncodeToString(raw[:]))
}

func localizedContent(purpose, code, language string) content {
	return localizedContentAt(purpose, code, language, time.Now(), makeMailRef())
}

// localizedContentAt attaches a compact timestamp + short ref tag ONLY to the
// email Subject header so Gmail always treats each OTP as a standalone thread
// (never stacking multiple codes inside one old conversation) without placing
// the secret OTP code itself in the subject line.
func localizedContentAt(purpose, code, language string, sentAt time.Time, ref string) content {
	if language == "vi" {
		loc := time.FixedZone("ICT", 7*3600)
		stamp := fmt.Sprintf("%s #%s", sentAt.In(loc).Format("15:04"), ref)
		heading := "Mã đăng nhập Vibe Music"
		data := content{
			Language:     "vi",
			Heading:      heading,
			Subject:      fmt.Sprintf("%s · %s", heading, stamp),
			Instructions: "Nhập mã bên dưới để đăng nhập.",
			Notice:       "Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu mã, hãy bỏ qua email này.",
			Code:         code,
		}
		if purpose == identity.CodeReset {
			data.Heading = "Đặt lại mật khẩu Vibe Music"
			data.Subject = fmt.Sprintf("%s · %s", data.Heading, stamp)
			data.Instructions = "Nhập mã bên dưới để đặt lại mật khẩu."
		}
		if purpose == identity.CodeRegister {
			data.Heading = "Xác minh đăng ký Vibe Music"
			data.Subject = fmt.Sprintf("%s · %s", data.Heading, stamp)
			data.Instructions = "Nhập mã bên dưới để xác minh địa chỉ email và tạo tài khoản."
		}
		return data
	}
	stamp := fmt.Sprintf("%s UTC #%s", sentAt.UTC().Format("15:04"), ref)
	heading := "Your Vibe Music sign-in code"
	data := content{
		Language:     "en",
		Heading:      heading,
		Subject:      fmt.Sprintf("%s · %s", heading, stamp),
		Instructions: "Enter the code below to sign in.",
		Notice:       "The code expires in 10 minutes. If you did not request a code, you can ignore this email.",
		Code:         code,
	}
	if purpose == identity.CodeReset {
		data.Heading = "Reset your Vibe Music password"
		data.Subject = fmt.Sprintf("%s · %s", data.Heading, stamp)
		data.Instructions = "Enter the code below to reset your password."
	}
	if purpose == identity.CodeRegister {
		data.Heading = "Verify your Vibe Music registration"
		data.Subject = fmt.Sprintf("%s · %s", data.Heading, stamp)
		data.Instructions = "Enter the code below to verify your email address and create your account."
	}
	return data
}

var layout = template.Must(template.New("code").Parse(`<!doctype html>
<html lang="{{.Language}}"><body style="margin:0;background:#e8f6f7;color:#112a35;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#fff;border:1px solid #c2e4e7;border-radius:18px"><tr>
<td style="padding:28px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="44"><img src="cid:vibe-music-logo" alt="" width="36" height="36" style="display:block;max-width:36px;border:0"></td>
<td style="color:#006b73;font-size:20px;font-weight:bold">Vibe Music</td></tr></table>
<h1 style="font-size:24px;line-height:1.3;margin:24px 0 12px">{{.Heading}}</h1>
<p style="line-height:1.5">{{.Instructions}}</p>
<div style="padding:16px;background:#e5f6f7;border-radius:12px;color:#00535e;font-size:28px;font-weight:bold;letter-spacing:0.24em">{{.Code}}</div>
<p style="color:#425f68;font-size:14px;line-height:1.5">{{.Notice}}</p>
</td></tr></table></td></tr></table></body></html>`))

func (s *Sender) message(recipient string, data content) ([]byte, error) {
	var body, html bytes.Buffer
	if err := layout.Execute(&html, data); err != nil {
		return nil, err
	}
	related := multipart.NewWriter(&body)
	from := mail.Address{Name: "Vibe Music", Address: s.from}
	to := mail.Address{Address: recipient}
	msgID := s.messageID()
	entityRef := s.entityRefID()
	// Unique Message-ID + X-Entity-Ref-ID + Auto-Submitted + unique Subject prevent
	// Gmail and other clients from threading separate OTP messages together.
	_, _ = fmt.Fprintf(&body, "From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: %s\r\nX-Entity-Ref-ID: %s\r\nAuto-Submitted: auto-generated\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=%q; type=\"multipart/alternative\"\r\n\r\n",
		from.String(), to.String(), mime.QEncoding.Encode("UTF-8", data.Subject), time.Now().Format(time.RFC1123Z), msgID, entityRef, related.Boundary())
	var alternatives bytes.Buffer
	writer := multipart.NewWriter(&alternatives)
	parts := []struct{ kind, body string }{
		{"text/plain", data.Heading + "\r\n\r\n" + data.Instructions + "\r\n\r\n" + data.Code + "\r\n\r\n" + data.Notice},
		{"text/html", html.String()},
	}
	for _, item := range parts {
		part, err := writer.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {item.kind + "; charset=UTF-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		encoder := quotedprintable.NewWriter(part)
		if _, err := encoder.Write([]byte(item.body)); err != nil {
			return nil, err
		}
		if err := encoder.Close(); err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	alternative, err := related.CreatePart(textproto.MIMEHeader{
		"Content-Type": {fmt.Sprintf("multipart/alternative; boundary=%q", writer.Boundary())},
	})
	if err != nil {
		return nil, err
	}
	if _, err := alternatives.WriteTo(alternative); err != nil {
		return nil, err
	}
	logo, err := related.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"image/png"},
		"Content-Transfer-Encoding": {"base64"},
		"Content-Disposition":       {"inline"},
		"Content-ID":                {"<vibe-music-logo>"},
	})
	if err != nil {
		return nil, err
	}
	encoded := base64.StdEncoding.EncodeToString(brandLogo)
	for offset := 0; offset < len(encoded); offset += 76 {
		if _, err := fmt.Fprint(logo, encoded[offset:min(offset+76, len(encoded))], "\r\n"); err != nil {
			return nil, err
		}
	}
	if err := related.Close(); err != nil {
		return nil, err
	}
	return body.Bytes(), nil
}

func (s *Sender) messageID() string {
	var raw [12]byte
	_, _ = rand.Read(raw[:])
	domain := s.host
	if idx := strings.LastIndexByte(s.from, '@'); idx >= 0 && idx+1 < len(s.from) {
		domain = s.from[idx+1:]
	}
	return fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), hex.EncodeToString(raw[:]), domain)
}

func (s *Sender) entityRefID() string {
	var raw [16]byte
	_, _ = rand.Read(raw[:])
	return fmt.Sprintf("%d-%s", time.Now().UnixNano(), hex.EncodeToString(raw[:]))
}

func (s *Sender) SendCode(ctx context.Context, recipient, purpose, code, language string) error {
	recipient = strings.TrimSpace(recipient)
	parsedRecipient, err := mail.ParseAddress(recipient)
	if err != nil || !strings.EqualFold(parsedRecipient.Address, recipient) || strings.ContainsAny(recipient, "\r\n") {
		return wrapStage("recipient", fmt.Errorf("invalid recipient address"))
	}
	recipient = parsedRecipient.Address

	message, err := s.message(recipient, localizedContent(purpose, code, language))
	if err != nil {
		return wrapStage("compose", err)
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	tlsConfig := &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12, RootCAs: s.roots}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	var conn net.Conn
	if s.implicitTLS {
		conn, err = (&tls.Dialer{NetDialer: dialer, Config: tlsConfig}).DialContext(ctx, "tcp", s.address)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", s.address)
	}
	if err != nil {
		return wrapStage("dial", err)
	}
	defer func() { _ = conn.Close() }()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	client, err := smtp.NewClient(conn, s.host)
	if err != nil {
		return wrapStage("connect", err)
	}
	defer func() { _ = client.Close() }()
	if !s.implicitTLS {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return wrapStage("starttls", fmt.Errorf("server does not advertise STARTTLS"))
		}
		if err := client.StartTLS(tlsConfig); err != nil {
			return wrapStage("starttls", err)
		}
	}
	if err := client.Auth(smtp.PlainAuth("", s.username, s.password, s.host)); err != nil {
		return wrapStage("auth", err)
	}
	if err := client.Mail(s.from); err != nil {
		return wrapStage("mail_from", err)
	}
	if err := client.Rcpt(recipient); err != nil {
		return wrapStage("rcpt_to", err)
	}
	data, err := client.Data()
	if err != nil {
		return wrapStage("data", err)
	}
	if _, err := data.Write(message); err != nil {
		return wrapStage("data_write", err)
	}
	if err := data.Close(); err != nil {
		return wrapStage("data_close", err)
	}
	// Message is already accepted by the server; cap QUIT wait so a slow relay
	// shutdown never delays the user-facing response.
	_ = conn.SetDeadline(time.Now().Add(500 * time.Millisecond))
	_ = client.Quit()
	return nil
}
