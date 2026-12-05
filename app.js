// =====================================================
//   🌸 Malla Curricular Rosita — Planner
// =====================================================

const STATUS_ICON = { completed: "✓", inprogress: "▶", available: "○", locked: "🔒" };
const STATUS_LABEL = { completed: "Cursada", inprogress: "Cursando", available: "Disponible", locked: "Bloqueada" };
const CAREERS = { bioingenieria: "Bioingeniería", cienciadatos: "Ciencia de Datos" };

// "Mi plan" ahora guarda solo códigos. La versión anterior (objetos) queda
// intacta en "userPlan" por si hace falta volver atrás.
const PLAN_KEY = "userPlanV2";
const LEGACY_PLAN_KEY = "userPlan";

// =====================================================
//              ALMACENAMIENTO
// =====================================================

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    const v = JSON.parse(raw);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ }
}

function saveProgress() {
  writeJSON("completedCourses", [...completed]);
  writeJSON("inProgressCourses", [...inProgress]);
}

function savePlan() {
  writeJSON(PLAN_KEY, userPlan);
}

// =====================================================
//              ESTADO GLOBAL
// =====================================================

let data = {};
let courseIndex = new Map(); // código -> materia (unificada entre carreras)
let completed = new Set(readJSON("completedCourses", []));
let inProgress = new Set(readJSON("inProgressCourses", []));
let userPlan = {};
let dragData = null;

let mode = "bioingenieria";
try {
  const m = localStorage.getItem("viewMode");
  if (m === "bioingenieria" || m === "cienciadatos" || m === "miplan") mode = m;
} catch { /* ignorar */ }

const $ = id => document.getElementById(id);

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function semNum(sem) {
  return parseInt((String(sem).match(/\d+/) || ["0"])[0], 10);
}

function sortedSems() {
  return Object.keys(userPlan).sort((a, b) => semNum(a) - semNum(b));
}

