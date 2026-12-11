/* Find Mafia - منطق الواجهة والاتصال */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ROLE_EM = { citizen: '🧑', doctor: '🩺', oldman: '🕵️', puller: '🪝', sniper: '🎯', spy: '🕶️', mafia: '🔪', silent: '🤫' };
const ROLE_AR = { citizen: 'مواطن عادي', doctor: 'الطبيب', oldman: 'العجوز', puller: 'الساحب', sniper: 'القناص', spy: 'الجاسوس', mafia: 'المافيا', silent: 'المافيا الصامتة' };
const PHASES = { lobby: 'اللوبي', roles: 'توزيع البطاقات', night: '🌙 الليل', dawn: '☀️ الفجر', election: '🏛️ انتخاب العمدة', discussion: '💬 النقاش', voting: '🗳️ التصويت', puller: '🪝 قدرة الساحب', ended: '🏆 النتيجة' };
const MAPN = { forest: 'غابة غامضة', detective: 'غرفة تحقيق', court: 'محكمة', cave: 'كهف مظلم', mansion: 'قصر مهجور' };

let S = null, sess = null, es = null, offset = 0;
let sel = null, selKey = '', sniperMode = false, cardOpen = false, cardRevealed = false, cardDismissed = false;
let lastLogT = 0, lastFx = 0, first = true, prevPhase = '', prevHadPrompt = false, lobbyBuilt = false, setSig = '', chatSig = '', lastTick = -1;
try { sess = JSON.parse(localStorage.getItem('fm_sess') || 'null'); } catch (e) { sess = null; }

/* ---------- الشبكة ---------- */
async function api(path, body) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || 'حدث خطأ');
  return j;
}
function act(type, extra) {
  return api('action', Object.assign({ code: sess.code, pid: sess.pid, token: sess.token, type }, extra || {})).catch(e => { toast(e.message); return null; });
}
function toast(t) {
  const d = document.createElement('div'); d.textContent = t; $('#toast').appendChild(d);
  setTimeout(() => d.remove(), 3300);
}
function saveSess(j) { sess = { code: j.code, pid: j.pid, token: j.token }; localStorage.setItem('fm_sess', JSON.stringify(sess)); }
function connect() {
  if (es) es.close();
  first = true; lobbyBuilt = false; setSig = ''; chatSig = '';
  es = new EventSource(`/api/events?code=${sess.code}&pid=${sess.pid}&token=${sess.token}`);
  es.onopen = () => $('#conn').classList.add('hidden');
  es.onerror = () => { if (es.readyState !== 1) $('#conn').classList.remove('hidden'); };
  es.onmessage = e => {
    const v = JSON.parse(e.data);
    if (v.error) { toast(v.error); leave(); return; }
    S = v; onState();
  };
}
function leave() {
  if (es) es.close(); es = null; sess = null; S = null;
  localStorage.removeItem('fm_sess');
  Snd.ambient(null);
  document.body.classList.remove('night', 'asleep');
  ['#lobby', '#hud', '#card', '#end'].forEach(s => $(s).classList.add('hidden'));
  $('#menu').classList.remove('hidden');
  Scene3D.setPlayers([], null);
}

/* ---------- القائمة ---------- */
$('#name').value = localStorage.getItem('fm_name') || '';
const qRoom = new URLSearchParams(location.search).get('room');
if (qRoom) $('#codeIn').value = qRoom.toUpperCase();
function myName() { const n = $('#name').value.trim(); if (!n) { toast('اكتب اسمك أولاً'); return null; } localStorage.setItem('fm_name', n); return n; }
$('#btnCreate').onclick = async () => {
  Snd.unlock(); const n = myName(); if (!n) return;
  try { saveSess(await api('create', { name: n })); connect(); } catch (e) { toast(e.message); }
};
$('#btnJoin').onclick = async () => {
  Snd.unlock(); const n = myName(); if (!n) return;
  try { saveSess(await api('join', { name: n, code: $('#codeIn').value })); connect(); } catch (e) { toast(e.message); }
};

