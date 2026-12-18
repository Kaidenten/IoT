/* Các tab Phân tích, Mô hình hệ thống, Quy trình và điều hướng giữa các tab.
   Sơ đồ quy trình được vẽ tự động từ chính các bước của bộ mô phỏng (thư mục kich-ban),
   nên sửa kịch bản một nơi thì cả hai cùng thay đổi. */

const codeText = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>");
const fnName = (key) => CODE[key][2] || key + "()";

/* ===== 1. KHUNG CHI TIẾT KHI DI CHUỘT ===== */
const Pop = {
  owner: null, timer: 0,
  show(el, html) {
    clearTimeout(this.timer);
    const p = $("pop");
    if (this.owner && this.owner !== el) this.owner.removeAttribute("aria-describedby");
    this.owner = el; p.innerHTML = html; p.hidden = false;
    el.setAttribute("aria-describedby", "pop");
    const b = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight, gap = 12, W = document.documentElement.clientWidth, H = innerHeight;
    let x, y = b.top + b.height / 2 - h / 2;
    if (b.right + gap + w <= W - 8) x = b.right + gap;
    else if (b.left - gap - w >= 8) x = b.left - gap - w;
    else { x = b.left + b.width / 2 - w / 2; y = b.bottom + gap + h <= H - 8 ? b.bottom + gap : b.top - gap - h; }
    p.style.left = Math.max(8, Math.min(W - w - 8, x)) + "px";
    p.style.top = Math.max(8, Math.min(H - h - 8, y)) + "px";
  },
  hide() { clearTimeout(this.timer); $("pop").hidden = true; if (this.owner) this.owner.removeAttribute("aria-describedby"); this.owner = null; },
  later() { clearTimeout(this.timer); this.timer = setTimeout(() => this.hide(), 180); }
};
/* Gắn cho mọi phần tử .hot trong box; html(el) trả nội dung, open(el) chạy khi bấm */
function hotspots(box, html, open) {
  box.querySelectorAll(".hot").forEach((el) => {
    let touch = false;
    el.addEventListener("pointerdown", (e) => { touch = e.pointerType === "touch" && Pop.owner !== el; });
    el.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") Pop.show(el, html(el)); });
    el.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") Pop.later(); });
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) Pop.show(el, html(el)); });
    el.addEventListener("blur", () => Pop.later());
    el.addEventListener("click", () => {
      if (touch || !open) { touch = false; Pop.show(el, html(el)); return; }   // màn cảm ứng: chạm lần đầu để xem
      Pop.hide(); open(el);
    });
  });
}

