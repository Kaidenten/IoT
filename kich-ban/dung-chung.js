const DEVICE = SAMPLE.deviceId, HW = SAMPLE.config;
const lastReading = SAMPLE.readings.at(-1);
const firstGood = SAMPLE.readings.find(r => r.temp != null && r.hum != null) || lastReading;
const timeVN = iso => new Date(iso).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour12:false});
const showTemp = t => t == null ? '—' : t.toFixed(1).replace('.',',') + ' °C';
const showHum = h => h == null ? '—' : h + ' %';
const doorText = d => d ? 'Mở' : 'Đóng';
const ledText = l => l ? 'Bật' : 'Tắt';
const summary = r => doorText(r.door) + ' / ' + ledText(r.led);
const packet = (proto,label,t) => [proto,label,typeof t === 'object' ? JSON.stringify(t) : String(t)];
const mem = t => packet('', 'Bộ nhớ', t);
const scr = t => packet('', 'Màn hình', t);
const req = t => packet('http','Yêu cầu HTTP',t);
const res = t => packet('http','Phản hồi HTTP',t);
const mq = (topic,t) => packet('mqtt',`btl/${DEVICE}/${topic}`,t);
const bus = t => packet('i2c','I²C · 0x08',t);
const pin = t => packet('gpio','Chân tín hiệu',t);
const db = (name,t) => packet('json','database.json · '+name,t);
const eventData = (name,t) => packet('ws','Socket.IO · '+name,t);
const option = (id,label,options) => ({id,label,options});
const number = (id,label,value,min=0,max=100) => ({id,label,value,min,max,step:1});
const watch = (title,fields) => [title, Object.entries(fields).map(([label,key]) =>
  [label, typeof key === 'function' ? key : st => st[key] ?? '—'])];

const callers = {
  'handleMqttMessage()':'mqttClient.on("message")',
  'handleDeviceControl()':'POST /api/control/led hoặc /api/control/door',
  'docI2CTuArduino()':'loop() · Mỗi 200 ms',
  'receiveEvent()':'Wire.onReceive() trên Arduino',
  'requestEvent()':'Wire.onRequest() trên Arduino',
  'mqttCallback()':'mqttClient.loop() khi có bản tin',
  'capNhatPayloadI2C()':'loop() sau khi cập nhật cảm biến',
  'publishSensorJson()':'loop() · Mỗi 5 giây khi có MQTT',
  'publishHardwareConfig()':'POST /api/config/hardware hoặc sự kiện MQTT connect',
  'xuLyChuoiLenh()':'loop() sau khi lấy lệnh từ rxQueue',
  'startCmdTimeout()':'handleDeviceControl()',
  'startWifiTimeout()':'POST /api/config/wifi',
  'startRemoteWifiSwitch()':'mqttCallback() khi nhận wifi/set',
  'renderDevice()':'socket.on("device_update")',
  'createSession()':'POST /api/auth/login',
  'setSessionCookie()':'POST /api/auth/login',
  'sendControl()':'Nút điều khiển trên Dashboard',
  'calcStats()':'GET /api/report'
};
function step(n,fn,t,d,input,output,opts={}) {
  const [file,,name] = CODE[fn];
  const platform = file.endsWith('.ino') ? 'Firmware' : file === 'server.js' ? 'Máy chủ' : 'Trình duyệt';
  const by = callers[name] || platform + ' · ' + input[1] + ' → ' + output[1];
  const v = opts.set ? Object.fromEntries(Object.entries(opts.set).map(([k,val])=>[NODE[k]||k,val])) : {};
  return {n,fn,t,d,in:input,out:output,by,v,...opts};
}
function failed(n,fn,t,d,input,output,opts={}) {
  return step(n,fn,t,d,input,output,{err:true,...opts});
}
function onlineSteps() {
  return [
    step('esp','mqtt','Đăng ký topic và báo online','ESP32 đăng ký nhận lệnh, công bố trạng thái có cờ retain và gửi thông tin mạng.',
      mem('MQTT đã kết nối'),mq('status','online'),{move:['mq2',-1,'online'],set:{esp:'Đã kết nối',br:'online'},v:{retain:true,keepAlive:'15 s'}}),
    step('be','status','Ghi thời điểm nhận tin','Máy chủ tìm thiết bị theo phần thứ hai của topic, cập nhật last_seen và phát device_update.',
      mq('status','online'),eventData('device_update',{status:'online'}),{move:['mq1',-1,'status'],set:{be:'online',db:'online'}}),
    step('esp','query','Hỏi lại Arduino','ESP32 chủ động gửi Q để biết trạng thái cửa và đèn sau khi kết nối.',
      mem('MQTT sẵn sàng'),bus('Q'),{move:['i2c',1,'Q'],set:{esp:'Chờ đồng bộ'}}),
    step('ar','sync','Đưa xác nhận vào hàng đợi','Arduino xếp trạng thái đèn trước trạng thái cửa. Ví dụ này bắt đầu khi đèn tắt và cửa đóng.',
      bus('Q'),mem('A,sync,0,0'),{set:{ar:'A,sync,0,0'},v:{ledState:false,doorOpenState:false}}),
    ...localState('sync',0,0)
  ];
}
function localState(id,led,door,repeat=false) {
  const line = `A,${id},${led},${door}`, states = {led,door};
  const row = id === 'sync' ? 'Đồng bộ' : id === 'pir' ? 'pir_auto' : 'physical_btn';
  const message = `led/state {"cmdId":"${id}","state":${led}}\ndoor/state {"cmdId":"${id}","state":${door}}`;
  return [
    step('esp','localAck','Tách hai trạng thái','ESP32 đọc phản hồi I²C. Với gói A có hai giá trị, nó cập nhật lần lượt đèn và cửa.',
      bus(line),mem({lastLed:led,lastDoor:door}),{move:['i2c',-1,line],set:{esp:summary(states)},v:{cmdId:id,lastLed:led,lastDoor:door}}),
    step('esp','localAck','Gửi hai bản tin MQTT','Mỗi trạng thái có một topic riêng. Cả hai bản tin cùng mang mã nguồn phát sinh sự kiện.',
      mem(states),packet('mqtt','btl/'+DEVICE+'/',message),{move:['mq2',-1,'led + door'],set:{br:id},v:{cmdId:id}}),
    step('be',id === 'sync'?'synced':'physical','Cập nhật trạng thái thiết bị',
      id === 'sync' ? 'Máy chủ cập nhật devices. Mã sync không tạo dòng lệnh mới.' :
      repeat ? 'Mỗi thay đổi tiếp theo của cửa hoặc đèn tạo một dòng mới. Bản ghi mở cửa trước đó vẫn được giữ lại.' :
      'Mỗi trạng thái thay đổi tạo một mã lệnh riêng cho nguồn ' + row + '. Máy chủ bỏ qua bản tin lặp cùng trạng thái.',
      packet('mqtt','Trạng thái',message),eventData('device_update',states),
      {move:['mq1',-1,'state'],set:{db:summary(states),be:row},v:{cmdId:id,...states}}),
    step('ui','deviceView','Hiển thị cửa và đèn','Dashboard nhận device_update của thiết bị đang chọn và vẽ lại hai chỉ báo.',
      eventData('device_update',states),scr('Cửa / Đèn · '+summary(states)),{move:['http',-1,'device_update','ws'],set:{ui:summary(states)},v:states})
  ];
}
