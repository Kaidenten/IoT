// Chạy trực tiếp bằng Node. Thử server.js trong bộ nhớ với đồng hồ có thể điều khiển.
// Không nạp .env, chạy HTTP, kết nối MQTT, hoặc ghi vào database.json.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = __dirname;
const server = fs.readFileSync(path.join(root,'frontend_iot/server.js'),'utf8');
const dataFile = process.argv.includes('--local') ? 'database.json' : 'database.example.json';
const fixture = JSON.parse(fs.readFileSync(path.join(root,'frontend_iot',dataFile),'utf8'));
const id = 'esp32_01';
let now = Date.parse('2026-12-18T12:00:00Z');

function simulate(input) {
  const routes = {}, callbacks = {}, timers = new Set(), published = [], events = [];
  let stored = JSON.stringify({...input,users:[{id:'u',role:'user'},{id:'a',role:'admin'}]});
  const broker = {
    on(name,handler) { callbacks[name]=handler; },
    subscribe(topics,done) { done(); },
    publish(topic,body,opts) { published.push({topic,body,opts}); }
  };
  const app = { use(){} };
  for(const method of ['post','get','patch','delete']) {
    app[method]=(url,...fns)=>{routes[method+' '+url]=fns.at(-1);};
  }
  const modules = {
    fs:{
      existsSync:p=>p.endsWith('database.json'),
      readFileSync:()=>stored,
      writeFileSync:(_,data)=>{stored=data;}, renameSync(){}
    },
    crypto:require('node:crypto'),path,
    express:Object.assign(()=>app,{json:()=>{}}),
    http:{createServer:()=>({listen(){}})},
    mqtt:{connect:()=>broker},
    'socket.io':{Server:class {
      use(){} on(){}
      emit(name,data){events.push([name,structuredClone(data)]);}
    }}
  };
  class Clock extends Date {
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  const ctx=vm.createContext({
    require:key=>modules[key],Buffer,Date:Clock,__dirname:'virtual',
    process:{env:{MQTT_URL:'mqtts://test.invalid'},on(){}},
    setTimeout(fn,delay){const t={fn,at:now+delay};timers.add(t);return t;},
    clearTimeout(timer){timers.delete(timer);},
    setInterval(fn){callbacks.stale=fn;}
  });
  vm.runInContext(server,ctx,{filename:'server.js'});
  const api=vm.runInContext('({db,createSession,requireApiAdmin,filterReportData,calcStats})',ctx);
  function call(route,body={},query={}) {
    const res={code:200,status(n){this.code=n;return this;},json(data){this.data=data;},send(data){this.data=data;},setHeader(){}};
    routes[route]({body:{deviceId:id,...body},query:{deviceId:id,range:'all',...query},user:{username:'demo'}},res);
    return res;
  }
  function advance(ms) {
    now+=ms;
    for(const t of timers)if(t.at<=now){timers.delete(t);t.fn();}
  }
  function message(topic,body,retain=false) {
    callbacks.message('btl/'+id+'/'+topic,Buffer.from(typeof body==='string'?body:JSON.stringify(body)),{retain});
  }
  return {api,advance,call,callbacks,published,events,message,stored:()=>JSON.parse(stored)};
}

const {api,call,advance,callbacks,published,events,message,stored}=simulate({
  devices:[{device_id:id,status:'online',config:{s1Interval:500}}],
  led_commands:[{device_id:id,type:'door',cmd_id:'d1',status:'pending',created_at:new Date(now-4000).toISOString()}],
  wifi_requests:[{device_id:id,cmd_id:'w1',status:'pending',created_at:new Date(now-81000).toISOString()}]
});
const {devices,readings,led_commands:commands,wifi_requests:wifi}=api.db;
const device=devices[0];
assert.equal(device.status,'offline');
assert.equal(device.config.s1Interval,2000);
advance(7999);
assert.equal(commands[0].status,'pending');
advance(1);
assert.equal(commands[0].status,'timeout');
advance(1000);
assert.equal(wifi[0].status,'timeout');

const config='post /api/config/hardware';
call(config,{s1Interval:500,lightBrightness:47});
assert.equal(stored().devices[0].config.lightBrightness,47);
assert.equal(device.config.s1Interval,2000);
assert.equal(published.length,0);
callbacks.connect();
assert.equal(published.length,3);
assert.equal(published[1].body,'47');
assert.equal(published[2].body,'BOTH,2000,500');
assert(published.every(p=>p.opts.retain && p.opts.qos===1));
message('status','online',true);
message('wifi/info',{rssi:-57},true);
assert.equal(device.status,'offline');
assert.equal(device.last_seen,null);
message('status','online');
const last=device.last_seen;
advance(100);
message('status','offline');
message('wifi/info',{rssi:-61});
assert.equal(device.status,'offline');
assert.equal(device.last_seen,last);

const sample={temp:24.6,hum:69,pir:0,door:0,led:0,err:[]};
message('sensor',sample);
assert.equal(device.status,'online');
assert.equal(readings.length,1);
assert.equal(events.at(-1)[0],'sensor_update');
message('sensor',{err:['i2c']});
assert.equal(device.err[0],'i2c');
assert.equal(device.temp,null);
assert.equal(device.status,'online');
assert.equal(readings.length,1);
message('sensor',sample);
assert.equal(device.err.length,0);
assert.equal(readings.length,2);
advance(45001);
callbacks.stale();
assert.equal(device.status,'offline');
message('status','online');
callbacks.close();
assert.equal(device.status,'offline');
call(config,{motorSpeed:0,lightBrightness:71});
callbacks.connect();
assert.equal(published.at(-2).body,'71');
assert.equal(call('post /api/control/door',{state:1}).code,409);
assert.equal(commands.length,1);
call(config,{motorSpeed:100});
message('status','online');

for(const cmdId of ['pir','btn']){
  for (const type of ['door','led']) {
    const before=commands.length;
    for(const state of [1,1,0,0])message(type+'/state',{cmdId,state});
    assert.equal(commands.length,before+2);
    assert.notEqual(commands[before].cmd_id,commands[before+1].cmd_id);
    assert.equal(commands[before].actual_state,1);
    assert.equal(commands[before+1].actual_state,0);
    assert.equal(commands[before].requested_by,cmdId==='pir'?'pir_auto':'physical_btn');
  }
}
const control=()=>call('post /api/control/door',{state:1}).data.command;
const ack=(cmd,state)=>message('door/state',{cmdId:cmd.cmd_id,state});
const late=control();
advance(12000);
assert.equal(late.status,'timeout');
ack(late,1);
assert.equal(late.status,'timeout');
assert(late.late_acked_at);
assert.equal(late.acked_at,null);
assert.equal(device.door,0);
const delayedTimer=control();
now+=12000;
ack(delayedTimer,1);
assert.equal(delayedTimer.status,'timeout');
const good=control();
advance(300);
ack(good,1);
assert.equal(good.status,'acked');
ack(good,0);
assert.equal(device.door,1);
const mismatch=control();
ack(mismatch,0);
assert.equal(mismatch.status,'failed');
advance(15000);
assert.equal(good.status,'acked');
assert.equal(mismatch.status,'failed');
for(const user of api.db.users){
  const token=api.createSession(user);
  let result;
  api.requireApiAdmin({headers:{cookie:'btl_sid='+token}},{status(code){result=code;return this;},json(){}},()=>result=200);
  assert.equal(result,user.role==='admin'?200:403);
}
for(const ok of [true,false,null]){
  call('post /api/config/wifi',{ssid:'Test',password:''});
  const row=wifi.at(-1);
  if(ok===null)advance(90000);
  else message('wifi/result',{cmdId:row.cmd_id,ok});
  assert.equal(row.status,ok===null?'timeout':ok?'success':'failed');
}
const snap=simulate(fixture);
const stats=snap.call('get /api/report').data.stats;
const rows=fixture.readings.filter(r=>r.device_id===id);
assert.equal(stats.readingCount,rows.length);
assert.equal(stats.dhtErrReadings,rows.filter(r=>r.err?.some(e=>['temp','hum'].includes(e))).length);
assert.equal(snap.call('get /api/report/export').data.split('\r\n').length,rows.length+1);
console.log('Đạt kiểm thử máy chủ, sự kiện, thời hạn, cấu hình, báo cáo và CSV ('+rows.length+' mẫu).');

// So sánh đúng hai phạm vi của bản trình chiếu với API trong bộ nhớ.
const context=vm.createContext({});
for (const file of ['kich-ban/nguon.js','kich-ban/dung-chung.js','assets/ban-ghi.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,file),'utf8'),context,{filename:file});
}
const {reportData,readingsCsv}=vm.runInContext('({reportData,readingsCsv})',context);
for (const mode of ['all','recent']) {
  const report=reportData(mode);
  const query=Object.fromEntries(new URLSearchParams(report.query));
  const actual=snap.call('get /api/report',{},query).data.stats;
  assert.deepEqual(structuredClone(report.stats),structuredClone(actual),'Cần trích lại dữ liệu báo cáo '+mode);
  const csv=snap.call('get /api/report/export',{},query).data;
  assert.equal(readingsCsv(report.readings)===csv,true,'Kiểm tra dữ liệu CSV và múi giờ máy chủ cho '+mode);
  console.log('Dataflow khớp API và CSV · '+mode+' · '+actual.readingCount+' mẫu · '+actual.cmdTotal+' lệnh · ACK web '+actual.avgLatencyMs+' ms.');
}
