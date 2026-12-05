// =====================================================
//   ☁️ Sincronización entre dispositivos (GitHub Gist privado)
//   Los datos viven en un gist secreto de tu cuenta: malla-planner.json
// =====================================================

const Sync = (() => {
  const FILE = "malla-planner.json";
  const API = "https://api.github.com";
  const TOKEN_URL = "https://github.com/settings/tokens/new?scopes=gist&description=Malla%20Planner";

  let hooks = null;
  let meta = loadMeta();
  let timer = null;
  let busy = false;
  let pending = false;
  let status = meta.token ? "idle" : "off";
  let lastError = "";

  // ---------- almacenamiento local ----------
  function loadMeta() {
    try { return JSON.parse(localStorage.getItem("syncMeta") || "{}") || {}; } catch { return {}; }
  }
  function saveMeta() {
    try { localStorage.setItem("syncMeta", JSON.stringify(meta)); } catch { /* ignorar */ }
  }
  function localTs() { return Number(localStorage.getItem("stateUpdatedAt")) || 0; }
  function setLocalTs(t) { try { localStorage.setItem("stateUpdatedAt", String(t)); } catch { /* ignorar */ } }

  function info() {
    return { connected: !!meta.token, status, lastError, lastSync: meta.lastSync || 0 };
  }
  function setStatus(s, err = "") {
    status = s;
    lastError = err;
    updateButton();
    if (hooks && hooks.onStatus) hooks.onStatus(info());
    if (dialogOpen()) renderDialog();
  }

  // ---------- API de GitHub ----------
  async function gh(path, opts = {}) {
    const headers = { Accept: "application/vnd.github+json", Authorization: "Bearer " + meta.token };
    if (opts.body) headers["Content-Type"] = "application/json";
    const res = await fetch(API + path, { cache: "no-store", ...opts, headers });
    if (res.status === 401) {
      const e = new Error("El token no es válido o ya venció.");
      e.code = "auth";
      throw e;
    }
    if (!res.ok) {
      const e = new Error("GitHub respondió " + res.status + ".");
      e.status = res.status;
      throw e;
    }
    return res.json();
  }

  async function findGist() {
    for (let page = 1; page <= 3; page++) {
      const list = await gh(`/gists?per_page=100&page=${page}`);
      const g = list.find(x => x.files && x.files[FILE]);
      if (g) return g.id;
      if (list.length < 100) break;
    }
    return null;
  }

  async function readGist(id) {
    const g = await gh("/gists/" + id);
    const f = g.files && g.files[FILE];
    if (!f) return null;
    const text = f.truncated ? await (await fetch(f.raw_url)).text() : f.content;
    try { return JSON.parse(text); } catch { return null; }
  }

  async function writeGist(payload) {
    const body = JSON.stringify({
      description: "Malla Planner — datos",
      files: { [FILE]: { content: JSON.stringify(payload) } }
    });
    if (meta.gistId) {
      await gh("/gists/" + meta.gistId, { method: "PATCH", body });
    } else {
      const g = await gh("/gists", { method: "POST", body: JSON.stringify({ ...JSON.parse(body), public: false }) });
      meta.gistId = g.id;
      saveMeta();
    }
  }

  // ---------- sincronización ----------
  function payloadNow() {
    return { ...hooks.getState(), updatedAt: localTs() || Date.now() };
  }

  async function sync() {
    if (!meta.token || !hooks) return;
    if (busy) { pending = true; return; }
    busy = true;
    setStatus("syncing");
    try {
      if (!meta.gistId) meta.gistId = await findGist();
      let remote = null;
      if (meta.gistId) {
        try { remote = await readGist(meta.gistId); }
        catch (e) { if (e.status === 404) { meta.gistId = null; } else throw e; }
      }
      const lts = localTs();
      if (!remote) {
        if (!lts) setLocalTs(Date.now());
        await writeGist(payloadNow());
      } else if ((remote.updatedAt || 0) > lts) {
        hooks.applyState(remote);
        setLocalTs(remote.updatedAt || Date.now());
      } else if ((remote.updatedAt || 0) < lts) {
        await writeGist(payloadNow());
      }
      meta.lastSync = Date.now();
      saveMeta();
      setStatus("ok");
    } catch (e) {
      if (e.code === "auth") setStatus("auth", e.message);
      else setStatus(navigator.onLine === false ? "offline" : "error", e.message || "Error de red.");
    } finally {
      busy = false;
      if (pending) { pending = false; sync(); }
    }
  }

  // Llamar cada vez que el usuario cambia algo
  function touch() {
    setLocalTs(Date.now());
    if (!meta.token) return;
    clearTimeout(timer);
    timer = setTimeout(sync, 1200);
  }

  async function connect(token) {
    token = String(token || "").trim();
    if (!token) return false;
    meta = { token };
    saveMeta();
    await sync();
    if (status === "auth") { meta = {}; saveMeta(); setStatus("off"); return false; }
    return status === "ok";
  }

  function disconnect() {
    meta = {};
    saveMeta();
    clearTimeout(timer);
    setStatus("off");
  }

  // ---------- copia manual ----------
  function exportFile() {
    const blob = new Blob([JSON.stringify(payloadNow(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "malla-planner-copia.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importFile(file) {
    let obj;
    try { obj = JSON.parse(await file.text()); } catch { return "El archivo no es válido."; }
    if (!obj || !Array.isArray(obj.completed) || typeof obj.plan !== "object") return "No parece una copia de esta página.";
    hooks.applyState(obj);
    touch();
    return "";
  }

  // ---------- interfaz ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function updateButton() {
    if (typeof document === "undefined") return;
    const b = document.getElementById("syncBtn");
    if (!b) return;
    const labels = {
      off: "☁️ Sincronizar", idle: "☁️ Sincronizar", syncing: "☁️ Sincronizando…",
      ok: "☁️ Guardado ✓", error: "☁️ Sin conexión con la nube", offline: "☁️ Sin internet",
      auth: "☁️ Reconectar"
    };
    b.textContent = labels[status] || labels.off;
    b.dataset.state = status;
  }

  function dialogOpen() {
    const d = typeof document !== "undefined" && document.getElementById("sync-dialog");
    return !!(d && d.open);
  }

  function renderDialog() {
    const d = document.getElementById("sync-dialog");
    if (!d) return;
    d.innerHTML = "";
    const box = el("div", "sd-box");
    const close = el("button", "icon-btn sd-close", "✖");
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar");
    close.onclick = () => d.close();
    box.appendChild(close);

    box.appendChild(el("h3", "", "Guardar en la nube"));

    if (!meta.token) {
      box.appendChild(el("p", "", "Tus datos se guardan en un Gist privado de tu cuenta de GitHub. Conecta cada dispositivo una sola vez y siempre verás lo último que modificaste."));
      const ol = el("ol", "sd-steps");
      const li1 = el("li");
      li1.appendChild(document.createTextNode("Abre "));
      const a = el("a", "", "crear token de GitHub");
      a.href = TOKEN_URL;
      a.target = "_blank";
      a.rel = "noopener";
      li1.appendChild(a);
      li1.appendChild(document.createTextNode(", elige que no venza, baja y pulsa «Generate token»."));
      ol.appendChild(li1);
      ol.appendChild(el("li", "", "Copia el token (empieza con ghp_)."));
      ol.appendChild(el("li", "", "Pégalo aquí y pulsa Conectar."));
      box.appendChild(ol);

      const input = el("input", "sd-input");
      input.type = "password";
      input.placeholder = "Pega tu token aquí";
      input.autocomplete = "off";
      box.appendChild(input);

      const msg = el("p", "sd-msg");
      if (lastError) msg.textContent = lastError;
      box.appendChild(msg);

      const go = el("button", "sd-btn primary", status === "syncing" ? "Conectando…" : "Conectar");
      go.type = "button";
      go.disabled = status === "syncing";
      go.onclick = async () => {
        msg.textContent = "";
        const ok = await connect(input.value);
        if (!ok && status !== "ok") { lastError = lastError || "No pude conectar. Revisa el token."; renderDialog(); }
      };
      box.appendChild(go);
      box.appendChild(el("p", "sd-note", "El token se queda solo en este navegador. No lo compartas ni lo subas al repositorio."));
    } else {
      const states = {
        ok: "Todo guardado ✓", syncing: "Sincronizando…", idle: "Conectado",
        error: "No se pudo sincronizar", offline: "Sin internet: se guardará al volver la conexión",
        auth: "El token ya no sirve: desconecta y vuelve a conectar"
      };
      box.appendChild(el("p", "sd-status " + status, states[status] || "Conectado"));
      if (lastError && status !== "ok") box.appendChild(el("p", "sd-msg", lastError));
      if (meta.lastSync) box.appendChild(el("p", "sd-note", "Última sincronización: " + new Date(meta.lastSync).toLocaleString("es")));

      const row = el("div", "sd-row");
      const now = el("button", "sd-btn primary", "Sincronizar ahora");
      now.type = "button";
      now.onclick = sync;
      const off = el("button", "sd-btn", "Desconectar este dispositivo");
      off.type = "button";
      off.onclick = () => { if (confirm("¿Desconectar este dispositivo? Tus datos en la nube no se borran.")) disconnect(); };
      row.appendChild(now);
      row.appendChild(off);
      box.appendChild(row);
    }

    box.appendChild(el("h4", "sd-sub", "Copia manual"));
    const row2 = el("div", "sd-row");
    const ex = el("button", "sd-btn", "Descargar copia");
    ex.type = "button";
    ex.onclick = exportFile;
    const lab = el("label", "sd-btn", "Cargar copia");
    const file = el("input");
    file.type = "file";
    file.accept = "application/json,.json";
    file.hidden = true;
    file.onchange = async () => {
      if (!file.files[0]) return;
      const err = await importFile(file.files[0]);
      if (err) alert(err); else d.close();
    };
    lab.appendChild(file);
    row2.appendChild(ex);
    row2.appendChild(lab);
    box.appendChild(row2);

    d.appendChild(box);
  }

  function openDialog() {
    const d = document.getElementById("sync-dialog");
    if (!d) return;
    renderDialog();
    if (!d.open) d.showModal();
    if (meta.token) sync();
  }

  function init(h) {
    hooks = h;
    const b = document.getElementById("syncBtn");
    if (b) b.onclick = openDialog;
    const d = document.getElementById("sync-dialog");
    if (d) d.addEventListener("click", e => { if (e.target === d) d.close(); });
    updateButton();
    window.addEventListener("online", () => sync());
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
    sync();
  }

  return { init, touch, sync, connect, disconnect, openDialog, _info: info };
})();
