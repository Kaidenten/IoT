# Cửa tự động và đèn IoT

Arduino Uno đọc DHT11 và hai cảm biến PIR, điều khiển động cơ cửa và đèn. ESP32 trao đổi với Uno qua I²C, chuyển dữ liệu và lệnh qua MQTT/TLS. Máy chủ Node.js cung cấp Dashboard, trang cấu hình, quản trị tài khoản, báo cáo và CSV.

| Thành phần | Vị trí |
| --- | --- |
| Arduino Uno | [Code/BTL_Arduino](Code/BTL_Arduino/) |
| ESP32 | [Code/BTL_Esp32](Code/BTL_Esp32/) |
| Backend Node.js và giao diện web | [frontend_iot](frontend_iot/) và [frontend_iot/public](frontend_iot/public/) |
| Dataflow ngoại tuyến | [index.html](index.html), [assets](assets/), [kich-ban](kich-ban/) và [bản HTML độc lập](Mo-phong-cua-tu-dong.html) |

## Chạy ứng dụng trên máy tính

Từ thư mục gốc của kho, dùng PowerShell với Node.js và npm. Bản này đã được thử với Node.js 24.

```powershell
Set-Location frontend_iot
npm.cmd ci
Copy-Item -LiteralPath .env.example -Destination .env
```

Chỉ sao chép tệp mẫu khi chưa có `.env`. Đặt hai mật khẩu riêng trong `INIT_ADMIN_PASS` và `INIT_USER_PASS` trước khi chạy lần đầu. Máy chủ tạo tài khoản `admin` và `user` khi chưa có tài khoản nào. Đổi biến sau khi khởi tạo sẽ không thay mật khẩu đã lưu.

Để chạy với phần cứng, điền `MQTT_URL` theo dạng `mqtts://TEN_MIEN_BROKER:8883`, cùng `MQTT_USER` và `MQTT_PASS`. Để trống `MQTT_URL` nếu chỉ muốn xem giao diện và báo cáo trên máy. Lúc đó trạng thái MQTT sẽ hiển thị ngắt kết nối.

Nếu muốn thử với dữ liệu mẫu, chạy lệnh sau trước khi khởi động lần đầu. Lệnh giữ nguyên cơ sở dữ liệu nếu đã có.

```powershell
if (-not (Test-Path -LiteralPath database.json)) {
    Copy-Item -LiteralPath database.example.json -Destination database.json
}
```