/* ---------- الحالة الجديدة ---------- */
function onState() {
  offset = S.serverNow - Date.now();
  const me = S.me, ph = S.phase;
  Scene3D.setMap(S.settings.map);
  Scene3D.setPlayers(S.players, me.id);
  document.body.classList.toggle('night', ph === 'night');
  document.body.classList.toggle('asleep', ph === 'night' && !S.prompt);
  Scene3D.setNight(ph === 'night');
  const mates = S.players.filter(p => p.mate).map(p => p.id);
  const awakeNow = ph === 'night' && !!S.prompt;
  Scene3D.setAwake(awakeNow ? [me.id].concat(S.prompt.groupVotes !== undefined ? mates : []) : [], awakeNow);

  // الراوي والمؤثرات
  const maxT = S.log.reduce((m, l) => Math.max(m, l.t), 0);
  if (first) { lastLogT = maxT; lastFx = S.fx.reduce((m, f) => Math.max(m, f.n), 0); }
  else {
    S.log.filter(l => l.t > lastLogT && l.say).forEach(l => Snd.speak(l.text));
    lastLogT = Math.max(lastLogT, maxT);
    S.fx.filter(f => f.n > lastFx).forEach(f => {
      lastFx = f.n;
      if (['death', 'save', 'win'].includes(f.type)) { const el = $('#flash'); el.className = ''; void el.offsetWidth; el.className = f.type; Scene3D.fx(f.type, f.id); }
      Snd.sfx(f.type === 'night' ? 'night' : f.type === 'day' ? 'day' : f.type);
    });
  }
  if (ph !== prevPhase) {
    if (ph === 'night') Snd.ambient('night');
    else if (['dawn', 'discussion', 'lobby'].includes(ph)) Snd.ambient('day');
    else if (ph === 'ended') Snd.ambient(null);
    if (ph === 'voting' || ph === 'election') Snd.sfx('vote');
    if (ph === 'roles') { cardRevealed = false; cardDismissed = false; }
    if (ph !== 'discussion' && ph !== 'voting') sniperMode = false;
    prevPhase = ph;
  }
  if (!!S.prompt && !prevHadPrompt && ph === 'night') Snd.sfx('wake');
  prevHadPrompt = !!S.prompt;
  first = false;

  // الشاشات
  $('#menu').classList.add('hidden');
  if (ph === 'lobby') {
    $('#hud').classList.add('hidden'); $('#end').classList.add('hidden'); $('#card').classList.add('hidden');
    $('#lobby').classList.remove('hidden');
    renderLobby();
  } else {
    lobbyBuilt = false;
    $('#lobby').classList.add('hidden'); $('#hud').classList.remove('hidden');
    renderHud();
  }
}

/* ---------- اللوبي ---------- */
const ROLE_KEYS = ['mafia', 'silent', 'doctor', 'oldman', 'puller', 'sniper', 'spy'];
function autoRolesLocal(n) { return { mafia: n >= 9 ? 3 : n >= 6 ? 2 : 1, silent: 0, doctor: n >= 4 ? 1 : 0, oldman: n >= 5 ? 1 : 0, puller: 0, sniper: 0, spy: 0 }; }

