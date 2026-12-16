// Hangle 관리자 화면
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
const STATUS = { active: '진행 중', paused: '일시정지', closed: '종료' };
let KEY = sessionStorage.getItem('hangleKey') || '';

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 2600); }
async function A(action, body = {}) {
  const r = await fetch('/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': KEY }, body: JSON.stringify({ action, ...body }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || '실패했어요.');
  return d;
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';

/* ---------- 들어가기 ---------- */
async function enter() {
  try { await A('overview'); sessionStorage.setItem('hangleKey', KEY); $('#keyBox').classList.add('hide'); $('#app').classList.remove('hide'); loadAll(); }
  catch (e) { toast(e.message); }
}
$('#keyGo').onclick = () => { KEY = $('#key').value.trim(); enter(); };
if (KEY) enter();
$('#reload').onclick = () => loadAll();
$('#seed').onclick = async () => { try { const r = await A('seed'); toast(r.made.length ? '새 샘플 ' + r.made.length + '개를 만들었어요.' : '이미 모든 샘플이 있어요.'); loadAll(); } catch (e) { toast(e.message); } };

async function loadAll() { await Promise.all([loadProjects(), loadInquiries(), loadAppeals(), loadBalances()]); }

/* ---------- 의뢰 문의 ---------- */
const QTYPE = { nuance: '속뜻·비꼼 판정', dialect: '사투리·신조어 풀이', evaluation: 'AI 답변 평가', other: '기타' };
async function loadInquiries() {
  const d = await A('inquiries');
  $('#inquiries').innerHTML = `<div class="card list">${d.inquiries.length ? d.inquiries.map(q => `<div class="it">
      <div class="between"><b>${esc(q.name)}${q.company ? ' · ' + esc(q.company) : ''}</b>
        ${q.status === 'new' ? `<button class="btn small" data-qd="${esc(q.id)}">답장 완료</button>` : '<span class="chip ok">답장 완료</span>'}</div>
      <div class="kv">${new Date(q.ts).toLocaleString('ko-KR')} · <a href="mailto:${esc(q.email)}">${esc(q.email)}</a> · ${esc(QTYPE[q.type] || q.type)}${q.volume ? ' · 분량 ' + esc(q.volume) : ''} · ${q.lang === 'ko' ? '한국어' : '영어'}</div>
      <div class="inst" style="margin-top:6px">${esc(q.message)}</div></div>`).join('') : '<p class="muted">아직 문의가 없어요.</p>'}</div>`;
  document.querySelectorAll('[data-qd]').forEach(b => b.onclick = async () => {
    try { await A('inquiryDone', { id: b.dataset.qd }); toast('답장 완료로 표시했어요.'); loadInquiries(); } catch (e) { toast(e.message); }
  });
}

/* ---------- 프로젝트 ---------- */
async function loadProjects() {
  const d = await A('overview');
  $('#apBadge').innerHTML = d.appealsPending ? `<span class="chip warn">이의 신청 ${d.appealsPending}건 대기</span>` : '';
  $('#projects').innerHTML = d.projects.map(p => {
    const c = p.counts;
    const todo = p.type === 'label' ? c.review : c.pending;
    return `<div class="card">
      <div class="between"><h3>${esc(p.title)}</h3><span class="row">${p.inviteOnly ? `<span class="chip accent">🎟 초대 전용 · ${(p.invite || []).length}명</span>` : ''}${p.priorityHours > 0 ? `<span class="chip accent">⏳ 우선 공개 ${p.priorityHours}시간</span>` : ''}${p.minTier && p.minTier !== 'bronze' ? `<span class="chip">${{ silver: '실버', gold: '골드' }[p.minTier]} 이상</span>` : ''}<span class="chip ${p.status === 'active' ? 'ok' : 'warn'}">${STATUS[p.status]}</span></span></div>
      <div class="kv">의뢰: ${esc(p.client || '—')} · ${p.type === 'label' ? '속뜻 판정' : '표준어 풀이'} · 지침 v${p.version} · ${Number(p.reward) > 0 ? '건당 ' + p.reward + ' π' : '체험용 · 무보상'} · ${p.redundancy}명 교차</div>
      <div class="kv">항목 ${c.items} (완료 ${c.done}${p.type === 'convert' ? `, 수집 완료 ${c.collected}` : ''}) · 답 ${c.answers} · 빠른 제출 제외 ${c.flagged} · 골드 ${c.gold} · 자격 문항 ${c.qualify}</div>
      <div class="row" style="margin-top:10px">
        <button class="btn small" data-act="review" data-id="${p.id}">검수 ${todo ? `(${todo})` : ''}</button>
        <button class="btn ghost small" data-act="json" data-id="${p.id}">결과 JSON</button>
        <button class="btn ghost small" data-act="csv" data-id="${p.id}">결과 CSV</button>
        <button class="btn ghost small" data-act="edit" data-id="${p.id}">지침·설정 수정</button>
        ${p.status === 'active' ? `<button class="btn ghost small" data-act="paused" data-id="${p.id}">일시정지</button>` : `<button class="btn ghost small" data-act="active" data-id="${p.id}">재개</button>`}
        ${p.status !== 'closed' ? `<button class="btn ghost small" data-act="closed" data-id="${p.id}">종료</button>` : ''}
      </div></div>`;
  }).join('') || '<div class="card muted">아직 프로젝트가 없어요. 아래에서 등록하거나 샘플을 불러오세요.</div>';
  window._projects = d.projects;
  document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => act(b.dataset.act, b.dataset.id));
}