function normalize(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// =====================================================
//              CARGA INICIAL
// =====================================================

async function load() {
  try {
    data = await fetch("curricula.json").then(r => r.json());
  } catch (err) {
    $("app").appendChild(h("p", "empty-msg",
      "No pude cargar curricula.json. Abre la página publicada o usa un servidor local."));
    return;
  }

  buildIndex();
  initPlan();
  bindUI();
  render();
}

// Une las materias de ambas carreras en una sola lista, sin repetir códigos.
// Si una materia compartida tiene prerrequisitos distintos en cada carrera,
// se guardan todas las versiones en prereqAlts y basta con cumplir una.
function buildIndex() {
  courseIndex = new Map();
  for (const key of Object.keys(CAREERS)) {
    const career = data[key];
    if (!career) continue;
    for (const sem in career) {
      for (const c of career[sem]) {
        const pre = c.prereq || [];
        const prev = courseIndex.get(c.code);
        if (!prev) {
          courseIndex.set(c.code, { ...c, prereq: pre, prereqAlts: [pre] });
        } else {
          const k = JSON.stringify([...pre].sort());
          if (!prev.prereqAlts.some(a => JSON.stringify([...a].sort()) === k)) prev.prereqAlts.push(pre);
        }
      }
    }
  }
}

function getAllCourses() { return [...courseIndex.values()]; }
function findCourse(code) { return courseIndex.get(code) || null; }

// =====================================================
//              PLAN PERSONAL
// =====================================================

function emptyPlan() {
  const p = {};
  for (let i = 1; i <= 8; i++) p[`Semestre ${i}`] = [];
  return p;
}

function initPlan() {
  let saved = readJSON(PLAN_KEY, null);
  if (!saved) saved = readJSON(LEGACY_PLAN_KEY, null);

  if (!saved || typeof saved !== "object") {
    userPlan = emptyPlan();
    preloadCompleted();
  } else {
    userPlan = {};
    const seen = new Set();
    for (const sem of Object.keys(saved)) {
      if (/^Semestre 0/.test(sem)) continue; // formato muy antiguo
      const codes = [];
      for (const item of Array.isArray(saved[sem]) ? saved[sem] : []) {
        const code = typeof item === "string" ? item : item && item.code;
        if (code && courseIndex.has(code) && !seen.has(code)) {
          seen.add(code);
          codes.push(code);
        }
      }
      userPlan[sem] = codes;
    }
  }
  savePlan();
}

function preloadCompleted() {
  const cursadas = [
    "026745", "027413",
    "001449", "032683", "033518", "033698", "033514",
    "015962", "001299", "001290", "033699", "033515",
    "001432", "030890", "004196", "033700", "033704",
    "001505"
  ];
  cursadas.forEach(code => completed.add(code));
  saveProgress();
}

function plannedMap() {
  const m = new Map();
  for (const sem in userPlan) userPlan[sem].forEach(code => m.set(code, sem));
  return m;
}

function moveCourse(code, toSem) {
  if (!userPlan[toSem] || !courseIndex.has(code)) return;
  if (userPlan[toSem].includes(code)) return;
  for (const s in userPlan) userPlan[s] = userPlan[s].filter(x => x !== code);
  userPlan[toSem].push(code);
  savePlan();
  render();
}

function removeCourse(code, sem) {
  if (!userPlan[sem]) return;
  userPlan[sem] = userPlan[sem].filter(x => x !== code);
  savePlan();
  render();
}

function addSemester() {
  const nums = Object.keys(userPlan).map(semNum);
  const n = (nums.length ? Math.max(...nums) : 0) + 1;
  userPlan[`Semestre ${n}`] = [];
  savePlan();
  render();
}

function removeSemester(sem) {
  if (!confirm(`¿Eliminar ${sem}?`)) return;
  delete userPlan[sem];
  savePlan();
  render();
}

// =====================================================
//              ESTADOS DE LAS MATERIAS
// =====================================================

function canTake(course) {
  const alts = course.prereqAlts || [course.prereq || []];
  return alts.some(list => list.every(p => completed.has(p)));
}

function statusOf(c) {
  if (completed.has(c.code)) return "completed";
  if (inProgress.has(c.code)) return "inprogress";
  return canTake(c) ? "available" : "locked";
}

function applyStatus(code, st) {
  completed.delete(code);
  inProgress.delete(code);
  if (st === "completed") completed.add(code);
  else if (st === "inprogress") inProgress.add(code);
}

function setStatus(code, st) {
  applyStatus(code, st);
  saveProgress();
}

function setSemesterStatus(sem, st) {
  (userPlan[sem] || []).forEach(code => applyStatus(code, st));
  saveProgress();
  render();
}

function nameOf(code) {
  const c = courseIndex.get(code);
  return c ? c.name : code;
}

function prereqText(c) {
  const alts = c.prereqAlts || [c.prereq || []];
  if (alts.some(l => l.length === 0)) return "Sin prerrequisitos";
  return "Requiere: " + alts.map(l => l.map(nameOf).join(" + ")).join("  o  ");
}

// Prerrequisitos que faltan (de la versión más cercana a cumplirse)
function missingPrereqs(c) {
  const alts = c.prereqAlts || [c.prereq || []];
  let best = null;
  for (const list of alts) {
    const miss = list.filter(p => !completed.has(p));
    if (best === null || miss.length < best.length) best = miss;
  }
  return best || [];
}

// =====================================================
//              CRÉDITOS Y AVANCE
// =====================================================

// Agrupa las materias que son alternativas entre sí (altGroup): cuentan como una.
function slotsOf(list) {
  const slots = [];
  const groups = new Map();
  for (const c of list) {
    if (c.altGroup) {
      if (!groups.has(c.altGroup)) {
        const s = [];
        groups.set(c.altGroup, s);
        slots.push(s);
      }
      groups.get(c.altGroup).push(c);
    } else {
      slots.push([c]);
    }
  }
  return slots;
}

function slotStatus(slot) {
  if (slot.some(c => completed.has(c.code))) return "completed";
  if (slot.some(c => inProgress.has(c.code))) return "inprogress";
  return "none";
}

function creditsOf(list) {
  return slotsOf(list).reduce((sum, slot) => sum + (slot[0].credits || 0), 0);
}

function semesterState(list) {
  const sts = slotsOf(list).map(slotStatus);
  if (!sts.length) return "empty";
  if (sts.every(s => s === "completed")) return "done";
  if (sts.some(s => s === "inprogress")) return "current";
  return "planned";
}

function careerStats(career) {
  const s = { total: 0, done: 0, doing: 0, nTotal: 0, nDone: 0, nDoing: 0 };
  for (const sem in career) {
    for (const slot of slotsOf(career[sem])) {
      const cr = slot[0].credits || 0;
      s.total += cr;
      s.nTotal++;
      const st = slotStatus(slot);
      if (st === "completed") { s.done += cr; s.nDone++; }
      else if (st === "inprogress") { s.doing += cr; s.nDoing++; }
    }
  }
  return s;
}

// =====================================================
//              RENDER
// =====================================================

function render() {
  const app = $("app");
  app.innerHTML = "";

  document.querySelectorAll("#tabs button").forEach(b => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
  $("layout").classList.toggle("plan-mode", mode === "miplan");

  renderSummary();

  if (mode === "miplan") {
    renderCatalog();
    displayPlan();
    return;
  }
  if (data[mode]) displaySemesters(data[mode]);
}

function setMode(m) {
  mode = m;
  try { localStorage.setItem("viewMode", m); } catch { /* ignorar */ }
  closeMenu();
  render();
}

// ---------- Resumen ----------

function renderSummary() {
  const box = $("summary");
  box.innerHTML = "";
  const keys = mode === "miplan" ? Object.keys(CAREERS) : [mode];
  keys.forEach(k => { if (data[k]) box.appendChild(progressCard(CAREERS[k], careerStats(data[k]))); });
  if (mode === "miplan") box.appendChild(planCard());
}

function progressCard(title, s) {
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  const card = h("div", "sum-card");

  const head = h("h3");
  head.appendChild(h("span", "", title));
  head.appendChild(h("em", "", `${pct}%`));
  card.appendChild(head);

  const big = h("div", "big", `${s.done} `);
  big.appendChild(h("small", "", `/ ${s.total} créditos`));
  card.appendChild(big);

  const bar = h("div", "bar");
  const d = h("span", "done");
  d.style.width = (s.total ? (s.done / s.total) * 100 : 0) + "%";
  const g = h("span", "doing");
  g.style.width = (s.total ? (s.doing / s.total) * 100 : 0) + "%";
  bar.appendChild(d);
  bar.appendChild(g);
  card.appendChild(bar);

  const porCursar = s.nTotal - s.nDone - s.nDoing;
  const doingTxt = s.nDoing ? `${s.nDoing} cursando (${s.doing} cr)` : "0 cursando";
  card.appendChild(h("div", "sub", `${s.nDone} cursadas · ${doingTxt} · ${porCursar} por cursar`));
  return card;
}

function planCard() {
  const courses = Object.values(userPlan).flat().map(findCourse).filter(Boolean);
  const credits = courses.reduce((sum, c) => sum + (c.credits || 0), 0);
  const nDoing = courses.filter(c => inProgress.has(c.code)).length;
  const nDone = courses.filter(c => completed.has(c.code)).length;

  const card = h("div", "sum-card");
  const head = h("h3");
  head.appendChild(h("span", "", "En tu plan"));
  head.appendChild(h("em", "", `${Object.keys(userPlan).length} semestres`));
  card.appendChild(head);

  const big = h("div", "big", `${courses.length} materias `);
  big.appendChild(h("small", "", `· ${credits} créditos`));
  card.appendChild(big);

  card.appendChild(h("div", "sub", `${nDone} cursadas · ${nDoing} cursando · ${courses.length - nDone - nDoing} por cursar`));
  return card;
}

// ---------- Catálogo ----------

function renderCatalog() {
  const box = $("catalog-courses");
  if (!box) return;
  const scroll = box.scrollTop;
  box.innerHTML = "";

  const filter = $("catalogFilter").value || "all";
  const q = normalize($("catalogSearch").value || "");
  const planned = plannedMap();

  const list = getAllCourses().filter(c => {
    const st = statusOf(c);
    if (filter === "available" && st !== "available") return false;
    if (filter === "inprogress" && st !== "inprogress") return false;
    if (filter === "completed" && st !== "completed") return false;
    if (filter === "locked" && st !== "locked") return false;
    if (filter === "notplanned" && planned.has(c.code)) return false;
    if (q && !normalize(`${c.name} ${c.code}`).includes(q)) return false;
    return true;
  });

  $("catalogCount").textContent = `${list.length} materias`;

  if (!list.length) {
    box.appendChild(h("div", "empty-msg", "No hay materias con ese filtro."));
    return;
  }
  list.forEach(c => box.appendChild(renderCourse(c, { catalog: true, plannedIn: planned.get(c.code) || null })));
  box.scrollTop = scroll;
}

// ---------- Semestres ----------

function displaySemesters(career) {
  const app = $("app");
  for (const sem in career) app.appendChild(buildSemester(sem, career[sem], false));
}

function displayPlan() {
  const app = $("app");
  for (const sem of sortedSems()) {
    const list = userPlan[sem].map(findCourse).filter(Boolean);
    app.appendChild(buildSemester(sem, list, true));
  }
  const btn = h("button", "add-sem", "➕ Agregar semestre");
  btn.type = "button";
  btn.onclick = addSemester;
  app.appendChild(btn);
}

function buildSemester(sem, list, editable) {
  const state = semesterState(list);
  const box = h("div", "semester" + (state === "done" ? " done" : state === "current" ? " current" : ""));
  box.dataset.sem = sem;

  if (editable) {
    box.ondragover = e => { e.preventDefault(); box.classList.add("dragover"); };
    box.ondragleave = e => { if (!box.contains(e.relatedTarget)) box.classList.remove("dragover"); };
    box.ondrop = e => {
      e.preventDefault();
      box.classList.remove("dragover");
      if (dragData) moveCourse(dragData.code, sem);
      dragData = null;
    };
  }

  const head = h("div", "sem-head");
  head.appendChild(h("h2", "", sem));
  head.appendChild(h("span", "chip cr", `${creditsOf(list)} cr`));

  const badges = { done: "Cursado ✓", current: "En curso", planned: editable ? "Planeado" : null };
  if (badges[state]) head.appendChild(h("span", `badge ${state}`, badges[state]));

  if (editable) {
    const del = h("button", "icon-btn", "🗑️");
    del.type = "button";
    del.title = "Eliminar semestre";
    del.setAttribute("aria-label", `Eliminar ${sem}`);
    del.onclick = () => removeSemester(sem);
    head.appendChild(del);

    if (list.length) {
      const tools = h("div", "sem-tools");
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", "Marcar todo el semestre");
      [
        ["", "Marcar todo el semestre…"],
        ["inprogress", "▶ Todas cursando"],
        ["completed", "✓ Todas cursadas"],
        ["none", "○ Todas pendientes"]
      ].forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      });
      sel.onchange = () => { if (sel.value) setSemesterStatus(sem, sel.value); };
      tools.appendChild(sel);
      head.appendChild(tools);
    }
  }
  box.appendChild(head);

  if (editable && !list.length) {
    box.appendChild(h("div", "sem-empty", "Arrastra materias aquí o usa «Agregar a…» en el catálogo"));
  }
  list.forEach(c => box.appendChild(renderCourse(c, { sem, editable })));
  return box;
}

