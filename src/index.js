// 팀 공용 템플릿 API: 자세 정보(관절 각도, 자세, 표시한 치료 부위)만 저장합니다. 사진·환자 정보는 받지 않습니다.
// GET    /api/templates        목록
// POST   /api/templates        저장  {author, t}
// DELETE /api/templates/:id    지우기(실제로는 숨김 처리라 D1에서 되살릴 수 있어요)
// 환경 변수 TEAM_PASSWORD(비밀)가 있으면 저장·지우기에 그 비밀번호가 필요합니다.
const MAX_BODY = 1500000;
let ready = false;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
async function init(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, site TEXT NOT NULL, name TEXT NOT NULL, author TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, deleted_by TEXT, deleted_at INTEGER)').run();
  ready = true;
}
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const isAngles = v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 60 &&
  Object.entries(v).every(([k, a]) => /^[A-Za-z0-9_]{1,12}$/.test(k) && Array.isArray(a) && a.length <= 4 && a.every(x => typeof x === 'number' && isFinite(x) && Math.abs(x) <= 360));
function cleanPaint(p) {
  if (p == null) return null;
  if (typeof p !== 'object' || Array.isArray(p)) return undefined;
  const out = { pv: typeof p.pv === 'number' ? p.pv : 2, pt: {}, pc: [] };
  if (!Array.isArray(p.pc) || p.pc.length > 32 || !p.pc.every(c => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c))) return undefined;
  out.pc = p.pc;
  if (!p.pt || typeof p.pt !== 'object') return undefined;
  for (const [k, arr] of Object.entries(p.pt)) {
    if (!/^\d{1,2}$/.test(k) || !Array.isArray(arr) || !arr.every(x => typeof x === 'number' && isFinite(x))) return undefined;
    out.pt[k] = arr;
  }
  return out;
}
function cleanT(t) {
  if (!t || typeof t !== 'object') return null;
  const n = str(t.n, 60), site = str(t.site, 16);
  if (!n || !/^[A-Z_]{1,16}$/.test(site)) return null;
  if (!['supine', 'prone', 'latL', 'latR'].includes(t.pos) || !['0', '1'].includes(String(t.head))) return null;
  if (!isAngles(t.v)) return null;
  const p = cleanPaint(t.p);
  if (p === undefined) return null;
  return { n, fa: 1, site, pos: t.pos, head: String(t.head), v: t.v, p };
}
function authOk(req, env) {
  const pw = env.TEAM_PASSWORD;
  if (!pw) return true;
  const got = req.headers.get('x-team-key') || '';
  if (got.length !== pw.length) return false;
  let d = 0; for (let i = 0; i < pw.length; i++) d |= got.charCodeAt(i) ^ pw.charCodeAt(i);
  return d === 0;
}
async function api(req, env, url) {
  if (!env.DB) return json({ ok: false, error: 'no_db' }, 503);
  await init(env.DB);
  const m = url.pathname.match(/^\/api\/templates\/?([A-Za-z0-9-]{0,40})$/);
  if (!m) return json({ ok: false, error: 'not_found' }, 404);
  const id = m[1];
  if (req.method === 'GET' && !id) {
    const r = await env.DB.prepare('SELECT id, site, name, author, created, data FROM templates WHERE deleted = 0 ORDER BY created').all();
    const list = (r.results || []).map(x => { let t = null; try { t = JSON.parse(x.data) } catch (e) {} return t && { id: x.id, author: x.author, created: x.created, t }; }).filter(Boolean);
    return json({ ok: true, locked: !!env.TEAM_PASSWORD, templates: list });
  }
  if (req.method === 'POST' && !id) {
    if (!authOk(req, env)) return json({ ok: false, error: 'password' }, 401);
    const len = +(req.headers.get('content-length') || 0);
    if (len > MAX_BODY) return json({ ok: false, error: 'too_big' }, 413);
    const txt = await req.text();
    if (txt.length > MAX_BODY) return json({ ok: false, error: 'too_big' }, 413);
    let b; try { b = JSON.parse(txt) } catch (e) { return json({ ok: false, error: 'bad_json' }, 400) }
    const author = str(b && b.author, 30), t = cleanT(b && b.t);
    if (!author || !t) return json({ ok: false, error: 'bad_template' }, 400);
    const item = { id: crypto.randomUUID(), author, created: Date.now(), t };
    await env.DB.prepare('INSERT INTO templates (id, site, name, author, created, data) VALUES (?, ?, ?, ?, ?, ?)').bind(item.id, t.site, t.n, author, item.created, JSON.stringify(t)).run();
    return json({ ok: true, item });
  }
  if (req.method === 'DELETE' && id) {
    if (!authOk(req, env)) return json({ ok: false, error: 'password' }, 401);
    const by = str(req.headers.get('x-author') ? decodeURIComponent(req.headers.get('x-author')) : '', 30);
    const r = await env.DB.prepare('UPDATE templates SET deleted = 1, deleted_by = ?, deleted_at = ? WHERE id = ? AND deleted = 0').bind(by, Date.now(), id).run();
    return json({ ok: true, changed: (r.meta && r.meta.changes) || 0 });
  }
  return json({ ok: false, error: 'method' }, 405);
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/templates' || url.pathname.startsWith('/api/templates/')) {
      try { return await api(req, env, url) } catch (e) { return json({ ok: false, error: 'server' }, 500) }
    }
    return env.ASSETS.fetch(req);
  }
};