function renderLobby() {
  const host = S.me.isHost, st = S.settings;
  if (!lobbyBuilt) {
    $('#lobby').innerHTML = `<div class="box wide">
      <h1 style="font-size:1.6em">FIND <span>MAFIA</span></h1>
      <div class="lobbyGrid">
        <div>
          <div class="codeBig"><div><div style="font-size:.75em;color:var(--mut)">رمز الغرفة</div><b>${esc(S.code)}</b></div><button id="btnCopy">📋 نسخ رابط الدعوة</button></div>
          <label>اللاعبون <span id="pcount"></span></label>
          <div class="plist" id="lpl"></div>
          <div class="row" style="margin-top:10px" id="lbtns"></div>
        </div>
        <div id="lset"></div>
      </div>
    </div>`;
    $('#btnCopy').onclick = () => {
      const link = `${location.origin}/?room=${S.code}`;
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast('تم نسخ الرابط'), () => prompt('انسخ الرابط:', link));
    };
    lobbyBuilt = true; setSig = '';
  }
  $('#pcount').textContent = `(${S.players.length}/${st.maxPlayers})`;
  $('#lpl').innerHTML = S.players.map(p => `<div class="pl"><span class="dot ${p.connected ? '' : 'off'}"></span><span class="n">${esc(p.name)}${p.id === S.me.id ? ' (أنت)' : ''}</span>${p.id === S.hostId ? '<span class="tag gold">المنشئ</span>' : ''}${p.bot ? '<span class="tag">بوت</span>' : ''}${host && p.id !== S.me.id ? `<button data-kick="${p.id}">إزالة</button>` : ''}</div>`).join('');
  $('#lpl').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => act('kick', { target: b.dataset.kick }));
  $('#lbtns').innerHTML = host
    ? `<button id="bBot">🤖 إضافة بوت</button><button id="bStart" class="primary">▶ بدء اللعبة</button>`
    : `<span class="hint" style="margin:0">بانتظار المنشئ لبدء اللعبة...</span>`;
  $('#lbtns').innerHTML += `<button id="bLeave">خروج</button>`;
  if (host) { $('#bBot').onclick = () => act('addBot'); $('#bStart').onclick = () => act('start'); }
  $('#bLeave').onclick = async () => { await act('leave'); leave(); };

  const sig = JSON.stringify(st) + host + S.players.length;
  if (sig === setSig) return;
  if ($('#lset').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  setSig = sig;
  const n = S.players.length;
  const roles = st.autoRoles ? autoRolesLocal(n) : st.roles;
  const used = Object.values(roles).reduce((a, b) => a + b, 0);
  if (!host) {
    $('#lset').innerHTML = `<label>إعدادات المباراة (يحددها المنشئ)</label><div class="plist">
      <div class="pl"><span class="n">الخريطة</span>${MAPN[st.map]}</div>
      <div class="pl"><span class="n">مدة النقاش</span>${st.discussionTime} ث</div>
      <div class="pl"><span class="n">مدة التصويت</span>${st.voteTime} ث</div>
      <div class="pl"><span class="n">التصويت</span>${st.secretVote ? 'سري' : 'علني'}</div>
      <div class="pl"><span class="n">كشف الأدوار عند الإقصاء</span>${st.revealRoles ? 'نعم' : 'لا'}</div>
      <div class="pl"><span class="n">الشخصيات</span>${ROLE_KEYS.filter(k => roles[k]).map(k => `${ROLE_AR[k]}×${roles[k]}`).join('، ')}</div></div>`;
    return;
  }
  const num = (id, v, lo, hi) => `<input type="number" id="${id}" value="${v}" min="${lo}" max="${hi}">`;
  $('#lset').innerHTML = `
    <label>الخريطة</label>
    <select id="s_map">${Object.keys(MAPN).map(k => `<option value="${k}" ${st.map === k ? 'selected' : ''}>${MAPN[k]}</option>`).join('')}</select>
    <div class="set">
      <div><label>مدة النقاش (ث)</label>${num('s_discussionTime', st.discussionTime, 5, 1800)}</div>
      <div><label>مدة التصويت (ث)</label>${num('s_voteTime', st.voteTime, 5, 300)}</div>
      <div><label>مهلة الأدوار الليلية (ث)</label>${num('s_nightActionTime', st.nightActionTime, 5, 120)}</div>
      <div><label>يوم انتخاب العمدة (0=لا)</label>${num('s_mayorDay', st.mayorDay, 0, 10)}</div>
      <div><label>أقل عدد لاعبين</label>${num('s_minPlayers', st.minPlayers, 3, 12)}</div>
      <div><label>أقصى عدد لاعبين</label>${num('s_maxPlayers', st.maxPlayers, 3, 16)}</div>
      <div class="full"><label>عند التعادل</label><select id="s_tieRule"><option value="revote" ${st.tieRule === 'revote' ? 'selected' : ''}>إعادة التصويت بين المتعادلين</option><option value="none" ${st.tieRule === 'none' ? 'selected' : ''}>عدم إقصاء أحد</option></select></div>
    </div>
    <label class="chk"><input type="checkbox" id="s_secretVote" ${st.secretVote ? 'checked' : ''}> التصويت سري</label>
    <label class="chk"><input type="checkbox" id="s_revealRoles" ${st.revealRoles ? 'checked' : ''}> كشف بطاقة المُقصى</label>
    <label class="chk"><input type="checkbox" id="s_autoRoles" ${st.autoRoles ? 'checked' : ''}> توزيع الشخصيات تلقائياً حسب العدد</label>
    <div class="roleGrid">${ROLE_KEYS.map(k => `<div>${ROLE_EM[k]} ${ROLE_AR[k]} <input type="number" id="r_${k}" min="0" max="8" value="${roles[k]}" ${st.autoRoles ? 'disabled' : ''}></div>`).join('')}</div>
    <div class="sumLine">المواطنون العاديون: ${Math.max(0, n - used)} (من أصل ${n} لاعبين)</div>`;
  const send = () => {
    const g = id => $('#' + id);
    const s = { map: g('s_map').value, tieRule: g('s_tieRule').value, secretVote: g('s_secretVote').checked, revealRoles: g('s_revealRoles').checked, autoRoles: g('s_autoRoles').checked, roles: {} };
    ['discussionTime', 'voteTime', 'nightActionTime', 'mayorDay', 'minPlayers', 'maxPlayers'].forEach(k => s[k] = +g('s_' + k).value);
    ROLE_KEYS.forEach(k => s.roles[k] = +g('r_' + k).value);
    act('settings', { settings: s });
  };
  $('#lset').querySelectorAll('input,select').forEach(el => el.onchange = () => {
    if (el.id === 's_autoRoles' && !el.checked) ROLE_KEYS.forEach(k => $('#r_' + k).value = autoRolesLocal(S.players.length)[k]);
    send();
  });
}

