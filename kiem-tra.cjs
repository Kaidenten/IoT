// Kiểm tra dữ liệu và kịch bản mà không khởi động server hay giao tiếp với thiết bị.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const files = [...read('index.html').matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
const context = vm.createContext({matchMedia:()=>({matches:true})});
for (const file of files) vm.runInContext(read(file),context,{filename:file});
const {NVS,CODE,LINK_ENDS,NODE,NV_REQS,REQS,SAMPLE,reportData,stepsFor}=vm.runInContext(
  '({NVS,CODE,LINK_ENDS,NODE,NV_REQS,REQS,SAMPLE,reportData,stepsFor})',context);
assert.equal(NVS.length,17);
assert.equal(new Set(NVS.map(v=>v.id)).size,17);
assert.equal(REQS.length,13);
for(let i=1;i<=13;i++) {
  const id='R'+i;
  assert(REQS.some(([req])=>req===id), 'Thiếu yêu cầu '+id);
  assert(NVS.some(v=>v.scenarios.length && NV_REQS[v.id]?.includes(id)), 'Chưa có nghiệp vụ mô phỏng '+id);
}
let scenarios=0,steps=0;
for(const v of NVS) {
  assert(NV_REQS[v.id].every(id=>REQS.some(([req])=>req===id)));
  for (const [sc] of v.scenarios) {
    const list=stepsFor(v,sc);
    scenarios++;
    assert(list.length);
    list.forEach((s,i)=>{
      const label=`NV${v.id}/${sc}/${i+1}`;
      assert.equal(s.id,String(i+1),label);
      assert(NODE[s.n] && CODE[s.fn] && s.t && s.d && s.by,label);
      assert.equal(s.in.length,3,label);
      assert.equal(s.out.length,3,label);
      if (s.move) assert(LINK_ENDS[s.move[0]]?.includes(s.n),label);
      steps++;
    });
  }
}
const build=(id,sc,input={})=>NVS.find(n=>n.id===id).steps({sc,input});
const end=(id,sc,input={})=>{
  const v=NVS.find(n=>n.id===id);
  return Object.assign({},v.init?.({sc,input}),...build(id,sc,input).map(s=>s.set));
};
for(const [i,r] of SAMPLE.readings.entries()) {
  const list=build(7,'record',{record:String(i)});
  const msg=JSON.parse(list.find(s=>s.fn==='pub').out[2]);
  for(const k of ['temp','hum','pir','door','led','err']) assert.equal(JSON.stringify(msg[k]),JSON.stringify(r[k]));
}
for(const target of ['0','1']){
  for(const id of [9,14]){
    for(const sc of ['ok','late','timeout','broker']){
      const result=end(id,sc,{target});
      const ok=sc==='ok'||sc==='late';
      assert.equal(result.db,sc==='ok'?'acked':sc==='broker'?undefined:'timeout');
      assert.equal(result.led,ok?Number(target):1-Number(target));
      if(id===14)assert.equal(result.door,result.led);
    }
  }
}
assert.equal(end(14,'locked',{target:'1'}).door,0);
assert.equal(end(14,'locked',{target:'0'}).door,1);
assert.equal(end(9,'late',{target:'1'}).ui,'ACK muộn');
assert.equal(end(11,'retain').ui,'online');
assert.equal(end(13,'i2c').db,'readings');
assert.equal(end(3,'wait').esp,'NET_NORMAL');
assert.equal(NVS.find(v=>v.id===17).inputs.find(f=>f.id==='s1').min,2000);
assert(build(17,'offline',{speed:'100',light:'100',mode:'BOTH',s1:'2000',s2:'500'}).some(s=>s.fn==='resend'));
assert.equal(end(15,'auto',{sensor:'2'}).door,0);
assert.equal(end(15,'keep',{sensor:'1'}).led,1);
assert.equal(end(15,'back',{sensor:'both'}).door,1);
assert.equal(end(16,'bounce').door,0);
assert.equal(end(4,'mqtt').network,'Mạng A');
assert.equal(end(4,'ok').network,'Mạng B');
assert.equal(end(4,'timeout').db,'timeout');
assert.equal(reportData('all').stats.readingCount,SAMPLE.readings.length);
assert.equal(reportData('all').stats.cmdTotal,SAMPLE.commands.length);
const recent=reportData('recent');
assert(recent.openings.every(c=>c.origin==='pir_auto'&&c.type==='door'&&c.actual_state===1));
assert(recent.closings.every(c=>c.origin==='pir_auto'&&c.type==='door'&&c.actual_state===0));
assert.equal(recent.openings.length,recent.commands.filter(c=>c.origin==='pir_auto'&&c.type==='door'&&c.requested_state===1&&c.actual_state===1&&c.status==='acked'&&c.cmd_id!=='pir').length);
for (const [id,pattern] of Object.entries({
  wire:/Wire\.begin\(/,tls:/setCACert\(/,query:/guiChuoiI2C\("Q"\)/,pub:/publish\(TOPIC_SENSOR/,
  ackLed:/publishLedState/,ackDoor:/publishDoorState/,stats:/pirEvents/,physical:/genShortId/
})) {
  const [,src,,start,from,to]=CODE[id];
  assert.match(src.split('\n').slice(from-start,to-start+1).join('\n'),pattern,'Sai dòng nhấn mạnh của '+id);
}
assert(!JSON.stringify(CODE).includes('BEGIN CERTIFICATE'));
for(const mode of ['BOTH','TEMP','HUM']){
  const fields={mode,speed:'0',light:'50',s1:'60000',s2:'30000'};
  const list=build(17,'ok',fields);
  assert.equal(list.find(s=>s.fn==='pwm').v.pwmVal,127);
  assert.equal(list.at(-1).in[2],`C:${mode},60000,30000`);
}
assert(!Object.hasOwn(SAMPLE,'users'));
assert(!JSON.stringify(SAMPLE).match(/password|ssid|requested_by|wifi_ssid/i));
console.log(`Đạt · ${NVS.length} nghiệp vụ, ${scenarios} tình huống, ${steps} bước mặc định, ${SAMPLE.readings.length} mẫu, ${SAMPLE.commands.length} lệnh.`);