/* ===== 2. TAB PHÂN TÍCH ===== */
function renderAnalysis() {
  const goalsOf = (id) => new Set(NV_REQS[id].flatMap((r) => REQS.find((q) => q[0] === r)[2]));
  const table = (cols, rows, cls = "") => `<div class="tablewrap"><table class="doc ${cls}"><thead><tr>${cols.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const tr = (cells, attr = "") => `<tr ${attr}>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
  const groups = GROUPS;

  $("tab-phan-tich").innerHTML = `
  <div class="doclayout">
    <nav class="toc" aria-label="Mục lục"><ol>
      <li><button type="button" data-to="s-records">Bản ghi thực tế</button></li>
      <li><button type="button" data-to="s-goal">Mục tiêu</button></li><li><button type="button" data-to="s-req">Yêu cầu</button></li><li><button type="button" data-to="s-actor">Tác nhân</button></li>
      <li><button type="button" data-to="s-nv">Nghiệp vụ</button></li><li><button type="button" data-to="s-conv">Quy ước kỹ thuật</button></li></ol></nav>
    <article>
      <section id="s-records" aria-label="Bản ghi thực tế"></section>
      <h2 id="s-goal">1. Mục tiêu của hệ thống</h2>
      <p>Chọn một mục tiêu để xem những yêu cầu và nghiệp vụ nào phục vụ nó.</p>
      <div class="goals" role="group" aria-label="Mục tiêu">${GOALS.map(([id, t]) => `<button type="button" data-g="${id}" aria-pressed="false"><strong>${id}</strong><span>${t}</span></button>`).join("")}</div>
      <p class="trace" id="trace" aria-live="polite"></p>

      <h2 id="s-req">2. Yêu cầu cần đạt</h2>
      ${table(["Mã", "Yêu cầu", "Phục vụ mục tiêu", "Nghiệp vụ thực hiện"], REQS.map(([id, t, g]) => tr([`<strong>${id}</strong>`, t, g.join(", "),
        Object.keys(NV_REQS).filter((n) => NV_REQS[n].includes(id)).map((n) => `<a href="#quy-trinh/${n}">NV${n}</a>`).join(", ")], `data-goals="${g.join(" ")}"`)))}

      <h2 id="s-actor">3. Tác nhân</h2>
      ${table(["Tác nhân", "Việc làm", "Làm việc qua"], ACTORS.map((a) => tr([`<strong>${a[0]}</strong>`, a[1], a[2]])))}

      <h2 id="s-nv">4. Các nghiệp vụ</h2>
      ${groups.map(([g, a, b]) => `<h3>${g}</h3>` + table(["Mã", "Nghiệp vụ", "Tác nhân", "Điều kiện ban đầu", "Yêu cầu", "Xem"], NVS.filter((n) => n.id >= a && n.id <= b).map((n) => tr([
        `<strong>NV${n.id}</strong>`, esc(n.title), esc(n.actor), esc(n.cond), NV_REQS[n.id].join(", "), `<a href="#quy-trinh/${n.id}">Quy trình</a> · <a href="#nv${n.id}">Mô phỏng</a>`], `data-goals="${[...goalsOf(n.id)].join(" ")}"`)), "nvs")).join("")}

      <h2 id="s-conv">5. Quy ước kỹ thuật</h2>
      ${CONVENTIONS.map(([t, cols, rows]) => `<h3>${t}</h3>` + table(cols, rows.map((r) => tr(r.map(codeText))))).join("")}
    </article>
  </div>`;

  renderRecords();
  const box = $("tab-phan-tich");
  box.querySelectorAll("[data-to]").forEach((b) => { b.onclick = () => $(b.dataset.to).scrollIntoView({ behavior: reduced.matches ? "auto" : "smooth" }); });
  box.querySelectorAll("[data-g]").forEach((b) => {
    b.onclick = () => {
      const g = b.getAttribute("aria-pressed") === "true" ? null : b.dataset.g;
      box.querySelectorAll("[data-g]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.g === g)));
      box.querySelectorAll("tr[data-goals]").forEach((r) => { const hit = g && r.dataset.goals.split(" ").includes(g); r.classList.toggle("hit", !!hit); r.classList.toggle("dim", !!g && !hit); });
      $("trace").textContent = g ? `${g} được đáp ứng bởi yêu cầu ${REQS.filter((r) => r[2].includes(g)).map((r) => r[0]).join(", ")} và nghiệp vụ ${NVS.filter((n) => goalsOf(n.id).has(g)).map((n) => "NV" + n.id).join(", ")}. Các dòng liên quan được tô màu ở bảng bên dưới.` : "";
    };
  });
}

const LANES = [["ui"], ["be"], ["db"], ["br"], ["esp"], ["ar"], ["dht","pir","sw","led","door"]];
const laneOf = (n) => LANES.findIndex((l) => l.includes(n));
let flow = { id: 9, sc: null };

/* Giữ đầu vào hiện tại khi đổi giữa quy trình và mô phỏng */
function stepsFor(v, sc) {
  if (nv === v) return v.steps({ input: ctx().input, sc });
  const input = Object.fromEntries((v.inputs || []).map((f) => [f.id, f.options ? f.options[0][0] : String(f.value)]));
  return v.steps({ input, sc });
}
/* Vị trí bước đầu tiên mà nhánh khác với luồng chính */
function splitAt(main, other) {
  const same = (a, b) => a && b && a.t === b.t && a.d === b.d && a.fn === b.fn;
  let i = 0; while (i < main.length && i < other.length && same(main[i], other[i])) i++;
  return i;
}
/* Gói tin của bước: đi từ khối nào đến khối nào */
function moveOf(s) {
  if (!s.move) return null;
  const [a, b] = LINK_ENDS[s.move[0]];
  const [from, to] = s.move[1] > 0 ? [a, b] : [b, a];
  const proto = s.move[3] || wires[s.move[0]][2];
  return { from, to, proto, label: s.move[2] };
}

function renderFlow() {
  const v = NVS.find((n) => n.id === flow.id), scs = v.scenarios, main = stepsFor(v, scs[0][0]);
  if (!scs.some((s) => s[0] === flow.sc)) flow.sc = scs[0][0];
  const isMain = flow.sc === scs[0][0], list = stepsFor(v, flow.sc);
  const others = scs.slice(1).map(([key, name]) => { const st = stepsFor(v, key); return { key, name, st, at: splitAt(main, st) }; });
  const branches = isMain ? others.filter((o) => o.at > 0) : [];
  const nodeName = (n) => n === "ui" && v.uiName || NODE[n];

  const used = new Set();
  for (const s of list) { used.add(laneOf(s.n)); const m = moveOf(s); if (m) { used.add(laneOf(m.from)); used.add(laneOf(m.to)); } }
  const lanes = [...used].sort((a, b) => a - b), col = (n) => lanes.indexOf(laneOf(n)) + 1;
  const laneName = (i) => i === 6 ? "Tại cửa" : nodeName(LANES[i][0]);

  $("flownv").value = v.id;
  $("flowchips").innerHTML = scs.map(([k, name], i) => `<button type="button" data-sc="${k}" aria-pressed="${k === flow.sc}">${i ? esc(name) : "Luồng chính · " + esc(name)}</button>`).join("");
  $("flowchips").querySelectorAll("button").forEach((b) => { b.onclick = () => openHash(`quy-trinh/${v.id}/${b.dataset.sc}`); });
  $("flowmeta").innerHTML = `<div><dt>Tác nhân</dt><dd>${esc(v.actor)}</dd></div><div><dt>Điều kiện</dt><dd>${esc(v.cond)}</dd></div><div><dt>Đáp ứng yêu cầu</dt><dd>${NV_REQS[v.id].join(", ")}</dd></div><div><dt>Số bước</dt><dd>${list.length}</dd></div>`;

  const cells = [], arrows = [];
  const put = (id, row, c, html) => cells.push(`<div class="cell" style="grid-row:${row};grid-column:${c}" id="c-${id}">${html}</div>`);
  put("start", 2, col(list[0].n), `<div class="term">Bắt đầu</div>`);
  list.forEach((s, i) => {
    const row = i + 3, m = moveOf(s), next = list[i + 1], prev = list[i - 1];
    put("s" + i, row, col(s.n), `<button type="button" class="step hot${s.err ? " err" : ""}" data-i="${i}" aria-label="Bước ${s.id}: ${esc(s.t)}"><span class="no">${s.id}</span><span class="tt">${esc(s.t)}</span><code>${esc(fnName(s.fn))}</code></button>`);
    let direct = null;                                   // gói tin nối thẳng hai bước liền nhau
    if (m) {
      const out = m.from === s.n;
      if (out && !s.lost && next && next.n === m.to) direct = m;
      else if (!out && prev && prev.n === m.from && !s.lost) arrows[arrows.length - 1].proto = m.proto;
      else {
        const peer = out ? m.to : m.from;
        put("p" + i, row, col(peer), `<div class="pill${s.lost ? " lost" : ""}" data-proto="${m.proto}"><b>${esc(nodeName(peer))}</b>${s.lost ? "Không nhận được" : esc(m.label)}</div>`);
        arrows.push({ a: out ? "s" + i : "p" + i, b: out ? "p" + i : "s" + i, side: true, proto: m.proto, lost: s.lost });
      }
    }
    arrows.push({ a: "s" + i, b: next ? "s" + (i + 1) : "end", proto: direct ? direct.proto : "", order: true });
  });
  put("end", list.length + 3, col(list.at(-1).n), `<div class="term">Kết thúc</div>`);
  arrows.unshift({ a: "start", b: "s0", proto: "", order: true });

  if (branches.length) {
    const byRow = {};
    branches.forEach((b) => { (byRow[Math.min(b.at,list.length-1)] ||= []).push(b); });
    for (const [at, bs] of Object.entries(byRow)) {
      const i = Number(at);
      cells.push(`<div class="cell branchcell" style="grid-row:${i + 3};grid-column:${lanes.length + 1}" id="c-b${i}">${bs.map((b) => `<button type="button" class="branch hot" data-b="${b.key}"><b>${esc(b.name)}</b><span>${esc(b.st.at(-1).t)}</span></button>`).join("")}</div>`);
      arrows.push({ a: "s" + i, b: "b" + i, side: true, branch: true });
    }
  }
  const nCol = lanes.length + (branches.length ? 1 : 0), grid = $("flowgrid");
  grid.style.gridTemplateColumns = `repeat(${lanes.length}, minmax(158px, 1fr))` + (branches.length ? " minmax(190px, 1.1fr)" : "");
  grid.style.minWidth = lanes.length * 158 + (branches.length ? 190 : 0) + "px";
  grid.innerHTML = `<svg class="wires" aria-hidden="true"></svg>` +
    lanes.map((l, i) => `<div class="lanebg${i % 2 ? " alt" : ""}" style="grid-column:${i + 1};grid-row:1 / ${list.length + 4}"></div><div class="lanehead" style="grid-column:${i + 1};grid-row:1">${esc(laneName(l))}</div>`).join("") +
    (branches.length ? `<div class="lanehead br" style="grid-column:${nCol};grid-row:1">Tình huống khác</div>` : "") + cells.join("");
  flow.arrows = arrows;
  grid.parentElement.scrollTo(0, 0);
  grid.parentElement.scrollLeft = $("c-start").offsetLeft - grid.parentElement.clientWidth / 2 + $("c-start").clientWidth / 2;
  drawWires();

  const last = list.findLast((s) => s.l), alone = isMain ? others.filter((o) => o.at === 0) : [];
  $("flownote").innerHTML = (last ? `<p class="lesson"><strong>Ghi nhớ</strong> · ${esc(last.l)}</p>` : "") + (alone.length ? `<p>Nghiệp vụ này còn có luồng riêng, khác từ bước đầu tiên. Xem ${alone.map((o) => `<a href="#quy-trinh/${v.id}/${o.key}">${esc(o.name)}</a>`).join(", ")}.</p>` : "");

  hotspots(grid, (el) => {
    if (el.dataset.b) {
      const b = branches.find((x) => x.key === el.dataset.b);
      return `<h3>${esc(b.name)}</h3><p>Khác luồng chính từ bước ${esc(main[Math.min(b.at, main.length - 1)].id)}.</p><ol class="mini">${b.st.slice(b.at).map((s) => `<li><b>${s.id}</b> ${esc(s.t)}</li>`).join("")}</ol><p class="act">Bấm để vẽ đầy đủ nhánh này</p>`;
    }
    const s = list[el.dataset.i], data = (x, h) => `<div data-proto="${x[0]}"><h4>${h}: ${esc(x[1])}</h4><pre class="mono">${esc(x[2])}</pre></div>`;
    return `<p class="where">Bước ${s.id} · ${CODE[s.fn][0].startsWith(NODE[s.n]) ? "" : esc(nodeName(s.n)) + " · "}${esc(CODE[s.fn][0])}</p><h3>${esc(s.t)}</h3><p>${esc(s.d)}</p>
      <dl class="kv"><dt>${fnName(s.fn).includes("(") ? "Hàm" : "Nội dung"}</dt><dd><code>${esc(fnName(s.fn))}</code></dd><dt>Ngữ cảnh</dt><dd>${esc(s.by)}</dd></dl>
      ${data(s.in, "Vào")}${data(s.out, "Ra")}<p class="act">Mở bước này trong mô phỏng</p>`;
  }, (el) => openHash(el.dataset.b ? `quy-trinh/${v.id}/${el.dataset.b}` : `nv${v.id}/${flow.sc}/${el.dataset.i}`));
}

/* Vẽ mũi tên theo vị trí thật của các khối, gọi lại khi đổi kích thước */
function drawWires() {
  const grid = $("flowgrid"), svg = grid.querySelector(".wires");
  if (!svg || !grid.offsetWidth) return;
  const g = grid.getBoundingClientRect();
  const box = (id) => { const b = $("c-" + id).firstElementChild.getBoundingClientRect(); return { l: b.left - g.left, r: b.right - g.left, t: b.top - g.top, b: b.bottom - g.top, x: (b.left + b.right) / 2 - g.left, y: (b.top + b.bottom) / 2 - g.top }; };
  svg.setAttribute("width", g.width); svg.setAttribute("height", g.height);
  const head = (x, y, dir) => ({ d: `M${x - 6} ${y - 8}L${x} ${y}L${x + 6} ${y - 8}`, r: `M${x - 8} ${y - 6}L${x} ${y}L${x - 8} ${y + 6}`, l: `M${x + 8} ${y - 6}L${x} ${y}L${x + 8} ${y + 6}` }[dir]);
  svg.innerHTML = flow.arrows.map((w) => {
    const a = box(w.a), b = box(w.b);
    let d, h;
    if (w.side) {
      const right = b.x > a.x, y = w.branch ? a.b - 12 : (w.a[0] === "s" ? a : b).y, x1 = right ? a.r : a.l, x2 = right ? b.l : b.r;
      if (w.branch) {
        const y2 = Math.max(b.t + 12, Math.min(b.b - 12, y)), xm = x2 - 20;
        d = y2 === y ? `M${x1} ${y}H${x2}` : `M${x1} ${y}H${xm}V${y2}H${x2}`; h = head(x2, y2, "r");
      } else { d = `M${x1} ${y}H${x2}`; h = head(x2, y, right ? "r" : "l"); }
    } else {
      const ym = b.t - 16;
      d = Math.abs(a.x - b.x) < 1 ? `M${a.x} ${a.b}V${b.t}` : `M${a.x} ${a.b}V${ym}H${b.x}V${b.t}`; h = head(b.x, b.t, "d");
    }
    return `<g class="wire${w.lost ? " lost" : ""}${w.branch ? " branch" : ""}${w.side && !w.branch ? " data" : ""}" data-proto="${w.proto || ""}"><path d="${d}"/><path class="head" d="${h}"/></g>`;
  }).join("");
}

/* ===== Điều hướng ===== */
function updateSelection() {
  rebuild();
  const record = nv.id === 7 ? "/-1/" + $("in-record").value : "";
  history.replaceState(null, "", "#nv" + nv.id + "/" + $("scenario").value + record);
}
function syncLinks() {
  const suffix = nv.id + "/" + $("scenario").value;
  $("nav-quy-trinh").href = $("toflow").href = "#quy-trinh/" + suffix;
  $("nav-mo-phong").href = "#nv" + suffix;
}
const TABS = ["phan-tich", "mo-hinh", "quy-trinh", "mo-phong"];
function openHash(h) { if (location.hash === "#" + h) route(); else location.hash = h; }
function route() {
  Pop.hide();
  const parts = location.hash.slice(1).split("/"), sim = parts[0].match(/^nv(\d+)$/);
  const tab = sim || parts[0] === "mo-phong" ? "mo-phong" : TABS.includes(parts[0]) ? parts[0] : "phan-tich";
  const changed = $("tab-" + tab).hidden;
  for (const t of TABS) {
    $("tab-" + t).hidden = t !== tab;
    const a = $("nav-" + t);
    t === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  if (tab !== "mo-phong" && nv) pause();
  if (tab === "mo-phong") {
    const id = sim ? Number(sim[1]) : nv ? nv.id : 9;
    if (!nv || nv.id !== id) loadNV(id);
    const scenario = nv.scenarios.find(([sc]) => sc === parts[1]) || nv.scenarios[0];
    const sampleIndex = Number(parts[3]);
    if (nv.id === 7 && SAMPLE.readings[sampleIndex]) $("in-record").value = sampleIndex;
    if (scenario && ($("scenario").value !== scenario[0] || parts.length > 2)) {
      $("scenario").value = scenario[0];
      rebuild();
    } else render(false);
    if (scenario && parts[2] !== undefined) manual(Number(parts[2]), true);
    syncLinks();
    flow.id = nv.id;
  }
  if (tab === "quy-trinh") {
    const id = Number(parts[1]) || flow.id;
    flow.id = NVS.some((n) => n.id === id) ? id : 9; flow.sc = parts[2] || null;
    renderFlow();
    $("nav-quy-trinh").href = "#quy-trinh/" + flow.id;
    $("nav-mo-phong").href = "#nv" + flow.id + "/" + flow.sc;
  }
  document.title = tab === "mo-phong" ? `Mô phỏng NV${nv.id}: ${nv.title}` : tab === "quy-trinh" ? `Quy trình NV${flow.id}` : { "phan-tich": "Phân tích cửa tự động và đèn IoT", "mo-hinh": "Mô hình cửa tự động và đèn IoT" }[tab];
  if (changed) scrollTo(0, 0);
}

function startApp() {
  $("diagram").innerHTML = diagramMarkup(false);
  $("flowkeys").innerHTML = "<li><i></i>Thứ tự xử lý</li>" + keys();
  initSim();
  renderAnalysis();
  renderModel();
  $("flownv").innerHTML = $("nv").innerHTML;
  $("flownv").onchange = () => openHash("quy-trinh/" + $("flownv").value);
  $("pop").addEventListener("pointerenter", () => clearTimeout(Pop.timer));
  $("pop").addEventListener("pointerleave", () => Pop.later());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") Pop.hide(); });
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".hot, #pop")) Pop.hide(); });
  addEventListener("scroll", (e) => { if (e.target !== $("pop")) Pop.hide(); }, { passive: true, capture: true });
  new ResizeObserver(drawWires).observe($("flowgrid"));
  addEventListener("hashchange", route);
  route();
}
