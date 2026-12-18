addNV({
  id:1,title:'Khai báo thiết bị',actor:'Quản trị viên',cond:'Đã đăng nhập với quyền admin',
  intro:'Theo dõi cách mã trên ESP32 trở thành khóa tra cứu trong danh sách thiết bị.',
  scenarios:[['add','Thêm cửa chính'],['duplicate','Trùng mã'],['last','Xóa thiết bị cuối']],
  steps({sc}) {
    if (sc==='last') return [
      failed('be','deleteDevice','Giữ thiết bị cuối cùng','API kiểm tra số thiết bị trước khi xóa.',
        req('DELETE /api/admin/devices/'+DEVICE),res('400 · Phải giữ ít nhất một thiết bị'),{move:['http',1,'DELETE'],v:{'devices.length':1},set:{be:'HTTP 400'}})
    ];
    const device={device_id:DEVICE,name:'Cửa chính (ESP32 #1)'};
    const post=req('POST /api/admin/devices\n'+JSON.stringify(device));
    const list=[step('ui','addDevice','Gửi mã và tên cửa','Quản trị viên nhập mã trùng với DEVICE_ID trong BTL_Esp32.ino.',
      scr('Thêm thiết bị'),post,{move:['http',1,'POST devices'],set:{ui:DEVICE},v:device})];
    if(sc==='duplicate') return [...list,failed('be','newDevice','Từ chối mã đã tồn tại','getDevice tìm được thiết bị, API trả 409 và giữ nguyên danh sách.',
      post,res('409 · Trùng mã'),{move:['http',-1,'409'],set:{be:'Trùng mã'}})];
    return [...list,
      step('be','newDevice','Tạo hồ sơ mặc định','Máy chủ kiểm tra mã, chuẩn hóa thông số phần cứng và thêm thiết bị với trạng thái offline.',
        post,mem({...device,status:'offline'}),{set:{be:'offline'},v:{deviceId:DEVICE}}),
      step('db','save','Lưu danh sách','Node.js ghi toàn bộ dữ liệu vào tệp tạm rồi đổi tên thành database.json.',
        mem(device),db('devices',device),{move:['json',1,'devices'],set:{db:DEVICE}}),
      step('be','newDevice','Xác nhận đã thêm','API trả về thiết bị vừa tạo. Thiết bị sẽ báo online qua MQTT khi kết nối.',
        db('devices',DEVICE),res('201 Created'),{move:['http',-1,'201'],set:{ui:'Đã thêm'},l:'Máy chủ bỏ qua topic có mã thiết bị chưa khai báo.'})];
  }
});

addNV({
  id:2,title:'Khởi động và đồng bộ hai bo mạch',actor:'Người lắp đặt',cond:'Đã lưu Wi-Fi và khai báo thiết bị',
  intro:'ESP32 đã được cấu hình để kết nối EMQX qua TLS trên cổng 8883. Theo dõi cách hai bo đồng bộ qua I²C sau khi ESP32 kết nối.',
  scenarios:[['ok','Đã cấu hình TLS'],['ca','Giả lập lỗi chứng chỉ CA']],
  steps({sc}) {
    const list=[
      step('ar','pins','Đặt đầu ra ban đầu','Arduino tắt đèn, dừng động cơ, tạo gói cảm biến ban đầu và đăng ký hai hàm nhận, trả dữ liệu.',
        mem('setup()'),bus('0x08 · S,E,E,0,0,0'),{set:{ar:'Sẵn sàng',door:0,led:0},v:{SLAVE_ADDR:'0x08',LED_PIN:6}}),
      step('esp','wire','Khởi tạo bus I²C','ESP32 dùng GPIO21 cho SDA và GPIO22 cho SCL. Arduino dùng A4 và A5.',
        mem('Wire.begin(21,22)'),bus('SDA / SCL'),{move:['i2c',1,'0x08'],set:{esp:'I²C sẵn sàng'}}),
      step('esp','tls','Nạp chứng chỉ và cấu hình MQTT','ESP32 dùng setCACert để kiểm tra chứng chỉ của máy chủ EMQX. Firmware đã khai báo DigiCert Global Root G2. Nhánh lỗi giả lập trường hợp dùng sai CA.',
        mem('EMQX_ROOT_CA'),mem('TLS · 8883'),{set:{esp:'TLS · 8883'},v:{MQTT_PORT:8883,USE_INSECURE_TLS:0,CA:sc==='ca'?'Giả lập sai CA':'DigiCert Global Root G2'}}),
      step('esp','clock','Đồng bộ giờ UTC','Sau khi vào Wi-Fi, ESP32 khởi động OTA và NTP. Vòng lặp chờ đồng hồ trước khi kết nối.',
        mem('WL_CONNECTED'),mem('isTimeReady()'),{set:{esp:'Chờ MQTT'}})];
    if(sc==='ca') return [...list,failed('esp','retry','Chưa thể xác thực broker','Trong tình huống giả lập này, CA không xác thực được chứng chỉ của broker. ESP32 giữ nguyên kiểm tra TLS và thử kết nối lại sau 5 giây.',
      mem('CA chưa hợp lệ'),mem('Thử lại sau 5 s'),{move:['mq2',-1,'TLS'],lost:true,set:{esp:'Thử lại',br:'Chưa kết nối'}})];
    return [...list,step('be','subscribe','Đăng ký nhận dữ liệu','Máy chủ đăng ký sáu mẫu topic. Ký hiệu + khớp một cấp mã thiết bị.',
      mem('connect'),packet('mqtt','SUBSCRIBE','btl/+/sensor, led/state, door/state, wifi/result, wifi/info, status'),
      {move:['mq1',1,'SUBSCRIBE'],set:{be:'Đã đăng ký'}}),...onlineSteps()];
  }
});

