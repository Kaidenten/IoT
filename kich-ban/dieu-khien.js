const pwm = percent => Math.floor(percent*255/100);

function motorStep(state) {
  // Các nhánh chạy động cơ giả định người dùng đã mở khóa tốc độ.
  const speed=HW.motorSpeed || 100, value=pwm(speed);
  const output=`D11 = ${state?value:255-value} · D12 = ${state?'LOW':'HIGH'}`;
  return step('ar',state?'open':'close',state?'Quay theo chiều mở':'Đảo chiều để đóng',
    'Arduino điều khiển L298N qua IN1 và IN2. Lệnh đóng đảo mức IN2 và dùng 255 trừ giá trị PWM.',
    mem(speed+' %'),pin(output),{move:['motor',1,state?'Mở':'Đóng'],set:{door:state,motor:'Đang quay'},v:{motorSpeedPercent:speed,doorOpenState:!!state,motorRunning:true}});
}
function stopStep() {
  return step('ar','stop','Dừng động cơ sau 1,5 giây','Arduino đọc lại millis() sau khi xử lý lệnh để thời điểm kiểm tra không cũ hơn motorStartTime. Khi đủ 1.500 ms, Arduino đưa cả hai chân về LOW.',
    mem('motorRunning = true'),pin('D11 = D12 = LOW'),{move:['motor',1,'Dừng'],set:{motor:'Dừng'},v:{MOTOR_RUN_MS:1500},l:'ACK phản ánh biến trạng thái trên Arduino. Mạch không có cảm biến xác nhận vị trí cuối của cửa.'});
}
function lightStep(state,brightness=HW.lightBrightness) {
  const value=state?pwm(brightness):0;
  return step('ar','pwm','Đặt độ sáng ở D6','Khi đèn bật, Arduino đổi phần trăm độ sáng thành số PWM từ 0 đến 255. Khi tắt, đầu ra bằng 0.',
    mem({ledState:!!state,lightBrightPercent:brightness}),pin('analogWrite(6, '+value+')'),{move:['lamp',1,'PWM '+value],set:{led:state,brightness},v:{LED_PIN:6,pwmVal:value}});
}
const controlTruth=watch('Theo dõi lệnh điều khiển',{'Trên web':'ui','led_commands':'db','Cửa':s=>doorText(s.door),'Đèn':s=>ledText(s.led),'Động cơ':'motor'});
function webCommand(type) {
  const door=type==='door',title=door?'cửa':'đèn';
  addNV({
    id:door?14:9,title:door?'Mở và đóng cửa từ web':'Bật và tắt đèn từ web',actor:'Người dùng hoặc admin',cond:'Đã đăng nhập',
    intro:door?'Theo dõi lệnh cửa từ trình duyệt xuống L298N. Lệnh này cũng thay đổi đèn.':'Theo dõi một mã lệnh qua API, MQTT, I²C và bản tin xác nhận (ACK) trở về Dashboard.',
    inputs:[option('target','Lệnh',[['1',door?'Mở cửa':'Bật đèn'],['0',door?'Đóng cửa':'Tắt đèn']])],
    scenarios:[['ok','Có ACK'],['timeout','Mất lệnh I²C'],['late','ACK đến muộn'],['broker','Máy chủ mất MQTT'],
      ...(door?[['locked','Tốc độ 0%']]:[])],
    use:door?['door','led']:['led'],truth:controlTruth,
    init:({input})=>({door:door?1-Number(input.target):0,led:1-Number(input.target),motor:'Dừng',ui:'Sẵn sàng'}),
    steps({sc,input}) {
      const state=Number(input.target),action=door?doorText(state):ledText(state);
      const record=sc==='ok'&&SAMPLE.commands.findLast(c=>c.origin==='web'&&c.type===type&&c.requested_state===state&&c.status==='acked'&&c.acked_at);
      const cmdId=record?record.cmd_id:door?'d4a83712c':'l6b907c21';
      const post=req('POST /api/control/'+type+'\n'+JSON.stringify({deviceId:DEVICE,state}));
      const msg=mq(type+'/set',{cmdId,state}),i2c=`${door?'D':'L'},${cmdId},${state}`;
      const ack=door?`AD,${cmdId},${state},${state}`:`A,${cmdId},${state}`;
      const feedback=mq(type+'/state',{cmdId,state});
      if(door&&sc==='locked') return [
        step('ui','lockButtons','Khóa hai nút cửa','Dashboard khóa nút Mở và Đóng khi tốc độ động cơ bằng 0%. Điều khiển đèn vẫn sử dụng được.',
          mem('motorSpeed = 0'),scr('Tăng tốc độ để điều khiển cửa'),{set:{ui:'Khóa cửa 0%'},v:{locked:true}}),
        failed('be','locked','Chặn yêu cầu ở API','Nếu một trang chưa nhận cấu hình mới vẫn gửi lệnh, API trả 409 trước khi tạo lịch sử hoặc phát MQTT. Cửa và đèn giữ nguyên.',
          post,res('409 · Động cơ ở 0%'),{move:['http',-1,'HTTP 409'],set:{be:'HTTP 409'},v:{motorSpeed:0},
            l:'Arduino cũng kiểm tra tốc độ trước khi thay đổi trạng thái, kể cả lệnh tại chỗ.'})];
      const list=[
        step('ui','button',action+' '+title,'Dashboard gửi mã thiết bị cùng trạng thái 0 hoặc 1. Giao diện bắt đầu chờ phản hồi.',
          scr(action+' '+title),post,{move:['http',1,'POST '+type],set:{ui:'Đang gửi'},v:{type,state}})];
      if(sc==='broker') return [...list,failed('be','control','Không thể gửi lệnh','Khi máy chủ chưa kết nối MQTT, API trả 503 trước khi tạo bản ghi pending.',
        post,res('503 · Mất kết nối tới MQTT Broker'),{move:['http',-1,'503'],set:{ui:'Lỗi gửi',be:'HTTP 503',cut:['mq1']},v:{mqttConnected:false}})];
      list.push(
        step('be','control','Kiểm tra điều kiện','Máy chủ kiểm tra thiết bị, trạng thái yêu cầu và kết nối MQTT của chính nó.',
          post,mem('Tạo cmdId'),{set:{be:'Hợp lệ'},v:{deviceId:DEVICE,state,mqttConnected:true}}),
        step('be','pending','Ghi lệnh chờ xác nhận','Cả lệnh cửa và đèn đều vào led_commands. actual_state vẫn là null cho đến khi nhận ACK.',
          mem({cmdId,type,state}),db('led_commands',{cmd_id:cmdId,type,requested_state:state,actual_state:null,status:'pending'}),
          {move:['json',1,'pending'],set:{db:'pending'},v:{cmdId,type,requested_state:state}}),
        step('be','send','Gửi lệnh qua broker','Máy chủ phát lệnh với QoS 1, hẹn giờ 12 giây và trả phản hồi đang chờ cho trình duyệt.',
          mem('pending'),msg,{move:['mq1',1,type+'/set'],set:{br:type+'/set',be:'Chờ ACK',ui:'Chờ ACK'},v:{cmdId,CMD_ACK_TIMEOUT_MS:12000}}),
        step('esp',door?'doorCmd':'ledCmd','Chuyển JSON thành lệnh ngắn','ESP32 lấy cmdId và state. Ký tự đầu giúp Arduino chọn đúng nhánh xử lý.',
          msg,mem(i2c),{move:['mq2',1,type+'/set'],set:{esp:cmdId},v:{cmdId,stateStr:String(state)}}),
        step('esp','i2c','Ghi lệnh đến địa chỉ 0x08',sc==='timeout'?'Giả lập lệnh bị mất trên bus. Arduino không nhận được lệnh.':'ESP32 gửi từng byte trong một lần truyền I²C.',
          mem(i2c),bus(i2c),{move:['i2c',1,i2c],lost:sc==='timeout',err:sc==='timeout',v:{SLAVE_ADDR:'0x08',cmd:i2c}}));
      const timeout=()=>failed('be','timeout','Quá 12 giây chưa có ACK','Máy chủ đổi dòng pending thành timeout và phát command_update. Trạng thái thực của phần cứng cần được xác nhận riêng.',
        db('led_commands','pending'),eventData('command_update','timeout'),{move:['http',-1,'timeout','ws'],set:{db:'timeout',ui:'Quá hạn',be:'timeout'},v:{cmdId,actual_state:null}});
      if(sc==='timeout') return [...list,timeout()];
      list.push(step('ar','enqueue','Đưa lệnh vào hàng đợi','Hàm ngắt nhận tối đa 32 byte. Vòng lặp chính lấy chuỗi ra rồi gọi xuLyChuoiLenh.',
        bus(i2c),mem('rxQueue'),{set:{ar:'Đã nhận lệnh'},v:{cmdBuf:i2c}}),
        step('ar','qRead','Lấy lệnh ra khỏi hàng đợi','Vòng lặp tạm khóa ngắt khi sao chép lệnh rồi bật lại ngắt trước khi phân tích chuỗi.',
          mem('rxQueue[rxTail]'),mem(i2c),{v:{cmdBuf:i2c,hasCmd:true}}),
        step('ar',door?'door':'led','Chọn nhánh xử lý '+title,door?'Arduino bỏ cả hai cờ tự động. Tham số true yêu cầu đèn thay đổi theo cửa.':'Arduino bỏ cờ tự động của riêng đèn và gọi setLed. Trạng thái cửa được giữ nguyên.',
          mem(i2c),mem(door?(state?'moCua(true)':'dongCua(true)'):'setLed('+!!state+')'),{set:{ar:action+' '+title},v:{cmdId,autoLedByPir:false}}),
        lightStep(state));
      if(door) list.push(motorStep(state));
      list.push(step('ar','request','Trả ACK trước mẫu cảm biến','Arduino đã xếp ACK vào hàng đợi. Lần đọc I²C kế tiếp nhận phản hồi này trước khung S.',
        mem(ack),bus(ack),{move:['i2c',-1,ack],set:{ar:'Đã trả ACK'},v:{src:ack}}));
      if(sc==='late'){
        if(door)list.push(stopStep());
        list.push(timeout());
      }
      list.push(step('esp',door?'ackDoor':'ackLed','Phát trạng thái '+title,door?'ESP32 tách trạng thái cửa trước, đèn sau. Nó trả door/state có mã lệnh gốc và led/state với mã sync.':'ESP32 trả cùng mã lệnh và trạng thái LED trên topic led/state.',
        bus(ack),feedback,{move:['mq2',-1,type+'/state'],set:{esp:'Đã gửi ACK',br:type+'/state'},v:{cmdId,state}}));
      if(sc==='late') return [...list,
        step('be','late','Giữ kết quả quá hạn','Máy chủ lưu thời điểm ACK đến muộn và giá trị trả về riêng. Phản hồi cũ không thay đổi trạng thái hiện tại của thiết bị.',
          feedback,db('led_commands',{status:'timeout',late_state:state}),{move:['mq1',-1,'ACK muộn'],set:{db:'timeout',be:'ACK muộn'},v:{cmdId,late_state:state}}),
        step('ui','command','Đánh dấu ACK muộn','Dashboard cập nhật đúng dòng lịch sử. Thống kê vẫn tính lệnh này vào nhóm quá hạn.',
          eventData('command_update','timeout'),scr('Quá hạn · ACK muộn'),{move:['http',-1,'command_update','ws'],set:{ui:'ACK muộn'}})];
      list.push(step('be','ack','Khớp ACK với bản ghi','Máy chủ kiểm tra mã, thiết bị, loại và thời hạn. Nếu trạng thái trả về khác yêu cầu, kết quả là failed.',
          feedback,db('led_commands',{status:'acked',actual_state:state}),{move:['mq1',-1,'ACK'],set:{be:'Đã nhận ACK',db:'acked'},v:{cmdId,actual_state:state,status:'acked'}}),
        step('ui','command','Cập nhật lịch sử lệnh','Dashboard thay dòng có cùng id. '+(record?'Lệnh '+cmdId+' lúc '+timeVN(record.created_at)+' nhận ACK sau '+(Date.parse(record.acked_at)-Date.parse(record.created_at))+' ms.':'Ví dụ mô phỏng dùng mã lệnh minh họa. Dashboard báo thành công khi trạng thái chuyển thành acked.'),
          eventData('command_update',{cmd_id:cmdId,status:'acked'}),scr('Đã xác nhận'),{move:['http',-1,'command_update','ws'],set:{ui:'Đã xác nhận'},v:{cmdId,status:'acked'},l:'Phản hồi HTTP cho biết máy chủ đã gửi lệnh. ACK cho biết Arduino đã xử lý lệnh.'}));
      if(door) list.push(stopStep());
      return list;
    }
  });
}
webCommand('led');
webCommand('door');

