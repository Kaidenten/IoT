/* Mỗi nghiệp vụ sinh một danh sách bước dùng chung cho sơ đồ quy trình và trình phát.
   move = [đường, chiều (+1 hoặc -1), nhãn, giao thức tùy chọn]. */
const NVS = [];
const GROUPS = [["Thiết lập và cấu hình",1,5],["Vận hành",6,10],["Xử lý sự cố",11,13],["Cửa, đèn và phần cứng",14,17]];
function addNV(spec) {
  const build = spec.steps;
  NVS.push({...spec, steps: c => build(c).map((step,i) => ({ ...step, id: String(i+1) }))});
}

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let nv = null, steps = [], idx = -1, playing = false, timer = 0, raf = 0;

const ctx = () => ({ input: Object.fromEntries((nv.inputs || []).map((f) => [f.id, $("in-" + f.id).value])), sc: $("scenario").value });

/* Trạng thái luôn tính lại từ đầu, nhờ vậy lùi bước cho kết quả đúng. */
function stateAt(i) {
  const st = { ...(nv.init ? nv.init(ctx()) : {}) };
  for (let k = 0; k <= i; k++) Object.assign(st, steps[k].set);
  return st;
}

function highlight(line) {
  const re = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(async|await|function|const|let|return|if|else|for|of|while|try|catch|throw|new|void|char|int|long|float|byte|bool|String|unsigned|true|false|null|nullptr|NULL|switch|case|size_t|uint8_t|auto)\b|\b(\d+|HIGH|LOW|NAN)\b/g;
  let out = "", last = 0, m;
  while ((m = re.exec(line))) {
    out += esc(line.slice(last, m.index)) + `<span class="${m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : "n"}">${esc(m[0])}</span>`;
    last = re.lastIndex;
  }
  return out + esc(line.slice(last));
}

function renderCode(step) {
  const [file, src, name, start, from, to] = CODE[(step || steps[0]).fn];
  $("fn").textContent = name;
  $("file").textContent = file + " · dòng " + start + "–" + (start + src.split("\n").length - 1);
  $("caller").textContent = step ? step.by : "Trích đoạn của bước đầu tiên";
  const rows = src.split("\n");
  const indent = Math.min(...rows.filter(x => x.trim()).map(x => x.search(/\S/)));
  $("code").innerHTML = rows.map((line,i) => {
    const n = start + i, active = step && n >= from && n <= to;
    return `<span class="ln${active ? " hl" : ""}"><i>${n}</i>${highlight(line.slice(indent))}</span>`;
  }).join("");
  const box = $("code"), first = box.querySelector(".hl");
  box.scrollLeft = 0;
  box.scrollTop = first ? Math.max(0, first.offsetTop - 70) : 0;
}

