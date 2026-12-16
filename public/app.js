// Hangle 작업자 화면
const OPERATOR = '운영: 007로저 · X @minkyeungsoon31';   // 운영자 표시 (바꿔도 돼요)
const DEV = new URLSearchParams(location.search).get('dev'); // 테스트용: ?dev=이름 (서버 DEV_MODE=1일 때만 동작)

const S = { token: null, user: null, tab: 'work', projects: [] };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoursLeft = t => { const h = Math.max(0, (t - Date.now()) / 3600e3); return h >= 1 ? Math.ceil(h) + '시간' : Math.max(1, Math.ceil(h * 60)) + '분'; };
const isTrial = p => !(Number(p.reward) > 0);
const rewardChip = p => isTrial(p) ? '<span class="chip warn">체험용 · 무보상</span>' : `<span class="chip">건당 ${pi(p.reward)}</span>`;
const pi = n => (Math.round(Number(n || 0) * 1e7) / 1e7).toLocaleString('ko-KR', { maximumFractionDigits: 7 }) + ' π';
const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
const TYPE_NAME = { label: '속뜻 판정', convert: '표준어 풀이' };
const TIER_NAME = { bronze: '브론즈', silver: '실버', gold: '골드' };

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 2600); }

async function api(path, opt = {}) {
  const h = { 'content-type': 'application/json' };
  if (S.token) h.authorization = 'Bearer ' + S.token;
  if (DEV) h['x-dev-user'] = encodeURIComponent(DEV);
  const r = await fetch(path, { method: opt.method || 'GET', headers: h, body: opt.body ? JSON.stringify(opt.body) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  if (!r.ok) throw new Error(d.error || '요청에 실패했어요.');
  return d;
}

/* ---------- Pi 로그인 ---------- */
let piReady = false;
try { if (!DEV && window.Pi) { Pi.init({ version: '2.0' }); piReady = true; } } catch (e) {}

async function login(silent) {
  try {
    if (!DEV) {
      if (!piReady) throw new Error('Pi Browser에서 열어 주세요.');
      const auth = await Promise.race([
        Pi.authenticate(['username'], () => {}),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Pi Browser에서 열어 주세요.')), 12000)),
      ]);
      S.token = auth.accessToken;
    }
    // 로그인 확인과 작업 목록을 동시에 받아서 기다리는 시간을 줄여요
    const [d, list] = await Promise.all([
      api('/api/auth', { method: 'POST' }),
      S.tab === 'work' ? api('/api/projects').catch(() => null) : Promise.resolve(null),
    ]);
    S.user = d.user; renderWho();
    try { localStorage.setItem('hangleLastUser', d.user.username); } catch {}
    if (list) { S.prefetched = list; saveListCache(list); }
    render(true);
  } catch (e) { if (!silent) toast(e.message); if (S.booting) { S.booting = false; renderWho(); render(true); } }
  S.booting = false;
}
function renderWho() {
  const w = $('#who');
  if (!S.user && S.booting) { w.innerHTML = '<span class="chip">Pi 계정 확인 중…</span>'; return; }
  if (!S.user) { w.innerHTML = '<button class="btn small" id="loginBtn">Pi 로그인</button>'; $('#loginBtn').onclick = () => login(); return; }
  w.innerHTML = `<span class="chip accent">${esc(TIER_NAME[S.user.tier])} · @${esc(S.user.username)}</span>`;
  setupInboxTab();
}

/* ---------- 운영자 전용: 의뢰 문의함 ---------- */
function setupInboxTab() {
  const nav = $('nav.tabs');
  let b = $('#inboxTab');
  if (!S.user || !S.user.operator) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('button'); b.id = 'inboxTab'; b.dataset.tab = 'inbox';
    b.onclick = () => { document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b)); S.tab = 'inbox'; render(); };
    nav.appendChild(b);
  }
  const n = S.user.inbox || 0;
  b.innerHTML = '문의' + (n ? ` <span class="badge">${n}</span>` : '');
  if (n && !S.inboxToasted) { S.inboxToasted = true; toast(`📩 새 의뢰 문의 ${n}건이 있어요.`); }
}
const QTYPE = { nuance: '속뜻·비꼼 판정', dialect: '사투리·신조어 풀이', evaluation: 'AI 답변 평가', other: '기타' };
async function renderInbox() {
  loading();
  let d; try { d = await api('/api/inbox'); } catch (e) { return view(`<div class="notice">${esc(e.message)}</div>`); }
  S.user.inbox = d.fresh; setupInboxTab();
  view(`<div class="card"><h3>📩 의뢰 문의함</h3><p class="muted" style="margin:4px 0 0">의뢰처 페이지(clients.html)로 들어온 문의예요. 운영자에게만 보여요.</p></div>
    ${d.inquiries.length ? d.inquiries.map(q => `<div class="card">
      <div class="between"><b>${esc(q.name)}${q.company ? ' · ' + esc(q.company) : ''}</b>${q.status === 'new' ? '<span class="chip bad">새 문의</span>' : '<span class="chip ok">확인함</span>'}</div>
      <div class="muted">${new Date(q.ts).toLocaleString('ko-KR')} · ${esc(QTYPE[q.type] || q.type)}${q.volume ? ' · ' + esc(q.volume) : ''} · ${q.lang === 'ko' ? '한국어' : '영어'}</div>
      <div class="inst" style="margin:8px 0">${esc(q.message)}</div>
      <div class="row"><span class="chip" style="user-select:all">${esc(q.email)}</span>
        <button class="btn small ghost" data-copy="${esc(q.email)}">이메일 복사</button>
        ${q.status === 'new' ? `<button class="btn small" data-done="${esc(q.id)}">확인했어요</button>` : `<button class="btn small ghost" data-undo="${esc(q.id)}">다시 새 문의로</button>`}</div>
    </div>`).join('') : '<div class="card center muted">아직 들어온 문의가 없어요.</div>'}`);
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('이메일 주소를 복사했어요.'); } catch { toast('주소를 길게 눌러 복사해 주세요.'); }
  });
  document.querySelectorAll('[data-done],[data-undo]').forEach(b => b.onclick = async () => {
    try { await api('/api/inbox', { method: 'POST', body: { id: b.dataset.done || b.dataset.undo, status: b.dataset.done ? 'done' : 'new' } }); renderInbox(); } catch (e) { toast(e.message); }
  });
}

