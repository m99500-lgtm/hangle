// POST /api/auth — Pi 로그인 확인 후 작업자 정보 돌려주기
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'POST만 가능해요.' });
  const auth = await L.requireUser(req);
  if (!auth) return L.send(res, 401, { error: 'Pi 로그인을 확인하지 못했어요. Pi Browser에서 다시 열어 주세요.' });
  const u = await L.loadUser(auth);
  await L.saveUser(u);
  const tier = L.tierOf(u);
  return L.send(res, 200, {
    user: { username: u.username, tier, tierName: L.TIER_NAME[tier], paused: !!u.paused },
  });
});
