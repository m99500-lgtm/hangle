// GET  /api/inbox — 의뢰 문의 목록 (운영자만, Pi 로그인)
// POST /api/inbox {id, status:'done'|'new'} — 확인 표시
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const auth = await L.requireUser(req);
  if (!auth) return L.send(res, 401, { error: '먼저 Pi로 로그인해 주세요.' });
  if (!L.isOperator(auth)) return L.send(res, 403, { error: '운영자만 볼 수 있어요.' });
  const db = L.db();

  if (req.method === 'POST') {
    const b = await L.readBody(req);
    const q = await db.hget('inq', String(b.id || ''));
    if (!q) return L.send(res, 404, { error: '문의를 찾지 못했어요.' });
    const status = b.status === 'new' ? 'new' : 'done';
    await db.hset('inq', { [q.id]: { ...q, status, doneAt: status === 'done' ? Date.now() : undefined } });
    return L.send(res, 200, { ok: true });
  }

  const all = Object.values((await db.hgetall('inq')) || {}).filter(Boolean).sort((a, c) => c.ts - a.ts);
  return L.send(res, 200, { inquiries: all.slice(0, 100), fresh: all.filter(x => x.status === 'new').length });
});