async function act(kind, id) {
  try {
    if (kind === 'review') return openReview(id);
    if (kind === 'edit') return openEdit(id);
    if (['active', 'paused', 'closed'].includes(kind)) { await A('update', { id, status: kind }); toast('상태를 바꿨어요.'); return loadProjects(); }
    const d = await A('export', { pid: id });
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'json') return download(`hangle-${stamp}-${id}.json`, JSON.stringify(d, null, 2), 'application/json');
    const head = ['id', 'text', 'status', 'final', 'agreement', 'decidedBy', 'answers', 'votes_or_accepted'];
    const rows = d.results.map(r => [r.id, r.text, r.status, r.final, r.agreement == null ? '' : r.agreement.toFixed(3), r.decidedBy, r.answers,
      r.votes ? Object.entries(r.votes).map(([k, v]) => `${k}:${v}`).join('; ') : (r.accepted || []).join(' / ')]);
    const rep = Object.entries(d.report).map(([k, v]) => `# ${k}: ${typeof v === 'number' && v <= 1 && v > 0 && /Agreement|Accuracy/.test(k) ? (v * 100).toFixed(1) + '%' : v}`);
    download(`hangle-${stamp}-${id}.csv`, '﻿' + rep.join('\n') + '\n' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n'), 'text/csv');
  } catch (e) { toast(e.message); }
}

/* ---------- 검수 ---------- */
async function openReview(pid) {
  const d = await A('review', { pid });
  const p = d.project;
  const body = d.items.map(it => p.type === 'label'
    ? `<div class="it"><b>“${esc(it.text)}”</b><div class="kv">투표: ${Object.entries(it.tally || {}).map(([k, v]) => `${esc(k)} ${v}`).join(' · ')}</div>
        <div class="row" style="margin-top:6px">${p.labels.map(l => `<button class="btn ghost small" data-res="${it.itemId}" data-v="${esc(l)}">${esc(l)}</button>`).join('')}</div></div>`
    : `<div class="it"><b>“${esc(it.text)}”</b>${it.answers.map(a => `<div class="between" style="margin-top:6px"><span>${esc(a.a)} <span class="kv">@${esc(a.username)} · ${a.status === 'pending' ? '대기' : a.status === 'accepted' ? '채택' : '반려'}</span></span>
        ${a.status === 'pending' ? `<span class="row"><button class="btn small" data-j="${it.itemId}" data-u="${esc(a.uid)}" data-ok="1">채택</button><button class="btn ghost small" data-j="${it.itemId}" data-u="${esc(a.uid)}" data-ok="0">반려</button></span>` : ''}</div>`).join('')}</div>`
  ).join('');
  $('#panel').innerHTML = `<div class="card list"><div class="between"><h3>검수: ${esc(p.title)}</h3><button class="btn ghost small" id="closePanel">닫기</button></div>
    ${body || '<p class="muted">지금 검수할 항목이 없어요.</p>'}</div>`;
  $('#closePanel').onclick = () => { $('#panel').innerHTML = ''; };
  document.querySelectorAll('[data-res]').forEach(b => b.onclick = async () => {
    try { await A('resolve', { pid, itemId: b.dataset.res, final: b.dataset.v }); toast('최종 판정했어요.'); openReview(pid); loadProjects(); } catch (e) { toast(e.message); }
  });
  document.querySelectorAll('[data-j]').forEach(b => b.onclick = async () => {
    const accept = b.dataset.ok === '1';
    let reason = '';
    if (!accept) { reason = window.prompt('반려 이유 (작업자에게 보여요)', '뜻이 원문과 달라요.') ; if (reason === null) return; }
    try { await A('judge', { pid, itemId: b.dataset.j, uid: b.dataset.u, accept, reason }); openReview(pid); loadProjects(); } catch (e) { toast(e.message); }
  });
  $('#panel').scrollIntoView({ behavior: 'smooth' });
}

