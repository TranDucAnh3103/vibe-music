# Vibe Music - Brand Kit

| Thư mục | Nội dung |
|---|---|
| logo/svg, png, webp | Mark (neon, flat, mono, small), logo ngang, logo dọc |
| web/ | favicon, PWA icons, apple-touch-icon, OG image, manifest, head snippet |
| app/android | mipmap, adaptive icon, Play Store 512 |
| app/ios | AppIcon.appiconset (1024) |
| app/desktop | .ico (Windows), .icns (macOS) |
| tokens/ | colors.json, theme.css (glassmorphism) |

## Cài đặt
- Web: copy toàn bộ `web/` vào `public/` (Spring Boot: `src/main/resources/static/`), dán `head-snippet.html` vào `<head>`, thay `YOUR_DOMAIN`.
- Spring Security: permitAll cho các file static trên (bao gồm `/site.webmanifest`).
- Android: copy `app/android/res` vào `app/src/main/res`.
- iOS: copy `AppIcon.appiconset` vào `Assets.xcassets`.

## Ghi chú
- Logo được vẽ lại từ ảnh tham chiếu, không trùng 100% từng pixel.
- Mã màu là giá trị ước lượng từ ảnh.
- Icon <= 48px dùng mark rút gọn để giữ độ rõ.
- Font: Michroma (VIBE), Montserrat (MUSIC), SIL OFL; chữ trong logo đã convert sang path.
