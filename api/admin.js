// POST /api/admin {action, ...} — 관리자 전용 (헤더 x-admin-key = Vercel 환경변수 ADMIN_KEY)
const L = require('./_lib');
const W = require('./_work');
const SAMPLES = require('./_samples');

const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const pairs = (s, prefix) => (Array.isArray(s) ? s : lines(s).map(l => {
  const i = l.lastIndexOf('|'); return i < 0 ? null : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
}).filter(Boolean)).map(([text, answer]) => ({ id: L.newId(prefix), text, answer }));
const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };

function buildProject(b, old) {
  const type = (old && old.type) || (b.type === 'convert' ? 'convert' : 'label');
  const labels = Array.isArray(b.labels) ? b.labels : String(b.labels || '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);
  const examples = Array.isArray(b.examples) ? b.examples : lines(b.examples).map(l => {
    const [kind, text, note] = l.split('|').map(x => (x || '').trim());
    return { kind: ['good', 'bad', 'ambiguous'].includes(kind) ? kind : 'good', text, note };
  });
  const p = {
    ...(old || {}),
    title: String(b.title || (old && old.title) || '').slice(0, 80),
    client: String(b.client ?? (old && old.client) ?? '').slice(0, 80),
    summary: String(b.summary ?? (old && old.summary) ?? '').slice(0, 200),
    type, labels: type === 'label' ? labels.slice(0, 8) : [],
    instructions: String(b.instructions ?? (old && old.instructions) ?? '').slice(0, 4000),
    examples: examples.slice(0, 10),
    reward: num(b.reward, 0.01, 0, 100),
    workerShare: b.workerShare === '' || b.workerShare == null ? null : num(b.workerShare, 70, 0, 100),
    redundancy: num(b.redundancy, type === 'label' ? 3 : 2, 1, 9),
    minTier: ['bronze', 'silver', 'gold'].includes(b.minTier) ? b.minTier : 'bronze',
    minSeconds: num(b.minSeconds, 3, 0, 120),
    dailyCap: num(b.dailyCap, 100, 1, 5000),
    estSeconds: num(b.estSeconds, 30, 5, 3600),
    payoutDays: num(b.payoutDays, 7, 1, 60),
    inviteOnly: b.inviteOnly === true || b.inviteOnly === 'true' || b.inviteOnly === 'on',
    invite: L.parseInvite(b.invite),
    priorityHours: num(b.priorityHours, 0, 0, 72),
    openedAt: (old && old.openedAt) || (old && old.createdAt) || Date.now(),
  };
  return p;
}

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST만 가능해요.' });
  if (!L.isAdmin(req)) return L.send(res, 401, { error: '관리자 키가 맞지 않아요. (Vercel 환경변수 ADMIN_KEY, 8자 이상)' });
  const b = await L.readBody(req);
  const db = L.db();

  switch (b.action) {
    /* 전체 현황 */
    case 'overview': {
      const ps = await L.listProjects();
      const out = await Promise.all(ps.map(async p => {
        const st = Object.values((await db.hgetall('state:' + p.id)) || {});
        const c = s => st.filter(x => x && x.status === s).length;
        const ans = Object.values((await db.hgetall('ans:' + p.id)) || {});
        return {
          ...p, items: undefined, gold: undefined, qualify: undefined,
          counts: {
            items: (p.items || []).length, gold: (p.gold || []).length, qualify: (p.qualify || []).length,
            done: c('done'), review: c('review'), collected: c('collected'),
            answers: ans.length, pending: ans.filter(a => a.status === 'pending' && !a.gold).length,
            flagged: ans.filter(a => a.status === 'flagged').length,
          },
        };
      }));
      const appeals = Object.values((await db.hgetall('appeals')) || {}).filter(a => a.status === 'pending');
      return L.send(res, 200, { projects: out, appealsPending: appeals.length });
    }

    /* 샘플 프로젝트 만들기 */
    case 'seed': {
      const made = [];
      const have = new Set((await L.listProjects()).map(x => x.title));
      for (const s of SAMPLES) {
        if (have.has(s.title)) continue;
        const p = buildProject(s);
        p.id = L.newId('p'); p.createdAt = Date.now() - made.length; p.status = 'active'; p.version = 1; p.versions = [];
        p.items = s.items.map(text => ({ id: L.newId('i'), text }));
        p.gold = pairs(s.gold, 'i');
        p.qualify = pairs(s.qualify, 'q');
        await db.set('project:' + p.id, p); await db.sadd('projects', p.id);
        made.push(p.title);
      }
      return L.send(res, 200, { ok: true, made });
    }

    /* 새 프로젝트 */
    case 'create': {
      const p = buildProject(b);
      if (!p.title) return L.send(res, 400, { error: '프로젝트 제목을 적어 주세요.' });
      if (p.type === 'label' && p.labels.length < 2) return L.send(res, 400, { error: '보기(라벨)를 2개 이상 적어 주세요.' });
      p.items = lines(b.items).map(text => ({ id: L.newId('i'), text: text.slice(0, 1000) }));
      p.gold = pairs(b.gold, 'i');
      p.qualify = pairs(b.qualify, 'q');
      if (!p.items.length) return L.send(res, 400, { error: '작업 항목을 한 줄에 하나씩 적어 주세요.' });
      if (p.qualify.length < 3) return L.send(res, 400, { error: '자격 테스트 문항을 3개 이상 적어 주세요. (문장 | 정답)' });
      if (p.type === 'label') {
        const bad = [...p.gold, ...p.qualify].find(x => !p.labels.includes(x.answer));
        if (bad) return L.send(res, 400, { error: `정답 '${bad.answer}'이(가) 보기에 없어요.` });
      }
      p.id = L.newId('p'); p.createdAt = Date.now(); p.status = b.status === 'paused' ? 'paused' : 'active'; p.version = 1; p.versions = [];
      await db.set('project:' + p.id, p); await db.sadd('projects', p.id);
      return L.send(res, 200, { ok: true, id: p.id });
    }

    /* 지침·설정 수정 (지침이 바뀌면 버전이 올라가고 이전 지침이 기록됨) */
    case 'update': {
      const old = await L.getProject(b.id);
      if (!old) return L.send(res, 404, { error: '프로젝트를 찾지 못했어요.' });
      const p = buildProject({ ...old, ...b, labels: old.labels, type: old.type }, old);
      if (b.instructions != null && b.instructions !== old.instructions) {
        p.versions = [...(old.versions || []), { v: old.version, instructions: old.instructions, until: Date.now() }];
        p.version = (old.version || 1) + 1;
      }
      if (['active', 'paused', 'closed'].includes(b.status)) p.status = b.status;
      if (p.priorityHours > 0 && !(Number(old.priorityHours) > 0)) p.openedAt = Date.now(); // 우선 공개를 켜는 순간부터 시간 계산
      if (b.addItems) p.items = [...(old.items || []), ...lines(b.addItems).map(text => ({ id: L.newId('i'), text }))];

      // 검증(골드) 문항 추가: "문장 | 정답". 같은 문장이 작업 항목에 있으면 그 항목을 검증 문항으로 옮겨요.
      let moved = 0, addedGold = 0, fixedGold = 0;
      if (b.addGold) {
        const rows = pairs(b.addGold, 'g');
        const bad = p.type === 'label' ? rows.find(r => !p.labels.includes(r.answer)) : null;
        if (bad) return L.send(res, 400, { error: `검증 문항 정답 "${bad.answer}"이(가) 보기에 없어요. 보기: ${p.labels.join(', ')}` });
        const same = (x, y) => String(x).replace(/\s+/g, ' ').trim() === String(y).replace(/\s+/g, ' ').trim();
        const allAns = (await db.hgetall('ans:' + p.id)) || {};
        for (const r of rows) {
          const ex = (p.gold || []).find(g => same(g.text, r.text));
          if (ex) {
            if (ex.answer !== r.answer) {
              p.gold = p.gold.map(g => g === ex ? { ...g, answer: r.answer } : g); fixedGold++;
              // 이미 답한 사람들을 새 기준 답으로 다시 채점 (이의 신청으로 결정된 건 그대로 둬요)
              for (const [f, rec] of Object.entries(allAns)) {
                if (!f.startsWith(ex.id + ':') || !rec || !rec.gold || rec.status === 'flagged' || (rec.appeal && rec.appeal !== 'pending')) continue;
                const ok = L.grade(p, rec.a, r.answer), was = rec.status === 'accepted';
                if (ok === was) continue;
                const uid = f.slice(f.indexOf(':') + 1);
                await db.hset('ans:' + p.id, { [f]: { ...rec, status: ok ? 'accepted' : 'rejected', reason: ok ? '기준 답이 바뀌어 다시 채점했어요.' : L.GOLD_HIDDEN } });
                const u = await db.get('user:' + uid);
                if (u) { u.goldCorrect = Math.max(0, Math.min((u.goldCorrect || 0) + (ok ? 1 : -1), u.goldTotal || 0)); await db.set('user:' + uid, u); }
                if (ok) await L.credit(uid, p.reward);
              }
            }
            continue;
          }
          const it = (p.items || []).find(x => same(x.text, r.text));
          if (it) {
            p.items = p.items.filter(x => x.id !== it.id);
            for (const f of Object.keys(allAns)) if (f.startsWith(it.id + ':')) await db.hdel('ans:' + p.id, f);
            await db.hdel('state:' + p.id, it.id);
            p.gold = [...(p.gold || []), { id: it.id, text: it.text, answer: r.answer }];
            moved++;
          } else {
            p.gold = [...(p.gold || []), r];
            addedGold++;
          }
        }
      }
      await db.set('project:' + p.id, p);
      return L.send(res, 200, { ok: true, version: p.version, moved, addedGold, fixedGold });
    }

    /* 검수할 것 모아 보기 */
    case 'review': {
      const p = await L.getProject(b.pid);
      if (!p) return L.send(res, 404, { error: '프로젝트를 찾지 못했어요.' });
      const st = (await db.hgetall('state:' + p.id)) || {};
      const all = (await db.hgetall('ans:' + p.id)) || {};
      const byItem = {};
      for (const [f, v] of Object.entries(all)) {
        const [itemId, uid] = [f.slice(0, f.indexOf(':')), f.slice(f.indexOf(':') + 1)];
        (byItem[itemId] = byItem[itemId] || []).push({ ...v, uid });
      }
      const out = [];
      for (const it of p.items || []) {
        const s = st[it.id] || {};
        const ans = byItem[it.id] || [];
        if (p.type === 'label' && s.status === 'review') out.push({ itemId: it.id, text: it.text, tally: s.tally, answers: ans });
        if (p.type === 'convert' && ans.some(a => a.status === 'pending')) out.push({ itemId: it.id, text: it.text, answers: ans.filter(a => a.status !== 'flagged') });
      }
      return L.send(res, 200, { project: { id: p.id, title: p.title, type: p.type, labels: p.labels }, items: out });
    }

    /* 라벨형: 의견이 갈린 항목 최종 판정 */
    case 'resolve': {
      const p = await L.getProject(b.pid);
      if (!p || p.type !== 'label') return L.send(res, 400, { error: '라벨형 프로젝트가 아니에요.' });
      if (!p.labels.includes(b.final)) return L.send(res, 400, { error: '보기에 없는 답이에요.' });
      await W.finalize(p, b.itemId, b.final, 'admin');
      return L.send(res, 200, { ok: true });
    }

    /* 변환형: 답 하나 채택/반려 */
    case 'judge': {
      const p = await L.getProject(b.pid);
      if (!p) return L.send(res, 404, { error: '프로젝트를 찾지 못했어요.' });
      const ok = await W.judge(p, b.itemId, b.uid, !!b.accept, String(b.reason || '').slice(0, 200));
      return L.send(res, ok ? 200 : 404, ok ? { ok: true } : { error: '답을 찾지 못했어요.' });
    }

    /* 이의 신청 */
    case 'appeals': {
      const all = Object.values((await db.hgetall('appeals')) || {}).sort((a, c) => c.ts - a.ts);
      return L.send(res, 200, { appeals: all.slice(0, 100) });
    }
    case 'appealDecide': {
      const a = await db.hget('appeals', b.id);
      if (!a || a.status !== 'pending') return L.send(res, 404, { error: '처리할 이의 신청이 없어요.' });
      const p = await L.getProject(a.pid);
      const rec = (await W.answersFor(a.pid, a.itemId)).find(x => x.uid === a.uid);
      if (p && rec) {
        const accept = !!b.accept;
        const g = rec.gold ? (p.gold || []).find(x => x.id === a.itemId) : null;
        const std = g ? ` 기준 답: ${g.answer}.` : '';
        const note = String(b.note || '').slice(0, 200);
        await W.setAnswer(a.pid, a.itemId, a.uid, {
          ...rec, uid: undefined, appeal: accept ? 'accepted' : 'denied',
          status: accept ? 'accepted' : 'rejected',
          reason: accept
            ? `이의 신청이 받아들여졌어요.${std}${note ? ' ' + note : ''}`
            : `이의 신청 검토 결과 기존 판정을 유지해요.${std}${note ? ' ' + note : ''}`,
        });
        if (accept && rec.status !== 'accepted') {
          await L.credit(a.uid, p.reward);
          if (rec.gold) { const u = await db.get('user:' + a.uid); if (u) { u.goldCorrect = Math.min((u.goldCorrect || 0) + 1, u.goldTotal || 0); await db.set('user:' + a.uid, u); } }
        }
      }
      await db.hset('appeals', { [a.id]: { ...a, status: b.accept ? 'accepted' : 'denied', decidedAt: Date.now(), decisionNote: b.note || '' } });
      return L.send(res, 200, { ok: true });
    }

    /* 납품용 결과 + 품질 리포트 */
    case 'export': {
      const p = await L.getProject(b.pid);
      if (!p) return L.send(res, 404, { error: '프로젝트를 찾지 못했어요.' });
      const st = (await db.hgetall('state:' + p.id)) || {};
      const all = (await db.hgetall('ans:' + p.id)) || {};
      const goldIds = new Set((p.gold || []).map(g => g.id));
      const rows = Object.entries(all).map(([f, v]) => ({ itemId: f.slice(0, f.indexOf(':')), uid: f.slice(f.indexOf(':') + 1), ...v }));
      const results = (p.items || []).map(it => {
        const s = st[it.id] || { status: 'open', count: 0 };
        const ans = rows.filter(r => r.itemId === it.id && r.status !== 'flagged');
        const votes = {};
        ans.forEach(r => { votes[r.a] = (votes[r.a] || 0) + 1; });
        return {
          id: it.id, text: it.text, status: s.status, final: s.final ?? null,
          agreement: s.agreement ?? null, decidedBy: s.by || null, answers: ans.length,
          votes: p.type === 'label' ? votes : undefined,
          accepted: p.type === 'convert' ? ans.filter(r => r.status === 'accepted').map(r => r.a) : undefined,
        };
      });
      const done = results.filter(r => r.status === 'done');
      const goldRows = rows.filter(r => goldIds.has(r.itemId) && r.status !== 'flagged');
      const report = {
        project: p.title, client: p.client, type: p.type, guidelineVersion: p.version, exportedAt: new Date().toISOString(),
        items: results.length, done: done.length,
        review: results.filter(r => r.status === 'review').length,
        avgAgreement: done.length ? done.reduce((a, r) => a + (r.agreement || 0), 0) / done.length : null,
        decidedByMajority: done.filter(r => r.decidedBy === 'majority').length,
        decidedByAdmin: done.filter(r => r.decidedBy === 'admin').length,
        contributors: new Set(rows.map(r => r.uid)).size,
        totalAnswers: rows.length,
        excludedTooFast: rows.filter(r => r.status === 'flagged').length,
        goldChecks: goldRows.length,
        goldAccuracy: goldRows.length ? goldRows.filter(r => r.status === 'accepted').length / goldRows.length : null,
        redundancy: p.redundancy,
        note: '작업자 신원은 익명 처리되어 포함되지 않습니다.',
      };
      return L.send(res, 200, { report, results });
    }

    /* 정산 */
    case 'balances': {
      const uids = await db.smembers('users');
      const list = await Promise.all(uids.map(async uid => {
        const u = await db.get('user:' + uid);
        if (!u) return null;
        const bal = await L.balanceOf(uid);
        return { uid, username: u.username, tier: L.TIER_NAME[L.tierOf(u)], answers: u.answers || 0, accuracy: L.accuracy(u), flags: u.flags || 0, paused: !!u.paused, wallet: u.wallet || null, walletOk: L.walletOk(u), ...bal };
      }));
      const payouts = ((await db.get('payouts')) || []).slice(0, 100);
      return L.send(res, 200, { users: list.filter(Boolean).sort((a, c) => c.balance - a.balance), payouts });
    }
    case 'markPaid': {
      const u = await db.get('user:' + b.uid);
      const amount = Number(b.amount);
      if (!u || !(amount > 0)) return L.send(res, 400, { error: '사용자와 금액을 확인해 주세요.' });
      const bal = await L.balanceOf(b.uid);
      if (L.toUnits(amount) > L.toUnits(bal.balance)) return L.send(res, 400, { error: `미지급 잔액(${bal.balance} π)보다 많아요.` });
      await db.hincrby('paid', b.uid, L.toUnits(amount));
      const log = (await db.get('payouts')) || [];
      log.unshift({ uid: b.uid, username: u.username, amount, memo: String(b.memo || '').slice(0, 120), ts: Date.now() });
      await db.set('payouts', log.slice(0, 1000));
      if (u.wallet) { u.wallet = { ...u.wallet, paid: true }; await db.set('user:' + u.uid, u); }
      return L.send(res, 200, { ok: true });
    }

    /* 의뢰 문의 */
    case 'inquiries': {
      const all = Object.values((await db.hgetall('inq')) || {}).filter(Boolean).sort((a, c) => c.ts - a.ts);
      return L.send(res, 200, { inquiries: all.slice(0, 200), fresh: all.filter(x => x.status === 'new').length });
    }
    case 'inquiryDone': {
      const q = await db.hget('inq', String(b.id || ''));
      if (!q) return L.send(res, 404, { error: '문의를 찾지 못했어요.' });
      await db.hset('inq', { [q.id]: { ...q, status: 'done', doneAt: Date.now() } });
      return L.send(res, 200, { ok: true });
    }

    default:
      return L.send(res, 400, { error: '알 수 없는 관리자 요청이에요.' });
  }
});
