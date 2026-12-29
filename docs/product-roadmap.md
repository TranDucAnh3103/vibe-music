# Roadmap sản phẩm và UI/UX Vibe Music

Phạm vi là web và mobile PWA của MyPop-music dành cho cá nhân và gia đình có thư viện âm thanh riêng. Rà soát dựa trên code đang có trong workspace, bản Docker local và ảnh demo của dự án. Kiểm tra runtime xác nhận `/healthz` và `/readyz` trả về trạng thái tốt. Các nhận xét về thao tác, độ trễ và thiết bị thật bên dưới là giả thuyết hoặc mục tiêu cần đo ở giai đoạn đầu.

## Ưu tiên sản phẩm

Làm tốt ba việc trước khi mở rộng tính năng: tìm đúng bài, bấm và nghe ổn định, quay lại đúng bài và đúng vị trí. Với một thư viện tự quản lý, tìm kiếm tiếng Việt, nhập tệp đáng tin cậy và nghe tốt khi mạng yếu có giá trị ngay cả khi thư viện nhỏ.

| Mức | Đề xuất | Lý do |
| --- | --- | --- |
| P0 | Trình phát, tìm kiếm, điều hướng, độ tin cậy import | Đây là các luồng ảnh hưởng mọi phiên nghe hoặc mọi lần mở rộng thư viện. |
| P1 | Lưu album/nghệ sĩ, playlist tiện hơn, lịch sử và Daily Mix thực dụng | Giảm công sức tổ chức và giúp người nghe tìm lại nhạc. |
| P2 | Âm lượng đồng đều, chất lượng streaming, lyrics cục bộ, resume liên thiết bị, offline | Tăng chất lượng trải nghiệm sau khi có bộ đo playback và dữ liệu thư viện ổn định. |
| P3 | Remote control, chia sẻ trong gia đình, nhiều thư viện, audiobook/podcast | Cần xác định nhu cầu và kiểm chứng chi phí vận hành trước khi triển khai. |

## Khoảng trống tính năng

| Luồng | Hiện có | Cần xây hoặc hoàn thiện |
| --- | --- | --- |
| Tìm và duyệt | Search theo nhóm, tìm gần đây, album/nghệ sĩ, cuộn liên tục và giới hạn DOM | Trang “Bài hát”/“Xem tất cả” cho kết quả. Hiện nhóm bài hát chỉ hiển thị tối đa 6 dòng. Tìm có dấu/không dấu, chuẩn hóa metadata, xếp hạng kết quả, lọc thể loại/năm, lưu trạng thái khi Back. |
| Home và khám phá | Quick Picks, album mới, lịch sử gần đây, Daily Mix và Track Radio cơ bản | “Nghe tiếp” có tên bài và vị trí. Daily Mix có trang riêng vì ô hiện trỏ về Library. Mix ổn định trong ngày, loại trùng, autoplay tùy chọn sau khi hết queue. Radio hiện dùng truy vấn tìm kiếm và tối đa 12 bài. |
| Playback | Queue, next/previous, shuffle/repeat, EQ, tốc độ, prebuffer, Media Session và sleep timer | Trạng thái buffering/retry rõ, xác định lỗi bài bị mất và codec. Lưu vị trí ổn định sau mạng rớt. Fade hiện giảm bài cũ và tăng bài mới theo thứ tự. Crossfade chồng hai nguồn và gapless cần thiết kế, đo riêng. |
| Bộ sưu tập | Yêu thích bài hát, playlist riêng, lọc, CRUD và sắp thứ tự | Lưu album, theo dõi nghệ sĩ trong thư viện, chọn nhiều bài, nhận diện trùng theo ngữ cảnh, hoàn tác thao tác, nhập/xuất M3U có báo các bài không khớp. |
| Lịch sử và đồng bộ | Lịch sử tài khoản, resume/queue và tùy chọn trình phát lưu cục bộ | Trang lịch sử lọc theo ngày. Theo dõi bài đã phát được một khoảng thời gian thay vì ghi ngay khi gọi phát. Resume giữa thiết bị theo tài khoản, xử lý xung đột khi hai thiết bị nghe song song. |
| Mạng và tải offline | PWA cache giao diện. API và audio dùng NetworkOnly. Stream proxy yêu cầu định dạng raw. | Chế độ tiết kiệm dữ liệu và chọn bitrate cần thử nghiệm với Gonic. Tải playlist/album có chủ đích, thông báo dung lượng và chính sách xóa theo tài khoản. Mở lại PWA khi mất mạng và phát được audio đã tải. |
| Chi tiết bài hát | Metadata cơ bản và ảnh bìa | Lyrics từ tệp LRC/lời bài hát do người dùng cung cấp, chế độ văn bản khi thiếu timestamp, mở album/nghệ sĩ từ Now Playing, kiểm tra tag và ảnh thiếu. |
| Import và quản trị | Upload tệp/thư mục, queue chung 50 mục, hủy/thử lại theo trạng thái, quota, scan và quyền admin/member | Xem trước batch, phát hiện file trùng, phân biệt lỗi quyền/quota/định dạng, lọc theo batch, đưa người dùng đến bài sau khi index. Hỗ trợ bổ sung metadata hoặc chọn ảnh bìa trong luồng riêng sau khi xác định quyền ghi. |
| Gia đình và thiết bị | Tài khoản và dữ liệu cá nhân; Media Session cho thao tác thiết bị hỗ trợ | Chia sẻ playlist có quyền xem/sửa và thu hồi. Handoff phiên nghe trước, điều khiển thiết bị từ xa sau. Nhiều thư viện riêng khi có nhu cầu phân quyền thực tế. |

