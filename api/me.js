// GET  /api/me — 내 등급·정확도·보상·최근 기록
// POST /api/me {action:'appeal', pid, itemId, note} — 반려된 답에 이의 신청 (항목당 1번)
const L = require('./_lib');
const W = require('./_work');

const STATUS_NAME = { pending: '판정 대기', accepted: '채택', rejected: '반려', flagged: '경고' };

module.exports = L.handler(async (req, res) => {
  const auth = await L.requireUser(req);
  if (!auth) return L.send(res, 401, { error: '먼저 Pi로 로그인해 주세요.' });
  const u = await L.loadUser(auth);

  if (req.method === 'POST') {
    const b = await L.readBody(req);
    if (b.action !== 'appeal') return L.send(res, 400, { error: '알 수 없는 요청이에요.' });
    const p = await L.getProject(b.pid);
    if (!p) return L.send(res, 404, { error: '프로젝트를 찾지 못했어요.' });
    const rec = (await W.answersFor(p.id, String(b.itemId || ''))).find(x => x.uid === u.uid);
    if (!rec || rec.status !== 'rejected') return L.send(res, 400, { error: '반려된 답만 이의 신청할 수 있어요.' });
    if (rec.appeal) return L.send(res, 400, { error: '이 항목은 이미 이의 신청을 했어요.' });
    const id = L.newId('a');
    const note = String(b.note || '').trim().slice(0, 300);
    if (!note) return L.send(res, 400, { error: '이의 신청 이유를 적어 주세요.' });
    const item = [...(p.items || []), ...(p.gold || [])].find(x => x.id === b.itemId);
    await L.db().hset('appeals', { [id]: {
      id, pid: p.id, title: p.title, itemId: b.itemId, text: item ? item.text : '',
      uid: u.uid, username: u.username, answer: rec.a, reason: rec.reason, note, status: 'pending', ts: Date.now(),
    } });
    await W.setAnswer(p.id, b.itemId, u.uid, { ...rec, uid: undefined, appeal: 'pending' });
    return L.send(res, 200, { ok: true });
  }

  const tier = L.tierOf(u);
  const acc = L.accuracy(u);
  const bal = await L.balanceOf(u.uid);
  const hist = (await L.db().get('hist:' + u.uid)) || [];
  const projCache = {};
  const history = (await Promise.all(hist.map(async key => {
    const [pid, itemId] = String(key).split('|');
    if (!projCache[pid]) projCache[pid] = await L.getProject(pid);
    const p = projCache[pid];
    if (!p) return null;
    const rec = await L.db().hget('ans:' + pid, itemId + ':' + u.uid);
    if (!rec) return null;
    const item = [...(p.items || []), ...(p.gold || [])].find(x => x.id === itemId);
    return {
      pid, itemId, title: p.title, text: item ? item.text : '', answer: rec.a,
      status: rec.status, statusName: STATUS_NAME[rec.status] || rec.status, reason: rec.reason || '',
      appeal: rec.appeal || null, canAppeal: rec.status === 'rejected' && !rec.appeal,
      reward: rec.status === 'accepted' ? p.reward : 0, ts: rec.ts,
    };
  }))).filter(Boolean);

  const payouts = ((await L.db().get('payouts')) || []).filter(x => x.uid === u.uid).slice(0, 20);
  return L.send(res, 200, {
    username: u.username, tier, tierName: L.TIER_NAME[tier], paused: !!u.paused,
    answers: u.answers || 0, goldTotal: u.goldTotal || 0, goldCorrect: u.goldCorrect || 0,
    accuracy: acc, flags: u.flags || 0, ...bal, history, payouts,
    next: tier === 'bronze' ? '실버: 답변 50개 + 검증 문항 정확도 85% 이상'
      : tier === 'silver' ? '골드: 답변 200개 + 검증 문항 정확도 92% 이상' : '최고 등급이에요!',
  });
});