addNV({
  id:3,title:'Cấu hình Wi-Fi tại chỗ',actor:'Người lắp đặt hoặc admin',cond:'Có thể truy cập ESP32',
  intro:'Theo dõi WiFiManager từ lúc ESP32 chưa có mạng đến khi lưu mạng vào bộ nhớ NVS. Các tên mạng chỉ dùng minh họa.',
  scenarios:[['new','Chưa lưu Wi-Fi'],['button','Giữ nút BOOT'],['reset','Reset từ web'],['retry','Hết 5 phút, còn mạng cũ'],['wait','Không có mạng dự phòng']],
  steps({sc}) {
    const list=[];
    if(sc==='reset') list.push(
      step('be','resetWeb','Gửi yêu cầu xóa mạng','Admin gọi API khi broker đang kết nối. Lệnh là chuỗi RESET.',
        req('POST /api/config/wifi-reset'),mq('wifi/set','RESET'),{move:['mq1',1,'RESET'],set:{be:'RESET'}}),
      step('esp','resetMsg','Báo đã nhận lệnh','ESP32 phát wifi/result với mã reset trước khi xóa mạng.',
        mq('wifi/set','RESET'),mq('wifi/result',{cmdId:'reset',ok:true}),{move:['mq2',1,'RESET'],set:{esp:'Đã nhận RESET'}}));
    if(sc==='button') list.push(step('esp','resetBtn','Nhận thao tác giữ BOOT','Nút tại GPIO0 phải ở mức LOW liên tục hơn ba giây.',
      pin('GPIO0 = LOW'),mem('clearWifiAndRestart()'),{v:{btnPressTime:'> 3.000 ms'}}));
    if(['reset','button'].includes(sc)) list.push(step('esp','clear','Xóa cấu hình và khởi động lại','ESP32 xóa wifi_cfg và đặt lại WiFiManager.',
      mem('wifi_cfg'),mem('ESP.restart()'),{set:{esp:'Khởi động lại'}}));
    if(sc!=='retry') list.push(step('esp','boot','Đọc mạng đã lưu','Khi NVS chưa có SSID, firmware chuyển thẳng sang chế độ phát điểm truy cập.',
      mem('savedSsid rỗng'),mem('startApPortal()'),{set:{esp:'Chưa có mạng'}}));
    else list.push(step('esp','reconnect','Mất mạng liên tục','Sau 60 giây không vào được mạng đã lưu, ESP32 mở cổng cấu hình.',
      mem('Wi-Fi mất 60 s'),mem('startApPortal()'),{set:{esp:'Mất Wi-Fi'}}));
    list.push(step('esp','portal','Phát điểm truy cập','WiFiManager chạy ở chế độ không chặn. Nối điện thoại với ESP32-CuaTuDong-Config để mở trang cấu hình.',
      mem('NET_AP_PORTAL'),scr('192.168.4.1'),{move:['ap',-1,'192.168.4.1'],set:{esp:sc==='retry'?'AP · 300 s':'AP đang mở',ui:'192.168.4.1'}}));
    if(sc==='wait') list.push(step('esp','portalEnd','Tiếp tục chờ sau 5 phút','Không có mạng cũ nên ESP32 duy trì AP. Nhập sai mật khẩu vẫn có thể thử lại. Nếu cổng đã đóng, vòng lặp sẽ mở lại.',
      mem('savedSsid rỗng'),scr('192.168.4.1'),{move:['ap',-1,'AP'],set:{esp:'AP đang mở'},v:{portalTimeout:0}}));
    if(sc==='retry') return [...list,failed('esp','portalEnd','Thử lại mạng đã lưu','Cửa sổ cấu hình hết hạn. Vì còn SSID cũ, ESP32 dừng AP và quay lại chế độ trạm.',
      mem('300.000 ms'),mem('stopApAndReturnSta(true)'),{set:{esp:'Thử mạng cũ'}})];
    return [...list,step('esp','portalSave','Lưu mạng khi đã có IP','Điện thoại gửi thông tin mạng qua cổng cấu hình. Sau khi nhận địa chỉ IP, ESP32 lưu mạng trong NVS, tắt AP và chuyển về NET_NORMAL.',
      scr('Mạng minh họa A'),mem('wifi_cfg · đã lưu'),{move:['ap',1,'Wi-Fi'],set:{esp:'NET_NORMAL',ui:'Đã lưu'},l:'Arduino vẫn xử lý PIR và công tắc khi ESP32 cấu hình mạng.'})];
  }
});

