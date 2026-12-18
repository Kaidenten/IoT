addNV({
  id:11,title:'Phát hiện mất kết nối',actor:'Broker và máy chủ',cond:'Thiết bị đang online',
  intro:'So sánh thông báo cuối cùng của broker (LWT) với kiểm tra thời điểm nhận dữ liệu gần nhất của Node.js.',
  scenarios:[['lwt','Broker phát LWT'],['stale','Không nhận được LWT'],['retain','Máy chủ nối lại MQTT']],
  init:()=>({esp:'online',br:'online',be:'online',ui:'online'}),
  truth:watch('Trạng thái kết nối',{'ESP32':'esp','Broker':'br','Máy chủ':'be','Dashboard':'ui'}),
  steps({sc}) {
    const offline=eventData('device_update',{device_id:DEVICE,status:'offline'});
    if(sc==='retain')return [
      failed('be','disconnect','Mất kết nối đến broker','Máy chủ đánh dấu các thiết bị offline và giữ nguyên thời điểm nhận tín hiệu cuối.',
        mem('MQTT close'),offline,{move:['http',-1,'device_update','ws'],set:{be:'offline',ui:'offline',cut:['mq1']}}),
      step('be','retained','Bỏ qua trạng thái cũ','Khi đăng ký lại, máy chủ có thể nhận online được giữ từ phiên trước. Tin này và wifi/info cũ không làm mới last_seen.',
        mq('status','online · retain'),mem('status = offline'),{move:['mq1',-1,'retain'],set:{cut:[]},v:{retain:true}}),
      step('be','reading','Nhận mẫu mới từ ESP32','Bản tin cảm biến mới xác nhận ESP32 vẫn đang gửi dữ liệu. Máy chủ cập nhật last_seen.',
        mq('sensor',firstGood),eventData('device_update','online'),{move:['mq1',-1,'sensor'],set:{be:'online'}}),
      step('ui','deviceBadge','Hiển thị online','Giao diện chỉ đổi nhãn khi máy chủ cung cấp trạng thái mới.',
        eventData('device_update','online'),scr('Online'),{move:['http',-1,'device_update','ws'],set:{ui:'online'}})];
    return [
      step('esp','offline','Khai báo bản tin cuối','Khi kết nối MQTT, ESP32 yêu cầu broker phát offline nếu phiên mất bất thường.',
        mem('keepAlive = 15 s'),mq('status','offline · LWT'),{move:['mq2',-1,'Khai báo LWT'],v:{qos:1,retain:true}}),
      failed('esp','reconnect','Mất liên lạc với broker','ESP32 mất Wi-Fi. Máy chủ chưa có thông báo mới nên vẫn giữ trạng thái trước đó.',
        mem('Wi-Fi bị ngắt'),mem('wifiLostSince = now'),{move:['mq2',-1,'Kết nối'],lost:true,set:{esp:'Mất mạng',cut:['mq2']},v:{WIFI_RETRY_MS:15000}}),
      sc==='lwt'?step('be','status','Broker gửi offline','Khi broker phát LWT trên topic status, máy chủ cập nhật thiết bị và thông báo qua Socket.IO.',
        mq('status','offline'),offline,{move:['mq1',-1,'offline'],set:{br:'offline',be:'offline',db:'offline'}}):
      step('be','stale','Đối chiếu last_seen','Cứ 10 giây máy chủ kiểm tra thiết bị online. Nếu tín hiệu gần nhất cách hiện tại hơn 45 giây, trạng thái chuyển sang offline.',
        mem('now − last_seen > 45.000 ms'),offline,{move:['json',1,'offline'],set:{be:'offline',db:'offline',br:'Chưa rõ'},v:{DEVICE_STALE_MS:45000}}),
      step('ui','deviceBadge','Cập nhật nhãn kết nối','Dashboard cập nhật trạng thái của thiết bị. Máy chủ vẫn có thể đang kết nối với broker.',
        offline,scr('Offline'),{move:['http',-1,'device_update','ws'],set:{ui:'offline'},l:'Trạng thái thiết bị và kết nối MQTT của máy chủ là hai thông tin riêng.'})];
  }
});

