// App de Treino Academia — site hospedado (Render), sem dependências.
// Contas/treinos/histórico ficam em data.json (senha só como hash scrypt).
// Sincronização com a planilha do Google: se GOOGLE_SERVICE_ACCOUNT_JSON
// estiver nas variáveis, grava direto via API do Sheets (sem senha na
// planilha). Sem isso, os registros ficam marcados como pendentes e podem
// ser lidos em /api/export com o SYNC_TOKEN.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const SHEET_ID = process.env.SHEET_ID || "1cR7P3OfPK4lbdRE1pHepbpxoIDUe040DhzbZztSW45w";
const DATA_FILE = path.join(__dirname, "data.json");
const PUBLIC = path.join(__dirname, "public");

let db = { users: [], sessions: [], workouts: [], events: [] };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))); } catch {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DATA_FILE);
  }, 150);
}

const nowBR = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const todayBR = () => new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

function hashPw(pw, salt) {
  return crypto.scryptSync(pw, salt, 64).toString("hex");
}
function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, profile: u.profile, favorites: u.favorites || [], custom: u.custom || [], createdAt: u.createdAt };
}
function addEvent(email, tipo, detalhe) {
  db.events.push({ data_hora: nowBR(), email_conta: email, tipo_evento: tipo, detalhe, origem: "site", synced: false });
}

// ---------- Google Sheets (conta de serviço, opcional) ----------
let sheetToken = null, sheetTokenExp = 0;
function serviceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try { return JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")); }
  catch { return null; }
}
async function getSheetToken() {
  const sa = serviceAccount();
  if (!sa) return null;
  if (sheetToken && Date.now() < sheetTokenExp - 60000) return sheetToken;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600,
  });
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + sig }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error("token sheets falhou");
  sheetToken = j.access_token; sheetTokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return sheetToken;
}
async function appendSheet(tab, rows) {
  const token = await getSheetToken();
  if (!token || !rows.length) return false;
  const range = encodeURIComponent(tab + "!A1");
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ values: rows }),
  });
  if (!res.ok) throw new Error("append " + tab + " " + res.status);
  return true;
}
let syncing = false;
async function syncSheet() {
  if (syncing || !serviceAccount()) return { ok: false, reason: "sem credencial da planilha" };
  syncing = true;
  try {
    const contas = db.users.filter((u) => !u.synced);
    if (contas.length && await appendSheet("Contas", contas.map((u) => [
      u.name, u.email, u.profile.sex === "feminino" ? "Feminino" : "Masculino",
      ({iniciante:"Iniciante",intermediario:"Intermediário",avancado:"Avançado"})[u.profile.level]||u.profile.level,
      u.profile.split.toUpperCase(),
      ({hipertrofia:"Ganhar massa",forca:"Força",emagrecimento:"Emagrecer",resistencia:"Resistência"})[u.profile.goal]||u.profile.goal,
      u.createdAt, nowBR(),
    ]))) contas.forEach((u) => (u.synced = true));
    const treinos = db.workouts.filter((w) => !w.synced);
    if (treinos.length && await appendSheet("Treinos", treinos.map((w) => [
      w.data, w.email, w.treino, w.grupo, w.exercicios, w.series, w.duracaoMin, w.obs || "", w.registradoEm,
    ]))) treinos.forEach((w) => (w.synced = true));
    const eventos = db.events.filter((e) => !e.synced);
    if (eventos.length && await appendSheet("Historico", eventos.map((e) => [
      e.data_hora, e.email_conta, e.tipo_evento, e.detalhe, e.origem,
    ]))) eventos.forEach((e) => (e.synced = true));
    save();
    return { ok: true };
  } catch (e) { console.error("sync planilha:", e.message); return { ok: false, reason: e.message }; }
  finally { syncing = false; }
}

