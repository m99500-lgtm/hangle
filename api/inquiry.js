// POST /api/inquiry — 의뢰처 견적 문의 접수 (로그인 없이). 관리자 화면에서 확인합니다.
const L = require('./_lib');

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const TYPES = ['nuance', 'dialect', 'evaluation', 'other'];

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST only' });
  const b = await L.readBody(req);

  // 봇 함정 칸: 사람은 비워 둡니다. 채워져 있으면 조용히 성공처럼 응답하고 저장하지 않아요.
  if (b.website) return L.send(res, 200, { ok: true });

  const q = {
    name: clip(b.name, 80),
    email: clip(b.email, 200),
    company: clip(b.company, 120),
    type: TYPES.includes(b.type) ? b.type : 'other',
    volume: clip(b.volume, 60),
    message: clip(b.message, 2000),
    lang: b.lang === 'ko' ? 'ko' : 'en',
  };
  if (!q.name || !EMAIL.test(q.email) || q.message.length < 10) {
    return L.send(res, 400, { error: q.lang === 'ko' ? '이름, 올바른 이메일, 10자 이상의 내용을 적어 주세요.' : 'Please enter your name, a valid email and a message of at least 10 characters.' });
  }

  // 같은 주소에서 하루 5건까지만
  const db = L.db();
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const key = 'inqday:' + L.today() + ':' + ip;
  const n = await db.incr(key);
  if (n === 1) await db.expire(key, 60 * 60 * 26);
  if (n > 5) return L.send(res, 429, { error: q.lang === 'ko' ? '오늘은 문의를 더 받을 수 없어요. 내일 다시 보내 주세요.' : 'Too many inquiries today. Please try again tomorrow.' });

  const id = L.newId('q');
  await db.hset('inq', { [id]: { id, ...q, status: 'new', ts: Date.now() } });

  return L.send(res, 200, { ok: true });
});
