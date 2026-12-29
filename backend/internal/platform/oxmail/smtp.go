package oxmail

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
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
	"time"

	"github.com/mypop-music/mypop-music/backend/internal/identity"
)

//go:embed vibe-mail-logo.png
var brandLogo []byte

type Sender struct {
	address, host, username, password, from string
	roots                                   *x509.CertPool
	implicitTLS                             bool
}

func New(address, username, password, from string) (*Sender, error) {
	host, port, err := net.SplitHostPort(address)
	portNumber, portErr := strconv.Atoi(port)
	if err != nil || portErr != nil || host == "" || portNumber < 1 || portNumber > 65535 || username == "" || password == "" {
		return nil, fmt.Errorf("oxmail requires a valid SMTP address, username and password")
	}
	sender, err := mail.ParseAddress(from)
	if err != nil || sender.Address != from {
		return nil, fmt.Errorf("OXMAIL_SMTP_FROM must be a single email address")
	}
	return &Sender{address: address, host: host, username: username, password: password, from: from, implicitTLS: port == "465"}, nil
}

type content struct {
	Language, Subject, Instructions, Notice, Code string
}

func localizedContent(purpose, code, language string) content {
	if language == "vi" {
		data := content{Language: "vi", Subject: "Mã đăng nhập Vibe Music", Instructions: "Nhập mã bên dưới để đăng nhập.", Notice: "Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu mã, hãy bỏ qua email này.", Code: code}
		if purpose == identity.CodeReset {
			data.Subject = "Đặt lại mật khẩu Vibe Music"
			data.Instructions = "Nhập mã bên dưới để đặt lại mật khẩu."
		}
		if purpose == identity.CodeRegister {
			data.Subject = "Xác minh đăng ký Vibe Music"
			data.Instructions = "Nhập mã bên dưới để xác minh địa chỉ email và tạo tài khoản."
		}
		return data
	}
	data := content{Language: "en", Subject: "Your Vibe Music sign-in code", Instructions: "Enter the code below to sign in.", Notice: "The code expires in 10 minutes. If you did not request a code, you can ignore this email.", Code: code}
	if purpose == identity.CodeReset {
		data.Subject = "Reset your Vibe Music password"
		data.Instructions = "Enter the code below to reset your password."
	}
	if purpose == identity.CodeRegister {
		data.Subject = "Verify your Vibe Music registration"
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
<h1 style="font-size:24px;line-height:1.3;margin:24px 0 12px">{{.Subject}}</h1>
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
	_, _ = fmt.Fprintf(&body, "From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=%q; type=\"multipart/alternative\"\r\n\r\n",
		from.String(), to.String(), mime.QEncoding.Encode("UTF-8", data.Subject), time.Now().Format(time.RFC1123Z), related.Boundary())
	var alternatives bytes.Buffer
	writer := multipart.NewWriter(&alternatives)
	parts := []struct{ kind, body string }{
		{"text/plain", data.Subject + "\r\n\r\n" + data.Instructions + "\r\n\r\n" + data.Code + "\r\n\r\n" + data.Notice},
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

func (s *Sender) SendCode(ctx context.Context, recipient, purpose, code, language string) error {
	message, err := s.message(recipient, localizedContent(purpose, code, language))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	tlsConfig := &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12, RootCAs: s.roots}
	dialer := &net.Dialer{}
	var conn net.Conn
	if s.implicitTLS {
		conn, err = (&tls.Dialer{NetDialer: dialer, Config: tlsConfig}).DialContext(ctx, "tcp", s.address)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", s.address)
	}
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	client, err := smtp.NewClient(conn, s.host)
	if err != nil {
		return err
	}
	defer func() { _ = client.Close() }()
	if !s.implicitTLS {
		if err := client.StartTLS(tlsConfig); err != nil {
			return err
		}
	}
	if err := client.Auth(smtp.PlainAuth("", s.username, s.password, s.host)); err != nil {
		return err
	}
	if err := client.Mail(s.from); err != nil {
		return err
	}
	if err := client.Rcpt(recipient); err != nil {
		return err
	}
	data, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := data.Write(message); err != nil {
		return err
	}
	return data.Close()
}