const physicalTruth=watch('Trạng thái tại cửa',{'PIR':s=>s.pir?'Có người':'Yên tĩnh','Cửa':s=>doorText(s.door),'Đèn':s=>ledText(s.led),'Động cơ':'motor','Trên web':'ui'});
addNV({
  id:15,title:'PIR tự mở và đóng cửa',actor:'Hai cảm biến PIR',cond:'Cửa đóng, chưa có chuyển động',
  intro:'Quan sát cờ ghi nhớ nguồn điều khiển. Khi người rời đi, Arduino chỉ tự tắt đèn nếu chính PIR đã bật nó.',
  scenarios:[['auto','Ban đầu đèn tắt'],['keep','Đèn đã bật thủ công'],['back','Có người trở lại']],
  inputs:[option('sensor','Tín hiệu',[['1','PIR 1'],['2','PIR 2'],['both','Cả hai']])],
  truth:physicalTruth,init:({sc})=>({led:+(sc==='keep'),door:0,pir:0,motor:'Dừng'}),
  steps({sc,input}) {
    const keep=+(sc==='keep'),pir1=+(input.sensor!=='2'),pir2=+(input.sensor!=='1');
    const list=[
      step('ar','pir','Phát hiện cạnh lên','Arduino đọc D4 và D3 theo chu kỳ S2. Chỉ cần một PIR lên HIGH để motionNow chuyển từ 0 sang 1.',
        pin({pir1,pir2}),mem('motionNow = 1'),{move:['pir',1,'PIR = 1'],set:{pir:1},v:{pir1,pir2,s2Interval:HW.s2Interval}}),
      step('ar','auto','Ghi nhớ nguồn điều khiển',keep?'Đèn đã bật nên autoLedByPir vẫn là false.':'PIR kích hoạt cả hai thiết bị nên Arduino đặt cả hai cờ tự động.',
        mem('doorOpenState = false'),mem('moCua(autoLedByPir)'),{set:{ar:'Tự động'},v:{autoDoorByPir:true,autoLedByPir:!keep}})];
    if(!keep)list.push(lightStep(1));
    list.push(motorStep(1),...localState('pir',1,1),stopStep(),
      step('ar','leave','Bắt đầu đếm khi hết chuyển động','Khi cả hai PIR về LOW, Arduino ghi thời điểm pirClearSince. Cửa vẫn mở trong khoảng chờ.',
        pin('D4 = D3 = LOW'),mem('pirClearSince = now'),{move:['pir',1,'PIR = 0'],set:{pir:0,ar:'Đợi 5 giây'},v:{lastMotion:0,AUTO_CLOSE_MS:5000}}));
    if(sc==='back')return [...list,step('ar','pir','Hủy đếm khi có người trở lại','PIR phát hiện chuyển động trước khi đủ 5 giây. pirClearSince trở về 0 và cửa vẫn mở.',
      pin('HIGH'),mem('pirClearSince = 0'),{move:['pir',1,'PIR = 1'],set:{pir:1,ar:'Giữ cửa mở'}})];
    list.push(step('ar','autoClose','Đủ 5 giây liên tục không có người',keep?'Arduino đóng cửa và giữ đèn do người dùng bật.':'Arduino đóng cửa và tắt đèn do cả hai đều được PIR kích hoạt.',
      mem('now − pirClearSince ≥ 5000'),mem('dongCua('+!keep+')'),{set:{ar:'Tự đóng'},v:{turnOffLed:!keep}}));
    if(!keep)list.push(lightStep(0));
    return [...list,motorStep(0),...localState('pir',keep,0,true),stopStep()];
  }
});

