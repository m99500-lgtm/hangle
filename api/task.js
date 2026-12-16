// GET  /api/task?pid=  — 다음 작업 하나 받기
// POST /api/task {pid, itemId, answer} — 답 제출
const L = require('./_lib');
const W = require('./_work');

const GOLD_RATE = 0.12;       // 작업 중 몰래 섞는 검증 문항 비율
const PAUSE_MIN_GOLD = 5;     // 검증 문항 5개 이상 푼 뒤
const PAUSE_ACC = 0.6;        // 정확도가 60% 미만이면 작업 일시 제한

async function gate(p, u, auth) {
  if (!p || p.status !== 'active') return '진행 중인 프로젝트가 아니에요.';
  if (!L.isInvited(p, auth)) return '초대받은 분만 참여할 수 있는 프로젝트예요.';
  if (u.paused) return '최근 정확도가 낮아 작업이 잠시 멈췄어요. 자격 테스트를 다시 통과하면 풀려요.';
  if (L.needsQualify(p) && !(u.qualified || {})[p.id]) return '자격 테스트를 먼저 통과해 주세요.';
  const need = L.effectiveTier(p);
  if (L.TIER_RANK[L.tierOf(u)] < L.TIER_RANK[need]) {
    const ph = L.priorityPhase(p);
    return ph && need === ph.tier ? `지금은 ${L.TIER_NAME[need]} 등급 우선 공개 시간이에요. 조금 뒤에 다시 와 주세요.` : `이 프로젝트는 ${L.TIER_NAME[need]} 등급부터 참여할 수 있어요.`;
  }
  if (Number(p.reward) > 0 && !L.walletReady(u)) return '보상이 있는 작업은 \'내 기록\'에서 메인넷 지갑 주소를 등록한 뒤 참여할 수 있어요.';
  return null;
}
const dayKey = (u, p) => 'day:' + u.uid + ':' + p.id + ':' + L.today();
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

