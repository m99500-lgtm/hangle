// 답변 저장·다수결·확정 처리 (작업 API와 관리자 API가 함께 씁니다)
const L = require('./_lib');

async function answersFor(pid, itemId) {
  const all = (await L.db().hgetall('ans:' + pid)) || {};
  const pre = itemId + ':';
  return Object.entries(all)
    .filter(([f]) => f.startsWith(pre))
    .map(([f, v]) => ({ ...v, uid: f.slice(pre.length) }));
}
const setAnswer = (pid, itemId, uid, rec) => L.db().hset('ans:' + pid, { [itemId + ':' + uid]: rec });
const getState = async (pid, itemId) => (await L.db().hget('state:' + pid, itemId)) || { count: 0, status: 'open' };
const setState = (pid, itemId, st) => L.db().hset('state:' + pid, { [itemId]: st });

// 최종 답을 확정하고, 최종 답과 같은 답을 낸 사람에게 보상
async function finalize(p, itemId, final, by) {
  const ans = await answersFor(p.id, itemId);
  const valid = ans.filter(a => a.status !== 'flagged');
  let agree = 0;
  for (const a of valid) {
    if (a.a === final) {
      agree++;
      if (a.status !== 'accepted') {
        await setAnswer(p.id, itemId, a.uid, { ...a, uid: undefined, status: 'accepted', reason: '' });
        await L.credit(a.uid, p.reward);
      }
    } else if (a.status === 'pending') {
      await setAnswer(p.id, itemId, a.uid, {
        ...a, uid: undefined, status: 'rejected',
        reason: by === 'admin' ? `검수자 최종 판정('${final}')과 달라요.` : `다수 판정('${final}')과 달라요.`,
      });
    }
  }
  await setState(p.id, itemId, {
    count: valid.length, status: 'done', final, by,
    agreement: valid.length ? agree / valid.length : 0, at: Date.now(),
  });
}

// 라벨형: 정해진 인원이 다 답하면 과반수로 확정, 아니면 검수 대기
async function tryResolve(p, itemId) {
  const ans = await answersFor(p.id, itemId);
  const valid = ans.filter(a => a.status !== 'flagged');
  if (valid.length < p.redundancy) return;
  const tally = {};
  valid.forEach(a => { tally[a.a] = (tally[a.a] || 0) + 1; });
  const [top, n] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  if (top !== L.UNSURE && n > valid.length / 2) return finalize(p, itemId, top, 'majority');
  await setState(p.id, itemId, { count: valid.length, status: 'review', tally, at: Date.now() });
}

// 변환형: 관리자가 답 하나하나를 채택/반려. 모두 판정되면 완료
async function judge(p, itemId, uid, accept, reason) {
  const ans = await answersFor(p.id, itemId);
  const a = ans.find(x => x.uid === uid);
  if (!a) return false;
  const was = a.status;
  const rec = { ...a, uid: undefined, status: accept ? 'accepted' : 'rejected', reason: accept ? '' : (reason || '지침과 맞지 않아요.') };
  if (accept && was !== 'accepted') await L.credit(uid, p.reward);
  await setAnswer(p.id, itemId, uid, rec);
  // 완료 여부 갱신
  const after = await answersFor(p.id, itemId);
  const valid = after.filter(x => x.status !== 'flagged');
  const pending = valid.filter(x => x.status === 'pending').length;
  const acc = valid.filter(x => x.status === 'accepted');
  if (!pending && valid.length >= p.redundancy) {
    await setState(p.id, itemId, {
      count: valid.length, status: 'done', by: 'admin',
      final: acc.map(x => x.a).join(' / '), agreement: valid.length ? acc.length / valid.length : 0, at: Date.now(),
    });
  }
  return true;
}

module.exports = { answersFor, setAnswer, getState, setState, finalize, tryResolve, judge };