addNV({
  id:12,title:'Kết nối lại Wi-Fi và MQTT',actor:'ESP32',cond:'Đã có mạng lưu trong NVS',
  intro:'Xem cách ESP32 thử lại khi mất mạng, mở cổng cấu hình hoặc đồng bộ lại cửa và đèn.',
  scenarios:[['wifi','Khôi phục Wi-Fi'],['ap','Mất Wi-Fi 60 giây'],['broker','Chỉ mất MQTT']],
  steps({sc}) {
    const list=[];
    if(sc!=='broker') list.push(step('esp','reconnect','Thử vào mạng đã lưu','ESP32 gọi lại WiFi.begin sau mỗi 15 giây nếu có SSID đã lưu.',
      mem('WL_DISCONNECTED'),mem('WiFi.begin()'),{set:{esp:'Thử lại Wi-Fi'},v:{WIFI_RETRY_MS:15000}}));
    if(sc==='ap') return [...list,step('esp','portal','Mở cổng cấu hình','Mất Wi-Fi liên tục 60 giây làm ESP32 vào NET_AP_PORTAL. Xem NV3 để tiếp tục.',
      mem('startApPortal()'),scr('192.168.4.1'),{move:['ap',-1,'AP'],set:{ui:'192.168.4.1',esp:'NET_AP_PORTAL'}})];
    return [...list,step('esp','retry','Kết nối lại broker','Khi đã có Wi-Fi và đồng hồ hợp lệ, ESP32 thử kết nối MQTT mỗi 5 giây.',
      mem('isTimeReady()'),mem('tryConnectMqtt()'),{set:{esp:'Đang nối lại'},v:{MQTT_RETRY_MS:5000}}),...onlineSteps()];
  }
});

addNV({
  id:13,title:'Lỗi DHT11, kênh bị tắt và mất I²C',actor:'Arduino và ESP32',cond:'Lỗi cảm biến, mất I²C hoặc tắt một kênh',
  intro:'So sánh E khi lỗi đọc với OFF khi chỉ bật một kênh. Cả hai đều có thể dẫn tới giá trị null trên web.',
  scenarios:[['error','Lỗi cả hai kênh'],['temp','Chỉ đo nhiệt độ'],['hum','Chỉ đo độ ẩm'],['one','Lỗi nhiệt độ'],['i2c','Mất và phục hồi I²C']],
  use:['pir','door','led'],
  steps({sc}) {
    if(sc==='i2c')return [
      failed('esp','i2cEmpty','Không có khung trả về','ESP32 không đọc được dữ liệu ở địa chỉ 0x08. Bộ đệm số đo cũ không được dùng để gửi mẫu.',
        bus('Không phản hồi'),mem('hasSensorData = false'),{move:['i2c',-1,'S'],lost:true,set:{esp:'Thiếu khung S',cut:['i2c']}}),
      failed('esp','i2cStale','Thông báo lỗi thay cho số đo cũ','Đến kỳ gửi 5 giây, nếu đã từ 2 giây trở lên không có khung S hợp lệ, ESP32 chỉ gửi mã thiết bị và lỗi i2c.',
        mem('Tuổi khung S ≥ 2.000 ms'),mq('sensor',{deviceId:DEVICE,err:['i2c']}),{move:['mq2',-1,'Lỗi I²C'],set:{br:'Lỗi I²C'}}),
      step('be','i2cError','Phân biệt lỗi bus và mất mạng','Máy chủ vẫn nhận được tín hiệu ESP32. Nó gửi cảnh báo, giữ lịch sử và không chèn số đo rỗng vào readings.',
        mq('sensor',{deviceId:DEVICE,err:['i2c']}),eventData('device_update',{err:['i2c']}),{move:['mq1',-1,'Lỗi I²C'],set:{be:'online',db:'Giữ lịch sử'}}),
      failed('ui','i2cAlert','Ẩn trạng thái đã cũ','Dashboard cảnh báo mất I²C và tạm ẩn các giá trị từ Arduino.',
        eventData('device_update',{err:['i2c']}),scr('Chưa có dữ liệu'),{move:['http',-1,'device_update','ws'],set:{ui:'Lỗi I²C'}}),
      step('esp','cache','Nhận lại khung S hợp lệ','ESP32 cập nhật mốc thời gian nhận. Ở kỳ gửi kế tiếp, mẫu mới sẽ đi qua MQTT tới Dashboard và xóa cảnh báo.',
        bus('S,'+[firstGood.temp,firstGood.hum,firstGood.pir,firstGood.door,firstGood.led].join(',')),mem('hasSensorData = true'),{move:['i2c',-1,'Khung S'],set:{esp:'Có dữ liệu',cut:[]}}),
      ...sensorSteps(firstGood).slice(6)];
    if(sc==='error') return sensorSteps(SAMPLE.readings.find(r=>r.err.length===2)||{...firstGood,temp:null,hum:null});
    if(sc==='one') return sensorSteps({...firstGood,temp:null});
    return sensorSteps(firstGood,sc.toUpperCase());
  }
});
