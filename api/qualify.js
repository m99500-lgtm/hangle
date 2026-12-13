// GET  /api/qualify?pid=  — 자격 테스트 문항 (정답 숨김)
// POST /api/qualify {pid, answers:{문항id: 답}} — 채점, 80% 이상이면 통과
const L = require('./_lib');
const MAX_TRIES_PER_DAY = 3;

module.exports = L.handler(async (req, res) => {
  const auth = await L.requireUser(req);
  if (!auth) return L.send(res, 401, { error: '먼저 Pi로 로그인해 주세요.' });
  const q = L.query(req);
  const body = req.method === 'POST' ? await L.readBody(req) : {};
  const p = await L.getProject(q.pid || body.pid);
  if (!p || p.status !== 'active' || !L.isInvited(p, auth)) return L.send(res, 404, { error: '진행 중인 프로젝트가 아니에요.' });
  const qs = p.qualify || [];
  if (!qs.length) return L.send(res, 400, { error: '이 프로젝트는 아직 자격 테스트가 준비되지 않았어요.' });

  if (req.method === 'GET') {
    return L.send(res, 200, {
      project: L.publicProject(p),
      questions: qs.map(x => ({ id: x.id, text: x.text })),
      passMark: Math.ceil(qs.length * 0.8),
    });
  }
  if (req.method !== 'POST') return L.send(res, 405, { error: '허용되지 않는 요청이에요.' });

  const u = await L.loadUser(auth);
  const triesKey = 'qtry:' + u.uid + ':' + p.id + ':' + L.today();
  const tries = await L.db().incr(triesKey);
  await L.db().expire(triesKey, 172800);
  if (tries > MAX_TRIES_PER_DAY) return L.send(res, 429, { error: `자격 테스트는 하루 ${MAX_TRIES_PER_DAY}번까지예요. 내일 다시 도전해 주세요.` });

  const answers = body.answers || {};
  let correct = 0;
  const results = qs.map(x => {
    const a = String(answers[x.id] || '').slice(0, 200);
    const ok = !!a && L.grade(p, a, x.answer);
    if (ok) correct++;
    return { id: x.id, text: x.text, yours: a, ok, expected: x.answer, note: x.note || '' };
  });
  const passMark = Math.ceil(qs.length * 0.8);
  const passed = correct >= passMark;
  if (passed) {
    u.qualified = { ...(u.qualified || {}), [p.id]: true };
    u.paused = false; // 다시 통과하면 작업 제한 해제
  }
  await L.saveUser(u);
  return L.send(res, 200, { passed, correct, total: qs.length, passMark, results, triesLeft: Math.max(0, MAX_TRIES_PER_DAY - tries) });
});