/* ---------- 탭 ---------- */
document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
  S.tab = b.dataset.tab; render();
});
function render(quiet) { if (S.tab === 'work') return renderList(quiet); if (S.tab === 'me') return renderMe(); if (S.tab === 'inbox') return renderInbox(); return renderTrust(); }
let viewSeq = 0;
const view = (html, keep) => { viewSeq++; $('#view').innerHTML = html; if (!keep) window.scrollTo(0, 0); };
const loading = () => view('<p class="muted center" style="padding:40px 0">불러오는 중…</p>');

/* ---------- 프로젝트 목록 ---------- */
async function renderList(quiet) {
  let d = S.prefetched; S.prefetched = null;
  if (!d) {
    const cached = readListCache();
    if (cached) drawList(cached, true);   // 지난번 목록을 먼저 보여 주고, 새 목록을 받아 오면 바꿔요
    else if (!quiet || !$('#view').children.length) skeleton();
    const mySeq = viewSeq;
    try { d = await api('/api/projects'); saveListCache(d); } catch (e) { if (!cached) return view(`<div class="notice">${esc(e.message)}</div>`); return; }
    if (viewSeq !== mySeq) { S.projects = d.projects; return; }   // 그사이 다른 화면으로 갔으면 화면은 건드리지 않아요
    return drawList(d, false, true);
  }
  drawList(d, false, quiet);
}
const LIST_KEY = () => 'hangleList:' + (S.user ? S.user.username : (S.booting ? lastUser() : ''));
const lastUser = () => { try { return localStorage.getItem('hangleLastUser') || ''; } catch { return ''; } };
function saveListCache(d) { try { localStorage.setItem(LIST_KEY(), JSON.stringify(d)); } catch {} }
function readListCache() { try { return JSON.parse(localStorage.getItem(LIST_KEY()) || 'null'); } catch { return null; } }
function skeleton() {
  view('<div class="card sk"><i></i><i></i><i class="s"></i></div>'.repeat(3));
}
function drawList(d, stale, keep) {
  S.projects = d.projects;
  const intro = `<div class="card">
    <h3>검증된 한국어 감각이 AI를 바꿔요</h3>
    <p class="muted" style="margin:6px 0 0">① 지침 읽기 → ② 작업 → ③ 검수 후 등급·보상. 보상이 있는 실제 의뢰는 자격 테스트를 통과해야 열려요.<br>
    AI가 자주 틀리는 <b>한국어 속뜻·사투리·신조어</b>를 사람의 눈으로 바로잡아요.</p>
    <p class="muted" style="margin:8px 0 0">실제 기업 의뢰는 보통 <b>실버 등급부터</b> 열려요. <a href="#" id="seeRules">참여 기준 보기 →</a></p>
    ${S.user ? '' : '<button class="btn block" style="margin-top:12px" id="introLogin">Pi로 시작하기</button>'}
  </div>
  ${S.user ? `<button class="btn block" id="five" style="margin:4px 0 14px">⚡ 오늘의 5문장 ${fiveDone() ? '· 오늘 완료 ✓' : '· 2분이면 끝나요'}</button>` : ''}`;
  const cards = d.projects.map(p => {
    const prog = p.progress.need ? Math.round(p.progress.got / p.progress.need * 100) : 0;
    let my = '';
    const ph = p.phase;
    const phaseChip = ph ? `<span class="chip accent">⏳ ${TIER_NAME[ph.tier]} 우선 공개 · ${hoursLeft(ph.until)} 뒤 ${TIER_NAME[ph.next]}</span>` : '';
    if (p.me) my = !p.me.tierOk ? `<span class="chip warn">🔒 ${TIER_NAME[p.effectiveTier]} 등급부터</span>`
      : p.me.needWallet ? '<span class="chip warn">💳 지갑 등록 필요</span>'
      : p.me.qualified ? `<span class="chip ok">작업 가능 · 오늘 ${p.me.today}/${p.dailyCap}</span>` : p.needsQualify ? '<span class="chip">자격 테스트 필요</span>' : '<span class="chip warn">자격 테스트로 다시 시작</span>';
    return `<div class="card">
      <div class="between"><h3>${esc(p.title)}</h3></div>
      <div class="row" style="margin:6px 0 8px">
        ${p.inviteOnly ? '<span class="chip ok">🎟 초대됨</span>' : ''}
        <span class="chip accent">${TYPE_NAME[p.type]}</span>
        ${rewardChip(p)}
        <span class="chip">약 ${p.estSeconds}초</span>
        ${phaseChip}${my}
      </div>
      <div class="muted">${esc(p.summary)}</div>
      <div class="bar"><i style="width:${prog}%"></i></div>
      <div class="between muted"><span>답 모이는 중 ${p.progress.got} / ${p.progress.need} · 확정 ${p.progress.done}</span>${p.workerShare != null && !isTrial(p) ? `<span>의뢰 금액 중 작업자 몫 ${p.workerShare}%</span>` : ''}</div>
      <button class="btn ghost block" style="margin-top:12px" data-open="${p.id}">지침 보고 시작하기</button>
    </div>`;
  }).join('');
  view(intro + (cards || '<div class="card muted center">지금 진행 중인 의뢰가 없어요. 곧 새 의뢰로 찾아올게요!</div>'), keep);
  const il = $('#introLogin'); if (il) il.onclick = () => login();
  const fv = $('#five'); if (fv) fv.onclick = startFive;
  const sr = $('#seeRules'); if (sr) sr.onclick = e => { e.preventDefault(); const t = document.querySelector('nav.tabs button[data-tab="trust"]'); if (t) t.click(); };
  document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => renderDetail(S.projects.find(p => p.id === b.dataset.open)));
}

