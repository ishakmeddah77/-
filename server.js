'use strict';
/**
 * Find Mafia - سيرفر اللعبة (Node.js بدون أي مكتبات خارجية)
 * - الاتصال اللحظي: Server-Sent Events (السيرفر -> اللاعب) + POST (اللاعب -> السيرفر)
 * - السيرفر هو المرجع الوحيد لحالة المباراة، ولا يرسل لأي لاعب إلا ما يحق له رؤيته.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const SPEED = process.env.FAST ? 0.2 : 1; // للاختبار السريع فقط

/* ===================== تعريف الشخصيات ===================== */
const ROLE_INFO = {
  citizen: { ar: 'مواطن عادي', team: 'citizens', desc: 'لا تملك قدرات خاصة. حلّل تصرفات اللاعبين وصوّت لكشف المافيا.' },
  doctor: { ar: 'الطبيب', team: 'citizens', desc: 'كل ليلة تحمي لاعباً واحداً من الاغتيال (يمكنك حماية نفسك). لا يمكنك حماية الشخص نفسه مرة أخرى قبل مرور 3 ليالٍ.' },
  oldman: { ar: 'العجوز', team: 'citizens', desc: 'كل ليلة تحقّق مع لاعب واحد وتعرف إن كان مواطناً عادياً أو مافيا أو نوع بطاقته الخاصة.' },
  puller: { ar: 'الساحب', team: 'citizens', desc: 'إذا صوّتوا على إقصائك، تختار لاعباً آخر ليخرج معك.' },
  sniper: { ar: 'القناص', team: 'citizens', desc: 'لديك طلقة واحدة طوال المباراة تطلقها في الوقت الذي تختاره. إن أصبت مافيا نجوت، وإن أصبت بريئاً يتم إقصاؤك.' },
  spy: { ar: 'الجاسوس', team: 'citizens', desc: 'في الليلة الأولى تكشف بطاقة لاعب. إن كان من المافيا تنضم إليهم سراً وتكمل التجسس لصالحهم.' },
  mafia: { ar: 'المافيا', team: 'mafia', desc: 'تتعرف على بقية المافيا وتتفقون كل ليلة على لاعب لاغتياله دون أن تنكشفوا.' },
  silent: { ar: 'المافيا الصامتة', team: 'mafia', desc: 'تستيقظ وحدك وتختار هدفاً سراً. لا يمكنك الكلام نهائياً، ولا تستهدف اللاعب نفسه مرتين أبداً.' },
};
const MAPS = ['forest', 'detective', 'court', 'cave', 'mansion'];
const DEFAULTS = {
  map: 'forest', minPlayers: 4, maxPlayers: 12,
  discussionTime: 600, voteTime: 60, nightActionTime: 25, electionTime: 45, pullerTime: 20,
  mayorDay: 2,            // يوم انتخاب العمدة (0 = بدون عمدة)
  revealRoles: false, secretVote: true, tieRule: 'revote', doctorCooldown: 3,
  autoRoles: true,
  roles: { mafia: 2, silent: 0, doctor: 1, oldman: 1, puller: 0, sniper: 0, spy: 0 },
  nightOrder: ['mafia', 'doctor', 'oldman', 'spy', 'silent'], // ترتيب الاستيقاظ (قابل للتعديل)
};

/* ===================== أدوات ===================== */
const rooms = new Map();
const rint = n => crypto.randomInt(n);
const pick = a => a[rint(a.length)];
const uid = n => crypto.randomBytes(n).toString('hex');
const E = m => new Error(m);
const now = () => Date.now();
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const isMafiaTeam = p => p.role === 'mafia' || p.role === 'silent' || (p.role === 'spy' && p.joined);
const isGroup = p => p.role === 'mafia' || (p.role === 'spy' && p.joined); // من يستيقظون معاً
const byId = (room, id) => room.players.find(p => p.id === id);