/* Khối tham gia nghiệp vụ: suy ra từ các bước, cộng với danh sách khai báo thêm */
function usedNodes() {
  const set = new Set(nv.use || []);
  for (const s of steps) { set.add(s.n); if (s.move) LINK_ENDS[s.move[0]].forEach((n) => set.add(n)); }
  if (steps.some(s => s.set?.db)) set.add("db");
  return set;
}
function render(animate) {
  const step = steps[idx], c = ctx(), st = stateAt(idx), before = stateAt(idx - 1);
  renderDiagram(step, st, usedNodes());
  $("truthbox").hidden = !nv.truth;
  if (nv.truth) {
    $("truthcap").textContent = nv.truth[0];
    $("truth").innerHTML = nv.truth[1].map(([k, f]) => `<div class="${step && f(st) !== f(before) ? "changed" : ""}"><dt>${esc(k)}</dt><dd>${esc(f(st))}</dd></div>`).join("");
  }

  const extra = nv.extra && nv.extra(st, c);
  $("extrabox").hidden = !extra;
  $("code").classList.toggle("fit", !!extra);   // nhường chỗ cho phần minh họa
  if (extra) { $("extracap").textContent = extra[0]; $("extra").innerHTML = extra[1]; if (extra[2]) extra[2]($("extra")); }

  $("explain").classList.toggle("err", !!(step && step.err));
  $("explain").innerHTML = step
    ? `<p class="where">Bước ${idx + 1}/${steps.length} · ${esc(step.n === "ui" && nv.uiName || NODE[step.n])}</p><h2>${esc(step.t)}</h2><p>${esc(step.d)}</p>${step.l ? `<p class="lesson"><strong>Ghi nhớ</strong> · ${esc(step.l)}</p>` : ""}`
    : `<p class="where">${esc(nv.actor)} · ${esc(nv.cond)}</p><h2>${esc(nv.title)}</h2><p>${esc(nv.intro)}</p>`;

  const cell = (x, head) => `<div data-proto="${x[0]}"><h3>${head} · ${esc(x[1])}</h3><div class="data">${esc(x[2])}</div></div>`;
  $("flow").innerHTML = step
    ? cell(step.in, "Vào") + `<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2 9H15M10 4l5 5-5 5" fill="none" stroke="#55607a" stroke-width="2"/></svg>` + cell(step.out, "Ra")
    : `<p style="grid-column:1/-1;margin:0;color:var(--muted)">Chưa có dữ liệu. Hãy bắt đầu mô phỏng.</p>`;
  $("vars").innerHTML = step && Object.keys(step.v || {}).length
    ? Object.entries(step.v).map(([k, x]) => `<tr><td>${esc(k)}</td><td>${esc(x)}</td></tr>`).join("")
    : `<tr><td>Không có biến cần theo dõi</td><td></td></tr>`;
  renderCode(step);

  [...$("timeline").children].forEach((li, i) => {
    li.classList.toggle("now", i === idx); li.classList.toggle("done", i < idx);
    const b = li.firstElementChild;
    i === idx ? b.setAttribute("aria-current", "step") : b.removeAttribute("aria-current");
  });
  $("prev").disabled = $("reset").disabled = idx < 0;
  $("next").disabled = idx >= steps.length - 1;
  $("play").textContent = playing ? "Tạm dừng" : idx >= steps.length - 1 ? "Chạy lại" : "Chạy";
  showPacket(step, animate);

  const dia = $("diagram");   // màn hình hẹp: cuộn tới khối đang chạy
  if (step && dia.scrollWidth > dia.clientWidth) {
    const b = $("n-" + step.n).getBoundingClientRect(), d = dia.getBoundingClientRect();
    dia.scrollTo({ left: dia.scrollLeft + b.left - d.left - (d.width - b.width) / 2, behavior: reduced.matches ? "auto" : "smooth" });
  }
}