/* ---------- 프로젝트 상세(지침) ---------- */
const EX_NAME = { good: '좋은 예', bad: '나쁜 예', ambiguous: '애매한 예' };
function instructionsHtml(p) {
  return `<div class="inst">${esc(p.instructions)}</div>
    ${(p.examples || []).map(e => `<div class="ex ${e.kind}"><b>${EX_NAME[e.kind] || ''}</b><div>“${esc(e.text)}”</div><div class="muted">${esc(e.note)}</div></div>`).join('')}`;
}
function renderDetail(p) {
  const me = p.me;
  let action = '<button class="btn block" id="go">Pi로 로그인하고 시작</button>';
  if (me && !me.tierOk) action = `<div class="notice">${TIER_NAME[p.minTier]} 등급부터 참여할 수 있어요. 다른 프로젝트에서 실력을 쌓아 주세요.</div>`;
  else if (me && me.qualified) action = '<button class="btn block" id="go">작업 시작</button>';
  else if (me) action = `<button class="btn block" id="go">자격 테스트 시작 (${p.qualifyCount}문항)</button>`;
  view(`<button class="btn ghost small" id="back">← 목록</button>
    <div class="card" style="margin-top:12px">
      <h3>${esc(p.title)}</h3>
      <div class="row" style="margin:6px 0 12px"><span class="chip accent">${TYPE_NAME[p.type]}</span><span class="chip">지침 v${p.version}</span>${rewardChip(p)}${p.inviteOnly ? '<span class="chip ok">🎟 초대됨</span>' : ''}</div>${isTrial(p) ? '<div class="notice">체험용 프로젝트예요. Pi 보상은 없지만, 답한 기록과 정확도는 등급에 그대로 반영돼요. 실제 의뢰가 열리면 높은 등급부터 먼저 참여할 수 있어요.</div>' : ''}
      ${instructionsHtml(p)}
    </div>
    <div class="card">
      <h3>이렇게 운영돼요</h3>
      <ul class="muted" style="padding-left:18px;margin:8px 0 0">
        <li>같은 문장을 <b>${p.redundancy}명</b>이 따로 판단하고, ${p.type === 'label' ? '과반수 답으로 확정해요. 의견이 갈리면 검수자가 최종 판정해요.' : '검수자가 답 하나하나를 확인해요.'}</li>
        <li>정답을 아는 <b>검증 문항</b>이 몰래 섞여 있어요. 정확도가 너무 낮으면 작업이 잠시 멈춰요.</li>
        <li>${p.minSeconds}초 안에 제출한 답은 성의 없는 답으로 보고 제외해요.</li>
        <li>하루 최대 ${p.dailyCap}건까지 할 수 있어요.</li>
        ${isTrial(p) ? '<li>체험용이라 Pi 보상은 없어요. 채택된 답과 정확도는 등급에 반영돼요.</li>' : `<li>채택된 답만 보상하고, 지급은 검수 후 <b>${p.payoutDays}일 안에</b> Pi로 해요.</li>`}
        <li>반려되면 이유를 보여 드리고, 항목마다 <b>한 번</b> 이의 신청할 수 있어요.</li>
      </ul>
    </div>
    ${action}`);
  $('#back').onclick = renderList;
  const go = $('#go');
  if (go) go.onclick = () => { if (!S.user) return login(); if (me && me.qualified) return renderWork(p); renderQuiz(p); };
}