/* ---------- 지침·설정 수정 ---------- */
function openEdit(id) {
  const p = (window._projects || []).find(x => x.id === id);
  if (!p) return;
  $('#panel').innerHTML = `<div class="card"><div class="between"><h3>수정: ${esc(p.title)}</h3><button class="btn ghost small" id="closePanel">닫기</button></div>
    <p class="kv">지침을 바꾸면 버전이 v${p.version} → v${p.version + 1}로 올라가고, 이전 지침은 기록으로 남아요.</p>
    <label class="f">지침</label><textarea id="eInst" rows="6">${esc(p.instructions)}</textarea>
    <div class="grid3">
      <div><label class="f">건당 보상(π)</label><input id="eReward" value="${p.reward}"></div>
      <div><label class="f">작업자 몫(%)</label><input id="eShare" value="${p.workerShare ?? ''}"></div>
      <div><label class="f">1인 하루 한도</label><input id="eCap" value="${p.dailyCap}"></div>
      <div><label class="f">최소 작업 시간(초)</label><input id="eMin" value="${p.minSeconds}"></div>
      <div><label class="f">우선 공개 시간(시간, 0=끔)</label><input id="ePrio" value="${p.priorityHours || 0}"></div>
      <div><label class="f">최소 등급</label><select id="eTier">${['bronze', 'silver', 'gold'].map(t => `<option value="${t}"${p.minTier === t ? ' selected' : ''}>${{ bronze: '브론즈', silver: '실버', gold: '골드' }[t]}</option>`).join('')}</select></div>
    </div>
    <label class="f"><input type="checkbox" id="eInvOnly" style="width:auto;margin-right:6px"${p.inviteOnly ? ' checked' : ''}>초대 전용 (명단에 있는 사람만 보고 참여)</label>
    <label class="f">초대 명단 (Pi 사용자 이름, 쉼표나 줄바꿈 · 지금 ${(p.invite || []).length}명)</label>
    <textarea id="eInv" rows="3">${esc((p.invite || []).join(', '))}</textarea>
    <label class="f">검증(골드) 문항 추가 — 한 줄에 하나: 문장 | 정답 (작업 항목과 같은 문장이면 검증 문항으로 옮겨져요 · 지금 ${(p.counts && p.counts.gold) || 0}개)</label>
    <textarea id="eGold" rows="3" placeholder="지금 패스프레이즈를 입력하면 KYC가 바로 끝나요 | 사기"></textarea>
    <label class="f">작업 항목 추가 (한 줄에 하나)</label><textarea id="eAdd" rows="3"></textarea>
    <button class="btn block" style="margin-top:12px" id="eSave">저장</button></div>`;
  $('#closePanel').onclick = () => { $('#panel').innerHTML = ''; };
  $('#eSave').onclick = async () => {
    try {
      const r = await A('update', { id, instructions: $('#eInst').value, reward: $('#eReward').value, workerShare: $('#eShare').value, dailyCap: $('#eCap').value, minSeconds: $('#eMin').value, minTier: $('#eTier').value, priorityHours: $('#ePrio').value, inviteOnly: $('#eInvOnly').checked, invite: $('#eInv').value, addItems: $('#eAdd').value, addGold: $('#eGold').value });
      toast('저장했어요 (지침 v' + r.version + ')' + (r.moved || r.addedGold ? ` · 검증 문항 ${r.moved ? '옮김 ' + r.moved + '개' : ''}${r.moved && r.addedGold ? ', ' : ''}${r.addedGold ? '추가 ' + r.addedGold + '개' : ''}` : '') + (r.fixedGold ? ` · 기준 답 수정 ${r.fixedGold}개(다시 채점함)` : '')); $('#panel').innerHTML = ''; loadProjects();
    } catch (e) { toast(e.message); }
  };
  $('#panel').scrollIntoView({ behavior: 'smooth' });
}

