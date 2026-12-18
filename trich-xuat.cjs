// Chạy từ bản sao của kho Git. Mặc định chỉ dùng dữ liệu mẫu đã lọc.
// Mỗi mục chọn một đoạn mã, tên hàm và dòng cần nhấn mạnh (tính từ 1).
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '');
const files = {
  ar: 'Code/BTL_Arduino/BTL_Arduino.ino', esp: 'Code/BTL_Esp32/BTL_Esp32.ino',
  be: 'frontend_iot/server.js',
  ...Object.fromEntries(['login','dashboard','config','admin','report'].map(k => [k, 'frontend_iot/public/' + k + '.html']))
};
const sources = Object.fromEntries(Object.entries(files).map(([k,p]) => [k,read(p).split(/\r?\n/)]));
// TOPIC_SENSOR ở dòng 39 trong bản dùng để đánh số bên dưới. Chiều dài PEM thay đổi theo CA.
const topicLine = sources.esp.findIndex(line => /^const char\*\s+TOPIC_SENSOR\s*=/.test(line)) + 1;
if (!topicLine) throw Error('Không tìm thấy mốc TOPIC_SENSOR sau phần cấu hình ESP32.');
const espShift = topicLine - 39;
const code = {};
function clip(id, file, name, start, end, from = start, to = from) {
  if (file === 'esp') {
    start += espShift;
    end += espShift;
    from += espShift;
    to += espShift;
    if (start < topicLine) throw Error('Không trích phần cấu hình riêng tư của ESP32.');
  }
  const rows = sources[file].slice(start-1, end);
  if (rows.length !== end-start+1 || from < start || to > end || !rows[from-start]?.trim()) throw Error('Kiểm tra lại dòng mã của ' + id);
  const src = rows.join('\n');
  if (/-----BEGIN|(?:MQTT_(?:SERVER|PASS|USER|URL)|password|ssid)\s*=\s*["'][^"']+/i.test(src)) throw Error('Kiểm tra dữ liệu riêng tư trong ' + id);
  code[id] = [path.basename(files[file]), src, name, start, from, to];
}
clip('addDevice','admin','addDeviceForm.submit',182,195,184,190);
clip('newDevice','be','POST /api/admin/devices',1126,1139,1132,1138);
clip('deleteDevice','be','DELETE /api/admin/devices/:id',1141,1151,1143,1145);
clip('save','be','saveDatabaseNow()',169,177,174,176);
clip('pins','ar','setup()',415,436,427,433);
clip('wire','esp','setup()',575,594,577,578);
clip('tls','esp','setup()',580,594,584,589);
clip('clock','esp','ensureOtaAndNtpStarted()',558,573,568,571);
clip('mqtt','esp','tryConnectMqtt()',522,543,531,540);
clip('subscribe','be','connectMqtt()',720,738,723,729);
clip('status','be','handleMqttMessage()',532,543,536,541);
clip('query','esp','tryConnectMqtt()',531,550,542,543);
clip('sync','ar','xuLyChuoiLenh()',261,268,264,266);
clip('localAck','esp','docI2CTuArduino()',340,361,347,354);
clip('boot','esp','setup()',594,608,595,597);
clip('portal','esp','startApPortal()',365,378,370,375);
clip('portalSave','esp','loop() · NET_AP_PORTAL',631,652,633,643);
clip('portalEnd','esp','loop() · NET_AP_PORTAL',631,653,645,650);
clip('resetWeb','be','POST /api/config/wifi-reset',1100,1108,1106,1106);
clip('resetMsg','esp','mqttCallback()',487,498,488,491);
clip('resetBtn','esp','loop()',613,621,614,617);
clip('clear','esp','clearWifiAndRestart()',186,202,196,201);
clip('wifiForm','config','wifiConfigForm.submit',297,317,303,307);
clip('wifiRow','be','POST /api/config/wifi',1075,1097,1077,1088);
clip('wifiSend','be','POST /api/config/wifi',1088,1098,1094,1095);
clip('wifiReceive','esp','mqttCallback()',487,498,492,497);
clip('switch','esp','startRemoteWifiSwitch()',434,451,434,438);
clip('phase1','esp','loop() · NET_SWITCHING_WIFI',655,667,657,663);
clip('phaseFail','esp','loop() · NET_SWITCHING_WIFI',655,667,664,665);
clip('phase2','esp','loop() · NET_SWITCHING_WIFI',668,688,670,678);
clip('phase2Fail','esp','loop() · NET_SWITCHING_WIFI',668,688,685,687);
clip('rollback','esp','startRollbackWifi()',394,412,397,400);
clip('retryResult','esp','tryConnectMqtt()',542,552,545,548);
clip('wifiResult','be','handleMqttMessage()',674,690,682,689);
clip('wifiView','config','socket.on("wifi_result")',343,348,344,347);
clip('wifiTimeout','be','startWifiTimeout()',466,483,471,476);
clip('role','be','requireApiAdmin()',368,374,370,371);
clip('newUser','be','POST /api/admin/users',1159,1179,1168,1178);
clip('editUser','be','PATCH /api/admin/users/:id',1185,1211,1204,1206);
clip('lastAdmin','be','PATCH /api/admin/users/:id',1185,1194,1189,1190);
clip('delUser','be','DELETE /api/admin/users/:id',1213,1228,1216,1217);
clip('revoke','be','revokeUserSessions()',326,338,327,334);
clip('login','login','form.submit',42,63,49,56);
clip('auth','be','POST /api/auth/login',782,801,788,795);
clip('rate','be','checkLoginRateLimit()',340,355,342,343);
clip('session','be','createSession()',298,303,299,302);
clip('cookie','be','setSessionCookie()',130,140,131,139);
clip('redirect','login','form.submit',49,62,57,59);
clip('logout','be','POST /api/auth/logout',803,809,806,807);
clip('dht','ar','loop() · DHT11',499,529,504,513);
clip('hum','ar','loop() · DHT11',516,529,516,528);
clip('payload','ar','capNhatPayloadI2C()',89,102,91,96);
clip('poll','esp','loop() · I²C',623,627,624,626);
clip('request','ar','requestEvent()',191,206,192,196);
clip('cache','esp','docI2CTuArduino()',298,319,304,317);
clip('json','esp','publishSensorJson()',234,264,244,253);
clip('pub','esp','publishSensorJson()',255,264,263,263);
clip('sensor','be','handleMqttMessage()',557,578,571,577);
clip('reading','be','handleMqttMessage()',579,598,588,594);
clip('sensorView','dashboard','socket.on("sensor_update")',294,303,295,302);
clip('showErr','dashboard','renderDevice()',179,194,188,190);
clip('dash','dashboard','loadDashboard()',253,266,255,261);
clip('api','be','GET /api/dashboard',818,843,823,831);
clip('dashView','dashboard','loadDashboard()',273,285,279,284);
clip('socket','be','io.use()',425,433,426,431);
clip('deviceView','dashboard','renderDevice()',146,175,164,173);
clip('deviceBadge','dashboard','renderDevice()',146,161,148,150);
clip('button','dashboard','sendControl()',230,251,235,239);
clip('control','be','handleDeviceControl()',845,861,847,858);
clip('pending','be','handleDeviceControl()',859,880,866,876);
clip('send','be','handleDeviceControl()',876,888,882,887);
clip('ledCmd','esp','mqttCallback()',465,475,468,474);
clip('doorCmd','esp','mqttCallback()',476,486,479,485);
clip('i2c','esp','guiChuoiI2C()',205,210,206,208);
clip('enqueue','ar','receiveEvent()',208,226,215,224);
clip('led','ar','xuLyChuoiLenh()',270,287,281,284);
clip('door','ar','xuLyChuoiLenh()',289,312,301,309);
clip('qRead','ar','loop() · I²C',460,476,465,475);
clip('pwm','ar','apDungDoSangDen()',118,125,119,123);
clip('open','ar','moCua()',134,155,135,149);
clip('close','ar','dongCua()',157,177,158,171);
clip('stop','ar','loop() · L298N',492,497,494,496);
clip('ackLed','esp','docI2CTuArduino()',341,362,357,359);
clip('ackDoor','esp','docI2CTuArduino()',323,338,329,335);
clip('ack','be','handleMqttMessage()',600,626,621,625);
clip('timeout','be','startCmdTimeout()',485,496,489,493);
clip('command','dashboard','socket.on("command_update")',304,326,316,324);
clip('report','report','buildQuery()',178,191,180,188);
clip('filter','be','filterReportData()',919,929,924,926);
clip('stats','be','calcStats()',931,948,936,947);
clip('chart','be','GET /api/report',972,994,989,992);
clip('export','be','GET /api/report/export',996,1015,1010,1014);
clip('offline','esp','tryConnectMqtt()',518,533,523,528);
clip('stale','be','setInterval()',763,777,769,772);
clip('reconnect','esp','loop() · NET_NORMAL',743,757,748,756);
clip('retry','esp','loop() · NET_NORMAL',721,741,726,730);
clip('pir','ar','loop() · PIR',531,545,534,540);
clip('auto','ar','loop() · PIR',543,560,543,550);
clip('leave','ar','loop() · PIR',561,570,561,564);
clip('autoClose','ar','loop() · PIR',568,590,573,582);
clip('physical','be','handleMqttMessage()',628,654,632,645);
clip('debounce','ar','checkButtonPressed()',399,410,405,407);
clip('sw1','ar','loop() · SW1',441,449,443,448);
clip('sw2','ar','loop() · SW2',451,458,452,457);
clip('hwForm','config','hardwareConfigForm.submit',272,294,275,285);
clip('hw','be','POST /api/config/hardware',1043,1063,1048,1056);
clip('hwSend','be','publishHardwareConfig()',509,517,513,516);
clip('hwReceive','esp','mqttCallback()',499,505,500,504);
clip('speed','ar','xuLyChuoiLenh()',335,355,337,342);
clip('brightness','ar','xuLyChuoiLenh()',358,366,360,361);
clip('mode','ar','xuLyChuoiLenh()',368,384,371,381);

clip('i2cEmpty','esp','docI2CTuArduino()',284,296,293,295);
clip('i2cStale','esp','publishSensorJson()',234,242,237,240);
clip('i2cError','be','handleMqttMessage()',557,570,560,569);
clip('i2cAlert','dashboard','renderDevice()',179,194,180,187);
clip('retained','be','handleMqttMessage()',519,543,532,533);
clip('disconnect','be','onDisconnect()',744,756,746,752);
clip('late','be','handleMqttMessage()',607,626,613,619);
clip('synced','be','handleMqttMessage()',628,654,628,632);
clip('resend','be','connectMqtt()',720,736,733,734);
clip('locked','be','handleDeviceControl()',845,861,856,858);
clip('lockButtons','dashboard','renderDevice()',146,161,152,156);

const db = JSON.parse(read(process.argv.includes('--local') ? 'frontend_iot/database.json' : 'frontend_iot/database.example.json'));
const deviceId = sources.esp.join('\n').match(/^#define\s+DEVICE_ID\s+"([\w-]+)"/m)[1];
const dev = db.devices.find(d => d.device_id === deviceId);
const {motorSpeed,lightBrightness,dhtMode,s1Interval,s2Interval} = dev.config;
const selected = r => r.device_id === deviceId;
const sample = {
  deviceId, status: dev.status,
  config: {motorSpeed,lightBrightness,dhtMode,s1Interval:Math.max(2000,s1Interval),s2Interval},
  readings: db.readings.filter(selected).map(({ts,temp,hum,pir,door,led,err}) =>
    ({ts,temp,hum,pir,door,led,err:err.filter(e=>['temp','hum'].includes(e))})),
  commands: db.led_commands.filter(selected).map(({cmd_id,type,requested_state,actual_state,status,created_at,acked_at,late_acked_at,late_state,requested_by}) =>
    ({cmd_id,type,requested_state,actual_state,status,created_at,acked_at,late_acked_at,late_state,
      origin: ['physical_btn','pir_auto'].includes(requested_by) ? requested_by : 'web'})),
  wifi: db.wifi_requests.filter(selected).map(({created_at,status})=>({created_at,status}))
};
if (!sample.readings.length) throw Error('Không có mẫu đo cho ' + deviceId);
const output = '// Tạo bằng trich-xuat.cjs. Các trích đoạn chỉ dùng để hiển thị.\nconst SAMPLE = ' +
  JSON.stringify(sample,null,2) + ';\nconst CODE = ' + JSON.stringify(code,null,2) + ';\n';
const settings = sources.esp.slice(0,topicLine-1).join('\n');
for (const [,field,value] of settings.matchAll(/\bMQTT_(SERVER|USER|PASS)\s*=\s*"([^"]+)"/g)) {
  // Tên tài khoản có thể trùng tên vai trò hoặc đường dẫn API trong mã minh họa.
  const target = field === 'USER' ? JSON.stringify(sample) : output;
  if (value.length >= 5 && target.includes(value)) throw Error('Không xuất thông tin kết nối MQTT.');
}
fs.writeFileSync(path.join(__dirname,'kich-ban/nguon.js'), output);
console.log(deviceId, sample.readings.length, 'mẫu,', sample.commands.length, 'lệnh,', Object.keys(code).length, 'đoạn mã');
