/* المشهد ثلاثي الأبعاد (Three.js r128): طاولة مستديرة + شخصيات كرتونية + 5 خرائط + منظور الشخص الأول */
const Scene3D = (() => {
  if (typeof THREE === 'undefined') {
    return { ok: false, init() {}, setMap() {}, setPlayers() {}, setNight() {}, setAwake() {}, setSelected() {}, fx() {}, onPick: null };
  }
  let renderer, scene, camera, canvas, ambient, sun, candle, env, charGroup;
  const chars = new Map();
  let sig = '', mapKey = '', meId = null, mySeat = 0, nPl = 0;
  let nightT = 0, nightV = 0, standT = 0, standV = 0, yaw = 0, pitch = 0, tAcc = 0;
  let awake = new Set(), selected = null, mapDef = null, hasPlayers = false;
  const parts = [];
  const API = { ok: true, onPick: null };
  const R = 2.7;
  const PAL = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0xe67e22, 0x1abc9c, 0xec407a, 0x8d6e63, 0x7986cb, 0x26a69a, 0xff7043, 0x9ccc65, 0x5c6bc0, 0xffca28, 0x78909c];
  const SKIN = [0xffdbac, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffe0bd];
  const HAIR = [0x2b1b12, 0x6b4423, 0xd4a017, 0x111111, 0xa0522d, 0xb5b5b5];
  const M = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.8 }, o));
  const rnd = (a, b) => a + Math.random() * (b - a);

  const MAPS = {
    forest: { day: 0x6fa86f, night: 0x050d08, fog: 0.04, build: buildForest },
    detective: { day: 0x6b5a48, night: 0x07060a, fog: 0.02, build: buildDetective },
    court: { day: 0x8a7860, night: 0x080709, fog: 0.015, build: buildCourt },
    cave: { day: 0x4a3f38, night: 0x030203, fog: 0.05, build: buildCave },
    mansion: { day: 0x6a5a7a, night: 0x06040a, fog: 0.03, build: buildMansion },
  };

  function init(c) {
    canvas = c;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
    camera.rotation.order = 'YXZ';
    ambient = new THREE.AmbientLight(0xffffff, 0.9); scene.add(ambient);
    sun = new THREE.DirectionalLight(0xfff2d6, 0.9); sun.position.set(5, 10, 4); scene.add(sun);
    candle = new THREE.PointLight(0xffaa44, 0.4, 9); candle.position.set(0, 1.5, 0); scene.add(candle);
    env = new THREE.Group(); scene.add(env);
    charGroup = new THREE.Group(); scene.add(charGroup);
    buildTable();
    addEventListener('resize', resize); resize();
    // التحكم برأس اللاعب
    let drag = null;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      yaw = Math.max(-1.9, Math.min(1.9, yaw - dx * 0.004));
      pitch = Math.max(-0.55, Math.min(0.7, pitch - dy * 0.004));
    });
    canvas.addEventListener('pointerup', e => {
      if (drag && drag.moved < 8) pick(e.clientX, e.clientY);
      drag = null;
    });
    setMap('forest');
    requestAnimationFrame(loop);
  }
  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.fov = w < h ? 85 : 70; camera.updateProjectionMatrix();
  }

  function buildTable() {
    const g = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.12, 40), M(0x6b3f1d, { roughness: 0.5 })); top.position.y = 0.85; g.add(top);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.05, 8, 40), M(0x3d2210)); rim.rotation.x = Math.PI / 2; rim.position.y = 0.91; g.add(rim);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.5, 0.85, 16), M(0x3d2210)); leg.position.y = 0.42; g.add(leg);
    const cand = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.25, 8), M(0xeeeeee)); cand.position.y = 1.05; g.add(cand);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffcc66 })); fl.position.y = 1.22; g.add(fl);
    scene.add(g);
  }

  /* ---------- الخرائط ---------- */
  function clearEnv() { while (env.children.length) { const o = env.children.pop(); o.traverse(m => { if (m.geometry) m.geometry.dispose(); }); } }
  function floor(c, r = 40) { const f = new THREE.Mesh(new THREE.CircleGeometry(r, 48), M(c)); f.rotation.x = -Math.PI / 2; env.add(f); return f; }
  function room(w, h, c) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), M(c, { side: THREE.BackSide })); b.position.y = h / 2; env.add(b); }
  function addLight(c, i, d, x, y, z) { const l = new THREE.PointLight(c, i, d); l.position.set(x, y, z); env.add(l); return l; }

  function buildForest() {
    floor(0x2f5d34);
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * 6.28, d = rnd(7, 30), s = rnd(0.8, 1.8);
      const t = new THREE.Group();
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.2 * s, 0.3 * s, 2 * s, 7), M(0x5a3a1e)); tr.position.y = s; t.add(tr);
      for (let k = 0; k < 3; k++) { const c = new THREE.Mesh(new THREE.ConeGeometry((1.5 - k * 0.3) * s, 1.8 * s, 8), M(0x1f6b2a)); c.position.y = (2.2 + k * 1.0) * s; t.add(c); }
      t.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); env.add(t);
    }
    const moon = new THREE.Mesh(new THREE.SphereGeometry(2, 16, 16), new THREE.MeshBasicMaterial({ color: 0xeef3ff })); moon.position.set(-20, 22, -30); env.add(moon);
    for (let i = 0; i < 18; i++) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), new THREE.MeshBasicMaterial({ color: 0xd6ff7a })); f.position.set(rnd(-8, 8), rnd(0.5, 3), rnd(-8, 8)); f.userData.fly = Math.random() * 6; env.add(f); }
  }
  function buildDetective() {
    room(15, 6.5, 0x5b4636); floor(0x3a2a1e, 7.4);
    const lamp = new THREE.Mesh(new THREE.ConeGeometry(0.6, 0.5, 16, 1, true), M(0x2c6e49, { side: THREE.DoubleSide })); lamp.position.set(0, 3.2, 0); env.add(lamp);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 3, 4), M(0x111111)); cord.position.set(0, 4.7, 0); env.add(cord);
    addLight(0xffd9a0, 0.8, 12, 0, 3, 0);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05, p = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.9), M([0xeee8d0, 0xd9c9a3, 0xc9b88c][i % 3]));
      p.position.set(Math.sin(a) * 7.3, 2.6 + (i % 2) * 0.5, Math.cos(a) * 7.3); p.lookAt(0, 2.6, 0); env.add(p);
    }
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.5), M(0x3a2414)); shelf.position.set(0, 1.5, -7.1); env.add(shelf);
  }
  function buildCourt() {
    room(18, 7.5, 0x8c7b63); floor(0x5c4033, 8.8);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.39, c = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 7, 14), M(0xd9d2c0)); c.position.set(Math.sin(a) * 8.3, 3.5, Math.cos(a) * 8.3); env.add(c); }
    const bench = new THREE.Mesh(new THREE.BoxGeometry(5, 1.6, 1.2), M(0x4a2e18)); bench.position.set(0, 0.8, -7.5); env.add(bench);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.6, 0.9), M(0x7a1f1f)); seat.position.set(0, 2.2, -7.9); env.add(seat);
    const seal = new THREE.Mesh(new THREE.CircleGeometry(0.9, 24), M(0xc9a227)); seal.position.set(0, 4.5, -8.9); env.add(seal);
    addLight(0xfff0cc, 0.6, 18, 0, 6, 0);
  }
  function buildCave() {
    floor(0x2b2420, 14);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 10, 24, 1, true), M(0x2a221d, { side: THREE.BackSide })); wall.position.y = 5; env.add(wall);
    for (let i = 0; i < 50; i++) {
      const a = Math.random() * 6.28, d = rnd(5, 11), up = Math.random() > 0.5, h = rnd(0.8, 3);
      const c = new THREE.Mesh(new THREE.ConeGeometry(rnd(0.2, 0.6), h, 6), M(0x3b3029));
      c.position.set(Math.cos(a) * d, up ? h / 2 : 9 - h / 2, Math.sin(a) * d); if (!up) c.rotation.x = Math.PI; env.add(c);
    }
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.7, x = Math.cos(a) * 6, z = Math.sin(a) * 6;
      const tch = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.4, 6), M(0x4a3020)); tch.position.set(x, 0.7, z); env.add(tch);
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff8a2a })); f.position.set(x, 1.5, z); f.userData.flick = true; env.add(f);
      const l = addLight(0xff7a22, 0.9, 9, x, 1.7, z); l.userData.flick = true;
    }
  }
  function buildMansion() {
    room(17, 7, 0x4a3f52); floor(0x2a1f2d, 8.2);
    const rug = new THREE.Mesh(new THREE.CircleGeometry(4.6, 40), M(0x7a1527)); rug.rotation.x = -Math.PI / 2; rug.position.y = 0.02; env.add(rug);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + 0.5;
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 3), new THREE.MeshBasicMaterial({ color: 0x9fb6ff })); w.position.set(Math.sin(a) * 8.2, 3.2, Math.cos(a) * 8.2); w.lookAt(0, 3.2, 0); env.add(w);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 7, 12), M(0x6a5c75)); p.position.set(Math.sin(a + 0.52) * 8.1, 3.5, Math.cos(a + 0.52) * 8.1); env.add(p);
    }
    const ch = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.05, 8, 24), M(0xc9a227)); ch.rotation.x = Math.PI / 2; ch.position.y = 4.6; env.add(ch);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, c = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd27a })); c.position.set(Math.cos(a) * 0.8, 4.7, Math.sin(a) * 0.8); env.add(c); }
    addLight(0xffd9a0, 0.6, 14, 0, 4.5, 0);
  }

  function setMap(k) {
    if (!MAPS[k] || k === mapKey) return;
    mapKey = k; mapDef = MAPS[k];
    clearEnv(); mapDef.build();
    scene.fog = new THREE.FogExp2(mapDef.day, mapDef.fog);
    scene.background = new THREE.Color(mapDef.day);
  }

  /* ---------- الشخصيات ---------- */
  function label(text, color = '#fff') {
    const c = document.createElement('canvas'); c.width = 320; c.height = 80;
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.roundRect ? x.roundRect(4, 8, 312, 64, 28) : x.rect(4, 8, 312, 64); x.fill();
    x.font = 'bold 36px Tahoma, Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = color; x.fillText(text, 160, 42, 290);
    const t = new THREE.CanvasTexture(c);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false }));
    s.scale.set(1.5, 0.375, 1); return s;
  }
  function makeChar(i) {
    const g = new THREE.Group();
    const col = PAL[i % PAL.length], skin = SKIN[i % SKIN.length];
    const chair = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.08, 0.8), M(0x4a2e18)); chair.position.set(0, 0.5, -0.1); g.add(chair);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.9, 0.08), M(0x4a2e18)); back.position.set(0, 1.0, -0.5); g.add(back);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 0.85, 16), M(col)); body.position.y = 0.98; g.add(body);
    const head = new THREE.Group(); head.position.y = 1.72; g.add(head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 20), M(skin)); head.add(skull);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.315, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2.1), M(HAIR[(i * 3) % HAIR.length])); hair.position.y = 0.02; hair.rotation.x = -0.25; head.add(hair);
    const eyes = new THREE.Group(); eyes.position.set(0, 0.04, 0.26); head.add(eyes);
    [-0.11, 0.11].forEach(x => {
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), M(0xffffff)); w.position.x = x; eyes.add(w);
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 10), M(0x111111)); p.position.set(x, 0, 0.055); eyes.add(p);
    });
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.014, 6, 12, Math.PI), M(0x7a1a1a)); mouth.position.set(0, -0.1, 0.285); mouth.rotation.z = Math.PI; head.add(mouth);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), M(skin)); nose.position.set(0, -0.03, 0.31); head.add(nose);
    [-1, 1].forEach(s => { const a = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.75, 8), M(col)); a.position.set(0.4 * s, 1.05, 0.25); a.rotation.set(1.1, 0, -0.25 * s); g.add(a); });
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.3, 5), M(0xf4c430, { metalness: 0.6, roughness: 0.3 })); crown.position.y = 0.42; crown.visible = false; head.add(crown);
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.3, 8), new THREE.MeshBasicMaterial({ color: 0xff3344 })); arrow.rotation.x = Math.PI; arrow.position.y = 2.55; arrow.visible = false; g.add(arrow);
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.9, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); hit.position.y = 1.2; g.add(hit);
    return { g, body, head, eyes, crown, arrow, hit, mouth, lab: null, labKey: '', skull, col };
  }

  function setPlayers(list, me) {
    meId = me; hasPlayers = list.length > 0;
    const s = list.map(p => p.id).join(',') + '|' + me;
    if (s !== sig) {
      sig = s; chars.forEach(c => charGroup.remove(c.g)); chars.clear();
      nPl = list.length; mySeat = Math.max(0, list.findIndex(p => p.id === me));
      list.forEach((p, i) => {
        const c = makeChar(i); c.id = p.id; c.hit.userData.pid = p.id;
        const a = i / nPl * Math.PI * 2, x = Math.sin(a) * R, z = Math.cos(a) * R;
        c.g.position.set(x, 0, z); c.g.rotation.y = Math.atan2(-x, -z);
        c.seat = i; charGroup.add(c.g); chars.set(p.id, c);
        if (p.id === me) { c.body.visible = c.head.visible = false; c.g.children.forEach(o => { if (o !== c.hit && o.geometry && o.geometry.type === 'CylinderGeometry' && o !== c.body) o.visible = false; }); }
      });
    }
    list.forEach(p => {
      const c = chars.get(p.id); if (!c) return;
      const isMe = p.id === me;
      c.crown.visible = !!p.mayor && !isMe;
      const dead = !p.alive;
      if (c.dead !== dead) { c.dead = dead; c.body.material.color.setHex(dead ? 0x555555 : c.col); }
      const key = p.name + (dead ? 'D' : '') + (p.mate ? 'M' : '') + (p.connected ? '' : 'X') + (p.mayor ? 'Y' : '');
      if (key !== c.labKey && !isMe) {
        if (c.lab) { c.g.remove(c.lab); c.lab.material.map.dispose(); }
        c.lab = label((dead ? '💀 ' : p.mayor ? '👑 ' : '') + p.name + (p.connected ? '' : ' ⚠'), p.mate ? '#ff8b94' : dead ? '#999' : '#fff');
        c.lab.position.y = 2.25; c.g.add(c.lab); c.labKey = key;
      }
    });
  }
  function setNight(b) { nightT = b ? 1 : 0; }
  function setAwake(ids, meAwake) { awake = new Set(ids); standT = meAwake ? 1 : 0; }
  function setSelected(id) { selected = id; }

  function pick(x, y) {
    if (!API.onPick) return;
    const rc = new THREE.Raycaster(), v = new THREE.Vector2(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
    rc.setFromCamera(v, camera);
    const hits = rc.intersectObjects([...chars.values()].filter(c => c.id !== meId).map(c => c.hit));
    if (hits.length) API.onPick(hits[0].object.userData.pid);
  }

  function fx(type, id) {
    const c = chars.get(id), pos = c ? c.g.position.clone().setY(1.5) : new THREE.Vector3(0, 1.5, 0);
    const color = { death: 0x990011, save: 0x3ddc84, win: 0xf4c430 }[type]; if (!color) return;
    for (let i = 0; i < 26; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), new THREE.MeshBasicMaterial({ color, transparent: true }));
      m.position.copy(pos); scene.add(m);
      parts.push({ m, v: new THREE.Vector3(rnd(-1, 1), rnd(0.5, 2.5), rnd(-1, 1)), life: 1.6 });
    }
  }

  function loop(t) {
    requestAnimationFrame(loop);
    const dt = 0.016; tAcc += dt;
    nightV += (nightT - nightV) * 0.04; standV += (standT - standV) * 0.06;
    if (mapDef) {
      const col = new THREE.Color(mapDef.day).lerp(new THREE.Color(mapDef.night), nightV);
      scene.background.copy(col); scene.fog.color.copy(col);
    }
    ambient.intensity = 0.95 - 0.8 * nightV; sun.intensity = 0.9 - 0.8 * nightV;
    candle.intensity = 0.4 + 0.5 * nightV + Math.sin(tAcc * 9) * 0.05;
    env.children.forEach(o => {
      if (o.userData.flick) { if (o.isLight) o.intensity = 0.8 + Math.random() * 0.4; else o.scale.setScalar(0.8 + Math.random() * 0.5); }
      if (o.userData.fly !== undefined) { o.position.y += Math.sin(tAcc * 2 + o.userData.fly) * 0.003; o.position.x += Math.cos(tAcc + o.userData.fly) * 0.004; }
    });
    chars.forEach(c => {
      const bob = Math.sin(tAcc * 1.5 + c.seat) * 0.012;
      c.head.position.y = (c.dead ? 1.5 : 1.72) + bob;
      c.head.rotation.x += ((c.dead ? 0.9 : nightV > 0.5 && !awake.has(c.id) ? 0.35 : 0) - c.head.rotation.x) * 0.1;
      const open = !c.dead && (nightV < 0.5 || awake.has(c.id));
      c.eyes.scale.y += ((open ? 1 : 0.08) - c.eyes.scale.y) * 0.2;
      c.arrow.visible = selected === c.id;
      if (c.arrow.visible) c.arrow.position.y = 2.6 + Math.sin(tAcc * 5) * 0.08;
      if (c.id !== meId) c.g.position.y = awake.has(c.id) ? 0.12 : 0;
    });
    // الكاميرا
    if (!hasPlayers || meId === null || !chars.has(meId)) {
      const a = tAcc * 0.12;
      camera.position.set(Math.sin(a) * 5.5, 2.3, Math.cos(a) * 5.5); camera.lookAt(0, 1.1, 0);
    } else {
      const a = mySeat / nPl * Math.PI * 2, px = Math.sin(a) * (R + 0.05), pz = Math.cos(a) * (R + 0.05);
      camera.position.set(px, 1.62 + standV * 0.3, pz);
      camera.rotation.set(-0.14 + pitch, Math.atan2(px, pz) + yaw, 0);
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.life -= dt; p.m.position.addScaledVector(p.v, dt); p.v.y -= dt * 0.8; p.m.material.opacity = Math.max(0, p.life / 1.6);
      if (p.life <= 0) { scene.remove(p.m); parts.splice(i, 1); }
    }
    renderer.render(scene, camera);
  }

  Object.assign(API, { init, setMap, setPlayers, setNight, setAwake, setSelected, fx });
  return API;
})();