/* ---------- واجهة اللعب ---------- */
function fmt(s) { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
setInterval(() => {
  if (!S || S.phase === 'lobby') return;
  const show = ['roles', 'election', 'discussion', 'voting', 'puller'].includes(S.phase) || (S.phase === 'night' && S.prompt);
  const rem = (S.phaseEnd - (Date.now() + offset)) / 1000;
  const el = $('#timer');
  if (!show || !S.phaseEnd) { el.textContent = ''; return; }
  el.textContent = fmt(rem); el.classList.toggle('low', rem <= 10);
  const r = Math.ceil(rem);
  if (rem <= 5 && rem > 0 && r !== lastTick && S.phase !== 'roles') { lastTick = r; Snd.sfx('tick'); }
}, 250);

function renderHud() {
  const me = S.me, ph = S.phase;
  $('#phaseName').textContent = PHASES[ph] + (S.night && ph !== 'roles' ? ` · ${S.night}` : '');
  $('#btnSound').textContent = Snd.muted ? '🔇' : '🔊';
  $('#btnVoice').style.opacity = Snd.voice ? 1 : 0.4;

  // مفتاح الاختيار
  const pr = S.prompt;
  const key = ph + S.night + (S.stepLabel || '') + (pr ? pr.action + pr.title : '') + (sniperMode ? 's' : '');
  if (key !== selKey) { selKey = key; sel = null; }
  Scene3D.setSelected(sel);

  // الشريط
  const targets = activeTargets();
  $('#strip').innerHTML = S.players.map(p => {
    const t = targets.find(x => x.id === p.id);
    const cls = ['chip', p.alive ? '' : 'dead', p.id === me.id ? 'me' : '', p.mate ? 'mate' : '', t && !t.disabled ? 'pick' : '', sel === p.id ? 'sel' : '', p.connected ? '' : 'off'].join(' ');
    return `<div class="${cls}" data-id="${p.id}">${p.mayor ? '👑' : ''}${esc(p.name)}${S.voted.includes(p.id) && ['voting', 'election'].includes(ph) ? ' ✓' : ''}${p.role && p.id !== me.id ? ` <small>(${ROLE_AR[p.role]})</small>` : ''}${p.mate ? ` <small>🔪${p.mate === 'spy' ? 'جاسوس' : 'مافيا'}</small>` : ''}${p.connected ? '' : ' ⚠'}</div>`;
  }).join('');

  renderLog(); renderChat(); renderAction(); renderCard(); renderEnd();
}
function activeTargets() {
  if (!S) return [];
  if (sniperMode && S.me.sniper) return S.me.snipeTargets;
  return S.prompt ? S.prompt.targets : [];
}
$('#strip').onclick = e => { const c = e.target.closest('.chip.pick'); if (c) pickTarget(c.dataset.id); };
Scene3D.onPick = id => pickTarget(id);
function pickTarget(id) {
  const t = activeTargets().find(x => x.id === id);
  if (!t || t.disabled) return;
  sel = id; Snd.sfx('click'); renderHud();
}

function renderLog() {
  const el = $('#logbox'), atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
  el.innerHTML = S.log.map(l => `<div class="${l.kind}">${esc(l.text)}</div>`).join('');
  if (atBottom) el.scrollTop = el.scrollHeight;
}
function canChatNow() {
  const me = S.me; if (S.phase === 'ended') return true;
  if (S.phase === 'night') return !!S.prompt && S.prompt.groupVotes !== undefined || (S.groupVotes !== undefined);
  if (me.role === 'silent' && me.alive) return false;
  return true;
}
function renderChat() {
  const sig = S.chat.length + ':' + (S.chat.length ? S.chat[S.chat.length - 1].id : '');
  if (sig !== chatSig) {
    chatSig = sig;
    const el = $('#chatbox');
    el.innerHTML = S.chat.map(c => `<div class="${c.ch}"><b>${esc(c.name)}</b>${c.ch === 'mafia' ? ' 🔪' : c.ch === 'dead' ? ' 👻' : ''}: ${esc(c.text)}</div>`).join('');
    el.scrollTop = el.scrollHeight;
  }
  const ok = canChatNow();
  $('#chatIn').disabled = !ok;
  $('#chatIn').placeholder = ok ? (S.me.alive ? 'اكتب رسالة...' : 'دردشة المتوفين...') : (S.phase === 'night' ? 'الدردشة مغلقة في الليل' : 'المافيا الصامتة لا تتحدث');
}
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const v = $('#chatIn').value.trim(); if (!v) return;
  $('#chatIn').value = ''; act('chat', { text: v });
};
$('#btnChat').onclick = () => document.body.classList.toggle('chatOpen');
$('#btnSound').onclick = () => { Snd.unlock(); Snd.toggleMute(); renderHud(); if (!Snd.muted) Snd.ambient(S.phase === 'night' ? 'night' : 'day'); };
$('#btnVoice').onclick = () => { Snd.toggleVoice(); renderHud(); };
$('#btnCard').onclick = () => { cardOpen = true; cardRevealed = true; renderCard(); };