// ---------- Materia ----------

function renderCourse(c, { sem = null, editable = false, catalog = false, plannedIn = null } = {}) {
  const st = statusOf(c);
  const el = h("div", `course ${st}`);
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.dataset.code = c.code;
  el.title = prereqText(c);

  el.appendChild(h("span", "c-icon", STATUS_ICON[st]));

  const main = h("div", "c-main");
  main.appendChild(h("div", "c-name", c.name));

  const meta = h("div", "c-meta");
  if (/^\d+$/.test(c.code)) meta.appendChild(h("span", "chip", c.code));
  meta.appendChild(h("span", "chip cr", `${c.credits || 0} cr`));
  if (st === "completed" || st === "inprogress") meta.appendChild(h("span", `chip st-${st}`, STATUS_LABEL[st]));
  if (plannedIn) meta.appendChild(h("span", "chip plan", `📌 ${plannedIn}`));
  main.appendChild(meta);

  if (st === "locked") {
    const miss = missingPrereqs(c);
    if (miss.length) main.appendChild(h("div", "c-hint", "Falta: " + miss.map(nameOf).join(", ")));
  }
  if (c.note) main.appendChild(h("div", "c-note", c.note));
  el.appendChild(main);

  const actions = h("div", "c-actions");

  if (editable && sem) {
    const x = h("button", "icon-btn", "✖");
    x.type = "button";
    x.title = "Quitar del plan";
    x.setAttribute("aria-label", `Quitar ${c.name} del plan`);
    x.onclick = e => { e.stopPropagation(); removeCourse(c.code, sem); };
    actions.appendChild(x);
  }

  if (catalog) {
    const sel = h("select", "add-sel");
    sel.setAttribute("aria-label", `Agregar ${c.name} al plan`);
    const first = document.createElement("option");
    first.value = "";
    first.textContent = plannedIn ? "↪ Mover a…" : "＋ Agregar a…";
    sel.appendChild(first);
    sortedSems().forEach(s => {
      const o = document.createElement("option");
      o.value = s;
      o.textContent = s;
      sel.appendChild(o);
    });
    sel.onclick = e => e.stopPropagation();
    sel.onchange = () => { if (sel.value) moveCourse(c.code, sel.value); };
    actions.appendChild(sel);
  }
  if (actions.childNodes.length) (catalog ? main : el).appendChild(actions);

  // Arrastrar y soltar (escritorio)
  if (catalog || (editable && sem)) {
    el.draggable = true;
    el.ondragstart = e => {
      dragData = { code: c.code };
      try {
        e.dataTransfer.setData("text/plain", c.code);
        e.dataTransfer.effectAllowed = "move";
      } catch { /* ignorar */ }
      el.classList.add("dragging");
    };
    el.ondragend = () => { el.classList.remove("dragging"); dragData = null; };
  }

  // Cambiar estado
  el.onclick = e => {
    if (e.target.closest("button, select")) return;
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, c);
  };
  el.onkeydown = e => {
    if (e.target !== el) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      openMenu(r.left + 24, r.bottom - 8, c);
    }
  };

  return el;
}

