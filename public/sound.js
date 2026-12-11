/* مؤثرات صوتية مولَّدة بالكود (بدون ملفات) + صوت الراوي عبر SpeechSynthesis */
const Snd = (() => {
  let ctx = null, amb = null;
  let muted = localStorage.getItem('fm_mute') === '1';
  let voice = localStorage.getItem('fm_voice') !== '0';

  function C() {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(f, d = 0.3, type = 'sine', v = 0.12, delay = 0, to = null) {
    if (muted) return;
    const c = C(); if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(c.destination);
    o.start(t); o.stop(t + d + 0.05);
  }
  function noise(d = 0.4, v = 0.1) {
    if (muted) return;
    const c = C(); if (!c) return;
    const n = c.sampleRate * d, b = c.createBuffer(1, n, c.sampleRate), a = b.getChannelData(0);
    for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(), g = c.createGain();
    g.gain.value = v; s.buffer = b; s.connect(g); g.connect(c.destination); s.start();
  }
  function ambient(mode) {
    const c = C();
    if (amb) { try { amb.o.stop(); amb.o2.stop(); } catch (e) {} amb = null; }
    if (!c || muted || !mode) return;
    const g = c.createGain(); g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(mode === 'night' ? 0.05 : 0.02, c.currentTime + 2);
    const o = c.createOscillator(), o2 = c.createOscillator();
    o.type = 'triangle'; o2.type = 'sine';
    o.frequency.value = mode === 'night' ? 55 : 110;
    o2.frequency.value = mode === 'night' ? 58.5 : 165;
    o.connect(g); o2.connect(g); g.connect(c.destination);
    o.start(); o2.start();
    amb = { o, o2, g };
  }
  const sfx = {
    night() { tone(440, 1.2, 'sine', 0.1, 0, 110); tone(330, 1.4, 'triangle', 0.08, 0.2, 80); },
    day() { [523, 659, 784].forEach((f, i) => tone(f, 0.5, 'sine', 0.1, i * 0.14)); },
    wake() { tone(300, 0.25, 'triangle', 0.1); tone(450, 0.3, 'triangle', 0.1, 0.12); },
    death() { noise(0.6, 0.18); tone(120, 0.8, 'sawtooth', 0.12, 0, 40); },
    save() { tone(660, 0.25, 'sine', 0.12); tone(990, 0.4, 'sine', 0.12, 0.15); },
    tick() { tone(900, 0.06, 'square', 0.05); },
    vote() { tone(500, 0.1, 'square', 0.06); },
    click() { tone(700, 0.05, 'square', 0.04); },
    shot() { noise(0.25, 0.3); tone(200, 0.2, 'sawtooth', 0.15, 0, 50); },
    win() { [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, i * 0.16)); },
  };
  function speak(text) {
    if (!voice || muted || !('speechSynthesis' in window)) return;
    const clean = text.replace(/[\u{1F000}-\u{1FFFF}☀-➿️]/gu, '').trim();
    if (!clean) return;
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'ar-SA'; u.rate = 0.95; u.pitch = 0.75;
    try { speechSynthesis.speak(u); } catch (e) {}
  }
  return {
    sfx: n => { try { sfx[n] && sfx[n](); } catch (e) {} },
    ambient, speak,
    unlock() { C(); },
    get muted() { return muted; }, get voice() { return voice; },
    toggleMute() { muted = !muted; localStorage.setItem('fm_mute', muted ? '1' : '0'); if (muted) { ambient(null); try { speechSynthesis.cancel(); } catch (e) {} } return muted; },
    toggleVoice() { voice = !voice; localStorage.setItem('fm_voice', voice ? '1' : '0'); if (!voice) try { speechSynthesis.cancel(); } catch (e) {} return voice; },
  };
})();
