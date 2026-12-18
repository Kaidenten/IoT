// Khoảng cách giữa hai bản ghi là thời gian ghi nhận tại máy chủ.
// Chu kỳ đọc cục bộ và chu kỳ publish là hai bộ hẹn giờ riêng.
function sensorSteps(r,mode='BOTH') {
  const temp=mode==='HUM'?'OFF':r.temp==null?'E':r.temp.toFixed(1);
  const hum=mode==='TEMP'?'OFF':r.hum==null?'E':String(r.hum);
  const line=['S',temp,hum,r.pir,r.door,r.led].join(',');
  const err=['temp','hum'].filter((k,i)=>[temp,hum][i]==='E');
  const data={deviceId:DEVICE,temp:mode==='HUM'?null:r.temp,hum:mode==='TEMP'?null:r.hum,pir:r.pir,door:r.door,led:r.led,err};
  const display=showTemp(data.temp)+' / '+showHum(data.hum),bad=err.length>0;
  const msg=mq('sensor',data);
  return [
    step('ar','dht','Đọc nhiệt độ ở D5','Arduino đọc DHT11 theo chu kỳ S1. Nếu giá trị là NaN, firmware ghi E. Khi chỉ đo độ ẩm, nó ghi OFF.',
      pin('DHT11 · D5'),mem('tempStr = '+temp),{move:['dht',1,temp],set:{dht:temp+' / —'},v:{dhtMode:mode,tempStr:temp},err:temp==='E'}),
    step('ar','hum','Đọc độ ẩm','Arduino làm tròn độ ẩm đến hàng đơn vị rồi cập nhật bộ đệm I²C.',
      pin('DHT11 · D5'),mem('humStr = '+hum),{move:['dht',1,hum],set:{dht:temp+' / '+hum},v:{humStr:hum},err:hum==='E'}),
    step('ar','payload','Ghép khung cảm biến','Sau ký tự S lần lượt là nhiệt độ, độ ẩm, chuyển động, cửa và đèn. Ba cờ cuối lấy từ trạng thái Arduino đang giữ.',
      mem({temp,hum,pir:r.pir,door:r.door,led:r.led}),mem(line),{set:{ar:'Khung S',pir:r.pir,door:r.door,led:r.led},v:{i2cPayload:line}}),
    step('esp','poll','Hỏi dữ liệu mỗi 200 ms','ESP32 yêu cầu tối đa 32 byte từ địa chỉ 0x08.',
      mem('docI2CTuArduino()'),bus('requestFrom(0x08, 32)'),{move:['i2c',1,'Đọc 32 byte'],v:{I2C_POLL_MS:200}}),
    step('ar','request','Chọn gói trả về','Arduino ưu tiên xác nhận đang chờ. Trong lượt này hàng đợi rỗng nên Arduino gửi khung S.',
      mem('ackHead == ackTail'),bus(line),{move:['i2c',-1,line],v:{src:'i2cPayload'}}),
    step('esp','cache','Tách và giữ mẫu mới nhất','ESP32 tìm các dấu phẩy, tách hai chuỗi đo và ba cờ trạng thái vào bộ nhớ.',
      bus(line),mem('hasSensorData = true'),{set:{esp:'Đã nhận S'},v:{lastTempStr:temp,lastHumStr:hum,lastPir:r.pir,lastDoor:r.door,lastLed:r.led}}),
    step('esp','json','Chuyển khung S sang JSON','Cả E và OFF đều chuyển thành null. Chỉ kênh có E được thêm vào mảng err.',
      mem(line),mem(data),{v:{tempJson:data.temp,humJson:data.hum,err:JSON.stringify(err)},err:bad}),
    step('esp','pub','Phát mẫu mỗi 5 giây','ESP32 gửi trạng thái gần nhất khi đã kết nối broker và khung S hợp lệ còn mới. Chuyển động ngắn có thể kết thúc trước lần gửi kế tiếp.',
      mem(data),msg,{move:['mq2',-1,'sensor'],set:{br:'sensor'},v:{SENSOR_PUBLISH_MS:5000,retain:false}}),
    step('be','sensor','Kiểm tra dữ liệu nhận được','Máy chủ tìm thiết bị theo topic, lọc các số hữu hạn và cập nhật trạng thái gần nhất.',
      msg,mem('devices · '+DEVICE),{move:['mq1',-1,'sensor'],set:{be:display},v:{temp:data.temp,hum:data.hum,pir:r.pir}}),
    step('be','reading','Thêm bản ghi vào lịch sử','Máy chủ đặt thời gian nhận, giữ tối đa 10.000 mẫu và hẹn ghi tệp. Sau đó phát device_update và sensor_update.',
      mem(data),db('readings',display),{move:['json',1,'readings'],set:{db:'readings'},v:{MAX_READINGS:10000,deviceId:DEVICE}}),
    step('ui',bad?'showErr':'sensorView',bad?'Hiển thị cảnh báo DHT11':'Cập nhật Dashboard',
      bad?'Dashboard hiển thị dấu gạch cho kênh thiếu số liệu và cảnh báo theo mảng err. PIR, cửa và đèn vẫn có giá trị.':
      'Dashboard vẽ lại thiết bị, thêm mẫu mới nhất lên đầu bảng và chỉ giữ 10 dòng đo trên màn hình.',
      eventData('device_update',{...data,deviceId:undefined,device_id:DEVICE}),scr(display),{move:['http',-1,'device_update','ws'],set:{ui:bad?'Lỗi '+err.join(', '):display},v:{'dev.err':JSON.stringify(err)},err:bad,
        l:'S1 quyết định khi nào đọc DHT11. ESP32 có lịch gửi MQTT riêng, cố định 5 giây.'})
  ];
}
const recordOptions = SAMPLE.readings.map((r,i)=>[String(i),`#${i+1} · ${timeVN(r.ts)} · ${r.err.length?'Lỗi DHT11':showTemp(r.temp)}`]).reverse();
addNV({
  id:7,title:'Từ cảm biến đến database.json',actor:'Hai bo mạch',cond:'ESP32 đã kết nối MQTT',
  intro:'Chọn một mẫu trong lịch sử để dựng lại khung I²C và bản tin MQTT tương ứng. Gói tin được suy ra từ các trường đã lưu.',
  inputs:[option('record','Bản ghi',recordOptions)],scenarios:[['record','Dựng lại từ dữ liệu']],
  use:['pir','door','led'],truth:watch('Vị trí của mẫu đo',{'DHT11':'dht','Arduino':'ar','ESP32':'esp','Máy chủ':'be','Dashboard':'ui'}),
  steps:({input})=>sensorSteps(SAMPLE.readings[Number(input.record)])
});

