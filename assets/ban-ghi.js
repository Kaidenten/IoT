// Bản sao đã lọc chỉ được đọc trong trình duyệt. Không gọi API hay broker.
const dateVN = iso => new Date(iso).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
function reportData(sc) {
  const end=Date.parse(lastReading.ts);
  const from=sc==='recent'?end-300000:0;
  const keep=iso=>Date.parse(iso)>=from && (sc!=='recent'||Date.parse(iso)<=end);
  const readings=SAMPLE.readings.filter(r=>keep(r.ts));
  const commands=SAMPLE.commands.filter(r=>keep(r.created_at));
  const wifi=SAMPLE.wifi.filter(w=>keep(w.created_at));
  const mean=(arr,digits=1)=>arr.length?Number((arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(digits)):null;
  const measures=k=>readings.map(r=>r[k]).filter(Number.isFinite);
  const temps=measures('temp'),hums=measures('hum');
  const ack=commands.filter(c=>c.status==='acked');
  const latency=ack.filter(c=>c.origin==='web'&&c.acked_at).map(c=>Date.parse(c.acked_at)-Date.parse(c.created_at)).filter(ms=>ms>=0);
  // Giữ pirEvents theo cách tính của máy chủ. Lệnh cửa chỉ dùng để đối chiếu.
  const doorEvents=ack.filter(c=>c.type==='door'&&c.origin==='pir_auto'&&c.cmd_id!=='pir'&&c.actual_state===c.requested_state);
  const openings=doorEvents.filter(c=>c.actual_state===1);
  const closings=doorEvents.filter(c=>c.actual_state===0);
  const stats={
    readingCount:readings.length,tempAvg:mean(temps),tempMin:temps.length?Math.min(...temps):null,tempMax:temps.length?Math.max(...temps):null,
    humAvg:mean(hums),humMin:hums.length?Math.min(...hums):null,humMax:hums.length?Math.max(...hums):null,
    pirEvents:readings.filter((r,i)=>r.pir===1&&!readings[i-1]?.pir).length,
    dhtErrReadings:readings.filter(r=>r.err.includes('temp')||r.err.includes('hum')).length,
    tempErrCount:readings.filter(r=>r.err.includes('temp')).length,humErrCount:readings.filter(r=>r.err.includes('hum')).length,
    cmdTotal:commands.length,cmdAcked:ack.length,cmdTimeout:commands.filter(c=>c.status==='timeout').length,
    avgLatencyMs:mean(latency,0),wifiTotal:wifi.length,
    wifiSuccess:wifi.filter(w=>w.status==='success').length,wifiFailed:wifi.filter(w=>w.status==='failed').length,
    wifiTimeout:wifi.filter(w=>w.status==='timeout').length
  };
  const query='deviceId='+DEVICE+'&range=all'+(sc==='recent'?'&from='+new Date(from).toISOString()+'&to='+lastReading.ts:'');
  return {readings,commands,stats,query,openings,closings,webAckCount:latency.length};
}

function pirSummary({stats,openings,closings}) {
  return `Mẫu định kỳ ghi nhận ${stats.pirEvents} lần PIR chuyển từ 0 sang 1. Nhật ký riêng của cửa ghi ${openings.length} lần mở và ${closings.length} lần đóng do PIR.`;
}

function readingsCsv(rows) {
  const csv=[['Thoi gian','Thiet bi','Nhiet do (C)','Do am (%)','PIR','Cua','Den','Loi cam bien'],
    ...rows.map(r=>[new Date(r.ts).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}),DEVICE,r.temp,r.hum,r.pir,r.door,r.led,r.err.join(';')])];
  const cell=x=>'"'+(typeof x==='string'&&/^[=+\-@\t\r]/.test(x)?"'":'')+String(x??'').replace(/"/g,'""')+'"';
  return '\uFEFF'+csv.map(row=>row.map(cell).join(',')).join('\r\n');
}