addNV({
  id:4,title:'Đổi Wi-Fi từ xa',actor:'Quản trị viên',cond:'ESP32 đang kết nối mạng A',
  intro:'Đổi từ mạng A sang B. ESP32 chỉ lưu mạng mới sau khi kết nối được cả Wi-Fi và MQTT.',
  scenarios:[['ok','Đổi thành công'],['wifi','Không có IP'],['mqtt','Không vào được MQTT'],['timeout','Không có phản hồi']],
  truth:watch('Tiến trình đổi mạng',{'Yêu cầu':'db','ESP32':'esp','NVS':'network','Trên web':'ui'}),
  init:()=>({network:'Mạng A',esp:'Mạng A'}),
  steps({sc}) {
    const cmdId='w18abc123',ssid='Mạng B',post=req('POST /api/config/wifi\n'+JSON.stringify({deviceId:DEVICE,ssid,password:'••••'}));
    const msg=mq('wifi/set',{cmdId,ssid,pass:'••••'}), ok=sc==='ok', status=ok?'success':'failed';
    const list=[
      step('ui','wifiForm','Gửi mạng đích','Trang cấu hình gửi mã thiết bị và thông tin mạng lên máy chủ.',
        scr(ssid),post,{move:['http',1,'POST wifi'],set:{ui:'Đang gửi'}}),
      step('be','wifiRow','Ghi yêu cầu đang chờ','Máy chủ tạo mã yêu cầu và ghi SSID cùng trạng thái. Mật khẩu không nằm trong bản ghi.',
        post,db('wifi_requests',{cmd_id:cmdId,ssid,status:'pending'}),{move:['json',1,'pending'],set:{db:'pending'},v:{cmdId,ssid}}),
      step('be','wifiSend','Phát lệnh và hẹn giờ','Máy chủ gửi thông tin qua MQTT với QoS 1 và bắt đầu chờ kết quả trong 90 giây.',
        mem(cmdId),msg,{move:['mq1',1,'wifi/set'],set:{be:'Chờ 90 s',ui:'Đang chờ'}})];
    if(sc==='timeout') return [...list,failed('be','wifiTimeout','Báo quá thời gian','Dòng còn pending sau 90 giây được chuyển thành timeout. Đây là giới hạn chờ của máy chủ.',
      db('wifi_requests','pending'),eventData('wifi_result','timeout'),{move:['http',-1,'wifi_result','ws'],set:{db:'timeout',ui:'Quá hạn',be:'timeout'}})];
    list.push(step('esp','wifiReceive','Nhận yêu cầu','ESP32 tách cmdId, ssid và pass rồi gọi hàm chuyển mạng.',
      msg,mem('startRemoteWifiSwitch()'),{move:['mq2',1,'wifi/set'],v:{cmdId,ssid}}),
      step('esp','switch','Giữ lại cấu hình cũ','ESP32 sao lưu mạng A trong RAM, ngắt MQTT và thử vào mạng B.',
        mem('Mạng A'),mem('NET_SWITCHING_WIFI'),{set:{esp:'Thử mạng B'},v:{switchPhase:0}}));
    if(sc!=='wifi') list.push(step('esp','phase1','Kiểm tra IP','Khi đã có IP trong 25 giây, ESP32 bắt đầu giai đoạn kiểm tra MQTT.',
      mem('IP hợp lệ'),mem('Chờ MQTT · 20 s'),{set:{esp:'Kiểm tra MQTT'},v:{switchPhase:1}}));
    let result;
    if(ok) {
      result=mq('wifi/result',{cmdId,ok,ssid,ip:'192.0.2.8'});
      list.push(step('esp','phase2','Lưu mạng B và báo thành công','Kết nối MQTT thành công trong thời hạn. ESP32 ghi mạng B vào NVS.',
        mem('MQTT đã nối'),result,{move:['mq2',-1,'wifi/result'],set:{esp:'NET_NORMAL',network:ssid}}));
    } else {
      const ip=sc==='wifi',reason=ip?'Khong ket noi duoc WiFi moi':'Mang moi khong ket noi duoc MQTT Broker';
      result=mq('wifi/result',{cmdId,ok,ssid,reason});
      list.push(failed('esp',ip?'phaseFail':'phase2Fail',ip?'Hết 25 giây chờ IP':'Hết 20 giây chờ MQTT','Firmware gọi startRollbackWifi với lý do lỗi.',
        mem(reason),mem('startRollbackWifi()'),{set:{esp:'Lỗi mạng B'}}),
        step('esp','rollback','Quay lại mạng A','Giữ kết quả trong RAM trong khi thử lại mạng cũ tối đa 40 giây. Hết thời gian này, ESP32 trở về vòng lặp thường.',
          mem('backupSsid'),mem('NET_ROLLBACK_WIFI'),{set:{esp:'Quay lại A'}}),
        step('esp','retryResult','Gửi kết quả sau khi nối lại','Trong tình huống này ESP32 đã vào lại mạng A và kết nối được MQTT.',
          mem('hasPendingWifiResult'),result,{move:['mq2',-1,'wifi/result'],set:{esp:'NET_NORMAL'}}));
    }
    return [...list,step('be','wifiResult','Đối chiếu mã yêu cầu','Máy chủ hủy bộ hẹn giờ, ghi kết quả và phát wifi_result.',
      result,eventData('wifi_result',{deviceId:DEVICE,status}),{move:['mq1',-1,'wifi/result'],set:{db:status,be:status}}),
      step('ui','wifiView','Hiển thị kết quả','Trình duyệt kiểm tra mã thiết bị, hiển thị thông báo và tải lại cấu hình.',
        eventData('wifi_result',status),scr(ok?'Đã đổi mạng':'Đã về mạng cũ'),{move:['http',-1,'wifi_result','ws'],set:{ui:ok?'Đã đổi mạng':'Đổi thất bại'},err:!ok})];
  }
});