function renderAction() {
  const A = $('#action'), me = S.me, ph = S.phase, pr = S.prompt;
  let h = '';
  const targetsHtml = list => `<div class="targets">${list.map(t => `<div class="chip pick ${sel === t.id ? 'sel' : ''}" style="${t.disabled ? 'opacity:.35;pointer-events:none' : ''}" data-id="${t.id}">${esc(t.name)}${t.disabled ? ' 🚫' : ''}</div>`).join('') || '<span class="sm">لا توجد أهداف متاحة</span>'}</div>`;

  if (ph === 'roles') {
    const rc = S.players.filter(p => p.ready).length;
    h = `<h3>🃏 تم توزيع البطاقات</h3><p class="sm">اقرأ بطاقتك سراً ثم اضغط «أنا جاهز». الجاهزون: ${rc}/${S.players.length}</p><div class="btns"><button data-do="card">عرض بطاقتي</button></div>`;
  } else if (ph === 'night') {
    if (pr) {
      h = `<h3>${ROLE_EM[me.role] || ''} ${esc(pr.title)}</h3>${pr.hint ? `<p class="sm">${esc(pr.hint)}</p>` : ''}`;
      if (pr.groupVotes) h += `<div class="note">🔪 اختيارات المافيا: ${pr.groupVotes.map(v => `${esc(v.voter)} ← ${esc(v.target)}`).join(' | ') || 'لم يختر أحد بعد'}</div>`;
      h += targetsHtml(pr.targets) + `<div class="btns"><button class="primary" data-do="confirm" ${sel ? '' : 'disabled'}>تأكيد الاختيار</button></div>`;
    } else {
      h = `<h3>🌙 أغمض عينيك...</h3><p class="sm">${S.stepLabel ? `الراوي يستدعي: ${esc(S.stepLabel)}` : 'الليل يخيّم على المدينة'}</p>`;
      if (S.groupVotes) h += `<div class="note">🔪 اختيارات المافيا: ${S.groupVotes.map(v => `${esc(v.voter)} ← ${esc(v.target)}`).join(' | ') || 'بانتظار البقية'}</div>`;
    }
  } else if (ph === 'dawn') {
    h = `<h3>☀️ طلع النهار</h3><p class="sm">افتحوا أعينكم... الراوي يعلن نتيجة الليل</p>`;
  } else if (['election', 'voting', 'puller'].includes(ph)) {
    if (pr) {
      const cur = pr.current && pr.current !== 'skip' ? S.players.find(p => p.id === pr.current) : null;
      h = `<h3>${esc(pr.title)}</h3>${cur ? `<p class="sm">اختيارك الحالي: ${esc(cur.name)}</p>` : pr.current === 'skip' ? '<p class="sm">اخترت الامتناع</p>' : ''}${targetsHtml(pr.targets)}<div class="btns"><button class="primary" data-do="confirm" ${sel ? '' : 'disabled'}>${pr.action === 'pull' ? 'اسحبه معي' : pr.action === 'elect' ? 'انتخاب' : 'تصويت'}</button>${pr.optional ? `<button data-do="skipvote">${pr.action === 'pull' ? 'لا أسحب أحداً' : 'امتناع'}</button>` : ''}</div>`;
    } else {
      h = `<h3>${PHASES[ph]}</h3><p class="sm">${me.alive ? 'تم تسجيل اختيارك، بانتظار البقية...' : '👻 أنت متفرج الآن'}</p>`;
    }
  } else if (ph === 'discussion') {
    const humans = S.players.filter(p => p.alive && !p.bot).length;
    h = `<h3>💬 النقاش</h3><p class="sm">${me.alive ? 'تحدثوا واتهموا ودافعوا عن أنفسكم (الدردشة أو صوتياً عبر برنامج خارجي)' : '👻 أنت متفرج'}</p>`;
    if (me.alive) h += `<div class="btns"><button data-do="skipdisc">${S.skip && S.skip.mine ? '↩ إلغاء طلب التصويت' : '⏭ جاهزون للتصويت'} (${S.skip ? S.skip.count : 0}/${Math.floor(humans / 2) + 1})</button></div>`;
  } else if (ph === 'ended') h = '';

  // قدرة القناص
  if (me.sniper) {
    if (sniperMode) h += `<hr style="border:0;border-top:1px solid var(--line);margin:8px 0"><h3>🎯 اختر هدفك</h3>${targetsHtml(me.snipeTargets)}<div class="btns"><button class="primary" data-do="shoot" ${sel ? '' : 'disabled'}>🎯 أطلق الطلقة</button><button data-do="sniperoff">إلغاء</button></div>`;
    else h += `<div class="btns"><button data-do="sniperon">🎯 تجهيز طلقة القناص (مرة واحدة)</button></div>`;
  }
  // ملاحظات سرية
  if (me.notes && me.notes.length) h += me.notes.slice(-4).map(n => `<div class="note">${esc(n.text)}</div>`).join('');
  if (me.intel && me.intel.length) h += `<div class="note">🕶️ معلومات الجاسوس: ${me.intel.map(i => `${esc(i.name)} = ${esc(i.role)}`).join('، ')}</div>`;
  if (!me.alive && ph !== 'ended' && ph !== 'roles') h += '<p class="sm warn">💀 تم إقصاؤك — تابع المباراة كمتفرج</p>';
  A.innerHTML = h;
  A.classList.toggle('hidden', !h);
}
$('#action').onclick = async e => {
  const chip = e.target.closest('.chip.pick'); if (chip) return pickTarget(chip.dataset.id);
  const b = e.target.closest('[data-do]'); if (!b) return;
  const d = b.dataset.do, pr = S.prompt;
  if (d === 'card') { cardOpen = true; cardRevealed = false; renderCard(); }
  else if (d === 'confirm' && sel && pr) { const t = sel; sel = null; await act(pr.action, { target: t }); }
  else if (d === 'skipvote' && pr) { await act(pr.action, { target: 'skip' }); }
  else if (d === 'skipdisc') await act('skip');
  else if (d === 'sniperon') { sniperMode = true; sel = null; renderHud(); }
  else if (d === 'sniperoff') { sniperMode = false; sel = null; renderHud(); }
  else if (d === 'shoot' && sel) { if (confirm('هل أنت متأكد؟ إن كان الهدف بريئاً سيتم إقصاؤك!')) { const t = sel; sel = null; sniperMode = false; Snd.sfx('shot'); await act('sniper', { target: t }); } }
};