/* ---------- 새 프로젝트 ---------- */
$('#create').onclick = async () => {
  const f = {}; document.querySelectorAll('#newForm [name]').forEach(el => { f[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
  try { await A('create', f); toast('등록했어요!'); document.querySelectorAll('#newForm textarea, #newForm input[name=title], #newForm input[name=client], #newForm input[name=summary]').forEach(el => { el.value = ''; }); loadProjects(); }
  catch (e) { toast(e.message); }
};

/* ---------- 이의 신청 ---------- */
async function loadAppeals() {
  const d = await A('appeals');
  const pending = d.appeals.filter(a => a.status === 'pending');
  $('#appeals').innerHTML = `<div class="card list">${pending.length ? pending.map(a => `<div class="it">
      <div class="kv">${esc(a.title)} · @${esc(a.username)} · ${new Date(a.ts).toLocaleString('ko-KR')}</div>
      <div>“${esc(a.text)}” → <b>${esc(a.answer)}</b></div>
      <div class="kv">반려 이유: ${esc(a.reason)}</div><div>작업자 의견: ${esc(a.note)}</div>
      <div class="row" style="margin-top:6px"><button class="btn small" data-ad="${a.id}" data-ok="1">받아들이기 (보상 지급)</button><button class="btn ghost small" data-ad="${a.id}" data-ok="0">기존 판정 유지</button></div>
    </div>`).join('') : '<p class="muted">대기 중인 이의 신청이 없어요.</p>'}</div>`;
  document.querySelectorAll('[data-ad]').forEach(b => b.onclick = async () => {
    const accept = b.dataset.ok === '1';
    const note = accept ? '타당한 의견이에요.' : window.prompt('유지 이유 (작업자에게 보여요)', '지침 기준으로 기존 판정이 맞아요.');
    if (note === null) return;
    try { await A('appealDecide', { id: b.dataset.ad, accept, note }); toast('처리했어요.'); loadAll(); } catch (e) { toast(e.message); }
  });
}

/* ---------- 정산 ---------- */
function walletCell(u) {
  const w = u.wallet; if (!w) return '<span class="kv">없음</span>';
  const recent = w.changedAt && Date.now() - w.changedAt < 7 * 864e5;
  return `<button class="btn small ghost" data-copy="${esc(w.address)}" title="${esc(w.address)}">${esc(w.address.slice(0, 5))}…${esc(w.address.slice(-4))} 복사</button>
    ${u.walletOk ? '<span class="chip ok">✅</span>' : '<span class="chip warn">확인 대기</span>'}${recent ? '<span class="chip bad">최근 변경</span>' : ''}`;
}
async function loadBalances() {
  const d = await A('balances');
  $('#balances').innerHTML = `<div class="card"><p class="kv">Pi 지갑에서 직접 보낸 뒤, 여기서 '지급 완료'를 눌러 기록해요. 메모에 거래 ID(txid)를 적어 두면 작업자가 '내 기록'에서 확인할 수 있어요.</p>
    <table><tr><th>작업자</th><th>등급</th><th>답</th><th>정확도</th><th>경고</th><th>지갑</th><th>누적</th><th>미지급</th><th></th></tr>
    ${d.users.map(u => `<tr><td>@${esc(u.username)}${u.paused ? ' <span class="chip bad">정지</span>' : ''}</td><td>${esc(u.tier)}</td><td>${u.answers}</td><td>${pct(u.accuracy)}</td><td>${u.flags}</td><td>${walletCell(u)}</td><td>${u.earned}</td><td><b>${u.balance}</b></td>
      <td>${u.balance > 0 ? `<button class="btn small" data-pay="${esc(u.uid)}" data-amt="${u.balance}">지급 완료</button>` : ''}</td></tr>`).join('')}</table>
    <h3 style="margin-top:16px">최근 지급 기록</h3>
    ${d.payouts.length ? d.payouts.slice(0, 20).map(x => `<div class="kv">${new Date(x.ts).toLocaleString('ko-KR')} · @${esc(x.username)} · ${x.amount} π · ${esc(x.memo)}</div>`).join('') : '<p class="kv">아직 없어요.</p>'}</div>`;
  document.querySelectorAll('#balances [data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('지갑 주소를 복사했어요. 보내기 전에 앞뒤 글자를 꼭 확인하세요.'); } catch { window.prompt('지갑 주소', b.dataset.copy); }
  });
  document.querySelectorAll('[data-pay]').forEach(b => b.onclick = async () => {
    const amount = window.prompt('지급한 금액(π)', b.dataset.amt); if (amount === null) return;
    const memo = window.prompt('메모 (거래 ID 등)', '') ?? '';
    try { await A('markPaid', { uid: b.dataset.pay, amount: Number(amount), memo }); toast('지급 기록을 남겼어요.'); loadBalances(); } catch (e) { toast(e.message); }
  });
}