function autoRoles(n) {
  return { mafia: n >= 9 ? 3 : n >= 6 ? 2 : 1, silent: 0, doctor: n >= 4 ? 1 : 0, oldman: n >= 5 ? 1 : 0, puller: 0, sniper: 0, spy: 0 };
}
function cleanName(name, room) {
  let n = String(name || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'لاعب';
  const base = n; let i = 2;
  while (room && room.players.some(p => p.name === n)) n = `${base} ${i++}`;
  return n;
}

/* ===================== الغرف ===================== */
function newRoom() {
  let c;
  do { c = Array.from({ length: 5 }, () => pick([...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'])).join(''); } while (rooms.has(c));
  const room = {
    code: c, hostId: null, players: [], settings: JSON.parse(JSON.stringify(DEFAULTS)),
    phase: 'lobby', g: null, log: [], chat: [], fx: [], fxN: 0, seq: 0,
    timer: null, phaseEnd: 0, step: null, winner: null, cleanup: null,
  };
  rooms.set(c, room);
  return room;
}
function addPlayer(room, name, bot) {
  const p = { id: uid(4), token: uid(12), name: cleanName(name, room), bot: !!bot, connected: !!bot, res: null, alive: true, role: null, joined: false, ready: !!bot, notes: [], lastChat: 0 };
  room.players.push(p);
  return p;
}
function removePlayer(room, p) {
  room.players = room.players.filter(x => x !== p);
  if (p.res) { try { p.res.write(`data: ${JSON.stringify({ error: 'تم إخراجك من الغرفة' })}\n\n`); p.res.end(); } catch (e) {} }
  if (room.hostId === p.id) {
    const h = room.players.find(x => !x.bot && x.connected) || room.players.find(x => !x.bot);
    room.hostId = h ? h.id : null;
  }
  if (!room.players.some(x => !x.bot)) { clearTimeout(room.timer); rooms.delete(room.code); }
}

function log(room, text, kind = 'info', say = false) {
  room.log.push({ t: now() + room.log.length * 0.001, text, kind, say });
  if (room.log.length > 200) room.log.shift();
}
function fx(room, type, id) { room.fx.push({ n: ++room.fxN, type, id: id || null }); if (room.fx.length > 20) room.fx.shift(); }
function setTimer(room, ms, fn) {
  clearTimeout(room.timer);
  room.seq++;
  room.phaseEnd = now() + ms;
  room.timer = setTimeout(() => { try { fn(); } catch (e) { console.error(e); } }, ms);
}
function clearTimer(room) { clearTimeout(room.timer); room.seq++; room.phaseEnd = 0; }

/* ===================== الإرسال للاعبين ===================== */
function broadcast(room) {
  for (const p of room.players) {
    if (p.bot || !p.res) continue;
    try { p.res.write(`data: ${JSON.stringify(viewFor(room, p))}\n\n`); } catch (e) {}
  }
}

function promptFor(room, p) {
  const g = room.g; if (!g) return null;
  const list = f => room.players.filter(x => x.alive && f(x)).map(x => ({ id: x.id, name: x.name }));
  const ph = room.phase;
  if (ph === 'night' && p.alive && room.step && room.step.actors.has(p.id) && !room.step.done.has(p.id)) {
    const k = room.step.key;
    if (k === 'mafia') {
      if (p.role === 'mafia') return { action: 'night', title: 'اختر هدف الاغتيال', targets: list(x => !isGroup(x) && x !== p) };
      return { action: 'night', title: 'تحقّق من لاعب لتفيد المافيا', targets: list(x => !isGroup(x) && x !== p) };
    }
    if (k === 'silent') return { action: 'night', title: 'اختر ضحيتك (لا تكرر هدفاً سبق اختياره)', targets: list(x => x !== p && !g.silentTargets.has(x.id)) };
    if (k === 'doctor') {
      const cd = room.settings.doctorCooldown;
      return {
        action: 'night', title: 'اختر لاعباً لحمايته', hint: `لا يمكن حماية الشخص نفسه قبل مرور ${cd} ليالٍ`,
        targets: room.players.filter(x => x.alive).map(x => {
          const last = g.docHist[x.id];
          return { id: x.id, name: x.name, disabled: last !== undefined && g.night - last <= cd };
        }),
      };
    }
    if (k === 'oldman') return { action: 'night', title: 'اختر لاعباً للتحقيق معه', targets: list(x => x !== p) };
    if (k === 'spy') return { action: 'night', title: 'اختر لاعباً لكشف بطاقته', targets: list(x => x !== p) };
  }
  if (ph === 'voting' && p.alive) {
    const cand = g.voteCandidates;
    return { action: 'vote', title: cand ? 'إعادة التصويت بين المتعادلين' : 'صوّت لإقصاء لاعب', optional: true, targets: list(x => x !== p && (!cand || cand.includes(x.id))), current: g.votes[p.id] || null };
  }
  if (ph === 'election' && p.alive) return { action: 'elect', title: 'انتخب العمدة (صوته بصوتين)', targets: list(x => x !== p), current: g.elect[p.id] || null };
  if (ph === 'puller' && g.puller && g.puller.id === p.id) return { action: 'pull', title: 'اختر لاعباً لتسحبه معك', optional: true, targets: list(x => x !== p) };
  return null;
}

function viewFor(room, p) {
  const g = room.g, ph = room.phase, ended = ph === 'ended';
  const grp = !!g && isGroup(p);
  const v = {
    code: room.code, phase: ph, serverNow: now(), phaseEnd: room.phaseEnd, hostId: room.hostId,
    settings: room.settings, night: g ? g.night : 0, winner: room.winner,
    stepLabel: ph === 'night' && room.step ? room.step.label : null,
    players: room.players.map(q => ({
      id: q.id, name: q.name, alive: q.alive, connected: q.bot || q.connected, bot: q.bot, ready: q.ready,
      mayor: !!g && g.mayorId === q.id,
      role: (ended || q === p || (g && !q.alive && room.settings.revealRoles)) ? q.role : null,
      mate: (grp && isGroup(q) && q !== p) ? q.role : null,
    })),
    log: room.log.slice(-60),
    chat: room.chat.filter(c => c.ch === 'all' || (c.ch === 'mafia' && (ended || isGroup(p))) || (c.ch === 'dead' && (ended || !p.alive))).slice(-80),
    fx: room.fx.slice(-8),
    me: { id: p.id, name: p.name, isHost: room.hostId === p.id, alive: p.alive },
    prompt: null, voted: [],
  };
  if (p.role && g) {
    const info = ROLE_INFO[p.role];
    v.me.role = p.role; v.me.roleAr = info.ar; v.me.desc = info.desc;
    v.me.team = isMafiaTeam(p) ? 'mafia' : 'citizens';
    v.me.notes = p.notes;
    v.me.intel = grp ? g.intel : [];
    v.me.sniper = p.role === 'sniper' && p.alive && !g.sniperUsed && (ph === 'discussion' || ph === 'voting');
    v.me.ready = p.ready;
    v.prompt = promptFor(room, p);
    if (v.prompt && v.prompt.action === 'night' && room.step && room.step.key === 'mafia' && grp) {
      v.prompt.groupVotes = Object.entries(g.mafiaVotes).map(([vid, tid]) => ({ voter: (byId(room, vid) || {}).name, target: (byId(room, tid) || {}).name }));
    }
    if (ph === 'night' && grp && room.step && room.step.key === 'mafia' && !v.prompt) {
      v.groupVotes = Object.entries(g.mafiaVotes).map(([vid, tid]) => ({ voter: (byId(room, vid) || {}).name, target: (byId(room, tid) || {}).name }));
    }
    v.me.snipeTargets = v.me.sniper ? room.players.filter(x => x.alive && x !== p).map(x => ({ id: x.id, name: x.name })) : [];
    v.skip = { count: g.skip.size, mine: g.skip.has(p.id) };
    v.voted = Object.keys(ph === 'election' ? g.elect : g.votes);
    if (ph === 'voting' && !room.settings.secretVote) v.votesPublic = Object.entries(g.votes).map(([vid, tid]) => ({ voter: (byId(room, vid) || {}).name, target: tid === 'skip' ? null : (byId(room, tid) || {}).name }));
  }
  return v;
}

/* ===================== بدء المباراة ===================== */
function startGame(room) {
  const s = room.settings, n = room.players.length;
  if (n < s.minPlayers) throw E(`الحد الأدنى للاعبين هو ${s.minPlayers}`);
  const counts = Object.assign({}, s.autoRoles ? autoRoles(n) : s.roles);
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  if (sum > n) throw E('عدد البطاقات أكبر من عدد اللاعبين');
  const mt = counts.mafia + counts.silent;
  if (mt < 1) throw E('يجب وجود لاعب مافيا واحد على الأقل');
  if (mt * 2 >= n) throw E('عدد المافيا كبير جداً مقارنة بعدد اللاعبين');
  counts.citizen = n - sum;
  const deck = [];
  for (const [r, c] of Object.entries(counts)) for (let i = 0; i < c; i++) deck.push(r);
  const sh = shuffle(deck);
  room.players = shuffle(room.players); // ترتيب الجلوس عشوائي
  room.players.forEach((p, i) => { p.role = sh[i]; p.alive = true; p.joined = false; p.notes = []; p.ready = p.bot; });
  room.log = []; room.chat = []; room.fx = []; room.winner = null; room.step = null;
  const roster = {};
  for (const [r, c] of Object.entries(counts)) if (c > 0) roster[r] = true;
  room.g = {
    night: 0, roster, order: s.nightOrder.slice(), mayorId: null, docHist: {}, silentTargets: new Set(), intel: [],
    sniperUsed: false, votes: {}, elect: {}, skip: new Set(), voteCandidates: null, revoted: false, puller: null,
    mafiaVotes: {}, protect: null, silentKill: null, stepIdx: -1,
  };
  room.phase = 'roles';
  log(room, '🃏 وزّع الراوي البطاقات عشوائياً. اقرأ بطاقتك سراً ثم اضغط «أنا جاهز».', 'bot', true);
  setTimer(room, 90000, () => startNight(room));
  broadcast(room);
}

/* ===================== الليل ===================== */
function startNight(room) {
  const g = room.g;
  g.night++;
  room.phase = 'night'; room.step = null;
  g.mafiaVotes = {}; g.protect = null; g.silentKill = null; g.stepIdx = -1; g.skip = new Set();
  log(room, `🌙 حلّ الليل (الليلة ${g.night}). أغمضوا أعينكم جميعاً.`, 'bot', true);
  fx(room, 'night');
  setTimer(room, 3000 * SPEED, () => startStep(room));
  broadcast(room);
}

function actorsFor(room, key) {
  const g = room.g, A = room.players.filter(p => p.alive);
  if (key === 'mafia') return A.filter(p => p.role === 'mafia' || (p.role === 'spy' && p.joined));
  if (key === 'silent') return A.filter(p => p.role === 'silent');
  if (key === 'doctor') return A.filter(p => p.role === 'doctor');
  if (key === 'oldman') return A.filter(p => p.role === 'oldman');
  if (key === 'spy') return g.night === 1 ? A.filter(p => p.role === 'spy' && !p.joined) : [];
  return [];
}

function startStep(room) {
  const g = room.g, s = room.settings;
  for (;;) {
    g.stepIdx++;
    if (g.stepIdx >= g.order.length) return resolveNight(room);
    const key = g.order[g.stepIdx];
    if (key === 'spy' && g.night !== 1) continue;
    const present = key === 'mafia' ? (g.roster.mafia || room.players.some(p => p.role === 'spy' && p.joined)) : !!g.roster[key];
    if (!present) continue;
    const label = key === 'mafia' ? 'المافيا' : ROLE_INFO[key].ar;
    const actors = actorsFor(room, key);
    room.step = { key, label, actors: new Set(actors.map(p => p.id)), done: new Set(), minEnd: now() + (3500 + rint(2500)) * SPEED, finishing: false };
    log(room, `🔔 يستدعي الراوي: ${label}`, 'bot', true);
    if (!actors.length) { // شخصية ميتة: تأخير وهمي حتى لا يُعرف إن كانت حية
      room.step.finishing = true;
      setTimer(room, (3500 + rint(3000)) * SPEED, () => endStep(room));
      return broadcast(room);
    }
    actors.forEach(p => { const pr = promptFor(room, p); if (!pr || !pr.targets.some(t => !t.disabled)) room.step.done.add(p.id); });
    setTimer(room, s.nightActionTime * 1000, () => endStep(room));
    scheduleBots(room);
    checkStepDone(room);
    return broadcast(room);
  }
}

function checkStepDone(room) {
  const st = room.step;
  if (!st || st.finishing || !st.actors.size) return;
  const all = [...st.actors].every(id => { const p = byId(room, id); return st.done.has(id) || (p && !p.bot && !p.connected); });
  if (all) {
    st.finishing = true;
    setTimer(room, Math.max(60, st.minEnd - now()), () => endStep(room));
  }
}

function endStep(room) {
  const st = room.step; if (!st) return startStep(room);
  log(room, `😴 ينام: ${st.label}`, 'bot', true);
  room.step = { key: '_', label: '', actors: new Set(), done: new Set() };
  setTimer(room, 1500 * SPEED, () => startStep(room));
  broadcast(room);
}

function inspectResult(t, exact) {
  if (exact) return ROLE_INFO[t.role].ar;
  if (t.role === 'citizen') return 'مواطن طبيعي';
  if (t.role === 'mafia' || t.role === 'silent') return 'من المافيا';
  return `يمتلك بطاقة: ${ROLE_INFO[t.role].ar}`;
}

function nightAction(room, p, m) {
  const g = room.g, st = room.step;
  if (room.phase !== 'night' || !st || !st.actors.has(p.id) || st.done.has(p.id) || !p.alive) throw E('لا يمكنك التصرف الآن');
  const pr = promptFor(room, p);
  const t = byId(room, m.target);
  if (!pr || !t || !pr.targets.some(x => x.id === t.id && !x.disabled)) throw E('هدف غير مسموح');
  const key = st.key;
  if (key === 'mafia' && p.role === 'mafia') g.mafiaVotes[p.id] = t.id;
  else if (key === 'mafia' && p.role === 'spy') {
    p.notes.push({ text: `🕶️ الليلة ${g.night}: ${t.name} هو «${inspectResult(t, true)}»` });
    if (!['citizen', 'mafia', 'silent'].includes(t.role)) g.intel.push({ name: t.name, role: ROLE_INFO[t.role].ar, night: g.night });
  } else if (key === 'silent') { g.silentTargets.add(t.id); g.silentKill = t.id; }
  else if (key === 'doctor') { g.protect = t.id; g.docHist[t.id] = g.night; p.notes.push({ text: `🩺 الليلة ${g.night}: حميت ${t.name}` }); }
  else if (key === 'oldman') p.notes.push({ text: `🔍 الليلة ${g.night}: ${t.name} ← ${inspectResult(t, false)}` });
  else if (key === 'spy') {
    p.notes.push({ text: `🕶️ الليلة ${g.night}: ${t.name} هو «${inspectResult(t, true)}»` });
    if (t.role === 'mafia' || t.role === 'silent') { p.joined = true; p.notes.push({ text: '🔪 اكتشفت المافيا! ستنضم إليهم من الليلة القادمة وتتجسس لصالحهم.' }); }
    else if (t.role !== 'citizen') g.intel.push({ name: t.name, role: ROLE_INFO[t.role].ar, night: g.night });
  }
  st.done.add(p.id);
  checkStepDone(room);
}

function eliminate(room, t, why) {
  const g = room.g;
  t.alive = false;
  if (g.mayorId === t.id) { g.mayorId = null; log(room, `🏛️ فقد المنصب: العمدة ${t.name} خرج من اللعبة`); }
  const reveal = room.settings.revealRoles ? ` — كان «${ROLE_INFO[t.role].ar}»` : '';
  log(room, `💀 تم إقصاء ${t.name}${reveal}`, 'death', true);
  fx(room, 'death', t.id);
}

function resolveNight(room) {
  const g = room.g;
  room.step = null;
  const tally = {};
  Object.values(g.mafiaVotes).forEach(id => { tally[id] = (tally[id] || 0) + 1; });
  let mk = null, max = 0;
  const tops = [];
  for (const [id, c] of Object.entries(tally)) { if (c > max) { max = c; tops.length = 0; tops.push(id); } else if (c === max) tops.push(id); }
  if (tops.length) mk = pick(tops);
  const targets = [];
  if (mk) targets.push(mk);
  if (g.silentKill && g.silentKill !== mk) targets.push(g.silentKill);
  room.phase = 'dawn';
  log(room, `☀️ طلع النهار (اليوم ${g.night}). افتحوا أعينكم.`, 'bot', true);
  fx(room, 'day');
  let deaths = 0;
  targets.forEach(id => {
    const t = byId(room, id);
    if (!t || !t.alive) return;
    if (g.protect === id) { log(room, `🛡️ نجا ${t.name} من محاولة اغتيال بفضل الحماية!`, 'save', true); fx(room, 'save', t.id); }
    else { eliminate(room, t, 'night'); deaths++; }
  });
  if (!deaths) log(room, 'لم يُقصَ أحد هذه الليلة.', 'info', true);
  g.protect = null; g.mafiaVotes = {}; g.silentKill = null;
  setTimer(room, 6000 * SPEED, () => afterDawn(room));
  broadcast(room);
}

function afterDawn(room) {
  const w = checkWin(room);
  if (w) return endGame(room, w);
  const g = room.g, s = room.settings;
  if (s.mayorDay > 0 && g.night === s.mayorDay && !g.mayorId) startElection(room);
  else startDiscussion(room);
}

/* ===================== النهار ===================== */
function startElection(room) {
  const g = room.g;
  room.phase = 'election'; g.elect = {};
  log(room, '🗳️ بدأت انتخابات العمدة! العمدة صوته يحتسب بصوتين.', 'bot', true);
  setTimer(room, room.settings.electionTime * 1000, () => resolveElection(room));
  scheduleBots(room); broadcast(room);
}
function resolveElection(room) {
  const g = room.g, tally = {};
  Object.entries(g.elect).forEach(([vid, tid]) => { const v = byId(room, vid), t = byId(room, tid); if (v && v.alive && t && t.alive) tally[tid] = (tally[tid] || 0) + 1; });
  const top = topOf(tally);
  if (top.length) { const w = byId(room, pick(top)); g.mayorId = w.id; log(room, `🏛️ أصبح ${w.name} عمدة المدينة! صوته يعادل صوتين.`, 'bot', true); }
  else log(room, 'لم يتم انتخاب عمدة.', 'bot', true);
  startDiscussion(room);
}
function topOf(tally) {
  let max = 0, tops = [];
  for (const [id, c] of Object.entries(tally)) { if (c > max) { max = c; tops = [id]; } else if (c === max) tops.push(id); }
  return max > 0 ? tops : [];
}

function startDiscussion(room) {
  const g = room.g;
  room.phase = 'discussion'; g.skip = new Set(); g.votes = {}; g.voteCandidates = null; g.revoted = false;
  log(room, '💬 بدأ النقاش. تحدثوا، اتهموا، ودافعوا عن أنفسكم!', 'bot', true);
  setTimer(room, room.settings.discussionTime * 1000, () => startVoting(room));
  broadcast(room);
}

function startVoting(room) {
  const g = room.g;
  room.phase = 'voting'; g.votes = {};
  log(room, g.voteCandidates ? '🗳️ إعادة التصويت بين المتعادلين.' : '🗳️ بدأ التصويت! اختر من تريد إقصاءه.', 'bot', true);
  setTimer(room, room.settings.voteTime * 1000, () => resolveVote(room));
  scheduleBots(room); broadcast(room);
}

function allVoted(room, store) {
  return room.players.filter(p => p.alive && (p.bot || p.connected)).every(p => store[p.id] !== undefined);
}

function resolveVote(room) {
  const g = room.g, s = room.settings;
  const tally = {}, shown = {};
  for (const [vid, tid] of Object.entries(g.votes)) {
    const v = byId(room, vid), t = byId(room, tid);
    if (!v || !v.alive || tid === 'skip' || !t || !t.alive) continue;
    const w = g.mayorId === vid ? 2 : 1;
    tally[tid] = (tally[tid] || 0) + w;
    (shown[tid] = shown[tid] || []).push(v.name + (w === 2 ? ' (العمدة ×2)' : ''));
  }
  if (!s.secretVote) Object.entries(shown).forEach(([tid, names]) => log(room, `📊 ${byId(room, tid).name} ← ${tally[tid]} صوت: ${names.join('، ')}`));
  const tops = topOf(tally);
  if (!tops.length) { log(room, 'لم يصوّت أحد — لا إقصاء اليوم.', 'bot', true); return afterVote(room); }
  if (tops.length > 1) {
    if (s.tieRule === 'revote' && !g.revoted) {
      g.revoted = true; g.voteCandidates = tops;
      log(room, '⚖️ تعادلت الأصوات! إعادة التصويت بين المتعادلين.', 'bot', true);
      return startVoting(room);
    }
    log(room, '⚖️ تعادلت الأصوات — لا إقصاء اليوم.', 'bot', true);
    return afterVote(room);
  }
  const t = byId(room, tops[0]);
  log(room, `⚖️ قرّر الشعب إقصاء ${t.name} بـ ${tally[t.id]} أصوات.`, 'bot', true);
  const wasPuller = t.role === 'puller';
  eliminate(room, t, 'vote');
  if (wasPuller && room.players.some(x => x.alive)) return startPuller(room, t);
  afterVote(room);
}

function startPuller(room, t) {
  const g = room.g;
  room.phase = 'puller'; g.puller = t;
  log(room, '🪝 المُقصى يملك قدرة خاصة! ينتظر الراوي قراره...', 'bot', true);
  setTimer(room, room.settings.pullerTime * 1000, () => finishPuller(room, null));
  scheduleBots(room); broadcast(room);
}
function finishPuller(room, targetId) {
  const g = room.g, t = targetId && byId(room, targetId);
  if (t && t.alive) { log(room, `🪝 كان المُقصى «الساحب»! سحب ${t.name} معه.`, 'bot', true); eliminate(room, t, 'pull'); }
  g.puller = null;
  afterVote(room);
}
function afterVote(room) {
  const g = room.g;
  g.voteCandidates = null; g.revoted = false;
  const w = checkWin(room);
  if (w) return endGame(room, w);
  startNight(room);
}

function checkWin(room) {
  const A = room.players.filter(p => p.alive);
  const m = A.filter(isMafiaTeam).length, c = A.length - m;
  if (m === 0) return 'citizens';
  if (m >= c) return 'mafia';
  return null;
}
function endGame(room, w) {
  clearTimer(room);
  room.phase = 'ended'; room.winner = w; room.step = null;
  log(room, w === 'citizens' ? '🏆 فاز المواطنون! تم القضاء على المافيا.' : '🏆 فازت المافيا! سيطرت على المدينة.', 'bot', true);
  fx(room, 'win');
  broadcast(room);
}

/* ===================== البوتات (لاعبون آليون للتجربة) ===================== */
function scheduleBots(room) {
  const seq = room.seq;
  room.players.filter(p => p.bot).forEach(b => {
    setTimeout(() => {
      if (room.seq !== seq) return;
      try { botAct(room, b); broadcast(room); } catch (e) { /* تجاهل */ }
    }, (1200 + rint(3500)) * SPEED);
  });
}
function botAct(room, b) {
  const pr = promptFor(room, b); if (!pr) return;
  const ok = pr.targets.filter(t => !t.disabled);
  let target;
  if (pr.optional && (!ok.length || rint(100) < 20)) target = pr.action === 'pull' ? null : 'skip';
  else if (!ok.length) return;
  else target = pick(ok).id;
  doAction(room, b, { type: pr.action, target });
}

/* ===================== الأفعال القادمة من اللاعبين ===================== */
function applySettings(room, x) {
  const s = room.settings;
  const num = (k, lo, hi) => { if (x[k] !== undefined) { const n = Math.round(Number(x[k])); if (!isNaN(n)) s[k] = Math.min(hi, Math.max(lo, n)); } };
  num('discussionTime', 5, 1800); num('voteTime', 5, 300); num('nightActionTime', 5, 120); num('electionTime', 5, 120);
  num('pullerTime', 5, 60); num('mayorDay', 0, 10); num('minPlayers', 3, 12); num('maxPlayers', 3, 16); num('doctorCooldown', 1, 6);
  if (MAPS.includes(x.map)) s.map = x.map;
  ['revealRoles', 'secretVote', 'autoRoles'].forEach(k => { if (typeof x[k] === 'boolean') s[k] = x[k]; });
  if (['revote', 'none'].includes(x.tieRule)) s.tieRule = x.tieRule;
  if (x.roles && typeof x.roles === 'object') {
    for (const r of Object.keys(s.roles)) if (x.roles[r] !== undefined) { const n = Math.round(Number(x.roles[r])); if (!isNaN(n)) s.roles[r] = Math.min(8, Math.max(0, n)); }
  }
  if (Array.isArray(x.nightOrder) && x.nightOrder.length === 5 && ['mafia', 'doctor', 'oldman', 'spy', 'silent'].every(k => x.nightOrder.includes(k))) s.nightOrder = x.nightOrder.slice();
  if (s.minPlayers > s.maxPlayers) s.minPlayers = s.maxPlayers;
}

function doChat(room, p, text) {
  text = String(text || '').trim().slice(0, 200);
  if (!text) return;
  if (now() - p.lastChat < 400) return;
  p.lastChat = now();
  const ph = room.phase;
  let ch = 'all';
  if (ph === 'lobby' || ph === 'ended') ch = 'all';
  else if (ph === 'night') {
    if (p.alive && room.step && room.step.key === 'mafia' && room.step.actors.has(p.id) && isGroup(p)) ch = 'mafia';
    else throw E('لا يمكنك التحدث الآن');
  } else if (!p.alive) ch = 'dead';
  else if (p.role === 'silent') throw E('المافيا الصامتة لا تتحدث نهائياً');
  room.chat.push({ id: uid(3), name: p.name, text, ch, t: now() });
  if (room.chat.length > 300) room.chat.shift();
}

function doAction(room, p, m) {
  const g = room.g;
  switch (m.type) {
    case 'chat': return doChat(room, p, m.text);
    case 'leave':
      if (room.phase !== 'lobby') throw E('لا يمكن المغادرة أثناء المباراة');
      removePlayer(room, p); return broadcast(room);
    case 'settings':
      if (room.hostId !== p.id || room.phase !== 'lobby') throw E('للمنشئ فقط داخل اللوبي');
      applySettings(room, m.settings || {}); return;
    case 'addBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') throw E('للمنشئ فقط داخل اللوبي');
      if (room.players.length >= room.settings.maxPlayers) throw E('الغرفة ممتلئة');
      addPlayer(room, `بوت ${room.players.filter(x => x.bot).length + 1}`, true); return;
    }
    case 'kick': {
      if (room.hostId !== p.id || room.phase !== 'lobby') throw E('للمنشئ فقط داخل اللوبي');
      const t = byId(room, m.target); if (t && t !== p) removePlayer(room, t); return;
    }
    case 'start':
      if (room.hostId !== p.id || room.phase !== 'lobby') throw E('للمنشئ فقط');
      return startGame(room);
    case 'again':
      if (room.phase !== 'ended') return;
      room.players.forEach(x => { x.alive = true; x.role = null; x.joined = false; x.notes = []; x.ready = x.bot; });
      room.phase = 'lobby'; room.g = null; room.log = []; room.chat = []; room.fx = []; room.winner = null; room.step = null;
      return;
    case 'ready':
      if (room.phase !== 'roles') return;
      p.ready = true;
      if (room.players.every(x => x.ready || (!x.bot && !x.connected))) startNight(room);
      return;
    case 'night': return nightAction(room, p, m);
    case 'vote': case 'elect': case 'pull': {
      const pr = promptFor(room, p);
      if (!pr || pr.action !== m.type) throw E('لا يمكنك ذلك الآن');
      const skip = m.target === 'skip' || m.target === null;
      if (skip && !pr.optional) throw E('يجب اختيار لاعب');
      if (!skip && !pr.targets.some(t => t.id === m.target)) throw E('هدف غير صالح');
      if (m.type === 'vote') { g.votes[p.id] = skip ? 'skip' : m.target; if (allVoted(room, g.votes)) resolveVote(room); }
      else if (m.type === 'elect') { g.elect[p.id] = m.target; if (allVoted(room, g.elect)) resolveElection(room); }
      else finishPuller(room, skip ? null : m.target);
      return;
    }
    case 'skip': {
      if (room.phase !== 'discussion' || !p.alive) return;
      if (g.skip.has(p.id)) g.skip.delete(p.id); else g.skip.add(p.id);
      const humans = room.players.filter(x => x.alive && !x.bot).length;
      if (g.skip.size * 2 > humans) startVoting(room);
      return;
    }
    case 'sniper': {
      if (p.role !== 'sniper' || !p.alive || g.sniperUsed || (room.phase !== 'discussion' && room.phase !== 'voting')) throw E('لا يمكنك إطلاق النار الآن');
      const t = byId(room, m.target);
      if (!t || !t.alive || t === p) throw E('هدف غير صالح');
      g.sniperUsed = true;
      const hit = isMafiaTeam(t);
      log(room, '🎯 دوّى صوت رصاصة في المكان!', 'bot', true);
      if (hit) { eliminate(room, t, 'sniper'); p.notes.push({ text: `🎯 أصبت ${t.name} وكان من المافيا! عدت مواطناً عادياً.` }); }
      else { eliminate(room, p, 'sniper'); p.notes.push({ text: `🎯 أخطأت: ${t.name} بريء، لذلك تم إقصاؤك.` }); }
      if (p.alive) p.role = 'citizen';
      const w = checkWin(room);
      if (w) return endGame(room, w);
      if (room.phase === 'voting' && allVoted(room, g.votes)) resolveVote(room);
      return;
    }
    default: throw E('أمر غير معروف');
  }
}

/* ===================== HTTP ===================== */
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 10000) { reject(new Error('big')); req.destroy(); } });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function auth(room, body) {
  const p = room.players.find(x => x.id === body.pid && x.token === body.token);
  if (!p) throw E('الجلسة غير صالحة');
  return p;
}

