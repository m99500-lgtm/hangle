// Hangle 공용 모듈 — 저장소, 인증, 등급, 채점, 금액 계산
// 파일 이름이 _ 로 시작하면 Vercel이 API 주소로 만들지 않습니다.
const crypto = require('crypto');

/* ---------------- 저장소 ---------------- */
// Vercel에서는 Upstash Redis, 내 컴퓨터 테스트에서는 메모리 저장소를 씁니다.
class MemoryStore {
  constructor() { this.m = new Map(); }
  _parse(v) { try { return JSON.parse(v); } catch { return v; } }
  _str(v) { return typeof v === 'string' ? v : JSON.stringify(v); }
  async get(k) { const v = this.m.get(k); return v === undefined ? null : this._parse(v); }
  async set(k, v) { this.m.set(k, this._str(v)); return 'OK'; }
  async del(k) { this.m.delete(k); return 1; }
  _hash(k) { if (!(this.m.get(k) instanceof Map)) this.m.set(k, new Map()); return this.m.get(k); }
  async hset(k, obj) { const h = this._hash(k); for (const [f, v] of Object.entries(obj)) h.set(f, this._str(v)); return 1; }
  async hget(k, f) { const h = this.m.get(k); if (!(h instanceof Map)) return null; const v = h.get(f); return v === undefined ? null : this._parse(v); }
  async hgetall(k) { const h = this.m.get(k); if (!(h instanceof Map) || !h.size) return null; const o = {}; for (const [f, v] of h) o[f] = this._parse(v); return o; }
  async hdel(k, f) { const h = this.m.get(k); if (h instanceof Map) h.delete(f); return 1; }
  async hincrby(k, f, n) { const h = this._hash(k); const v = Number(h.get(f) || 0) + n; h.set(f, String(v)); return v; }
  _set(k) { if (!(this.m.get(k) instanceof Set)) this.m.set(k, new Set()); return this.m.get(k); }
  async sadd(k, ...ms) { const s = this._set(k); ms.forEach(x => s.add(String(x))); return ms.length; }
  async smembers(k) { const s = this.m.get(k); return s instanceof Set ? [...s] : []; }
  async sismember(k, x) { const s = this.m.get(k); return s instanceof Set && s.has(String(x)) ? 1 : 0; }
  async scard(k) { const s = this.m.get(k); return s instanceof Set ? s.size : 0; }
  async incr(k) { const v = Number(this.m.get(k) || 0) + 1; this.m.set(k, String(v)); return v; }
  async expire() { return 1; }
}

// 모든 저장 이름 앞에 'hangle:'을 붙입니다.
// → Daykeeper 등 다른 앱과 같은 Redis를 함께 써도 데이터가 섞이지 않아요.
const PREFIX = process.env.KEY_PREFIX ?? 'hangle:';
function withPrefix(raw) {
  const p = k => PREFIX + k;
  return {
    get: k => raw.get(p(k)),
    set: (k, v, o) => (o ? raw.set(p(k), v, o) : raw.set(p(k), v)),
    del: k => raw.del(p(k)),
    hset: (k, o) => raw.hset(p(k), o),
    hget: (k, f) => raw.hget(p(k), f),
    hgetall: k => raw.hgetall(p(k)),
    hdel: (k, f) => raw.hdel(p(k), f),
    hincrby: (k, f, n) => raw.hincrby(p(k), f, n),
    sadd: (k, ...m) => raw.sadd(p(k), ...m),
    smembers: k => raw.smembers(p(k)),
    sismember: (k, m) => raw.sismember(p(k), m),
    scard: k => raw.scard(p(k)),
    incr: k => raw.incr(p(k)),
    expire: (k, s) => raw.expire(p(k), s),
  };
}

let _db = null;
function db() {
  if (_db) return _db;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  let raw;
  if (url && token) {
    const { Redis } = require('@upstash/redis');
    raw = new Redis({ url, token });
  } else {
    if (!global.__hangleMem) global.__hangleMem = new MemoryStore();
    raw = global.__hangleMem;
  }
  _db = withPrefix(raw);
  return _db;
}

/* ---------------- 요청/응답 도우미 ---------------- */
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
    return req.body;
  }
  return new Promise(resolve => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 2e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
function query(req) {
  if (req.query) return req.query;
  const u = new URL(req.url, 'http://x');
  return Object.fromEntries(u.searchParams.entries());
}
// 오류가 나도 앱이 멈추지 않도록 감싸는 함수
function handler(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) { console.error(e); send(res, 500, { error: '서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' }); }
  };
}

/* ---------------- 인증 ---------------- */
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