addNV({
  id:8,title:'Theo dõi Dashboard',actor:'Người dùng',cond:'Đã đăng nhập',
  intro:'So sánh dữ liệu tải qua HTTP lúc mở trang với dữ liệu cập nhật tiếp theo qua Socket.IO.',
  scenarios:[['live','Cập nhật lúc có người'],['expired','Phiên hết hạn']],
  steps({sc}) {
    const get=req('GET /api/dashboard?deviceId='+DEVICE), latest=lastReading;
    const live=SAMPLE.readings.find(r=>r.pir)||latest;
    const list=[step('ui','dash','Chọn cửa cần theo dõi','Trình duyệt gọi loadDashboard với mã thiết bị.',
      scr(DEVICE),get,{move:['http',1,'GET dashboard'],set:{ui:DEVICE}})];
    if(sc==='expired') return [...list,failed('ui','dash','Chuyển về đăng nhập','Khi API trả 401, Dashboard chuyển đến /login.',
      res('401 Unauthorized'),scr('/login'),{move:['http',-1,'401'],set:{ui:'Đăng nhập lại'}})];
    return [...list,
      step('be','api','Lấy lịch sử gần nhất','Máy chủ lọc theo thiết bị và lấy tối đa 15 lệnh cùng 10 mẫu theo thứ tự mới nhất trước.',
        get,mem('recentReadings, recentCommands'),{move:['json',-1,'Lịch sử'],set:{db:'devices'},v:{recentReadings:Math.min(10,SAMPLE.readings.length),recentCommands:Math.min(15,SAMPLE.commands.length)}}),
      step('ui','dashView','Vẽ trạng thái đã lưu','Trình duyệt điền số đo và lịch sử. Bản lưu hiện tại có trạng thái '+SAMPLE.status+'.',
        res({device:DEVICE,status:SAMPLE.status,temp:latest.temp,hum:latest.hum}),scr(summary(latest)),{move:['http',-1,'Dashboard'],set:{ui:summary(latest)}}),
      step('be','socket','Kiểm tra phiên Socket.IO','Kết nối Socket.IO dùng cookie phiên. Bước này có thể chạy song song với yêu cầu HTTP.',
        eventData('handshake','btl_sid'),mem('socket.data.userId'),{move:['http',1,'handshake','ws'],set:{be:'Socket.IO'}}),
      step('ui','deviceView','Cập nhật khi phát hiện người','Minh họa lần cập nhật mới bằng một mẫu PIR trong lịch sử. Dashboard chỉ nhận dữ liệu cho thiết bị đang chọn.',
        eventData('device_update',{device_id:DEVICE,pir:live.pir,door:live.door,led:live.led}),scr(summary(live)),{move:['http',-1,'device_update','ws'],set:{ui:summary(live)},v:{pir:live.pir,door:live.door,led:live.led}})];
  }
});