addNV({
  id:5,title:'Tài khoản và phân quyền',actor:'Quản trị viên',cond:'Có phiên đăng nhập',
  intro:'Kiểm tra quyền ngay trên API và theo dõi các phiên khi tài khoản thay đổi.',
  scenarios:[['add','Thêm tài khoản'],['edit','Đổi quyền'],['user','Thiếu quyền'],['last','Hạ quyền admin cuối'],['self','Tự xóa tài khoản']],
  steps({sc}) {
    const role=sc==='user'?'user':'admin';
    const action=sc==='self'?'DELETE':sc==='edit'||sc==='last'?'PATCH':'POST';
    const post=req(action+' /api/admin/users'+(action==='POST'?'':'/demo'));
    const check=step('be','role','Kiểm tra phiên và vai trò','Middleware đọc cookie và tìm người dùng. Chỉ admin được tiếp tục.',
      post,role==='admin'?mem('next()'):res('403 Forbidden'),{move:['http',1,action],v:{role},set:{be:role},err:role!=='admin'});
    if(sc==='user') return [check,failed('be','role','Từ chối truy cập','Quyền được kiểm tra lại trên máy chủ cho mỗi yêu cầu.',mem(role),res('403 Forbidden'),{move:['http',-1,'403'],set:{ui:'Thiếu quyền'}})];
    if(sc==='last'||sc==='self') return [check,failed('be',sc==='last'?'lastAdmin':'delUser','Giữ quyền quản trị',sc==='last'?'Không thể hạ quyền admin duy nhất.':'Không thể xóa tài khoản đang đăng nhập.',post,res('400 Bad Request'),{move:['http',-1,'400'],set:{ui:'Đã từ chối'}})];
    if(sc==='edit') return [check,
      step('be','editUser','Ghi vai trò mới','Khi vai trò hoặc mật khẩu thay đổi, máy chủ lưu lại và gọi revokeUserSessions.',
        post,db('users','role = admin'),{move:['json',1,'users'],set:{db:'Đổi vai trò'}}),
      step('be','revoke','Thu hồi các phiên của tài khoản','Máy chủ xóa phiên liên quan và ngắt các socket của tài khoản đó. Trình duyệt yêu cầu đăng nhập lại.',
        mem('userId'),eventData('auth_revoked','Đăng nhập lại'),{move:['http',-1,'auth_revoked','ws'],set:{ui:'Đăng nhập lại'}})];
    return [check,step('be','newUser','Tạo tài khoản','Tên phải hợp lệ, chưa được dùng và mật khẩu có ít nhất sáu ký tự. Máy chủ lưu giá trị băm scrypt.',
      post,db('users','Tài khoản mới'),{move:['json',1,'users'],set:{db:'Thêm user'}}),
      step('be','newUser','Trả hồ sơ công khai','Trường password_hash được bỏ khỏi phản hồi.',
        mem('safe'),res('201 Created'),{move:['http',-1,'201'],set:{ui:'Đã tạo'}})];
  }
});