addNV({
  id:16,title:'Điều khiển bằng công tắc',actor:'Người tại cửa',cond:'Arduino đang hoạt động',
  intro:'SW1 mở cửa, SW2 đóng cửa. Thử nhấn ngắn để xem Arduino lọc tín hiệu dội.',
  scenarios:[['open','SW1 mở cửa'],['close','SW2 đóng cửa'],['bounce','Nhấn 20 ms']],
  truth:physicalTruth,init:({sc})=>({led:+(sc==='close'),door:+(sc==='close'),motor:'Dừng'}),
  steps({sc}) {
    const state=+(sc!=='close'),sw=state?'SW1':'SW2',short=sc==='bounce';
    const list=[step('ar','debounce','Kiểm tra cạnh xuống','Chân INPUT_PULLUP được kéo xuống LOW khi nhấn. Mức mới phải ổn định ít nhất 40 ms.',
      pin(sw+' · '+(state?'D10':'D7')),mem(short?'Bỏ qua xung 20 ms':'checkButtonPressed = true'),{move:['sw',1,sw],set:{sw},v:{BTN_DEBOUNCE_MS:40,reading:'LOW'},err:short})];
    if(short)return list;
    return [...list,step('ar',state?'sw1':'sw2','Hủy điều khiển tự động','Công tắc đặt lại hai cờ PIR, đồng bộ đèn theo cửa rồi xếp phản hồi mang mã btn.',
      mem(sw),mem(state?'moCua(true)':'dongCua(true)'),{set:{ar:sw},v:{autoLedByPir:false,autoDoorByPir:false}}),
      lightStep(state),motorStep(state),...localState('btn',state,state),stopStep()];
  }
});