addNV({
  id:10,title:'Báo cáo và xuất CSV',actor:'Người dùng',cond:'Đã có dữ liệu trong tệp JSON',
  intro:'Chọn 5 phút cuối để đối chiếu mẫu PIR với nhật ký cửa. Có thể tải bảng đo CSV theo phạm vi đang xem.',
  scenarios:[['all','Toàn bộ lịch sử'],['recent','5 phút cuối'],['csv','Xuất CSV']],
  extra:(_,c)=>reportPanel(c.sc),
  steps({sc}) {
    const report=reportData(sc),{readings,stats,query}=report,csv=sc==='csv',url='/api/report'+(csv?'/export':'')+'?'+query;
    const list=[
      step('ui','report','Lập bộ lọc','Trang báo cáo gửi mã thiết bị cùng phạm vi thời gian. Mốc cuối của bản lưu được dùng khi xem 5 phút cuối.',
        scr(DEVICE),req('GET '+url),{move:['http',1,'GET report'],set:{ui:'Đang tải'},v:{deviceId:DEVICE}}),
      step('be','filter','Lọc theo thời gian','Máy chủ dùng ts cho số đo và created_at cho lệnh cùng yêu cầu Wi-Fi.',
        req(url),mem(stats),{move:['json',-1,'Lọc bản ghi'],set:{db:readings.length+' mẫu'},v:{readingCount:readings.length,cmdTotal:stats.cmdTotal}})];
    if(csv) return [...list,step('be','export','Tạo CSV có dấu tiếng Việt','API đặt BOM UTF-8 và trả về tám cột. Nút tải dưới đoạn mã tạo tệp tương ứng từ bản sao ngoại tuyến.',
      mem(readings.length+' mẫu'),res('text/csv · '+readings.length+' dòng dữ liệu'),{move:['http',-1,'CSV'],set:{ui:'Tệp CSV'}})];
    return [...list,step('be','stats','Tính thống kê từ các mẫu','Máy chủ bỏ qua giá trị null khi tính trung bình. Bộ đếm PIR chỉ xét các mẫu định kỳ. Độ trễ chỉ tính trên lệnh web đã xác nhận.',
      mem(readings.length+' mẫu'),mem(stats),{set:{be:stats.pirEvents+' lần PIR'},v:stats,l:pirSummary(report)+' Một lần mở cửa có thể phục vụ nhiều người.'}),
      step('be','chart','Trả biểu đồ và các bảng','API trả điểm biểu đồ, tối đa 100 dòng đo, 100 dòng lệnh và 50 yêu cầu Wi-Fi gần nhất.',
        mem(stats),res('stats, chartPoints, readingsTable, commandsTable, wifiTable'),{move:['http',-1,'Báo cáo'],set:{ui:'Đã nhận báo cáo'}})];
  }
});