## UI/UX cần làm

| Màn hình | Thay đổi ưu tiên | Tiêu chí nghiệm thu |
| --- | --- | --- |
| Home | Đặt “Nghe tiếp” ở đầu khi có bài đang dở. Gom mục truy cập nhanh còn vài nhóm có mục đích rõ. Tách “Mới thêm” và “Nghe lại”. Khi thư viện trống, hiển thị bước nhập/scan phù hợp với quyền. | Từ Home, bấm một lần để nghe tiếp. Mỗi thẻ mix mở đúng danh sách bài sẽ phát. Trạng thái thư viện trống và server lỗi có hành động phù hợp. |
| Library/Search | Đồng nhất Songs, Albums, Artists, Playlists. Giữ bộ lọc, cụm từ tìm kiếm và vị trí cuộn khi mở chi tiết rồi Back. Mở đủ kết quả và có số lượng nếu API cung cấp. | Tìm cùng một bài bằng “Sai Gon” và “Sài Gòn”. Có thể mở kết quả thứ 7 trở đi. Back giữ bộ lọc và vị trí gần mục vừa xem. Cuộn và đổi bộ lọc không trộn dữ liệu cũ. |
| Now Playing | Giữ Play/Pause, seek, Like và Queue dễ thấy. Gom tốc độ, EQ, Timer, Fade và chất lượng vào cụm cài đặt phụ. Đặt nguồn đang phát và trạng thái chờ/lỗi cạnh điều khiển. | Từ mini-player mobile, mở bài và queue trong tối đa hai thao tác. Timer và nút hủy dễ tìm. Các nút chính dùng được bằng bàn phím và trình đọc màn hình. |
| Queue | Phân biệt bài đang phát, mục được chèn phát kế và phần theo album/playlist hoặc autoplay. Có thao tác di chuyển bằng nút bên cạnh kéo-thả. | Có thể đổi thứ tự trên mobile và bằng bàn phím, hoàn tác xóa, giữ đúng bài hiện hành khi chỉnh queue. Bật/tắt autoplay và repeat có tác động rõ. |
| Playlist/Album | Hành động phát và lưu dễ thấy. Đưa chỉnh sửa hàng loạt vào chế độ chọn. Rút bớt nút trên từng dòng ở màn nhỏ, gom thao tác phụ vào menu. | Tất cả thao tác từng dòng vẫn có đường truy cập. Tìm/lọc, cuộn sâu và quay lại đúng vị trí. Tên dài, bài trùng tiêu đề và album nhiều đĩa hiển thị rõ. |
| Import | Hiển thị số slot ở gần nút gửi. Xem trước tệp hợp lệ, mục trùng và phần chưa gửi. Thể hiện rõ chờ, xử lý, scan, đã vào thư viện và lỗi có thể thử lại. | Batch 51 tệp cho thấy tệp nào được chọn. Hàng đợi đầy giữa chừng giữ được tệp còn lại. Hai người import sát giới hạn không vượt 50. |
| Khung app | Ưu tiên nội dung ở vùng hẹp. Thu gọn sidebar phải khi thiếu chỗ. Tôn trọng safe area và giữ mini-player, thanh điều hướng, nội dung cuối trang không che nhau. Dùng nền kính vừa phải ở nơi có mật độ chữ cao. | Kiểm tra 360/390/768/1280/1920 px, light/dark, reduced motion, bàn phím. Không tràn ngang, mất focus khi cuộn, hoặc che tác vụ chính. Kiểm thử lại iOS/Android PWA thật. |