/* ---------- 자격 테스트 ---------- */
async function renderQuiz(p) {
  loading();
  let d; try { d = await api('/api/qualify?pid=' + p.id); } catch (e) { toast(e.message); return renderDetail(p); }
  const answers = {};
  const qhtml = d.questions.map((q, i) => `<div class="q" data-q="${q.id}"><p>${i + 1}. “${esc(q.text)}”</p>
    ${p.type === 'label'
      ? `<div class="choices">${[...p.labels, '판단 불가'].map(l => `<button class="choice${l === '판단 불가' ? ' unsure' : ''}" data-v="${esc(l)}">${esc(l)}</button>`).join('')}</div>`
      : '<input placeholder="표준어로 풀어 쓰기" maxlength="200">'}
  </div>`).join('');
  view(`<button class="btn ghost small" id="back">← 지침</button>
    <div class="card" style="margin-top:12px"><h3>자격 테스트</h3><p class="muted">${d.questions.length}문항 중 ${d.passMark}개 이상 맞히면 통과예요. 하루 3번까지 도전할 수 있어요.</p>
    <details><summary class="muted">지침 다시 보기</summary>${instructionsHtml(p)}</details></div>
    <div class="card">${qhtml}<button class="btn block" id="submitQ">채점하기</button></div>`);
  $('#back').onclick = () => renderDetail(p);
  document.querySelectorAll('.q').forEach(qe => {
    qe.querySelectorAll('.choice').forEach(c => c.onclick = () => {
      qe.querySelectorAll('.choice').forEach(x => x.classList.toggle('on', x === c)); answers[qe.dataset.q] = c.dataset.v;
    });
    const inp = qe.querySelector('input'); if (inp) inp.oninput = () => { answers[qe.dataset.q] = inp.value; };
  });
  $('#submitQ').onclick = async () => {
    if (Object.keys(answers).filter(k => answers[k]).length < d.questions.length) return toast('모든 문항에 답해 주세요.');
    $('#submitQ').disabled = true;
    try {
      const r = await api('/api/qualify', { method: 'POST', body: { pid: p.id, answers } });
      if (r.passed) { p.me = { ...(p.me || {}), qualified: true, tierOk: true }; }
      view(`<div class="card center"><h3>${r.passed ? '🎉 통과했어요!' : '아쉽게도 통과하지 못했어요'}</h3>
        <p class="muted">${r.correct} / ${r.total} 정답 (통과 기준 ${r.passMark}개)${r.passed ? '' : ` · 오늘 남은 기회 ${r.triesLeft}번`}</p></div>
        <div class="card list">${r.results.map(x => `<div class="it"><div class="between"><b>“${esc(x.text)}”</b><span class="chip ${x.ok ? 'ok' : 'bad'}">${x.ok ? '정답' : '오답'}</span></div>
          <div class="muted">내 답: ${esc(x.yours || '—')}${x.ok ? '' : ` · ${p.type === 'label' ? '정답' : '핵심 뜻'}: ${esc(x.expected.split('/')[0])}`}</div></div>`).join('')}</div>
        ${r.passed ? '<button class="btn block" id="next">작업 시작</button>' : '<button class="btn ghost block" id="next">지침 다시 읽기</button>'}`);
      $('#next').onclick = () => r.passed ? renderWork(p) : renderDetail(p);
    } catch (e) { toast(e.message); $('#submitQ').disabled = false; }
  };
}