/* ---------- البطاقة السرية ---------- */
function renderCard() {
  const el = $('#card'), me = S.me;
  const must = S.phase === 'roles' && !me.ready && !cardDismissed;
  if (!(must || cardOpen) || !me.role) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const mafia = me.team === 'mafia';
  const mates = S.players.filter(p => p.mate);
  if (!cardRevealed) {
    el.innerHTML = `<div class="rcard cover" id="rc"><div class="em">🃏</div><h2>بطاقتك السرية</h2><p>تأكد أن لا أحد ينظر إلى شاشتك ثم اضغط للكشف</p></div>`;
  } else {
    el.innerHTML = `<div class="rcard ${mafia ? 'mafia' : ''}" id="rc">
      <div class="em">${ROLE_EM[me.role]}</div><h2>${esc(me.roleAr)}</h2>
      <div class="tm">فريق ${mafia ? 'المافيا 🔪' : 'المواطنين 🏙️'}</div>
      <p>${esc(me.desc)}</p>
      ${mates.length ? `<div class="mates">🔪 زملاؤك: ${mates.map(m => esc(m.name)).join('، ')}</div>` : ''}
      <div class="btns" style="display:flex;gap:8px;justify-content:center">
        ${must ? '<button class="primary" id="bReady">✅ أنا جاهز</button>' : ''}
        <button id="bHide">${must ? 'إخفاء' : 'إغلاق'}</button>
      </div></div>`;
    const r = $('#bReady'); if (r) r.onclick = e => { e.stopPropagation(); cardOpen = false; act('ready'); };
    $('#bHide').onclick = e => { e.stopPropagation(); if (must) cardRevealed = false; else { cardOpen = false; } renderCard(); };
    return;
  }
  $('#rc').onclick = () => { cardRevealed = true; renderCard(); };
}