Ảnh demo desktop cho thấy các cột điều hướng, Now Playing và hàng điều khiển cùng cạnh tranh chiều rộng. Ảnh mobile cho thấy các tuỳ chọn nâng cao chiếm diện tích gần seek và queue. Đây là đầu vào cho kiểm thử trên bản hiện tại. [Desktop](media/demo-desktop.png) · [Mobile](media/demo-mobile.png)

## Lộ trình thực hiện

### 0. Đo hiện trạng và khoá tiêu chí

- Chuẩn bị thư viện fixture có phép sử dụng gồm 10.000 metadata bài hát, vài tệp audio thử và các trường hợp trùng tên, thiếu ảnh, nhiều đĩa, tag tiếng Việt.
- Ghi baseline tìm kiếm, nhấn Play đến lúc nghe, resume, đổi bài, cuộn sâu và import bão hòa. Ghi riêng Chrome desktop, Android PWA và iOS PWA hoặc trạng thái chưa có thiết bị.
- Đề xuất ngưỡng nghiệm thu ban đầu là p95 đến âm thanh ≤ 1,5 giây trên LAN với định dạng đã hỗ trợ, sai lệch resume ≤ 2 giây, và không phát sinh request audio khi chỉ duyệt thư viện. Chốt ngưỡng theo baseline và cấu hình máy, ghi rõ kết quả cho mạng yếu.
- Chốt hành vi PWA khi cold launch, resume từ nền và cập nhật service worker. Intro 2,5 giây chỉ dành cho cold launch đã cài. Đo riêng thời gian trước khi HTML xuất hiện và thời gian sẵn sàng phát.

### 1. P0 — Tìm và nghe đáng tin cậy

1. **Bản 1A — Search và điều hướng.** Mở toàn bộ kết quả bài hát, tìm tiếng Việt, lưu cuộn/bộ lọc và kiểm thử thư viện lớn. Chỉ bổ sung tìm kiếm phía backend sau khi đo khả năng của API hiện có.
2. **Bản 1B — Playback.** Thống nhất trạng thái loading/playing/buffering/error trên mini-player, Now Playing và queue. Kiểm thử seek, mất mạng, hết bài, retry và sleep timer khi app ở nền. Tối ưu warmup theo mạng, đảm bảo thao tác Play luôn được ưu tiên.
3. **Bản 1C — Import.** Đưa báo đầy và xem trước batch vào luồng gửi. Kiểm thử nhập đồng thời, hủy, thử lại và liên kết đến mục đã index. Giữ giới hạn 50 mục tại SQLite và giao diện.

### 2. P1 — Bộ sưu tập và khám phá

