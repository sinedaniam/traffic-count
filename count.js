(async function () {
  const $ = id => document.getElementById(id);
  const { CLASSES, DUTIES } = TC;
  const mem = { get: k => { try { return JSON.parse(localStorage.getItem('tc.' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('tc.' + k, JSON.stringify(v)); } catch {} } };

  // ---- phone database: 15-minute bins (what is sent) and every tap (the audit trail in the backup file)
  let db;
  try {
    db = await new Promise((ok, no) => {
      const r = indexedDB.open('traffic-count', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('bins', { keyPath: 'key' }); r.result.createObjectStore('taps', { autoIncrement: true }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  } catch (e) {
    document.body.innerHTML = '<div class="page"><h1>This phone cannot save counts</h1><p>Open the app in Chrome, not in private or incognito mode.</p></div>';
    return;
  }
  const all = s => new Promise((ok, no) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const save = (bin, tap) => new Promise((ok, no) => {
    const t = db.transaction(['bins', 'taps'], 'readwrite');
    t.objectStore('bins').put(bin); if (tap) t.objectStore('taps').add(tap);
    t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error);
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  let device = mem.get('device');
  if (!device) { device = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random()).slice(0, 18); mem.set('device', device); }
  const live = !!self.TC_API;
  let projects = (live ? mem.get('projects') : self.TC_PRACTICE) || [];
  let shift = mem.get('shift'), bins = {}, undo = [], lock = null, storeFailed = false, skew = 0, lastSent = 0, netMsg = '', loadMsg = '';
  (await all('bins')).forEach(b => { bins[b.key] = b; });

  // ---- sending
  const pending = () => Object.values(bins).filter(b => b.sent < b.rev);
  let busy = false;
  async function api(body) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 25000);
    try {
      // text/plain keeps the browser from sending a preflight, which Apps Script cannot answer
      const r = await fetch(self.TC_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: c.signal });
      const j = await r.json();
      if (!j.ok) throw Object.assign(new Error(j.error || 'refused'), { refused: true });
      return j;
    } finally { clearTimeout(t); }
  }
  async function sync() {
    if (!live || busy) return;
    const list = pending().slice(0, 100);
    if (!list.length) return paint();
    busy = true;
    const sentRev = list.map(b => b.rev);
    try {
      const t0 = Date.now();
      const j = await api({ action: 'push', pin: mem.get('pin') || '', rows: list.map(({ sent, ...b }) => b) });
      skew = j.now - (t0 + Date.now()) / 2;
      for (let i = 0; i < list.length; i++) if (j.saved.includes(list[i].key)) { list[i].sent = Math.max(list[i].sent, sentRev[i]); await save(list[i]); }
      lastSent = Date.now(); netMsg = '';
    } catch (e) { netMsg = e.refused ? e.message : 'offline'; }
    busy = false; paint();
    if (!netMsg && pending().length) sync();
  }
  // The project list comes from the Google Sheet and is kept on the phone for days without network.
  async function loadProjects() {
    if (!live) return;
    const pin = ($('pin').value || mem.get('pin') || '').trim();
    if (!pin) { loadMsg = 'Enter the survey code to see the projects.'; return fillStart(); }
    try {
      const j = await api({ action: 'config', pin });
      if (!Array.isArray(j.projects)) throw Object.assign(new Error('the Google Sheet script needs updating'), { refused: true });
      projects = j.projects; mem.set('projects', projects); mem.set('pin', pin); loadMsg = '';
    } catch (e) { loadMsg = e.refused ? 'Could not load projects: ' + e.message : projects.length ? '' : 'No network. Connect once to load the projects.'; }
    if (!shift) fillStart();
  }

  // ---- counting
  const isCounting = () => shift && !shift.paused;
  function currentBin() {
    const b = TC.newBin(shift, Date.now());
    return bins[b.key] || (bins[b.key] = b);
  }
  async function store(bin, tap) {
    bin.rev++; paint();
    try { await save(bin, tap); storeFailed = false; } catch { storeFailed = true; }
    paint();
  }
  function tap(i) {
    if (!isCounting()) return;
    const b = currentBin(); b.counts[i]++; b.mask |= TC.minuteBit(Date.now());
    undo.push([b.key, i]); if (undo.length > 50) undo.shift();
    if (navigator.vibrate) navigator.vibrate(18);
    store(b, { t: Date.now(), key: b.key, cls: CLASSES[i].id, n: 1 });
  }
  // A minute counts as watched while the counting screen is open, so a quiet road reads as zero, not as missing.
  function tick() {
    if (isCounting() && document.visibilityState === 'visible') {
      const b = currentBin(), m = b.mask | TC.minuteBit(Date.now());
      if (m !== b.mask) { b.mask = m; store(b); }
    }
    paint();
  }
  async function wake() {
    if (!shift || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    try { if (!lock || lock.released) lock = await navigator.wakeLock.request('screen'); } catch {}
  }

  // ---- screens
  const art = {
    mc: 'M8 26a6 6 0 1 0 .1 0M40 26a6 6 0 1 0 .1 0M9 32l10-12h12l9 12M30 20l3-8h5', tt: 'M6 32V18l10-10h20l6 14v10zM12 32a5 5 0 1 0 .1 0M36 32a5 5 0 1 0 .1 0',
    car: 'M3 32V24l8-2 7-9h18l8 9 9 2v8zM14 32a5 5 0 1 0 .1 0M42 32a5 5 0 1 0 .1 0', pu: 'M3 32V21h24V10h14l8 11 5 2v9zM14 32a5 5 0 1 0 .1 0M44 32a5 5 0 1 0 .1 0',
    mcb: 'M4 32V10h34l12 12v10zM14 32a5 5 0 1 0 .1 0M42 32a5 5 0 1 0 .1 0M16 10v10M28 10v10', mb: 'M3 32V8h44l6 12v12zM13 32a5 5 0 1 0 .1 0M43 32a5 5 0 1 0 .1 0M14 8v12M25 8v12M36 8v12',
    bus: 'M2 32V6h52v26zM12 32a5 5 0 1 0 .1 0M44 32a5 5 0 1 0 .1 0M2 19h52M14 6v13M26 6v13M38 6v13', omni: 'M1 32V2h54v30zM10 32a5 5 0 1 0 .1 0M36 32a5 5 0 1 0 .1 0M47 32a5 5 0 1 0 .1 0M1 17h54M13 2v15M27 2v15M41 2v15',
    lgv: 'M4 32V14h28v18zM32 32V18h9l8 8v6zM13 32a5 5 0 1 0 .1 0M41 32a5 5 0 1 0 .1 0', mgv: 'M2 32V8h34v24zM36 32V16h10l7 9v7zM11 32a5 5 0 1 0 .1 0M44 32a5 5 0 1 0 .1 0',
    hgv: 'M1 32V4h38v28zM39 32V14h9l7 9v9zM8 32a5 5 0 1 0 .1 0M21 32a5 5 0 1 0 .1 0M46 32a5 5 0 1 0 .1 0', ahgv: 'M0 29V5h38v24zM41 32V14h8l7 9v9zM6 31a4 4 0 1 0 .1 0M16 31a4 4 0 1 0 .1 0M34 31a4 4 0 1 0 .1 0M48 31a4 4 0 1 0 .1 0M38 29h4',
    oth: 'M6 30V20h18l4-12h12v22zM14 24a8 8 0 1 0 .1 0M42 30a5 5 0 1 0 .1 0'
  };
  function buildGrid() {
    $('grid').textContent = '';
    const shown = CLASSES.map((c, i) => [c, i]).filter(([c]) => DUTIES[shift.duty].has(c));
    const few = shown.length < 4;
    $('grid').style.gridTemplateRows = few ? '' : 'repeat(' + Math.ceil((shown.length + (shift.duty === 'all' ? 2 : 1)) / 3) + ',1fr)';
    shown.forEach(([c, i]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'v ' + c.group + (few ? ' few' : '') + ((c.id === 'mc' && !few) || c.id === 'car' ? ' wide' : '');
      if (few) b.style.gridColumn = '1 / -1';
      b.dataset.i = i;
      b.innerHTML = '<svg viewBox="-2 -2 60 46" fill="none" stroke="#13201d" stroke-width="2.5" aria-hidden="true"><path d="' + art[c.id] + '"/></svg><b></b><small></small><output>0</output>';
      b.querySelector('b').textContent = c.name; b.querySelector('small').textContent = c.hint;
      let byPointer = 0;
      b.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); byPointer = Date.now(); hit(b); tap(i); });
      b.addEventListener('click', () => { if (Date.now() - byPointer > 800) { hit(b); tap(i); } }); // keyboard
      b.addEventListener('contextmenu', e => e.preventDefault());
      $('grid').append(b);
    });
  }
  function hit(b) { b.classList.add('hit'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('hit'), 110); }
  const project = code => projects.find(p => p.code === code);
  // Shifts started before projects existed have no project; their station codes are unique anyway.
  const station = (code, pc) => {
    const list = pc && project(pc) ? project(pc).stations : projects.flatMap(p => p.stations);
    return list.find(s => s.code === code) || { code, name: code, dirA: 'Direction A', dirB: 'Direction B' };
  };
  const mine = date => Object.values(bins).filter(b => (b.project || '') === (shift.project || '') && b.station === shift.station && b.dir === shift.dir && b.date === date);

  function paint() {
    if (!shift) { const n = pending().length; $('left').textContent = live && n ? n + ' quarter-hours are still waiting to be sent. Keep the app open with data on.' : ''; return; }
    const now = Date.now(), hour = TC.clock(now).slice(0, 2), date = TC.dateOf(now);
    $('count').className = shift.dir + (shift.paused ? ' paused' : '');
    $('now').innerHTML = TC.clock(now) + '<small>hour ' + hour + '-' + String((+hour + 1) % 24).padStart(2, '0') + '</small>';
    const sum = CLASSES.map(() => 0);
    mine(date).filter(b => b.bin.slice(0, 2) === hour && b.duty === shift.duty).forEach(b => b.counts.forEach((n, i) => { sum[i] += n; }));
    document.querySelectorAll('.v').forEach(v => { v.lastChild.textContent = sum[v.dataset.i]; });
    $('undo').disabled = !undo.length || shift.paused;
    $('undo').textContent = undo.length ? 'Undo ' + CLASSES[undo[undo.length - 1][1]].name : 'Undo';
    $('pause').textContent = shift.paused ? 'Resume' : 'Pause';
    const n = pending().length, s = $('status'); let m, k;
    if (storeFailed) { m = 'This phone is not saving. Stop and call your supervisor.'; k = 'err'; }
    else if (Math.abs(skew) > 120000) { m = 'Phone clock is wrong by ' + Math.round(Math.abs(skew) / 60000) + ' min. Set it to automatic.'; k = 'err'; }
    else if (shift.paused) { m = 'Paused. Nothing is being counted.'; k = 'err'; }
    else if (!live) { m = 'Practice mode. Saved on this phone only.'; k = 'wait'; }
    else if (netMsg && netMsg !== 'offline') { m = 'Saved on phone, not sent: ' + netMsg; k = 'err'; }
    else if (netMsg) { m = 'No network. Saved on phone, will send later.'; k = 'wait'; }
    else if (!n) { m = 'All counts sent'; k = 'good'; }
    else { m = 'Saved on phone' + (lastSent ? ', last sent ' + TC.clock(lastSent) : ', sending soon'); k = 'good'; }
    s.textContent = m; s.className = k;
  }

  const fmt = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
  function fillStart() {
    const last = mem.get('last') || {}, keepP = $('project').value || last.project;
    $('project').textContent = '';
    projects.forEach(p => $('project').add(new Option(p.name + (p.start ? ' (' + fmt(p.start) + ' to ' + fmt(p.end) + ')' : ''), p.code)));
    if (projects.some(p => p.code === keepP)) $('project').value = keepP;
    $('nolist').hidden = !!projects.length; $('nolist').textContent = loadMsg || 'No projects yet. Ask your supervisor to add one.';
    $('loadmsg').hidden = !loadMsg || !projects.length; $('loadmsg').textContent = loadMsg;
    fillStations(last.station);
  }
  function fillStations(keep) {
    const p = project($('project').value), list = p ? p.stations : [];
    keep = keep || $('station').value;
    $('station').textContent = '';
    list.forEach(s => $('station').add(new Option(s.name, s.code)));
    if (list.some(s => s.code === keep)) $('station').value = keep;
    const today = TC.dateOf(Date.now());
    $('when').hidden = !p || !p.start || (today >= p.start && today <= p.end);
    $('when').textContent = p && p.start ? 'Check with your supervisor: this project runs ' + fmt(p.start) + ' to ' + fmt(p.end) + '.' : '';
    names();
  }
  function names() { const s = station($('station').value, $('project').value); $('dA').textContent = s.dirA; $('dB').textContent = s.dirB; }
  function show() {
    $('start').hidden = !!shift; $('count').hidden = !shift;
    if (shift) {
      const s = station(shift.station, shift.project), p = project(shift.project);
      $('where').textContent = (p ? p.name + ', ' : '') + s.name; $('dirname').textContent = s['dir' + shift.dir];
      buildGrid(); wake(); tick();
    } else { fillStart(); paint(); }
  }

  Object.keys(DUTIES).forEach(k => $('duty').add(new Option(DUTIES[k].name, k)));
  const last = mem.get('last') || {};
  $('name').value = last.enumerator || ''; $('pin').value = mem.get('pin') || ''; if (last.duty) $('duty').value = last.duty;
  $('practice').hidden = live; $('pinbox').hidden = !live; $('pin').required = live;
  const clearDir = () => document.querySelectorAll('[name=dir]').forEach(r => { r.checked = false; });
  $('station').onchange = () => { names(); clearDir(); };
  $('project').onchange = () => { fillStations(); clearDir(); };
  $('pin').onchange = loadProjects;
  $('start').onsubmit = e => {
    e.preventDefault();
    if (!$('project').value || !$('station').value) { loadProjects(); return; }
    mem.set('pin', $('pin').value.trim());
    shift = { device, enumerator: $('name').value.trim(), project: $('project').value, station: $('station').value, dir: document.querySelector('[name=dir]:checked').value, duty: $('duty').value, paused: false };
    mem.set('shift', shift); mem.set('last', shift); undo = []; show(); sync();
  };
  $('undo').onclick = () => {
    if (!isCounting()) return;
    const u = undo.pop(); if (!u) return;
    const b = bins[u[0]]; if (b.counts[u[1]] > 0) b.counts[u[1]]--;
    store(b, { t: Date.now(), key: b.key, cls: CLASSES[u[1]].id, n: -1 });
  };
  $('pause').onclick = () => { shift.paused = !shift.paused; mem.set('shift', shift); tick(); };
  $('menu').onclick = () => {
    const rows = {}; mine(TC.dateOf(Date.now())).forEach(b => { const h = b.bin.slice(0, 2); rows[h] = rows[h] || CLASSES.map(() => 0); b.counts.forEach((n, i) => { rows[h][i] += n; }); });
    $('dlgtitle').textContent = 'Counted on this phone today';
    const t = $('table'); t.textContent = '';
    const line = (cells, tag) => { const tr = t.insertRow(); cells.forEach(c => { const x = document.createElement(tag); x.textContent = c; tr.append(x); }); };
    line(['Hour'].concat(CLASSES.map(c => c.name)), 'th');
    Object.keys(rows).sort().forEach(h => line([h + '-' + String((+h + 1) % 24).padStart(2, '0')].concat(rows[h]), 'td'));
    $('endask').hidden = true; $('end').hidden = false; $('dlg').showModal();
  };
  $('close').onclick = () => $('dlg').close();
  $('end').onclick = () => { $('endask').hidden = false; $('end').hidden = true; };
  $('endyes').onclick = () => { $('dlg').close(); shift = null; mem.set('shift', null); undo = []; if (lock) lock.release().catch(() => {}); show(); sync(); };
  async function backup() {
    const data = { app: 'traffic-count', device, saved: new Date().toISOString(), classes: CLASSES.map(c => c.id), bins: await all('bins'), taps: await all('taps') };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = 'traffic-count-' + TC.dateOf(Date.now()) + '-' + device.slice(0, 6) + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $('backup').onclick = $('backup0').onclick = backup;

  if (shift) shift.device = device;
  show();
  setInterval(tick, 5000); setInterval(sync, 45000);
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { wake(); tick(); if (document.visibilityState === 'hidden') sync(); });
  loadProjects(); sync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
