// GET /api/stats — 누구나 볼 수 있는 공개 통계
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  const projects = await L.listProjects();
  let doneItems = 0, agreeSum = 0, answers = 0;
  for (const p of projects) {
    const st = (await L.db().hgetall('state:' + p.id)) || {};
    for (const s of Object.values(st)) {
      if (s && s.status === 'done') { doneItems++; agreeSum += s.agreement || 0; }
    }
    const ans = (await L.db().hgetall('ans:' + p.id)) || {};
    answers += Object.keys(ans).length;
  }
  const sumHash = async k => Object.values((await L.db().hgetall(k)) || {}).reduce((a, v) => a + Number(v || 0), 0);
  const [earned, paid, workers] = await Promise.all([sumHash('earned'), sumHash('paid'), L.db().scard('users')]);
  return L.send(res, 200, {
    projects: projects.length,
    activeProjects: projects.filter(p => p.status === 'active').length,
    inviteProjects: projects.filter(p => p.status === 'active' && p.inviteOnly).length,
    invitedPeople: new Set(projects.filter(p => p.status === 'active' && p.inviteOnly).flatMap(p => p.invite || [])).size,
    workers, answers, doneItems,
    avgAgreement: doneItems ? agreeSum / doneItems : null,
    totalEarned: L.fromUnits(earned), totalPaid: L.fromUnits(paid),
  });
});