/* ---------- النتيجة ---------- */
function renderEnd() {
  const el = $('#end');
  if (S.phase !== 'ended') { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const w = S.winner, iWon = (w === 'mafia') === (S.me.team === 'mafia');
  el.innerHTML = `<div class="endBox ${w}">
    <h2>${w === 'citizens' ? '🏙️ فاز المواطنون!' : '🔪 فازت المافيا!'}</h2>
    <p>${iWon ? '🎉 لقد فزت!' : 'حظاً أوفر في المرة القادمة'}</p>
    <div class="endTable">${S.players.map(p => `<div class="${p.role === 'mafia' || p.role === 'silent' ? 'm' : ''}"><span>${p.alive ? '✅' : '💀'} ${esc(p.name)}${p.mayor ? ' 👑' : ''}</span><span>${ROLE_EM[p.role] || ''} ${esc(ROLE_AR[p.role] || '')}</span></div>`).join('')}</div>
    <div class="btns" style="display:flex;gap:8px;justify-content:center"><button class="primary" id="bAgain">🔁 العودة إلى الغرفة</button><button id="bView">عرض سجل الأحداث</button></div></div>`;
  $('#bAgain').onclick = () => act('again');
  $('#bView').onclick = () => { el.classList.add('hidden'); document.body.classList.add('chatOpen'); };
}

/* ---------- البدء ---------- */
if (Scene3D.ok !== false) Scene3D.init($('#scene')); else toast('تعذر تحميل محرك ثلاثي الأبعاد — اللعبة تعمل بالواجهة فقط');
addEventListener('pointerdown', () => Snd.unlock(), { once: true });
if (sess) connect();
