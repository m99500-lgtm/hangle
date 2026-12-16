// GET /api/projects — 진행 중인 프로젝트 목록 (+ 로그인했다면 내 상태)
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const auth = await L.requireUser(req).catch(() => null);
  const user = auth ? await L.loadUser(auth) : null;
  const tier = user ? L.tierOf(user) : null;
  const all = (await L.listProjects()).filter(p => p.status === 'active' && L.isInvited(p, auth));

  const out = await Promise.all(all.map(async p => {
    const pub = L.publicProject(p);
    const state = (await L.db().hgetall('state:' + p.id)) || {};
    const done = Object.values(state).filter(s => s && s.status === 'done').length;
    const need = (p.redundancy || 3) * (p.items || []).length;
    const got = (p.items || []).reduce((a, it) => { const s = state[it.id]; return a + (s ? (s.status === 'open' ? Math.min(s.count || 0, p.redundancy || 3) : (p.redundancy || 3)) : 0); }, 0);
    pub.progress = { done, total: pub.itemCount, got, need };
    pub.needsQualify = L.needsQualify(p);
    if (user) {
      const mine = await L.db().smembers('done:' + p.id + ':' + user.uid);
      const todayCount = Number(await L.db().get('day:' + user.uid + ':' + p.id + ':' + L.today()) || 0);
      pub.me = {
        qualified: L.needsQualify(p) ? !!(user.qualified || {})[p.id] : !user.paused,
        tierOk: L.TIER_RANK[tier] >= L.TIER_RANK[L.effectiveTier(p)],
        needWallet: Number(p.reward) > 0 && !L.walletReady(user),
        answered: mine.length, today: todayCount,
      };
    }
    return pub;
  }));
  return L.send(res, 200, { projects: out });
});