module.exports = L.handler(async (req, res) => {
  const auth = await L.requireUser(req);
  if (!auth) return L.send(res, 401, { error: '먼저 Pi로 로그인해 주세요.' });
  const u = await L.loadUser(auth);

  /* ---------- 작업 받기 ---------- */
  if (req.method === 'GET') {
    const p = await L.getProject(L.query(req).pid);
    const why = await gate(p, u, auth);
    if (why) return L.send(res, 403, { error: why });
    const todayCount = Number(await L.db().get(dayKey(u, p)) || 0);
    if (todayCount >= p.dailyCap) return L.send(res, 200, { empty: true, reason: `오늘 이 프로젝트의 1인 할당량(${p.dailyCap}건)을 채웠어요. 내일 또 만나요!` });

    const done = new Set(await L.db().smembers('done:' + p.id + ':' + u.uid));
    const state = (await L.db().hgetall('state:' + p.id)) || {};
    const golds = (p.gold || []).filter(g => !done.has(g.id));
    const open = (p.items || []).filter(it => {
      if (done.has(it.id)) return false;
      const s = state[it.id];
      return !s || (s.status === 'open' && (s.count || 0) < p.redundancy);
    });

    let item = null, isGold = false;
    if (golds.length && (Math.random() < GOLD_RATE || !open.length)) { item = pick(golds); isGold = true; }
    else if (open.length) {
      // 거의 끝나가는 항목부터 채워서 결과가 빨리 나오게
      const max = Math.max(...open.map(it => (state[it.id] || {}).count || 0));
      item = pick(open.filter(it => ((state[it.id] || {}).count || 0) === max));
    }
    if (!item) return L.send(res, 200, { empty: true, reason: '지금 이 프로젝트에 남은 작업이 없어요. 수고하셨어요!' });

    await L.db().set('issue:' + u.uid + ':' + p.id, { itemId: item.id, ts: Date.now(), gold: isGold }, { ex: 1800 });
    // 이 문장에 답이 몇 개 모였는지 (검증 문항도 같은 모양으로 보여서 구별되지 않게, 최대 '정원-1')
    const need = p.redundancy || 3;
    const got = isGold ? Math.min(need - 1, (await W.answersFor(p.id, item.id)).length % need) : Math.min(need - 1, (state[item.id] || {}).count || 0);
    return L.send(res, 200, {
      item: { id: item.id, text: item.text }, got, need,
      today: todayCount, dailyCap: p.dailyCap, type: p.type, labels: p.labels || [], unsure: L.UNSURE,
    });
  }

  /* ---------- 답 제출 ---------- */
  if (req.method !== 'POST') return L.send(res, 405, { error: '허용되지 않는 요청이에요.' });
  const body = await L.readBody(req);
  const p = await L.getProject(body.pid);
  const why = await gate(p, u, auth);
  if (why) return L.send(res, 403, { error: why });

  const issueKey = 'issue:' + u.uid + ':' + p.id;
  const issue = await L.db().get(issueKey);
  if (!issue || issue.itemId !== body.itemId) return L.send(res, 409, { error: '작업 시간이 지났거나 이미 제출한 항목이에요. 다음 작업을 받아 주세요.' });
  await L.db().del(issueKey);

  let answer = String(body.answer || '').trim().slice(0, 300);
  if (p.type === 'label' && answer !== L.UNSURE && !(p.labels || []).includes(answer)) return L.send(res, 400, { error: '보기에 없는 답이에요.' });
  if (p.type === 'convert' && !answer) return L.send(res, 400, { error: '답을 입력해 주세요.' });

  const ms = Date.now() - issue.ts;
  const flagged = ms < (p.minSeconds || 0) * 1000;
  const rec = { a: answer, ts: Date.now(), ms, status: 'pending', reason: '', username: u.username };

  await L.db().sadd('done:' + p.id + ':' + u.uid, issue.itemId);
  const dk = dayKey(u, p);
  await L.db().incr(dk); await L.db().expire(dk, 172800);
  u.answers = (u.answers || 0) + 1;

  let feedback = null;
  if (flagged) {
    rec.status = 'flagged';
    rec.reason = `너무 빨리 제출됐어요(${(ms / 1000).toFixed(1)}초). 지침을 읽고 충분히 판단해 주세요.`;
    u.flags = (u.flags || 0) + 1;
    feedback = { flagged: true, message: rec.reason };
  }

  if (issue.gold) {
    const g = (p.gold || []).find(x => x.id === issue.itemId);
    if (!flagged && g) {
      const ok = L.grade(p, answer, g.answer);
      u.goldTotal = (u.goldTotal || 0) + 1;
      if (ok) { u.goldCorrect = (u.goldCorrect || 0) + 1; rec.status = 'accepted'; await L.credit(u.uid, p.reward); }
      else { rec.status = 'rejected'; rec.reason = L.GOLD_HIDDEN; }
      rec.gold = true;
    }
    await W.setAnswer(p.id, issue.itemId, u.uid, rec);
    const acc = L.accuracy(u);
    if (u.goldTotal >= PAUSE_MIN_GOLD && acc !== null && acc < PAUSE_ACC) {
      u.paused = true;
      u.qualified = {};
      feedback = { paused: true, message: '최근 정확도가 기준보다 낮아 작업이 잠시 멈췄어요. 지침을 다시 읽고 자격 테스트에 도전해 주세요.' };
    }
  } else {
    await W.setAnswer(p.id, issue.itemId, u.uid, rec);
    if (!flagged) {
      const st = await W.getState(p.id, issue.itemId);
      st.count = (st.count || 0) + 1;
      if (p.type === 'convert' && st.count >= p.redundancy) st.status = 'collected';
      await W.setState(p.id, issue.itemId, st);
      if (p.type === 'label') await W.tryResolve(p, issue.itemId);
    }
  }
  const hist = (await L.db().get('hist:' + u.uid)) || [];
  hist.unshift(p.id + '|' + issue.itemId);
  await L.db().set('hist:' + u.uid, hist.slice(0, 50));
  await L.saveUser(u);
  return L.send(res, 200, { ok: true, feedback });
});