1. **Bản 2A — Lưu và tổ chức.** Lưu album/nghệ sĩ, playlist chỉnh hàng loạt, hoàn tác và hàng đợi nhất quán trên mobile/desktop. Sau đó bổ sung nhập/xuất playlist.
2. **Bản 2B — Nghe tiếp và khám phá.** Lịch sử đầy đủ, Home ưu tiên nghe tiếp, Daily Mix có preview và danh sách ổn định, radio theo metadata, autoplay bật/tắt rõ ràng.
3. Nghiệm thu bằng luồng nhập audio → tìm thấy → nghe → lưu playlist → quay lại nghe tiếp. Kiểm thử hai tài khoản để xác nhận dữ liệu cá nhân tách biệt.

### 3. P2 — Nâng cấp chất lượng nghe

1. **Lyrics cục bộ và resume liên thiết bị.** Dùng tệp được người dùng cung cấp. Định nghĩa vị trí resume và cách chọn phiên gần nhất trước khi làm điều khiển từ xa.
2. **Chất lượng audio.** Thử nghiệm tiết kiệm dữ liệu, chuẩn hóa âm lượng và gapless/crossfade thật. Đo CPU, RAM, số stream và độ trễ trước khi làm mặc định.
3. **Offline.** Bản thử nghiệm tải một playlist, báo dung lượng, phát khi mất mạng, xóa tải và tách cache theo user. Kiểm thử iOS/Android thật trước khi hứa hành vi nền hay dung lượng.

### 4. P3 — Mở rộng theo nhu cầu

Xếp riêng chia sẻ playlist trong gia đình, nhiều thư viện với phân quyền, remote control/cast và audiobook/podcast có chương/vị trí. Chỉ đưa từng nhóm vào roadmap triển khai sau khi có nhu cầu sử dụng cụ thể và phương án dùng tài nguyên phù hợp.

## Căn cứ trong mã và benchmark

- Thư viện, tìm kiếm và quy tắc hiển thị giới hạn. [LibraryPage](../apps/web/src/features/library/LibraryPage.tsx) · [SearchPage](../apps/web/src/features/library/SearchPage.tsx) · [VirtualCollection](../apps/web/src/components/VirtualCollection.tsx)
- Discovery, lưu trình phát, fade và lịch sử. [HomePage](../apps/web/src/app/HomePage.tsx) · [TrackContextMenu](../apps/web/src/features/library/TrackContextMenu.tsx) · [PlayerProvider](../apps/web/src/features/player/playerContext.tsx)
- API, offline và cấu hình streaming hiện tại. [API routes](../backend/internal/app/app.go) · [PWA](../apps/web/vite.config.ts) · [Stream proxy](../backend/internal/platform/gonic/proxy.go) · [Smoke tests](../tests/e2e/smoke.spec.ts)
- Tham chiếu hành vi người dùng. [Apple Music — queue và AutoPlay](https://support.apple.com/en-euro/guide/iphone/ipha4521ef7d/27/ios/27) · [Apple Music — lyrics theo thời gian](https://support.apple.com/en-la/105076) · [Spotify — điều khiển thiết bị](https://support.spotify.com/ag/article/spotify-connect/)
- Tham chiếu chất lượng playback, offline và phạm vi self-hosted. [Spotify — chuyển bài](https://support.spotify.com/dm/article/tracks-transitions/) · [Spotify — offline](https://support.spotify.com/us/article/Listen-offline/) · [Navidrome — smart playlists](https://www.navidrome.org/docs/usage/smartplaylists/) · [Navidrome — nhiều thư viện](https://www.navidrome.org/docs/usage/multi-library/)

Mọi đề xuất giữ Go/SQLite, SolidJS và Gonic theo ràng buộc hiện tại. Các truy cập dữ liệu thư viện đi qua API được hỗ trợ. Audio tải trước hoặc offline chỉ dùng tài liệu người dùng có quyền lưu trữ. Chia sẻ, đổi lưu trữ và cập nhật production cần phạm vi riêng.