/* ---------- 작업 ---------- */
/* ---------- 오늘의 5문장: 할 수 있는 프로젝트를 골라 5문장만 빠르게 ---------- */
const fiveKey = () => 'hangleFive:' + (S.user ? S.user.username : '') + ':' + new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const fiveDone = () => { try { return localStorage.getItem(fiveKey()) === '1'; } catch { return false; } };
function startFive() { S.five = { left: 5, skip: [] }; nextFive(); }
function nextFive() {
  const ok = (S.projects || []).filter(p => p.me && p.me.tierOk && !p.me.needWallet && p.me.qualified && p.me.today < p.dailyCap && !S.five.skip.includes(p.id));
  if (!ok.length) {
    const left = S.five.left; S.five = null;
    return view(`<div class="card center"><h3>${left < 5 ? '여기까지 했어요!' : '지금 바로 할 문장이 없어요'}</h3>
      <p class="muted">${left < 5 ? `${5 - left}문장을 남겼어요. 고마워요 🍀` : '자격 테스트가 필요한 프로젝트는 목록에서 먼저 테스트를 봐 주세요.'}</p>
      <button class="btn ghost" id="back">목록으로</button></div>`), ($('#back').onclick = renderList);
  }
  // 답이 덜 모인 프로젝트부터
  ok.sort((a, b) => (a.progress.got / (a.progress.need || 1)) - (b.progress.got / (b.progress.need || 1)));
  renderWork(ok[0]);
}
function finishFive() {
  S.five = null;
  try { localStorage.setItem(fiveKey(), '1'); } catch {}
  view(`<div class="card center"><div style="font-size:40px">🎉</div><h3>오늘의 5문장 완료!</h3>
    <p class="muted">남겨 주신 답이 모여 한국어를 더 잘 아는 AI를 만들어요. 등급과 정확도는 '내 기록'에서 확인할 수 있어요.</p>
    <div class="row" style="justify-content:center;margin-top:10px"><button class="btn" id="more">5문장 더 하기</button><button class="btn ghost" id="back">목록으로</button></div></div>`);
  $('#more').onclick = startFive; $('#back').onclick = renderList;
}