async function verifyPiToken(token) {
  const key = 'tok:' + sha(token);
  const cached = await db().get(key);
  if (cached && cached.uid) return cached;
  const r = await fetch('https://api.minepi.com/v2/me', { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return null;
  const me = await r.json();
  if (!me || !me.uid) return null;
  const u = { uid: String(me.uid), username: String(me.username || '') };
  await db().set(key, u, { ex: 600 });
  return u;
}

// 작업자 인증: Pi 로그인 토큰을 Pi 서버에 직접 확인합니다. (사칭 방지)
async function requireUser(req) {
  if (process.env.DEV_MODE === '1' && req.headers['x-dev-user']) {
    let raw = String(req.headers['x-dev-user']);
    try { raw = decodeURIComponent(raw); } catch {}
    const n = raw.replace(/[^\w가-힣-]/g, '').slice(0, 30) || 'tester';
    return { uid: 'dev_' + n, username: n };
  }
  const h = String(req.headers['authorization'] || '');
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!t) return null;
  return verifyPiToken(t);
}

// 관리자 인증: Vercel 환경변수 ADMIN_KEY와 비교
function isAdmin(req) {
  const k = process.env.ADMIN_KEY || '';
  const g = String(req.headers['x-admin-key'] || '');
  if (k.length < 8 || g.length !== k.length) return false;
  return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(g));
}

// 운영자(앱 안에서 의뢰 문의를 보는 사람): Pi 사용자 이름으로 확인
// Vercel 환경변수 OPERATOR_USERNAMES (쉼표로 여러 명)로 바꿀 수 있어요.
function isOperator(auth) {
  if (!auth || !auth.username) return false;
  const list = String(process.env.OPERATOR_USERNAMES || 'minkyeungsoon').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(auth.username).toLowerCase());
}

// 초대 전용 프로젝트: 초대 명단(사용자 이름)에 있거나 운영자만 볼 수 있어요.
const normUser = s => String(s || '').trim().replace(/^@/, '').toLowerCase();
function parseInvite(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[\s,]+/);
  return [...new Set(arr.map(normUser).filter(x => /^[a-z0-9_.-]{1,40}$/.test(x)))].slice(0, 500);
}
function isInvited(p, auth) {
  if (!p || !p.inviteOnly) return true;
  if (isOperator(auth)) return true;
  return !!(auth && (p.invite || []).includes(normUser(auth.username)));
}

/* ---------------- 메인넷 지갑 ---------------- */
// 작업자는 공개 주소(G로 시작하는 56자)만 등록해요. 패스프레이즈는 절대 받지 않아요.
const WALLET_RE = /^G[A-Z2-7]{55}$/;
const looksLikePassphrase = s => String(s || '').trim().split(/\s+/).filter(w => /^[a-z]+$/i.test(w)).length >= 8;
// Pi 메인넷에 계정이 있는지 확인: 'found' | 'missing' | 'unchecked'(확인 실패)
async function checkMainnet(address) {
  if (process.env.DEV_MODE === '1') return 'found';
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch('https://api.mainnet.minepi.com/accounts/' + address, { signal: ctl.signal });
    if (r.status === 200) return 'found';
    if (r.status === 404) return 'missing';
    return 'unchecked';
  } catch { return 'unchecked'; } finally { clearTimeout(t); }
}
// 자격 테스트는 보상이 있는 실제 의뢰에만. 체험용(무보상)은 바로 작업해요.
const needsQualify = p => Number(p && p.reward) > 0 || !!(p && p.requireQualify);
const GOLD_HIDDEN = '검증 문항이었고, 기준 답과 달랐어요. 기준 답은 이의 신청 결과와 함께 알려 드려요.';
const walletOk = u => !!(u && u.wallet && (u.wallet.status === 'found' || u.wallet.paid));          // ✅ 배지: 메인넷에서 확인됐거나 실제 지급이 성공한 주소
const walletReady = u => !!(u && u.wallet && (walletOk(u) || u.wallet.status === 'unchecked')); // 참여 가능: 확인 실패(서버 응답 없음)도 일단 허용, 지급 때 운영자가 확인

/* ---------------- 우선 공개 시간 ---------------- */
// priorityHours = H 이면: 처음 H시간은 골드만, 다음 H시간은 실버 이상, 그 뒤엔 최소 등급대로.
function priorityPhase(p, now = Date.now()) {
  const H = Number(p.priorityHours) || 0;
  if (!(H > 0)) return null;
  const start = p.openedAt || p.createdAt || now;
  const hrs = (now - start) / 3600e3;
  if (hrs < H) return { tier: 'gold', until: start + H * 3600e3, next: 'silver' };
  if (hrs < 2 * H) return { tier: 'silver', until: start + 2 * H * 3600e3, next: p.minTier || 'bronze' };
  return null;
}
function effectiveTier(p, now) {
  const ph = priorityPhase(p, now);
  const base = p.minTier || 'bronze';
  return ph && TIER_RANK[ph.tier] > TIER_RANK[base] ? ph.tier : base;
}

