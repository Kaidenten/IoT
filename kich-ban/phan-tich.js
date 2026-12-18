const GOALS = [
  ['G1','Tự mở cửa khi có người, cho phép điều khiển tại chỗ và từ web.'],
  ['G2','Theo dõi nhiệt độ, độ ẩm, chuyển động và trạng thái cửa, đèn.'],
  ['G3','Lưu lịch sử để tra cứu lệnh, phân tích số đo và xuất báo cáo.'],
  ['G4','Quản lý thiết bị, tài khoản và cấu hình theo quyền truy cập.'],
  ['G5','Nhận biết lỗi và khôi phục hoạt động sau khi mất mạng.']
];
const REQS = [
  ['R1','Đọc DHT11, PIR, trao đổi trạng thái qua I²C và phát hiện khi thiếu khung mới.',['G2']],
  ['R2','Hiển thị số đo và kết quả lệnh qua Socket.IO.',['G1','G2']],
  ['R3','Theo dõi trạng thái online, offline và lần nhận tin cuối.',['G2','G5']],
  ['R4','Phân biệt lệnh đang chờ, ACK khớp, sai trạng thái và quá hạn 12 giây. Ghi nhận riêng ACK muộn.',['G1','G3']],
  ['R5','Lưu hồ sơ và lịch sử theo device_id trong database.json.',['G3','G4']],
  ['R6','Lọc theo thời gian, thống kê và xuất CSV.',['G3']],
  ['R7','Đổi mạng từ xa và khôi phục mạng cũ nếu thất bại.',['G4','G5']],
  ['R8','Cấu hình Wi-Fi và mở lại cổng cấu hình tại chỗ.',['G4','G5']],
  ['R9','Tự kết nối lại và hỏi Arduino bằng lệnh Q.',['G2','G5']],
  ['R10','Xác thực phiên và phân quyền user, admin.',['G4']],
  ['R11','Tự động theo PIR và tôn trọng thao tác thủ công.',['G1']],
  ['R12','Điều chỉnh tốc độ động cơ, độ sáng và chu kỳ cảm biến.',['G1','G4']],
  ['R13','Phân biệt kênh đo bị tắt với lỗi cảm biến.',['G2','G5']]
];
const NV_REQS={
  1:['R5','R10'],2:['R1','R9'],3:['R8'],4:['R7','R10'],5:['R10'],6:['R10'],
  7:['R1','R2','R5'],8:['R2','R3'],9:['R2','R4'],10:['R5','R6'],11:['R3'],
  12:['R8','R9'],13:['R1','R3','R13'],14:['R2','R4','R11'],15:['R1','R5','R11'],16:['R5','R11'],17:['R10','R12']
};
const ACTORS=[
  ['Người dùng','Xem trạng thái, điều khiển cửa, đèn và tải báo cáo.','Dashboard và báo cáo'],
  ['Quản trị viên','Có quyền người dùng, thêm thiết bị, quản lý tài khoản, đổi Wi-Fi và cấu hình phần cứng.','Quản trị và cấu hình'],
  ['Người tại cửa','Kích hoạt PIR hoặc dùng SW1, SW2.','Chân vào Arduino'],
  ['Người lắp đặt','Cấp Wi-Fi tại chỗ cho ESP32.','WiFiManager, nút BOOT']
];
const CONVENTIONS=[
  ['Mã nguồn trong kho Git',['Tệp','Nội dung'],[
    ['Code/BTL_Arduino/BTL_Arduino.ino','Điều khiển tại chỗ, hàng đợi nhận lệnh và phản hồi I²C.'],
    ['Code/BTL_Esp32/BTL_Esp32.ino','Cầu nối I²C và MQTT, quản lý Wi-Fi, NVS, đồng bộ giờ và OTA. ESP32 dùng TLS cổng 8883 và DigiCert Global Root G2. Thông tin đăng nhập nằm trong mqtt_secrets.h trên máy người dùng.'],
    ['frontend_iot/server.js','Express, xác thực, Socket.IO, máy khách MQTT và lưu tệp JSON.'],
    ['frontend_iot/public/','login.html, dashboard.html, config.html, admin.html và report.html.'],
    ['frontend_iot/database.example.json','Bản trích từ database.json của thiết bị '+DEVICE+' gồm '+SAMPLE.readings.length+' mẫu và '+SAMPLE.commands.length+' bản ghi lệnh. Trang mô phỏng chỉ lấy các trường cần minh họa.']
  ]],
  ['Chân tín hiệu',['Phần cứng','Chân','Cách xử lý'],[
    ['DHT11','D5','S1 từ 2.000 đến 60.000 ms, mặc định 5.000 ms. BOTH, TEMP hoặc HUM.'],
    ['PIR 1 và PIR 2','D4 và D3','S2 mặc định 500 ms. Một trong hai ở mức HIGH là có chuyển động.'],
    ['SW1 và SW2','D10 và D7','Mở và đóng cửa. INPUT_PULLUP, chống dội 40 ms.'],
    ['Đèn LED','D6','PWM điều chỉnh độ sáng từ 0 đến 100%.'],
    ['L298N','D11 và D12','IN1 điều chế PWM, IN2 chọn chiều. Dừng sau 1.500 ms. Ở tốc độ 0%, lệnh cửa giữ nguyên trạng thái.'],
    ['I²C','A4/A5 ↔ GPIO21/22','SDA/SCL. ESP32 chủ động đọc Arduino tại 0x08 mỗi 200 ms, tối đa 32 byte.'],
    ['BOOT','GPIO0 trên ESP32','Giữ quá 3 giây để xóa Wi-Fi và khởi động lại.']
  ]],
  ['Cấu trúc gói I²C',['Khung','Ý nghĩa'],[
    ['S,temp,hum,pir,door,led','Mẫu cảm biến. E là lỗi đọc, OFF là tắt kênh.'],
    ['L,id,state → A,id,led','Đổi riêng đèn. Mức 1 bật, mức 0 tắt.'],
    ['D,id,state → AD,id,door,led','Lệnh cửa đồng bộ đèn. Mức 1 mở, mức 0 đóng.'],
    ['Q → A,sync,led,door','Yêu cầu đồng bộ sau khi kết nối. Gói A đặt đèn trước cửa, khác thứ tự của AD.'],
    ['A,pir,led,door và A,btn,led,door','Cập nhật do chuyển động hoặc công tắc tại cửa.'],
    ['S:100 · L:100 · C:BOTH,5000,500','Tốc độ động cơ, độ sáng và chế độ cảm biến.']
  ]],
  ['Các topic dưới btl/'+DEVICE+'/',['Hậu tố','Chiều truyền','Dữ liệu'],[
    ['sensor','ESP32 → máy chủ','JSON gồm deviceId, temp, hum, pir, door, led, err. Mỗi 5 giây, nếu thiếu khung S hợp lệ từ 2 giây trở lên, chỉ gửi deviceId và err chứa i2c.'],
    ['led/set, door/set','Máy chủ → ESP32','cmdId và state. Máy chủ gửi QoS 1.'],
    ['led/state, door/state','ESP32 → máy chủ','cmdId và state. Mã đặc biệt gồm sync, pir và btn.'],
    ['status, wifi/info','ESP32 → máy chủ','Tin giữ lại. Trạng thái online hoặc offline và thông tin mạng mỗi 30 giây.'],
    ['wifi/set, wifi/result','Hai chiều qua hai topic','Đổi Wi-Fi hoặc RESET. Máy chủ chờ kết quả đổi mạng 90 giây.'],
    ['config/motor, config/light, config/sensor','Máy chủ → ESP32','Broker giữ cấu hình cuối của từng topic với retain.']
  ]],
  ['Năm tập dữ liệu trong database.json',['Tên','Vai trò'],[
    ['users','Hồ sơ tài khoản và vai trò. Phiên đăng nhập nằm trong bộ nhớ máy chủ.'],
    ['devices','Trạng thái gần nhất và cấu hình của từng thiết bị.'],
    ['readings','Tối đa 10.000 mẫu cảm biến. Báo cáo đếm số lần PIR chuyển từ 0 sang 1 trong các mẫu gửi cách nhau 5 giây. Chuyển động ngắn có thể bị bỏ sót.'],
    ['led_commands','Tối đa 2.000 bản ghi cho cửa và đèn. Mỗi thay đổi do PIR hoặc công tắc có mã riêng. ACK muộn được lưu trong late_acked_at và late_state, giữ nguyên kết quả timeout.'],
    ['wifi_requests','Tối đa 500 yêu cầu đổi mạng cùng kết quả.']
  ]]
];