async function renderWork(p) {
  loading();
  let t; try { t = await api('/api/task?pid=' + p.id); } catch (e) { if (S.five) { S.five.skip.push(p.id); return nextFive(); } toast(e.message); return renderDetail(p); }
  if (t.empty) {
    if (S.five) { S.five.skip.push(p.id); return nextFive(); }
    return view(`<div class="card center"><h3>오늘은 여기까지!</h3><p class="muted">${esc(t.reason)}</p>
      <button class="btn ghost" id="back">목록으로</button></div>`), ($('#back').onclick = renderList);
  }
  let picked = null;
  view(`<div class="between"><button class="btn ghost small" id="stop">그만하기</button><span class="chip">오늘 ${t.today} / ${t.dailyCap}</span></div>
    ${S.five ? `<div class="fivebar">⚡ 오늘의 5문장 · ${5 - S.five.left + 1} / 5</div>` : ''}
    <div class="prompt">“${esc(t.item.text)}”</div>
    <p class="dots center" title="이 문장에 모인 답">${'●'.repeat(t.got || 0)}${'○'.repeat(Math.max(0, (t.need || 3) - (t.got || 0)))} <span class="muted">${t.got ? `이미 ${t.got}명이 답했어요 · ${t.need}명이 모이면 확정` : `첫 답을 남겨 주세요 · ${t.need}명이 모이면 확정`}</span></p>
    ${t.type === 'label'
      ? `<p class="muted center" style="margin:0 0 10px">이 문장의 진짜 의도는?</p><div class="choices">${t.labels.map(l => `<button class="choice" data-v="${esc(l)}">${esc(l)}</button>`).join('')}
         <button class="choice unsure" data-v="${esc(t.unsure)}">${esc(t.unsure)} — 맥락이 없어 정말 모르겠어요</button></div>`
      : `<p class="muted center" style="margin:0 0 10px">누구나 알아듣는 표준어로 풀어 쓰면?</p>
         <textarea id="ans" rows="3" maxlength="300" placeholder="예: 밥 먹었니?"></textarea>
         <button class="choice unsure" style="margin-top:8px" data-v="${esc(t.unsure)}">${esc(t.unsure)} — 처음 보는 말이거나 뜻이 여러 개예요</button>`}
    <button class="btn block" id="send" style="margin-top:14px" ${t.type === 'label' ? 'disabled' : ''}>제출하고 다음</button>
    <details style="margin-top:16px"><summary class="muted">지침 다시 보기 (v${p.version})</summary>${instructionsHtml(p)}</details>`);
  $('#stop').onclick = () => { if (S.five) { S.five = null; return renderList(); } renderDetail(p); };
  document.querySelectorAll('.choice').forEach(c => c.onclick = () => {
    const on = !c.classList.contains('on');
    document.querySelectorAll('.choice').forEach(x => x.classList.remove('on'));
    if (on) c.classList.add('on');
    picked = on ? c.dataset.v : null;
    if (t.type === 'label') $('#send').disabled = !picked;
    else if (on) $('#ans').value = '';
  });
  if (t.type === 'convert') $('#ans').oninput = () => { if ($('#ans').value) { picked = null; document.querySelectorAll('.choice').forEach(x => x.classList.remove('on')); } };
  $('#send').onclick = async () => {
    const answer = t.type === 'label' ? picked : (picked || $('#ans').value.trim());
    if (!answer) return toast('답을 입력하거나 고른 뒤 제출해 주세요.');
    $('#send').disabled = true;
    try {
      const r = await api('/api/task', { method: 'POST', body: { pid: p.id, itemId: t.item.id, answer } });
      if (r.feedback) toast(r.feedback.message); else toast('제출했어요 ✓');
      if (r.feedback && r.feedback.paused) { S.five = null; S.user && (S.user.paused = true); return renderDetail({ ...p, me: { ...(p.me || {}), qualified: false, tierOk: true } }); }
      if (S.five) { S.five.left--; if (S.five.left <= 0) return finishFive(); }
      renderWork(p);
    } catch (e) { toast(e.message); renderWork(p); }
  };
}

/* ---------- 내 기록 ---------- */
/* ---------- 메인넷 지갑 (공개 주소만) ---------- */
const shortAddr = a => a ? a.slice(0, 6) + '…' + a.slice(-6) : '';
function walletCard(m) {
  const w = m.wallet;
  const badge = !w ? '<span class="chip">미등록</span>'
    : m.walletOk ? '<span class="chip ok">✅ 메인넷 지갑 확인됨</span>'
    : w.status === 'missing' ? '<span class="chip bad">메인넷에서 못 찾음</span>' : '<span class="chip warn">확인 대기</span>';
  return `<div class="card" style="margin-top:14px" id="walletCard">
    <div class="between"><h3>💳 보상 받을 지갑</h3>${badge}</div>
    <p class="muted" style="margin:6px 0 8px">보상이 있는 작업은 Pi <b>메인넷 지갑의 공개 주소</b>를 등록해야 참여할 수 있어요. 공개 주소는 G로 시작하는 56자리예요. Pi 지갑의 '받기' 화면에서 복사할 수 있어요.</p>
    ${w ? `<div class="kv" style="word-break:break-all">${esc(w.address)}</div>` : ''}
    <div class="notice" style="margin:8px 0">⚠️ <b>패스프레이즈(비밀 문구 24단어)는 절대 적지 마세요.</b> Hangle은 공개 주소만 받아요. 비밀 문구를 달라는 곳은 모두 사기예요.</div>
    <input id="walletIn" placeholder="G로 시작하는 공개 주소" autocomplete="off" autocapitalize="characters" spellcheck="false">
    <div class="row" style="margin-top:8px"><button class="btn small" id="walletSave">${w ? '주소 바꾸기' : '등록하기'}</button>
      ${w && !m.walletOk ? '<button class="btn small ghost" id="walletRe">다시 확인</button>' : ''}</div>
  </div>`;
}
function bindWallet() {
  const save = $('#walletSave'); if (!save) return;
  save.onclick = async () => {
    const v = $('#walletIn').value;
    if (v.trim().split(/\s+/).length >= 8) { $('#walletIn').value = ''; return toast('패스프레이즈처럼 보여요! 지웠어요. 비밀 문구는 어디에도 적지 마세요.'); }
    try { await api('/api/me', { method: 'POST', body: { action: 'wallet', address: v } }); toast('지갑 주소를 등록했어요.'); renderMe(); } catch (e) { $('#walletIn').value = ''; toast(e.message); }
  };
  const re = $('#walletRe'); if (re) re.onclick = async () => {
    try { await api('/api/me', { method: 'POST', body: { action: 'walletRecheck' } }); renderMe(); } catch (e) { toast(e.message); }
  };
}

