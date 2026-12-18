// Một sơ đồ dùng cho cả phần kiến trúc và bộ mô phỏng.
const PROTO_NAME={http:'HTTP',ws:'Socket.IO',mqtt:'MQTT/TLS',i2c:'I²C',gpio:'GPIO / PWM',json:'Tệp JSON'};
const blocks={
  ui:[20,36,230,132,'Trình duyệt','Dashboard và báo cáo','HTTP và Socket.IO','Hiển thị dữ liệu, gửi lệnh và quản trị. Khi ESP32 mở AP, điện thoại có thể truy cập trực tiếp cổng WiFiManager.',8],
  be:[408,36,224,132,'Node.js','Express · Socket.IO','server.js','Kiểm tra phiên, tiếp nhận bản tin MQTT, chờ ACK và cập nhật tệp JSON.',6],
  db:[790,36,230,132,'database.json','5 tập dữ liệu','Đọc, ghi cục bộ','Máy chủ giữ dữ liệu trong RAM. scheduleSave gom thay đổi trong 200 ms rồi ghi tệp tạm và đổi tên.',10],
  br:[854,346,168,144,'EMQX Cloud','MQTT/TLS','Cổng 8883','Chuyển bản tin giữa Node.js và ESP32 theo topic. Broker giữ bản tin có cờ retain và phát LWT khi mất kết nối bất thường.',11],
  esp:[590,346,170,144,'ESP32','Wi-Fi và I²C',DEVICE,'Chủ động đọc Arduino mỗi 200 ms, gửi số đo mỗi 5 giây và thông tin mạng mỗi 30 giây.',2],
  ar:[312,346,172,144,'Arduino Uno','I²C · 0x08','Điều khiển tại chỗ','Đọc tín hiệu, xử lý công tắc và PIR, điều khiển đèn và động cơ. Hoạt động tại chỗ độc lập với mạng.',15],
  dht:[18,266,190,54,'DHT11','D5','Nhiệt độ và độ ẩm','Đọc theo s1Interval. Nếu lỗi, Arduino ghi E vào kênh tương ứng.',7],
  pir:[18,328,190,54,'PIR 1 và 2','D4 / D3','Chuyển động','Hai PIR kết hợp bằng phép OR. Hết chuyển động liên tục 5 giây mới xét tự đóng.',15],
  sw:[18,390,190,54,'SW1 và SW2','D10 / D7','Công tắc','SW1 mở và SW2 đóng cửa. Mức LOW ổn định 40 ms mới được tính là một lần nhấn.',16],
  door:[18,452,190,54,'Cửa · L298N','D11 / D12','Động cơ','Điều khiển động cơ bằng hai chân IN1 và IN2 trong 1,5 giây. Trạng thái cửa lấy từ biến trong chương trình.',14],
  led:[18,514,190,54,'Đèn LED','D6','Độ sáng PWM','Arduino đổi phần trăm độ sáng thành mức PWM 0–255. Lệnh riêng cho đèn giữ nguyên trạng thái cửa.',9]
};
const NODE=Object.fromEntries(Object.entries(blocks).map(([id,v])=>[id,v[4]]));
const wires={
  http:['ui','be','http','M250 100H408','HTTP',329,86,'Các yêu cầu API và kết quả HTTP. Socket.IO dùng cùng máy chủ để đẩy sự kiện theo thời gian thực.'],
  json:['be','db','json','M632 100H790','Đọc / ghi',711,86,'Node.js dùng fs để đọc và ghi database.json.'],
  mq1:['be','br','mqtt','M520 168V222H938V346','MQTT/TLS',885,306,'Node.js nhận tin trên btl/+/… và phát lệnh theo mã thiết bị.'],
  mq2:['br','esp','mqtt','M854 418H760','MQTT',807,405,'Kết nối Wi-Fi đưa ESP32 đến EMQX qua TLS cổng 8883.'],
  i2c:['esp','ar','i2c','M590 418H484','I²C',537,405,'GPIO21/22 trên ESP32 và A4/A5 trên Arduino. ACK được đọc trước dữ liệu cảm biến.'],
  dht:['dht','ar','gpio','M208 293H270V362H312','',0,0,'D5 · Đọc nhiệt độ và độ ẩm.'],
  pir:['pir','ar','gpio','M208 355H244V389H312','',0,0,'D4 và D3 · Tín hiệu chuyển động.'],
  sw:['sw','ar','gpio','M208 417H312','',0,0,'D10 và D7 · Nhấn để mở hoặc đóng.'],
  motor:['ar','door','gpio','M312 446H244V479H208','',0,0,'D11 và D12 · Điều khiển chiều quay và tốc độ.'],
  lamp:['ar','led','gpio','M312 474H270V541H208','',0,0,'D6 · Điều khiển độ sáng bằng PWM.'],
  ap:['ui','esp','http','M135 168V240H675V346','AP · 192.168.4.1',387,229,'Thiết lập Wi-Fi trực tiếp tại chỗ bằng WiFiManager.']
};
const LINK_ENDS=Object.fromEntries(Object.entries(wires).map(([id,v])=>[id,v.slice(0,2)]));
const MODEL_FLOWS=[
  ['Toàn hệ thống',null,'Chọn một khối để xem quy trình liên quan. Di chuột hoặc chạm lần đầu để đọc mô tả.'],
  ['Đọc cảm biến',['dht','pir','i2c','mq2','mq1','json','http'],'Arduino tạo khung S. ESP32 chuyển sang JSON và gửi lên EMQX. Node.js lưu số đo rồi cập nhật Dashboard.'],
  ['Điều khiển từ web',['http','json','mq1','mq2','i2c','motor','lamp'],'Máy chủ gửi lệnh qua MQTT. ESP32 ghi I²C tới Arduino. Phản hồi ACK đi ngược về máy chủ và Dashboard.'],
  ['Tự động tại cửa',['pir','sw','motor','lamp'],'Arduino xử lý PIR và công tắc tại chỗ ngay cả khi mất mạng. Khi có kết nối, ESP32 chuyển trạng thái mới lên web.'],
  ['Cấu hình Wi-Fi',['ap'],'Điện thoại vào điểm truy cập của ESP32 để cấu hình mạng tại 192.168.4.1.']
];
const keys = () => Object.entries(PROTO_NAME).map(([k,t])=>`<li data-proto="${k}"><i></i>${t}</li>`).join('');
function diagramMarkup(model) {
  const links=Object.entries(wires).map(([id,[a,b,proto,d,label,x,y,note]])=>{
    const line=`<path class="${model?'vis':'link'}" ${model?'':`id="l-${id}"`} data-proto="${proto}" d="${d}"/>`;
    const tag=(txt,py,p)=>`<text class="link-label" data-for="${id}" data-proto="${p}" x="${x}" y="${py}">${txt}</text>`;
    const content=line+(label?tag(label,y,proto):'')+(id==='http'?tag('Socket.IO',125,'ws'):'');
    return model?`<g class="mlink hot" data-l="${id}" data-proto="${proto}" tabindex="0" role="button" aria-label="${NODE[a]} và ${NODE[b]}"><path class="hit" d="${d}"/>${content}</g>`:content;
  }).join('');
  const nodes=Object.entries(blocks).map(([id,[x,y,w,h,name,sub,detail]])=>{
    const small=h<60, attrs=model?`class="mnode hot" data-n="${id}" tabindex="0" role="link" aria-label="Quy trình của ${name}"`:`class="node" id="n-${id}"`;
    const row=(txt,dy,cls,dx=15,attrs='')=>`<text class="${cls}" x="${x+dx}" y="${y+dy}" ${attrs}>${esc(txt)}</text>`;
    return `<g ${attrs}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9"/>
      ${row(name,small?22:33,'name')}${row(sub,small?21:59,'sub',small?w-10:15,small?'text-anchor="end"':'')}
      ${row(detail,small?43:100,model?'sub':'live',15,model?'':`id="t-${id}"`)}
      ${!model&&id==='led'?'<circle id="bulb" cx="181" cy="551" r="9" stroke="#657385"/>':''}</g>`;
  }).join('');
  return `<svg viewBox="0 0 1040 584" role="group" aria-label="Hệ thống cửa tự động, cảm biến và đèn">
    <rect class="zone" x="391" y="10" width="640" height="177" rx="10"/>
    <rect class="zone" x="7" y="254" width="777" height="321" rx="10"/>
    <text class="zone-label" x="403" y="29">Máy chủ ứng dụng</text>
    <text class="zone-label" x="306" y="289">Tại cửa</text>
    ${links}${nodes}${model?'':'<g id="packet" visibility="hidden" aria-hidden="true"><line/><circle r="8"/><rect height="28" rx="5"/><text></text></g>'}</svg>`;
}
function renderDiagram(step,st,used) {
  const links=new Set(steps.filter(s=>s.move).map(s=>s.move[0]));
  if(steps.some(s=>s.set?.db)) links.add('json');
  const display={...st};
  if(st.pir!=null)display.pir=st.pir?'Có chuyển động':'Không chuyển động';
  if(st.door!=null)display.door=doorText(st.door)+(st.motor?' · '+st.motor:'');
  if(st.led!=null)display.led=ledText(st.led)+(st.led?' · '+(st.brightness??HW.lightBrightness)+'%':'');
  for(const [id,b] of Object.entries(blocks)){
    const g=$('n-'+id),text=$('t-'+id);
    text.textContent=display[id]??b[6];
    text.removeAttribute('textLength');
    if(text.getComputedTextLength()>b[2]-26){
      text.setAttribute('lengthAdjust','spacingAndGlyphs');
      text.setAttribute('textLength',b[2]-26);
    }
    g.classList.toggle('on',step?.n===id);
    g.classList.toggle('idle',!used.has(id));
  }
  $('bulb').setAttribute('fill',st.led&&(st.brightness??HW.lightBrightness)?'#ffbd28':'#e1e9ed');
  for(const id of Object.keys(wires)){
    const path=$('l-'+id);
    path.classList.toggle('on',step?.move?.[0]===id);
    path.classList.toggle('cut',!!st.cut?.includes(id));
    path.classList.toggle('idle',!links.has(id));
    if(id==='ap')path.style.display=links.has('ap')?'':'none';
  }
  $('l-http').dataset.proto=step?.move?.[3]==='ws'?'ws':'http';
  $('diagram').querySelectorAll('.link-label').forEach(el=>{
    const id=el.dataset.for;
    el.classList.toggle('idle',!links.has(id));
    if(id==='ap')el.style.display=links.has(id)?'':'none';
  });
}
function renderModel() {
  const box=$('tab-mo-hinh');
  box.innerHTML=`<div class="chips" role="group" aria-label="Dòng dữ liệu">${MODEL_FLOWS.map(([title],i)=>`<button data-f="${i}" aria-pressed="${i===0}">${title}</button>`).join('')}</div>
    <p class="lead" id="flowtext" aria-live="polite">${MODEL_FLOWS[0][2]}</p>
    <div class="panel modelbox" tabindex="0">${diagramMarkup(true)}</div>
    <ul class="keys">${keys()}</ul>
    <h2>Năm tầng của hệ thống</h2><ol class="tiers">
    <li>DHT11, hai PIR và hai công tắc cung cấp tín hiệu. L298N và đèn nhận tín hiệu điều khiển.</li>
    <li>Arduino xử lý tại cửa, cập nhật đầu ra và trả dữ liệu qua I²C.</li>
    <li>ESP32 chuyển đổi giữa khung I²C và bản tin MQTT qua Wi-Fi.</li>
    <li>EMQX chuyển bản tin. Node.js xử lý lệnh và lưu vào database.json.</li>
    <li>Trình duyệt dùng HTTP để yêu cầu dữ liệu và Socket.IO để nhận thay đổi.</li></ol>`;
  hotspots(box,el=>{
    if(el.dataset.n){
      const [,,,,name,sub,detail,note,id]=blocks[el.dataset.n];
      return `<h3>${name}</h3><p>${detail} · ${sub}</p><p>${note}</p><p class="act">Mở quy trình NV${id}</p>`;
    }
    const [a,b,proto,,,,,note]=wires[el.dataset.l];
    return `<h3>${NODE[a]} ↔ ${NODE[b]}</h3><p class="proto" data-proto="${proto}">${PROTO_NAME[proto]}</p><p>${note}</p>`;
  },el=>{
    if(el.dataset.n)openHash('quy-trinh/'+blocks[el.dataset.n][8]);
    else {
      const [a,b,proto,,,,,note]=wires[el.dataset.l];
      $('flowtext').textContent=NODE[a]+' ↔ '+NODE[b]+' · '+PROTO_NAME[proto]+'. '+note;
    }
  });
  box.querySelectorAll('.hot').forEach(el=>el.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();el.dispatchEvent(new MouseEvent('click'));}
  });
  box.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{
    const [,ids,desc]=MODEL_FLOWS[b.dataset.f], active=new Set(ids?.flatMap(id=>LINK_ENDS[id]));
    $('flowtext').textContent=desc;
    box.querySelectorAll('[data-f]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
    box.querySelectorAll('.mnode').forEach(el=>el.classList.toggle('dim',!!ids&&!active.has(el.dataset.n)));
    box.querySelectorAll('.mlink').forEach(el=>{
      el.classList.toggle('dim',!!ids&&!ids.includes(el.dataset.l));
      el.classList.toggle('strong',!!ids&&ids.includes(el.dataset.l));
    });
  });
}