// =====================================================
//              MENÚ DE ESTADO
// =====================================================

function openMenu(x, y, course) {
  const m = $("status-menu");
  m.innerHTML = "";
  m.appendChild(h("div", "sm-title", course.name));

  const cur = completed.has(course.code) ? "completed" : inProgress.has(course.code) ? "inprogress" : "none";
  [
    ["none", "○ Pendiente"],
    ["inprogress", "▶ Cursando"],
    ["completed", "✓ Cursada"]
  ].forEach(([st, label]) => {
    const b = h("button", st === cur ? "current" : "", label);
    b.type = "button";
    b.onclick = e => {
      e.stopPropagation();
      setStatus(course.code, st);
      closeMenu();
      render();
    };
    m.appendChild(b);
  });

  m.hidden = false;
  const left = Math.min(x, window.innerWidth - m.offsetWidth - 8);
  const top = Math.min(y, window.innerHeight - m.offsetHeight - 8);
  m.style.left = Math.max(8, left) + "px";
  m.style.top = Math.max(8, top) + "px";
}

function closeMenu() {
  const m = $("status-menu");
  if (m) m.hidden = true;
}

// =====================================================
//              EVENTOS
// =====================================================

function bindUI() {
  document.querySelectorAll("#tabs button").forEach(b => {
    b.onclick = () => setMode(b.dataset.mode);
  });
  $("catalogFilter").onchange = renderCatalog;
  $("catalogSearch").oninput = renderCatalog;

  document.addEventListener("click", closeMenu);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
  window.addEventListener("scroll", closeMenu, { passive: true });
  window.addEventListener("resize", closeMenu);
}

// START
load();