async function renderMe() {
  if (!S.user) return view(`<div class="card center"><h3>내 기록</h3><p class="muted">로그인하면 등급, 정확도, 보상 내역을 볼 수 있어요.</p><button class="btn" id="lg">Pi 로그인</button></div>`), ($('#lg').onclick = () => login());
  loading();
  let m; try { m = await api('/api/me'); } catch (e) { return view(`<div class="notice">${esc(e.message)}</div>`); }
  view(`${m.paused ? '<div class="notice">최근 정확도가 기준보다 낮아 작업이 잠시 멈췄어요. 지침을 다시 읽고 자격 테스트를 다시 통과하면 풀려요.</div>' : ''}
    <div class="grid3">
      <div class="tile"><small>등급</small><b>${esc(m.tierName)}</b></div>
      <div class="tile"><small>검증 정확도</small><b>${pct(m.accuracy)}</b></div>
      <div class="tile"><small>제출한 답</small><b>${m.answers}</b></div>
    </div>
    <p class="muted" style="margin:8px 2px 14px">다음 등급 → ${esc(m.next)}${m.flags ? ` · 너무 빠른 제출 경고 ${m.flags}회` : ''}</p>
    <div class="grid3">
      <div class="tile"><small>누적 보상</small><b>${pi(m.earned)}</b></div>
      <div class="tile"><small>지급 완료</small><b>${pi(m.paid)}</b></div>
      <div class="tile"><small>지급 예정</small><b>${pi(m.balance)}</b></div>
    </div>
    ${walletCard(m)}
    <div class="card list" style="margin-top:14px"><h3>최근 답변</h3>
      ${m.history.length ? m.history.map(h => `<div class="it">
        <div class="between"><span class="muted">${esc(h.title)}</span>
          <span class="chip ${h.status === 'accepted' ? 'ok' : h.status === 'rejected' || h.status === 'flagged' ? 'bad' : ''}">${esc(h.statusName)}${h.reward ? ' +' + pi(h.reward) : ''}</span></div>
        <div>“${esc(h.text)}” → <b>${esc(h.answer)}</b></div>
        ${h.reason ? `<div class="muted">${esc(h.reason)}</div>` : ''}
        ${h.appeal ? `<div class="muted">이의 신청: ${h.appeal === 'pending' ? '검토 중' : h.appeal === 'accepted' ? '받아들여짐 ✓' : '기존 판정 유지'}</div>` : ''}
        ${h.canAppeal ? `<button class="btn ghost small" style="margin-top:6px" data-ap="${h.pid}|${h.itemId}">이의 신청</button>
          <div class="hide" data-apbox="${h.pid}|${h.itemId}"><textarea rows="2" maxlength="300" placeholder="왜 내 답도 맞다고 생각하나요?"></textarea><button class="btn small" style="margin-top:6px">보내기</button></div>` : ''}
      </div>`).join('') : '<p class="muted">아직 제출한 답이 없어요.</p>'}
    </div>
    <div class="card list"><h3>지급 내역</h3>
      ${m.payouts.length ? m.payouts.map(x => `<div class="it between"><span>${new Date(x.ts).toLocaleDateString('ko-KR')} ${esc(x.memo)}</span><b>${pi(x.amount)}</b></div>`).join('') : '<p class="muted">아직 지급 내역이 없어요.</p>'}
    </div>`);
  bindWallet();
  document.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => {
    const box = document.querySelector(`[data-apbox="${b.dataset.ap}"]`); box.classList.toggle('hide');
    box.querySelector('button').onclick = async () => {
      const [pid, itemId] = b.dataset.ap.split('|');
      const note = box.querySelector('textarea').value.trim();
      if (!note) return toast('이유를 적어 주세요.');
      try { await api('/api/me', { method: 'POST', body: { action: 'appeal', pid, itemId, note } }); toast('이의 신청을 보냈어요.'); renderMe(); } catch (e) { toast(e.message); }
    };
  });
}