addNV({
  id:6,title:'Đăng nhập và quản lý phiên',actor:'Người dùng hoặc admin',cond:'Đã có tài khoản',
  intro:'Theo dõi đường đi của yêu cầu đăng nhập, cookie btl_sid và phiên trong RAM.',
  scenarios:[['ok','Đăng nhập'],['wrong','Sai mật khẩu'],['rate','Đã sai 10 lần'],['out','Đăng xuất']],
  steps({sc}) {
    if(sc==='out') return [step('be','logout','Kết thúc phiên','Máy chủ xóa token khỏi Map, yêu cầu trình duyệt xóa cookie rồi trả thành công.',
      req('POST /api/auth/logout'),res('ok · xóa btl_sid'),{move:['http',-1,'Set-Cookie'],set:{ui:'Đã đăng xuất',be:'Xóa phiên'}})];
    const post=req('POST /api/auth/login');
    const list=[step('ui','login','Gửi biểu mẫu','Trình duyệt gửi tên đăng nhập và mật khẩu dưới dạng JSON.',scr('Đăng nhập'),post,{move:['http',1,'POST login'],set:{ui:'Đang xác thực'}})];
    if(sc==='rate') return [...list,failed('be','rate','Giới hạn theo IP','Sau 10 lần sai trong cửa sổ 5 phút, máy chủ trả 429 cho tới khi hết cửa sổ đó.',post,res('429 Too Many Requests'),{move:['http',-1,'429'],v:{count:10},set:{be:'HTTP 429'}})];
    list.push(step('be','auth','Đối chiếu tài khoản','Máy chủ tìm tên trong users và gọi verifyPassword để đối chiếu với giá trị băm.',
      post,mem('verifyPassword()'),{move:['json',-1,'users'],set:{db:'users'}}));
    if(sc==='wrong') return [...list,failed('be','auth','Tăng số lần sai','Máy chủ trả lỗi chung và không tạo phiên.',mem(false),res('401 Unauthorized'),{move:['http',-1,'401'],set:{ui:'Sai thông tin'}})];
    return [...list,step('be','session','Tạo phiên 12 giờ','Máy chủ tạo token ngẫu nhiên và lưu thời hạn trong Map. Khởi động lại server làm mất phiên.',
      mem('user.id'),mem('sessions.set()'),{set:{be:'Phiên 12 giờ'},v:{SESSION_TTL_MS:43200000}}),
      step('be','cookie','Gửi cookie phiên','Cookie btl_sid có HttpOnly và SameSite=Lax. Thuộc tính Secure phụ thuộc cấu hình.',
        mem('token đã ẩn'),res('Set-Cookie · btl_sid'),{move:['http',-1,'Set-Cookie'],set:{ui:'Đã có cookie'}}),
      step('ui','redirect','Vào trang tổng quan','Trình duyệt chuyển đến / và gửi kèm cookie trong các yêu cầu tiếp theo.',
        res('200 OK'),scr('Dashboard'),{set:{ui:'Dashboard'}})];
  }
});