function downloadReadings(rows,sc) {
  const url=URL.createObjectURL(new Blob([readingsCsv(rows)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url; a.download='bao-cao-'+DEVICE+'-'+rows.at(-1).ts.slice(0,10)+(sc==='recent'?'-5-phut':'')+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}

function reportPanel(sc) {
  const report=reportData(sc),{readings:rows,stats:s,webAckCount}=report;
  const series=(key,unit,color)=>{
    const vals=rows.map(r=>r[key]).filter(Number.isFinite);
    if(!vals.length)return '<p>Không có số đo '+unit+'</p>';
    const lo=Math.min(...vals),hi=Math.max(...vals);
    let path='',connected=false;
    rows.forEach((r,i)=>{
      if(!Number.isFinite(r[key])){connected=false;return;}
      const x=52+i/Math.max(1,rows.length-1)*436,y=hi===lo?37:63-(r[key]-lo)/(hi-lo)*51;
      path+=(connected?'L':'M')+x+' '+y;
      connected=true;
    });
    return `<svg viewBox="0 0 502 80" role="img" aria-label="${lo} tới ${hi} ${unit}">
      <text x="1" y="17">${hi.toLocaleString('vi-VN')}${unit}</text><text x="1" y="67">${lo.toLocaleString('vi-VN')}${unit}</text>
      <path d="M52 12H488M52 63H488" stroke="#c5d6df" stroke-dasharray="4 4"/>
      <path d="${path}" stroke="${color}" stroke-width="2.5" fill="none"/></svg>`;
  };
  return ['Báo cáo từ database.json',`<div class="chart">
    <strong>${s.readingCount} mẫu · ${timeVN(rows[0].ts)} – ${timeVN(rows.at(-1).ts)}</strong>
    <p>Nhiệt độ trung bình ${showTemp(s.tempAvg)} · Độ ẩm trung bình ${s.humAvg?.toLocaleString('vi-VN')??'—'} %</p>
    ${series('temp','°C','#bc551b')}${series('hum','%','#0a727c')}
    <p>Trục ngang theo thứ tự mẫu · ${s.dhtErrReadings} mẫu lỗi DHT11</p>
    <p>${s.cmdAcked}/${s.cmdTotal} bản ghi đã xác nhận · ${s.cmdTimeout} quá hạn${webAckCount?` · ACK trung bình của ${webAckCount} lệnh web là ${s.avgLatencyMs} ms`:''}</p>
    <p><strong>Đối chiếu PIR</strong> · ${pirSummary(report)} Chuyển động có thể kết thúc giữa hai lần gửi mẫu cách nhau 5 giây.</p>
    ${report.commands.some(c=>c.cmd_id==='pir')?'<p>Phần đối chiếu bỏ qua các dòng cũ dùng chung mã pir vì phản hồi có thể đã bị ghi đè.</p>':''}
    <button class="btn" type="button">Tải ${rows.length} mẫu CSV</button></div>`,box=>{
      box.querySelector('button').onclick=()=>downloadReadings(rows,sc);
    }];
}

function doorDrawing() {
  return `<svg class="door-art" viewBox="0 0 304 208" aria-hidden="true">
    <defs>
      <pattern id="squares" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="#c9dfe0" stroke-width=".9"/></pattern>
      <clipPath id="opening"><path d="M95 52H210V185H95Z"/></clipPath>
    </defs>
    <rect width="304" height="208" fill="url(#squares)"/>
    <path d="M24 185H280" stroke="#587982" stroke-width="2"/>
    <path d="M83 185V42H222V185H211V53H94V185Z" fill="#17465a"/>
    <path d="M95 53H210V184H95Z" fill="#c3d9da"/>
    <path d="M95 53L115 78H190L210 53M115 78V167L95 184M190 78V167L209 184M115 167H190" fill="none" stroke="#98babf" stroke-width="2"/>
    <g id="person" fill="#176866"><circle cx="152" cy="103" r="10"/><path d="M139 139V123Q152 109 165 123V139M146 135V164M158 135V164" fill="none" stroke="#176866" stroke-width="8" stroke-linecap="round"/></g>
    <g clip-path="url(#opening)" stroke="#17465a" stroke-width="2">
      <g id="left-leaf"><rect x="95" y="53" width="57" height="132" fill="#78b9bd"/><path d="M103 62H143V146H103Z" fill="#def4f3" stroke="none"/><path d="M145 148V159" stroke-width="4"/></g>
      <g id="right-leaf"><rect x="152" y="53" width="58" height="132" fill="#78b9bd"/><path d="M161 62H201V146H161Z" fill="#def4f3" stroke="none"/><path d="M160 148V159" stroke-width="4"/></g>
    </g>
    <path id="light-cone" d="M134 27H170L229 177H75Z" fill="#ffcb41" opacity=".21"/>
    <path d="M152 0V12" stroke="#17465a" stroke-width="3"/>
    <rect id="lit" x="133" y="20" width="38" height="10" rx="5"/>
    <path d="M126 24L136 12H168L178 24Z" fill="#17465a"/>
    <rect x="48" y="83" width="21" height="28" rx="5" fill="#fff" stroke="#17465a" stroke-width="2"/>
    <circle cx="58.5" cy="97" r="6" fill="#89b1b7"/>
    <path id="motion" d="M74 89Q81 96 74 104M80 84Q92 96 80 109M86 79Q103 96 86 114" stroke="#007262" fill="none" stroke-width="2.5"/>
    <rect x="234" y="118" width="15" height="27" rx="3" stroke="#17465a" fill="#fff"/>
    <circle cx="241.5" cy="126" r="3.5" fill="#168678"/><circle cx="241.5" cy="137" r="3.5" fill="#bc551b"/>
  </svg>`;
}

function renderRecords() {
  const rows=SAMPLE.readings, first=rows[0], motion=rows.findIndex(r=>r.pir===1);
  const cmds=SAMPLE.commands, error=rows.findIndex(r=>r.err.length);
  const origin={physical_btn:'Công tắc',pir_auto:'PIR',web:'Web'};
  const recent=reportData('recent');
  const inspect=recent.openings.map(c=>{
    const ts=Date.parse(c.created_at);
    const i=rows.findIndex(r=>Date.parse(r.ts)>=ts && Date.parse(r.ts)-ts<=5000 && r.door===1);
    if(i<0)return '';
    return `<button type="button" data-pos="${i}">Mở lúc ${timeVN(c.created_at)} · Mẫu ${i+1}</button>`;
  }).join('');
  const commandTable=`<details class="commands"><summary>Nhật ký ${cmds.length} lệnh đã lưu</summary>
    <div class="tablewrap"><table class="doc"><thead><tr><th>Giờ tạo</th><th>Mã lệnh</th><th>Nguồn</th><th>Thiết bị</th><th>Yêu cầu</th><th>Phản hồi</th><th>Kết quả</th></tr></thead>
    <tbody>${cmds.map(c=>{
      const label=c.type==='door'?doorText:ledText;
      return `<tr><td>${timeVN(c.created_at)}</td><td><code>${esc(c.cmd_id)}</code></td><td>${origin[c.origin]}</td>
        <td>${c.type==='door'?'Cửa':'Đèn'}</td><td>${label(c.requested_state)}</td><td>${c.actual_state==null?'—':label(c.actual_state)}</td>
        <td>${esc(c.status)}${c.late_acked_at?' · ACK muộn':''}</td></tr>`;
    }).join('')}</tbody></table></div>
    <p>Các dòng cũ dùng mã <code>pir</code> hoặc <code>btn</code> có thể chứa phản hồi của lần sau. Phiên bản mới lưu riêng từng thay đổi và giữ nguyên lịch sử cũ.</p></details>`;
  $('s-records').innerHTML=`<h2>Xem lại hoạt động tại cửa chính</h2>
    <p class="lead">${esc(DEVICE)} · ${dateVN(first.ts)} · Giờ Việt Nam · ${rows.length} mẫu và ${cmds.length} bản ghi lệnh từ <code>database.json</code></p>
    <div class="reader">
      <div class="illustration">${doorDrawing()}</div>
      <div class="readout">
        <div class="sample-head"><strong id="record-time"></strong><span id="record-no"></span></div>
        <dl id="record-values" aria-live="polite"></dl>
        <label for="seek">Chọn lần đo</label>
        <input id="seek" type="range" min="0" max="${rows.length-1}" value="${motion<0?rows.length-1:motion}" step="1">
        <div class="ends"><span>${timeVN(first.ts)}</span><span>${timeVN(lastReading.ts)}</span></div>
        <div class="actions"><a class="jump" id="record-sim">Xem đường đi của mẫu</a>
        ${motion>=0?`<button data-pos="${motion}">Có chuyển động</button>`:''}
        ${error>=0?`<button data-pos="${error}">Lỗi DHT11</button>`:''}
        <button data-pos="${rows.length-1}">Mẫu cuối</button></div>
      </div>
    </div>
    <aside class="pir-review" aria-label="Đối chiếu dữ liệu PIR">
      <strong>5 phút cuối của bản lưu · ${recent.stats.readingCount} mẫu · ${recent.stats.cmdTotal} bản ghi lệnh</strong>
      <p>${pirSummary(recent)} Arduino quét PIR mỗi ${HW.s2Interval} ms theo cấu hình đã lưu. ESP32 gửi mẫu mỗi 5 giây nên có thể bỏ sót chuyển động ngắn.</p>
      <div class="actions">${inspect}<a href="#nv10/recent/2">Xem cách tính trong báo cáo</a></div>
    </aside>
    <div class="record-links"><a href="#nv15">Mô phỏng PIR tự đóng cửa</a><a href="#nv14">Điều khiển cửa</a><a href="#nv10">Báo cáo và CSV</a></div>
    ${commandTable}`;
  const seek=$('seek'),drawing=document.querySelector('.door-art');
  function update() {
    const i=Number(seek.value),r=rows[i];
    $('s-records').querySelectorAll('[data-pos]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.pos)===i)));
    drawing.classList.toggle('open',!!r.door);
    drawing.classList.toggle('lit',!!r.led);
    drawing.classList.toggle('moving',!!r.pir);
    $('record-time').textContent=timeVN(r.ts);
    $('record-no').textContent=`Mẫu ${i+1} / ${rows.length}`;
    seek.setAttribute('aria-valuetext',$('record-no').textContent+' · '+timeVN(r.ts));
    const values=[['Nhiệt độ',showTemp(r.temp)],['Độ ẩm',showHum(r.hum)],['PIR',r.pir?'Có người':'Yên tĩnh'],['Cửa',doorText(r.door)],['Đèn',ledText(r.led)]];
    $('record-values').innerHTML=values.map(([k,v],idx)=>{
      const bad=r.err.includes(['temp','hum'][idx]);
      return `<div><dt>${k}</dt><dd class="${bad?'error':''}">${bad?'Lỗi đọc':esc(v)}</dd></div>`;
    }).join('');
    $('record-sim').href='#nv7/record/0/'+i;
  }
  seek.oninput=update;
  $('s-records').querySelectorAll('[data-pos]').forEach(b=>b.onclick=()=>{seek.value=b.dataset.pos;update();});
  update();
}