/* ---------- 신뢰 (공개 통계와 원칙) ---------- */
async function renderTrust() {
  loading();
  let s = {}; try { s = await api('/api/stats'); } catch (e) {}
  view(`<div class="grid2">
      <div class="tile"><small>참여 작업자</small><b>${s.workers ?? '—'}명</b></div>
      <div class="tile"><small>완료한 항목</small><b>${s.doneItems ?? '—'}건</b></div>
      <div class="tile"><small>평균 합의율</small><b>${pct(s.avgAgreement)}</b></div>
      <div class="tile"><small>지급한 Pi</small><b>${s.totalPaid != null ? pi(s.totalPaid) : '—'}</b></div>
    </div>
    <p class="muted" style="margin:8px 2px 14px">숫자는 실제 기록에서 바로 계산해요. 꾸미지 않아요.</p>
    <div class="card" id="joinRules"><h3>🎟 실제 의뢰 참여 안내</h3>
      <p class="muted" style="margin:6px 0 8px">기업 의뢰가 열리면 아래 기준으로 참여자를 정해요. 기준은 미리 공개하고 그대로 지켜요.</p>
      <ul class="muted" style="padding-left:18px;margin:0">
        <li>프로젝트마다 최소 등급이 정해져요. 보통 <b>실버 이상</b>이에요.</li>
        <li><b>실버</b>: 답 50개 이상, 검증 정확도 85% 이상<br><b>골드</b>: 답 200개 이상, 검증 정확도 92% 이상</li>
        <li>의뢰에 맞는 자격 테스트를 새로 통과해야 해요.</li>
        <li>소수 정예 의뢰는 운영자가 등급과 정확도를 보고 초대해요. 초대된 분에게만 그 프로젝트가 보이고, <b>🎟 초대됨</b> 표시가 붙어요. 명단은 공개하지 않아요.</li>
        <li>등급은 <b>체험용 프로젝트</b>로도 쌓을 수 있어요.</li>
      </ul>
      ${s.inviteProjects ? `<p class="muted" style="margin:10px 0 0">지금 초대 전용 의뢰 ${s.inviteProjects}개 · 초대된 분 ${s.invitedPeople}명</p>` : ''}
      <div class="notice" style="margin-top:10px">Hangle은 초대나 등급을 대가로 Pi를 요구하지 않아요. "초대 명단에 넣어 줄게" 같은 연락은 모두 사기예요.</div>
    </div>
    <div class="card"><h3>🧭 품질 원칙</h3><ul class="muted" style="padding-left:18px;margin:8px 0 0">
      <li>모든 항목은 여러 사람이 따로 판단해요.</li><li>정답을 아는 검증 문항으로 정확도를 계속 확인해요.</li>
      <li>너무 빠른 제출은 결과에서 빼요.</li><li>의뢰 기업에는 합의율·검증 정확도가 담긴 품질 리포트를 함께 드려요.</li></ul></div>
    <div class="card"><h3>💰 보상 원칙</h3><ul class="muted" style="padding-left:18px;margin:8px 0 0">
      <li>건당 보상은 작업 전에 공개해요.</li><li>채택된 답만 보상하고, 반려 이유를 알려 드려요.</li>
      <li>반려된 답은 한 번 이의 신청할 수 있어요.</li><li>지급 내역은 '내 기록'에서 확인할 수 있어요.</li></ul></div>
    <div class="card"><h3>🔒 개인정보 원칙</h3><ul class="muted" style="padding-left:18px;margin:8px 0 0">
      <li>의뢰 기업에는 작업자를 익명으로만 전달해요.</li><li>작업 자료 속 개인정보는 보여 주기 전에 가려요.</li>
      <li>Pi 사용자 이름 외의 개인정보는 받지 않아요. 보상용 지갑은 공개 주소만 받고, 패스프레이즈는 절대 받지 않아요.</li></ul></div>
    <div class="card"><h3>🚨 사기 주의</h3><p class="muted" style="margin:6px 0 0">Hangle은 <b>패스프레이즈를 절대 묻지 않고</b>, 선입금도 요구하지 않아요. 'Hangle 작업으로 큰돈 벌기' 같은 홍보는 저희가 아니에요.</p></div>
    <div class="card"><h3>🏢 의뢰하고 싶은 기업이라면</h3><p class="muted" style="margin:6px 0 0">한국어 감정·뉘앙스, 사투리·신조어 데이터가 필요하면 <a href="/clients.html">의뢰처 페이지</a>에서 견적을 문의해 주세요. 시범 작업으로 품질을 먼저 확인한 뒤 본 작업을 시작해요.</p></div>`);
}

/* ---------- 시작 ---------- */
$('#operator').textContent = OPERATOR;
if (DEV || piReady) {
  // Pi Browser: 지난번 목록을 바로 보여 주고, 로그인과 새 목록을 동시에 받아요 (목록을 두 번 받지 않아요)
  S.booting = true; renderWho();
  const cached = S.tab === 'work' ? readListCache() : null;
  if (cached) drawList(cached, true); else skeleton();
  login(true);
} else { renderWho(); render(); }