Chạy `npm.cmd start` trong `frontend_iot`, sau đó mở [localhost:3000](http://localhost:3000). Nếu bỏ qua dữ liệu mẫu, máy chủ sẽ tạo cơ sở dữ liệu mới. GitHub Pages chỉ phục vụ phần Dataflow tĩnh.

## Cấu hình hai bo mạch

1. Chọn Arduino Uno trong Arduino IDE, cài **DHT sensor library** và **Adafruit Unified Sensor**, rồi mở `Code/BTL_Arduino/BTL_Arduino.ino`.
2. Cài bộ bo ESP32 của Espressif, **PubSubClient** và **WiFiManager**. Trong `Code/BTL_Esp32`, sao chép `mqtt_secrets.example.h` thành `mqtt_secrets.h`. Điền `MQTT_SERVER` bằng tên miền không kèm giao thức hay cổng, sau đó điền tài khoản MQTT dành cho thiết bị.
3. Mở `Code/BTL_Esp32/BTL_Esp32.ino` và chọn đúng bo ESP32. Mã sử dụng TLS cổng 8883 với CA DigiCert Global Root G2. Nếu dùng broker khác, kiểm tra CA tương ứng. Mã thiết bị mặc định là `esp32_01`.
4. Sau khi nạp đúng firmware cho từng bo, cấu hình mạng qua WiFiManager nếu ESP32 chưa có mạng đã lưu. Xem chân tín hiệu trong **Phân tích → Quy ước kỹ thuật**.

`.gitignore` loại trừ `.env`, `mqtt_secrets.h`, `database.json`, thư viện cài bằng npm và tệp biên dịch. Giữ thông tin kết nối thật trong các tệp riêng trên máy.

## Xem Dataflow

Mở **Mo-phong-cua-tu-dong.html** bằng Chrome hoặc Edge. Chỉ cần mang theo tệp này để trình bày trên máy khác. Khi sửa mã trong dự án, mở **index.html** để xem trực tiếp các thay đổi trong `assets/` và `kich-ban/`.

Cả hai cách đều chạy ngoại tuyến. Trình duyệt dùng bản sao dữ liệu đã chọn lọc và mô phỏng trình tự xử lý. Các nút trên trang không gửi lệnh xuống thiết bị.

## Gợi ý trình bày

1. Vào **Phân tích**, chọn **Có chuyển động** để xem mẫu 23 lúc 15 giờ 51 phút 54 giây. Khi đó PIR bằng 1, cửa mở, đèn bật, nhiệt độ 24,6 °C và độ ẩm 69%.
2. Bấm **Xem đường đi của mẫu**. Ở NV7, theo dõi khung `S,24.6,69,1,1,1` qua I²C, bản tin MQTT, bước lưu JSON và sự kiện Socket.IO. Bản ghi cung cấp giá trị để dựng lại gói tin. Hệ thống không lưu bản chụp lưu lượng mạng.
3. Vào **Mô hình hệ thống** và chọn **Điều khiển từ web** để xem các khối tham gia. Di chuột vào đường nối để xem giao thức. Bấm một khối để mở quy trình liên quan.
4. Vào **Quy trình** của NV14. Chọn một bước để mở đúng trích đoạn mã và dữ liệu trong **Mô phỏng**. Trên màn hình cảm ứng, chạm một lần để xem chi tiết và chạm lần hai để mở bước.
5. Trong **Mô phỏng**, thử các tình huống của NV15 để so sánh đèn do PIR bật với đèn đã bật trước đó. Dùng phím ←, → để lùi, tiến và phím cách để chạy hoặc tạm dừng. Tốc độ phát dùng cho việc đọc từng bước, độc lập với thời gian trong firmware.
6. Trong **Phân tích**, chọn hai lần mở cửa lúc 19 giờ 46 phút 45 giây và 19 giờ 47 phút 10 giây. Mẫu 83 và 88 cùng ghi cửa mở, đèn bật và PIR bằng 0. Chọn **Xem cách tính trong báo cáo** để đến bước thống kê ở NV10. Có thể tải CSV cho toàn bộ lịch sử hoặc riêng 5 phút cuối. Thời gian hiển thị theo giờ Việt Nam.

## Mục lục nghiệp vụ

| Mã | Nội dung |
| --- | --- |
| NV1–NV3 | Khai báo thiết bị, khởi động hai bo mạch và thiết lập Wi-Fi tại chỗ |
| NV4–NV6 | Đổi Wi-Fi từ xa, quản lý tài khoản và đăng nhập |
| NV7–NV10 | Thu thập dữ liệu, Dashboard, điều khiển đèn, báo cáo và CSV |
| NV11–NV13 | Phát hiện mất kết nối, tự kết nối lại và xử lý lỗi DHT11 |
| NV14–NV17 | Điều khiển cửa từ web, tự động theo PIR, công tắc và cấu hình phần cứng |

## Nguồn dữ liệu

Bản trích ngày 18/12/2026 gồm 92 mẫu cảm biến và 16 bản ghi lệnh của `esp32_01` từ `frontend_iot/database.json`. Trong đó có 19 mẫu lỗi cả hai kênh DHT11. Hai dòng cũ dùng chung mã `pir` có thể chứa phản hồi của lần sau. Chúng vẫn xuất hiện trong lịch sử, được loại khỏi phép đếm riêng các lần mở và đóng tự động.

Trong 5 phút tính đến mẫu cuối lúc 19 giờ 47 phút 30 giây, có 11 mẫu hợp lệ và 10 bản ghi lệnh đã xác nhận. Tám dòng ghi lại thay đổi của cửa và đèn trong hai chu kỳ PIR. Hai lệnh đèn từ web nhận ACK sau 208 ms và 279 ms, trung bình làm tròn là 244 ms.

NV10 giữ nguyên phép đếm `pirEvents` trong `server.js`. Cả 11 mẫu đều ghi PIR bằng 0 nên kết quả là 0. Phần đối chiếu đọc riêng các thay đổi của cửa có nguồn `pir_auto`, tìm thấy hai lần mở và hai lần đóng. Arduino quét PIR mỗi 500 ms theo cấu hình hiện tại, còn ESP32 gửi mẫu mỗi 5 giây. Nhật ký cửa không cho biết tổng số người đi qua.

## Các tình huống cần thử

- **NV3** duy trì AP nếu chưa có mạng dự phòng. ESP32 chỉ thử lại sau 5 phút khi đã lưu mạng cũ.
- **NV9 và NV14** giữ kết quả quá hạn khi nhận ACK từ giây thứ 12 trở đi. Máy chủ lưu riêng `late_acked_at` và `late_state`. ACK đúng hạn nhưng khác yêu cầu được ghi là `failed`.
- **NV11** minh họa cách bỏ qua bản tin online cũ do broker chuyển lại. Khi mất kết nối với broker, máy chủ hiển thị các thiết bị offline cho đến khi nhận tín hiệu mới.
- **NV13** báo lỗi I²C tại kỳ phát MQTT nếu từ 2 giây trở lên không có khung S hợp lệ. Máy chủ không thêm mẫu giả. Khi nhận được khung mới, trang tổng quan hiển thị lại dữ liệu.
- **NV14** khóa điều khiển cửa ở tốc độ 0%. **NV15 và NV16** minh họa cơ chế điều khiển tại chỗ với tốc độ lớn hơn 0%.
- **NV17** giới hạn chu kỳ DHT11 từ 2.000 ms đến 60.000 ms. Máy chủ gửi lại ba topic cấu hình sau mỗi lần kết nối MQTT.

Trích đoạn hiển thị trong mỗi bước có tên tệp và số dòng gốc. Các tình huống như đổi mạng, mất gói, nhận ACK muộn và thay tốc độ là ví dụ theo mã nguồn. Tên mạng và thông số kết nối trong ví dụ là dữ liệu minh họa. Tệp mô phỏng không nhúng `.env`, tài khoản, mật khẩu, địa chỉ IP thật hay tên mạng thật.

| Đường dẫn trong kho | Vai trò |
| --- | --- |
| `Code/BTL_Arduino/BTL_Arduino.ino` | Arduino Uno, hai PIR, DHT11, SW1/SW2, LED, L298N và hàng đợi I²C |
| `Code/BTL_Esp32/BTL_Esp32.ino` | ESP32, I²C, WiFiManager, MQTT/TLS và EMQX |
| `frontend_iot/server.js` | Express, Socket.IO, MQTT, tài khoản và tệp JSON |
| `frontend_iot/public/*.html` | Đăng nhập, Dashboard, cấu hình, quản trị và báo cáo |

Firmware ESP32 đã cấu hình EMQX qua TLS cổng 8883 và dùng chứng chỉ DigiCert Global Root G2. Nhánh lỗi CA ở NV2 là tình huống giả lập. Mô phỏng hiển thị biến trạng thái cửa do Arduino ghi nhận. Mã hiện tại không đo vị trí cơ khí của cửa.

## Cập nhật bản trình chiếu

Trang đã đóng gói không tự thay đổi theo dữ liệu đang chạy. Mở PowerShell ở thư mục gốc của kho. Các lệnh dưới đây dùng mã nguồn trong `Code` và `frontend_iot`, cùng dữ liệu đã lọc trong `frontend_iot/database.example.json`.

```powershell
node trich-xuat.cjs
node kiem-tra.cjs
node kiem-tra-may-chu.cjs
node dong-goi.cjs
```

- `trich-xuat.cjs` đọc các tệp nguồn, chọn trường dữ liệu và trích đoạn theo dòng rồi tạo `kich-ban/nguon.js`. Công cụ lấy `TOPIC_SENSOR` làm mốc để tự điều chỉnh số dòng khi thay chứng chỉ CA. Nếu mã sau mốc thay đổi, kiểm tra lại các khoảng dòng trong `clip()` và nội dung trích.
- `kiem-tra.cjs` kiểm tra các tình huống, đối chiếu gói tin với từng mẫu và kiểm tra một số trạng thái cuối.
- `kiem-tra-may-chu.cjs` chạy các hàm trong `server.js` với dữ liệu và bộ hẹn giờ trong bộ nhớ, đối chiếu thống kê và CSV với Dataflow cho cả hai phạm vi. Bài kiểm tra không mở máy chủ, không kết nối MQTT và không thay đổi tệp dữ liệu.
- `dong-goi.cjs` gộp CSS, JavaScript và dữ liệu vào `Mo-phong-cua-tu-dong.html`. `nv9-dieu-khien-led.html` vẫn dẫn tới NV9.

Nếu cần dùng dữ liệu riêng trên máy, thêm `--local` vào lệnh `node trich-xuat.cjs` và `node kiem-tra-may-chu.cjs`. Trước khi chia sẻ, kiểm tra các bản ghi và trích đoạn mã đã đưa vào `kich-ban/nguon.js` và tệp HTML. Để quay về dữ liệu mẫu, chạy lại bốn lệnh trên không kèm tùy chọn.