addNV({
  id:17,title:'Cấu hình PWM và chu kỳ đo',actor:'Quản trị viên',cond:'Đã chọn thiết bị ở trang cấu hình',
  intro:'Thử thay đổi tốc độ, độ sáng và chu kỳ đo. Trong ví dụ này đèn đang bật, động cơ đang dừng.',
  inputs:[number('speed','Tốc độ (%)',HW.motorSpeed),number('light','Độ sáng (%)',HW.lightBrightness),
    option('mode','DHT11',['BOTH','TEMP','HUM'].map(m=>[m,m])),number('s1','S1 (ms)',HW.s1Interval,2000,60000),number('s2','S2 (ms)',HW.s2Interval,100,30000)],
  scenarios:[['ok','Có MQTT'],['offline','Mất MQTT']],init:()=>({led:1,brightness:HW.lightBrightness,motor:'Dừng'}),
  steps({sc,input:i}) {
    const hw={motorSpeed:+i.speed,lightBrightness:+i.light,dhtMode:i.mode,s1Interval:+i.s1,s2Interval:+i.s2};
    const config=`${i.mode},${i.s1},${i.s2}`,post=req('POST /api/config/hardware\n'+JSON.stringify({deviceId:DEVICE,...hw}));
    const list=[
      step('ui','hwForm','Gửi năm tham số','Biểu mẫu gửi tốc độ động cơ, độ sáng, chế độ DHT11 và hai chu kỳ đọc theo mili giây.',
        scr('Lưu cấu hình'),post,{move:['http',1,'POST hardware'],v:hw}),
      step('be','hw','Kiểm tra và lưu','Máy chủ giới hạn phần trăm từ 0 đến 100, S1 từ 2.000 đến 60.000 ms và S2 từ 100 đến 30.000 ms.',
        post,db('devices.config',hw),{move:['json',1,'config'],set:{db:'Đã lưu'},v:hw})];
    if(sc==='offline')list.push(
      step('be','hw','Lưu trong lúc mất kết nối','API lưu ngay vào database.json. Cấu hình sẽ được gửi khi máy chủ nối lại với broker.',
        mem('mqttConnected = false'),res('Đã lưu vào database.json'),{move:['http',-1,'Đã lưu'],set:{ui:'Đã lưu',cut:['mq1']}}),
      step('be','resend','Gửi lại cấu hình khi có MQTT','Sự kiện connect gọi publishHardwareConfig cho từng thiết bị với bộ thông số mới nhất.',
        db('devices.config',hw),mem('publishHardwareConfig()'),{move:['json',-1,'config'],set:{be:'Đã kết nối',cut:[]}}));
    const data=packet('mqtt','btl/'+DEVICE+'/config/',`motor → ${i.speed}\nlight → ${i.light}\nsensor → ${config}`);
    return [...list,
      step('be','hwSend','Phát ba topic giữ lại','Mỗi topic cấu hình có QoS 1 và retain. Broker lưu lại giá trị gần nhất cho lần đăng ký tiếp theo.',
        mem(hw),data,{move:['mq1',1,'config/*'],set:{br:'3 cấu hình'},v:{retain:true,qos:1}}),
      step('esp','hwReceive','Chuyển thành ba lệnh I²C','ESP32 thêm tiền tố riêng cho mỗi loại cấu hình.',
        data,bus(`S:${i.speed}\nL:${i.light}\nC:${config}`),{move:['mq2',1,'config/*'],set:{esp:'S: L: C:'}}),
      step('ar','speed','Đặt tốc độ động cơ','Vì động cơ đang dừng, cấu hình có hiệu lực ở lần chạy sau.',
        bus('S:'+i.speed),mem(i.speed+' %'),{move:['i2c',1,'S:'+i.speed],v:{motorSpeedPercent:i.speed}}),
      step('ar','brightness','Lưu phần trăm độ sáng','Lệnh L: thiết lập độ sáng. Lệnh L, ở NV9 dùng để bật và tắt.',
        bus('L:'+i.light),mem('apDungDoSangDen()'),{move:['i2c',1,'L:'+i.light],v:{lightBrightPercent:i.light}}),
      lightStep(1,+i.light),
      step('ar','mode','Áp dụng chu kỳ mới','Arduino giới hạn S1 tối thiểu 2 giây và giữ mốc lần đọc trước. Gửi lại cấu hình không làm DHT11 đọc sớm.',
        bus('C:'+config),mem(hw),{move:['i2c',1,'C:'+config],set:{ar:i.mode},v:{s1Interval:i.s1,s2Interval:i.s2},l:'Cấu hình được gửi qua ba topic riêng và không có ACK theo mã lệnh như NV9.'})];
  }
});