async function api(req, res, u) {
  let body;
  try { body = await readBody(req); } catch (e) { return json(res, 400, { error: 'طلب غير صالح' }); }
  try {
    if (u.pathname === '/api/create') {
      const room = newRoom();
      const p = addPlayer(room, body.name);
      room.hostId = p.id;
      return json(res, 200, { code: room.code, pid: p.id, token: p.token });
    }
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    if (!room) return json(res, 404, { error: 'الغرفة غير موجودة' });
    if (u.pathname === '/api/join') {
      if (room.phase !== 'lobby') throw E('بدأت المباراة بالفعل');
      if (room.players.length >= room.settings.maxPlayers) throw E('الغرفة ممتلئة');
      const p = addPlayer(room, body.name);
      broadcast(room);
      return json(res, 200, { code: room.code, pid: p.id, token: p.token });
    }
    if (u.pathname === '/api/action') {
      const p = auth(room, body);
      doAction(room, p, body);
      broadcast(room);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'غير موجود' });
  } catch (e) { return json(res, 400, { error: e.message }); }
}

function sse(req, res, u) {
  const room = rooms.get((u.searchParams.get('code') || '').toUpperCase());
  const p = room && room.players.find(x => x.id === u.searchParams.get('pid') && x.token === u.searchParams.get('token'));
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  if (!p) { res.write(`data: ${JSON.stringify({ error: 'الجلسة غير صالحة أو انتهت الغرفة' })}\n\n`); return res.end(); }
  if (p.res) { try { p.res.end(); } catch (e) {} }
  p.res = res; p.connected = true;
  clearTimeout(room.cleanup);
  req.on('close', () => {
    if (p.res !== res) return;
    p.res = null; p.connected = false;
    onDisconnect(room, p);
  });
  res.write('retry: 2000\n\n');
  broadcast(room);
}
function onDisconnect(room, p) {
  if (room.phase === 'lobby') {
    if (room.hostId === p.id) { const h = room.players.find(x => !x.bot && x.connected); if (h) room.hostId = h.id; }
    setTimeout(() => { if (!p.connected && room.phase === 'lobby' && room.players.includes(p)) { removePlayer(room, p); broadcast(room); } }, 20000);
  }
  if (!room.players.some(x => !x.bot && x.connected)) {
    room.cleanup = setTimeout(() => { clearTimeout(room.timer); rooms.delete(room.code); }, 15 * 60 * 1000);
  }
  broadcast(room);
}
setInterval(() => { rooms.forEach(r => r.players.forEach(p => { if (p.res) try { p.res.write(': ping\n\n'); } catch (e) {} })); }, 20000);

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res, u) {
  let f = decodeURIComponent(u.pathname);
  if (f === '/') f = '/index.html';
  const fp = path.normalize(path.join(PUB, f));
  if (!fp.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

http.createServer((req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && u.pathname === '/api/events') return sse(req, res, u);
    if (req.method === 'POST' && u.pathname.startsWith('/api/')) return api(req, res, u);
    return serveStatic(req, res, u);
  } catch (e) { res.writeHead(500); res.end('error'); }
}).listen(PORT, () => console.log(`Find Mafia يعمل على: http://localhost:${PORT}`));
