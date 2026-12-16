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
    if (b.action === 'wallet') {
      const raw = String(b.address || '');
      if (L.looksLikePassphrase(raw)) return L.send(res, 400, { error: '패스프레이즈(비밀 문구)처럼 보여요! 저장하지 않았어요. 패스프레이즈는 누구에게도, 어디에도 적지 마세요.', danger: true });
      const address = raw.trim().toUpperCase();
      if (!L.WALLET_RE.test(address)) return L.send(res, 400, { error: 'G로 시작하는 56자리 공개 주소를 넣어 주세요.' });
      const day = 'walletday:' + u.uid + ':' + L.today();
      const n = await L.db().incr(day); if (n === 1) await L.db().expire(day, 60 * 60 * 26);
      if (n > 5) return L.send(res, 429, { error: '오늘은 지갑 주소를 더 바꿀 수 없어요. 내일 다시 해 주세요.' });
      const status = await L.checkMainnet(address);
      if (status === 'missing') return L.send(res, 400, { error: 'Pi 메인넷에서 찾을 수 없는 주소예요. Pi 지갑의 메인넷 주소인지 확인해 주세요.' });
      const same = u.wallet && u.wallet.address === address;
      u.wallet = { address, status, checkedAt: Date.now(), changedAt: same ? u.wallet.changedAt : Date.now(), paid: same ? !!u.wallet.paid : false };
      await L.saveUser(u);
      return L.send(res, 200, { ok: true, wallet: u.wallet });
    }
    if (b.action === 'walletRecheck') {
      if (!u.wallet) return L.send(res, 400, { error: '먼저 지갑 주소를 등록해 주세요.' });
      const status = await L.checkMainnet(u.wallet.address);
      u.wallet = { ...u.wallet, status: status === 'missing' ? 'missing' : status, checkedAt: Date.now() };
      await L.saveUser(u);
      return L.send(res, 200, { ok: true, wallet: u.wallet });
    }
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
      status: rec.status, statusName: STATUS_NAME[rec.status] || rec.status,
      // 검증 문항 정답은 이의 신청 결과가 나오기 전엔 보여 주지 않아요 (예전 기록도 가림)
      reason: rec.gold && rec.status === 'rejected' && (!rec.appeal || rec.appeal === 'pending') ? L.GOLD_HIDDEN : (rec.reason || ''),
      appeal: rec.appeal || null, canAppeal: rec.status === 'rejected' && !rec.appeal,
      reward: rec.status === 'accepted' ? p.reward : 0, ts: rec.ts,
    };
  }))).filter(Boolean);

  const payouts = ((await L.db().get('payouts')) || []).filter(x => x.uid === u.uid).slice(0, 20);
  return L.send(res, 200, {
    username: u.username, tier, tierName: L.TIER_NAME[tier], paused: !!u.paused,
    answers: u.answers || 0, goldTotal: u.goldTotal || 0, goldCorrect: u.goldCorrect || 0,
    accuracy: acc, flags: u.flags || 0, ...bal, history, payouts,
    wallet: u.wallet || null, walletOk: L.walletOk(u),
    next: tier === 'bronze' ? '실버: 답변 50개 + 검증 문항 정확도 85% 이상'
      : tier === 'silver' ? '골드: 답변 200개 + 검증 문항 정확도 92% 이상' : '최고 등급이에요!',
  });
});