/* ---------------- 사용자 ---------------- */
async function loadUser(auth) {
  let u = await db().get('user:' + auth.uid);
  if (!u) {
    u = {
      uid: auth.uid, username: auth.username, createdAt: Date.now(),
      qualified: {}, answers: 0, goldTotal: 0, goldCorrect: 0, flags: 0, paused: false,
    };
    await db().sadd('users', auth.uid);
    await db().set('user:' + auth.uid, u);
  }
  if (auth.username && u.username !== auth.username) u.username = auth.username;
  return u;
}
const saveUser = u => db().set('user:' + u.uid, u);

function accuracy(u) { return u.goldTotal ? u.goldCorrect / u.goldTotal : null; }
function tierOf(u) {
  const acc = accuracy(u) || 0;
  if (u.answers >= 200 && u.goldTotal >= 20 && acc >= 0.92) return 'gold';
  if (u.answers >= 50 && u.goldTotal >= 5 && acc >= 0.85) return 'silver';
  return 'bronze';
}
const TIER_RANK = { bronze: 1, silver: 2, gold: 3 };
const TIER_NAME = { bronze: '브론즈', silver: '실버', gold: '골드' };

/* ---------------- 금액 (소수 오차 방지: 1 Pi = 10,000,000 단위) ---------------- */
const UNIT = 1e7;
const toUnits = pi => Math.round(Number(pi || 0) * UNIT);
const fromUnits = u => Math.round(Number(u || 0)) / UNIT;
async function credit(uid, rewardPi) {
  const n = toUnits(rewardPi);
  if (n > 0) await db().hincrby('earned', uid, n);
}
async function balanceOf(uid) {
  const [e, p] = await Promise.all([db().hget('earned', uid), db().hget('paid', uid)]);
  const earned = fromUnits(e), paid = fromUnits(p);
  return { earned, paid, balance: fromUnits(toUnits(earned) - toUnits(paid)) };
}

/* ---------------- 채점 ---------------- */
const UNSURE = '판단 불가';
const norm = s => String(s || '').replace(/[\s.,!?~^·'"“”‘’]/g, '').toLowerCase();
// 라벨형: 정확히 일치 / 변환형: 기준 답의 핵심어(슬래시로 구분) 중 하나라도 들어 있으면 정답
function grade(project, answer, expected) {
  if (project.type === 'label') return answer === expected;
  const keys = String(expected).split('/').map(norm).filter(Boolean);
  const a = norm(answer);
  return keys.some(k => a.includes(k));
}

/* ---------------- 프로젝트 ---------------- */
const newId = p => p + '_' + crypto.randomBytes(5).toString('hex');
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜

async function getProject(pid) {
  if (!/^p_[a-f0-9]{10}$/.test(String(pid || ''))) return null;
  return db().get('project:' + pid);
}
async function listProjects() {
  const ids = await db().smembers('projects');
  const ps = await Promise.all(ids.map(id => db().get('project:' + id)));
  return ps.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}
// 작업자에게 보여 줄 정보만 (의뢰사 이름, 정답은 숨김)
function publicProject(p) {
  return {
    id: p.id, title: p.title, type: p.type, summary: p.summary || '',
    instructions: p.instructions, examples: p.examples || [], labels: p.labels || [],
    reward: p.reward, workerShare: p.workerShare ?? null, redundancy: p.redundancy,
    minTier: p.minTier, minSeconds: p.minSeconds, dailyCap: p.dailyCap,
    estSeconds: p.estSeconds || 30, status: p.status, version: p.version,
    itemCount: (p.items || []).length, qualifyCount: (p.qualify || []).length,
    payoutDays: p.payoutDays ?? 7, inviteOnly: !!p.inviteOnly,
    priorityHours: Number(p.priorityHours) || 0, phase: priorityPhase(p), effectiveTier: effectiveTier(p),
  };
}

module.exports = {
  db, send, readBody, query, handler, requireUser, isAdmin, isOperator, parseInvite, isInvited,
  needsQualify, GOLD_HIDDEN, WALLET_RE, looksLikePassphrase, checkMainnet, walletOk, walletReady, priorityPhase, effectiveTier,
  loadUser, saveUser, accuracy, tierOf, TIER_RANK, TIER_NAME,
  toUnits, fromUnits, credit, balanceOf, UNSURE, grade, norm,
  newId, today, getProject, listProjects, publicProject,
};