// ---------- HTTP ----------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".ico": "image/x-icon" };
function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let s = ""; req.on("data", (c) => { s += c; if (s.length > 1e6) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { resolve({}); } });
  });
}
function sessionUser(req) {
  const cookie = req.headers.cookie || "";
  const m = cookie.match(/treino_session=([a-f0-9]+)/);
  if (!m) return null;
  const hash = crypto.createHash("sha256").update(m[1]).digest("hex");
  const s = db.sessions.find((x) => x.hash === hash && x.exp > Date.now());
  return s ? db.users.find((u) => u.id === s.userId) : null;
}
function startSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  db.sessions = db.sessions.filter((s) => s.exp > Date.now());
  db.sessions.push({ hash: crypto.createHash("sha256").update(token).digest("hex"), userId: user.id, exp: Date.now() + 90 * 864e5 });
  save();
  res.setHeader("set-cookie", `treino_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${90 * 86400}`);
}
const clean = (v, max = 120) => String(v || "").trim().slice(0, max);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (p === "/health") return send(res, 200, { ok: true, users: db.users.length, workouts: db.workouts.length, sheetSync: !!serviceAccount() });

    if (p === "/api/export") {
      const token = process.env.SYNC_TOKEN;
      if (!token || url.searchParams.get("token") !== token) return send(res, 401, { error: "não autorizado" });
      return send(res, 200, {
        contas: db.users.map((u) => ({ nome: u.name, email: u.email, perfil: u.profile, criado_em: u.createdAt, synced: !!u.synced })),
        treinos: db.workouts, historico: db.events,
      });
    }

    if (p === "/api/register" && req.method === "POST") {
      const b = await readBody(req);
      const name = clean(b.name, 80), email = clean(b.email).toLowerCase(), pw = String(b.password || "");
      if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: "Preencha nome e um e-mail válido." });
      if (pw.length < 6) return send(res, 400, { error: "A senha precisa de pelo menos 6 caracteres." });
      if (db.users.some((u) => u.email === email)) return send(res, 409, { error: "Esse e-mail já tem conta. Faça login." });
      const salt = crypto.randomBytes(16).toString("hex");
      const user = {
        id: crypto.randomUUID(), name, email, salt, pwHash: hashPw(pw, salt),
        profile: { sex: b.sex === "feminino" ? "feminino" : "masculino", level: "iniciante", goal: "hipertrofia", split: "abc" },
        favorites: [], custom: [], createdAt: nowBR(), synced: false,
      };
      db.users.push(user);
      addEvent(email, "conta_criada", name + " criou conta no site");
      startSession(res, user); save(); syncSheet();
      return send(res, 201, { user: publicUser(user) });
    }

    if (p === "/api/login" && req.method === "POST") {
      const b = await readBody(req);
      const email = clean(b.email).toLowerCase(), pw = String(b.password || "");
      const user = db.users.find((u) => u.email === email);
      if (!user || hashPw(pw, user.salt) !== user.pwHash) return send(res, 401, { error: "E-mail ou senha incorretos." });
      addEvent(email, "login", user.name + " entrou no site");
      startSession(res, user); save(); syncSheet();
      return send(res, 200, { user: publicUser(user) });
    }

    if (p === "/api/logout" && req.method === "POST") {
      res.setHeader("set-cookie", "treino_session=; Path=/; HttpOnly; Max-Age=0");
      return send(res, 200, { ok: true });
    }

    if (p.startsWith("/api/")) {
      const user = sessionUser(req);
      if (!user) return send(res, 401, { error: "Faça login para continuar." });
      if (p === "/api/me") {
        return send(res, 200, { user: publicUser(user), workouts: db.workouts.filter((w) => w.email === user.email).slice(-100).reverse() });
      }
      if (p === "/api/profile" && req.method === "POST") {
        const b = await readBody(req);
        for (const k of ["sex", "level", "goal", "split"]) if (b[k]) user.profile[k] = clean(b[k], 30);
        if (b.name) user.name = clean(b.name, 80);
        if (Array.isArray(b.favorites)) user.favorites = b.favorites.slice(0, 200).map((x) => clean(x, 60));
        if (Array.isArray(b.custom)) user.custom = b.custom.slice(0, 100);
        user.synced = false;
        addEvent(user.email, "perfil_atualizado", "Perfil/preferências atualizados");
        save(); syncSheet();
        return send(res, 200, { user: publicUser(user) });
      }
      if (p === "/api/workout" && req.method === "POST") {
        const b = await readBody(req);
        const w = {
          data: todayBR(), email: user.email, treino: clean(b.treino, 80), grupo: clean(b.grupo, 80),
          exercicios: Math.max(0, Math.min(100, +b.exercicios || 0)), series: Math.max(0, Math.min(500, +b.series || 0)),
          duracaoMin: Math.max(0, Math.min(600, Math.round(+b.duracaoMin || 0))), obs: clean(b.obs, 200),
          registradoEm: nowBR(), synced: false,
        };
        if (!w.treino) return send(res, 400, { error: "Treino sem nome." });
        db.workouts.push(w);
        addEvent(user.email, "treino_concluido", `${w.treino} — ${w.exercicios} exercícios, ${w.series} séries`);
        save(); syncSheet();
        return send(res, 201, { ok: true, workout: w });
      }
      if (p === "/api/sync" && req.method === "POST") return send(res, 200, await syncSheet());
      return send(res, 404, { error: "não encontrado" });
    }

    // estáticos / SPA
    let file = p === "/" ? "index.html" : p.slice(1);
    if (!/^[\w.\-]+$/.test(file)) file = "index.html";
    const fp = path.join(PUBLIC, file);
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || "application/octet-stream");
    }
    return send(res, 200, fs.readFileSync(path.join(PUBLIC, "index.html")), MIME[".html"]);
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: "Erro interno. Tente de novo." });
  }
});
server.listen(PORT, () => console.log("App de Treino Academia na porta", PORT));