function showPacket(step, animate) {
  cancelAnimationFrame(raf);
  const g = $("packet");
  if (!step || !step.move) { g.setAttribute("visibility", "hidden"); return; }
  const [link, dir, label, proto] = step.move, path = $("l-" + link), len = path.getTotalLength();
  const [line, dot, rect, text] = g.children;
  g.dataset.proto = proto || path.dataset.proto;
  g.setAttribute("visibility", "visible");
  const chipY = ["http", "json", "mq1", "ap"].includes(link) ? 200 : 247, end = step.lost ? .5 : 1;
  const place = (p) => {
    const pt = path.getPointAtLength(len * (dir > 0 ? p : 1 - p)), lost = !!step.lost && p >= end;
    g.classList.toggle("lost", lost);
    text.textContent = lost ? "Mất: " + label : label;
    const w = text.textContent.length * 8.6 + 20, x = Math.min(1032 - w / 2, Math.max(8 + w / 2, pt.x));
    rect.setAttribute("width", w); rect.setAttribute("x", x - w / 2); rect.setAttribute("y", chipY - 14);
    text.setAttribute("x", x); text.setAttribute("y", chipY + 5);
    line.setAttribute("x1", pt.x); line.setAttribute("x2", pt.x); line.setAttribute("y1", pt.y); line.setAttribute("y2", chipY);
    dot.setAttribute("cx", pt.x); dot.setAttribute("cy", pt.y);
  };
  if (!animate || reduced.matches) return place(end);
  const dur = Math.min(1500, Number($("speed").value) * .5), t0 = performance.now();
  place(0);
  const tick = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / dur)), e = k < .5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2;
    place(e * end);
    if (k < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

/* ===== Điều khiển ===== */
function go(i, animate) { idx = Number.isInteger(i) ? Math.max(-1, Math.min(steps.length - 1, i)) : -1; render(animate); }
function pause() { playing = false; clearTimeout(timer); }
function schedule() {
  clearTimeout(timer);
  if (!playing) return;
  timer = setTimeout(() => {
    if (idx + 1 >= steps.length - 1) playing = false;
    go(idx + 1, true); schedule();
  }, Number($("speed").value));
}
function play() {
  if (idx >= steps.length - 1) idx = -1;
  playing = idx + 1 < steps.length - 1; go(idx + 1, true); schedule();
}
function manual(i, animate) { pause(); go(i, animate); }
function rebuild() {
  pause();
  steps = nv.steps(ctx());
  syncLinks();
  $("timeline").innerHTML = steps.map((s, i) => `<li class="${s.err ? "err " : ""}${s.turn ? "turn" : ""}"><button type="button" data-i="${i}" aria-label="Bước ${i + 1}: ${esc(s.t)}" title="${esc(s.t)}">${s.id}</button></li>`).join("");
  go(-1, false);
}
function loadNV(id) {
  nv = NVS.find((n) => n.id === id) || NVS.find((n) => n.id === 9);
  $("nv").value = nv.id;
  $("inputs").innerHTML = (nv.inputs || []).map((f) => `<label class="field">${esc(f.label)} ` + (f.options
    ? `<select id="in-${f.id}">${f.options.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}</select>`
    : `<input type="number" id="in-${f.id}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}">`) + "</label>").join("");
  for (const f of nv.inputs || []) $("in-" + f.id).onchange = (e) => {
    if (!f.options) {   // giữ giá trị trong miền đo
      const n = e.target.value === "" ? f.value : Number(e.target.value);
      e.target.value = Math.min(f.max, Math.max(f.min, Math.round(n)));
    }
    updateSelection();
  };
  $("scenario").innerHTML = nv.scenarios.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("");
  rebuild();
}

function initSim() {
  const groups = GROUPS;
  NVS.sort((a, b) => a.id - b.id);
  $("nv").innerHTML = groups.map(([g, a, b]) => `<optgroup label="${g}">${NVS.filter((n) => n.id >= a && n.id <= b).map((n) => `<option value="${n.id}">NV${n.id}: ${esc(n.title)}</option>`).join("")}</optgroup>`).join("");
  $("nv").onchange = () => { location.hash = "nv" + $("nv").value; };
  $("scenario").onchange = updateSelection;
  $("speed").onchange = schedule;
  $("play").onclick = () => { if (playing) { pause(); render(false); } else play(); };
  $("next").onclick = () => manual(idx + 1, true);
  $("prev").onclick = () => manual(idx - 1, false);
  $("reset").onclick = () => manual(-1, false);
  $("timeline").onclick = (e) => { const b = e.target.closest("button"); if (b) manual(Number(b.dataset.i), true); };
  document.addEventListener("keydown", (e) => {
    if ($("tab-mo-phong").hidden) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("select, input")) return;
    if (e.key === "ArrowRight" && !e.target.closest("pre")) { e.preventDefault(); if (idx < steps.length - 1) manual(idx + 1, true); }
    if (e.key === "ArrowLeft" && !e.target.closest("pre")) { e.preventDefault(); if (idx >= 0) manual(idx - 1, false); }
    if (e.key === " " && !e.target.closest("button, summary")) { e.preventDefault(); $("play").click(); }
  });
}
