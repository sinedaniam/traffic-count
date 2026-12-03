(function () {
  const $ = id => document.getElementById(id);
  let projects = self.TC_API ? [] : self.TC_PRACTICE, rows = [], extra = [], timer, editing = null;
  const el = (tag, text, cls) => { const x = document.createElement(tag); if (text !== undefined) x.textContent = text; if (cls) x.className = cls; return x; };
  const current = () => projects.find(p => p.code === $('project').value);
  const dates = p => {
    if (p && p.start) return TC.days(p.start, p.end);
    return [...new Set(rows.concat(extra).map(r => r.date))].sort();
  };

  async function api(body) {
    const r = await fetch(self.TC_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ pin: $('code').value.trim() }, body)) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error); return j;
  }
  function fillProjects(keep) {
    $('project').textContent = '';
    projects.forEach(p => $('project').add(new Option(p.name + (p.status === 'closed' ? ' (closed)' : '') + (p.start ? ', ' + p.start + ' to ' + p.end : ''), p.code)));
    if (projects.some(p => p.code === keep)) $('project').value = keep;
    $('pick').hidden = false; $('edit').hidden = !projects.length;
  }
  async function open() {
    if (!self.TC_API) { fillProjects(); $('msg').textContent = 'Practice mode: no Google Sheet is connected (config.js). You can still open backup files.'; return choose(); }
    try {
      const j = await api({ action: 'config' }); projects = j.projects; fillProjects($('project').value);
      if (!projects.length) { $('msg').textContent = 'No projects yet. Add the first one.'; return startEdit(null); }
      choose();
    } catch (e) { $('msg').textContent = 'Could not open: ' + e.message; }
  }
  async function choose() {
    const p = current(); clearInterval(timer);
    rows = [];
    if (!p) return draw();
    if (self.TC_API) {
      try { const j = await api({ action: 'pull', project: p.code }); rows = j.rows; projects = j.projects; $('msg').textContent = 'Updated ' + TC.clock(Date.now()) + '. Refreshes every minute while open.'; }
      catch (e) { $('msg').textContent = 'Could not load counts: ' + e.message; }
      timer = setInterval(() => { if (document.visibilityState === 'visible' && $('editor').hidden) choose(); }, 60000);
    }
    draw();
  }

  // Newest revision of each quarter-hour wins, whether it came from the Google Sheet or a backup file.
  const merge = p => {
    const m = {};
    rows.concat(extra.filter(r => (r.project || 'P1') === p.code)).forEach(r => { if (!m[r.key] || r.rev > m[r.key].rev) m[r.key] = r; });
    return Object.values(m);
  };
  function draw() {
    const p = current(), box = $('detail'), t = $('now');
    box.textContent = ''; t.textContent = '';
    $('tools').hidden = $('live').hidden = !p;
    if (!p) return;
    const data = merge(p), today = TC.dateOf(Date.now()), ds = dates(p);
    $('live').hidden = !ds.includes(today);
    const head = t.insertRow();
    ['Station and direction', 'Status', 'Last quarter-hour', 'Enumerators', 'Vehicles excl. MC', 'Motorcycles and tuktuks'].forEach(h => head.append(el('th', h)));
    p.stations.forEach(s => ['A', 'B'].forEach(d => {
      const mine = data.filter(r => r.station === s.code && r.dir === d && r.date === today).sort((a, b) => (a.bin < b.bin ? 1 : -1));
      const last = mine[0], age = last ? (Date.now() - Date.parse(last.date + 'T' + last.bin + ':00+03:00')) / 60000 : Infinity;
      const tr = t.insertRow(), st = el('td');
      st.append(el('span', age < 30 ? 'Counting' : last ? 'No news' : 'Not started', 'pill ' + (age < 30 ? 'good' : last ? 'late' : 'none')));
      let v = 0, mc = 0;
      TC.hourly(data, s.code, d, today).forEach(h => h.counts.forEach((n, i) => { if (TC.CLASSES[i].group === 'two') mc += n; else v += n; }));
      tr.append(el('td', s.name + ', ' + s['dir' + d]), st, el('td', last ? last.bin : '-'), el('td', [...new Set(mine.map(r => r.enumerator))].join(', ') || '-'), el('td', v), el('td', mc));
    }));
    if (!data.length) box.append(el('p', 'No counts have arrived for this project yet.', 'note'));
    p.stations.forEach(s => ds.forEach((date, k) => ['A', 'B'].forEach(d => {
      if (!data.some(r => r.station === s.code && r.dir === d && r.date === date)) return;
      const panel = el('div', undefined, 'panel'), tb = el('table'), h = tb.insertRow(), sc = el('div', undefined, 'scroll');
      panel.append(el('h2', s.name + ', ' + s['dir' + d] + ', day ' + (k + 1) + ' (' + date + ')'));
      ['Hour'].concat(TC.COLS, ['Total excl. MC', 'Minutes watched']).forEach(x => h.append(el('th', x)));
      TC.hourly(data, s.code, d, date).forEach((hr, i) => {
        if (!Math.max(...hr.minutes) && (i < 7 || i > 18)) return;
        const tr = tb.insertRow(), cols = TC.toColumns(hr), m = TC.watchedMinutes(hr);
        tr.append(el('td', String(i).padStart(2, '0') + '-' + String((i + 1) % 24).padStart(2, '0')));
        cols.forEach(n => tr.append(el('td', n === null ? '' : n, n === null ? 'miss' : '')));
        tr.append(el('td', cols.slice(1).reduce((a, b) => a + (b || 0), 0)));
        tr.append(el('td', m + ' of 60' + (hr.clash ? ', two phones' : ''), (m === 0 ? 'miss' : m < 58 ? 'part' : '') + (hr.clash ? ' clash' : '')));
      });
      sc.append(tb); panel.append(sc); box.append(panel);
    })));
  }

  // ---- project editor
  function stationRow(s) {
    const tr = $('stab').insertRow(); tr.dataset.code = s.code || '';
    [['name', 'Station name', 80], ['dirA', 'Direction A', 60], ['dirB', 'Direction B', 60], ['county', 'County', 40], ['region', 'Region', 40]].forEach(([k, label, max]) => {
      const td = tr.insertCell(), i = el('input'); i.name = k; i.value = s[k] || ''; i.maxLength = max; i.setAttribute('aria-label', label); i.required = k === 'name' || k.startsWith('dir');
      td.append(i);
    });
    const rm = el('button', 'Remove', 'plain'); rm.type = 'button';
    rm.onclick = () => { if (tr.dataset.code && rows.some(r => r.station === tr.dataset.code)) { if (rm.dataset.sure) tr.remove(); else { rm.dataset.sure = 1; rm.textContent = 'Has counts. Remove anyway?'; } } else tr.remove(); };
    tr.insertCell().append(rm);
  }
  function startEdit(p) {
    editing = p; clearInterval(timer);
    $('edtitle').textContent = p ? 'Edit ' + p.name : 'New project';
    $('pname').value = p ? p.name : ''; $('pstart').value = p ? p.start : ''; $('pend').value = p ? p.end : ''; $('pstatus').value = p ? p.status : 'open';
    $('stab').textContent = '';
    const h = $('stab').insertRow(); ['Station name', 'Direction A', 'Direction B', 'County', 'Region', ''].forEach(x => h.append(el('th', x)));
    (p ? p.stations : [{}]).forEach(stationRow);
    $('ederr').hidden = true; showDays(); $('editor').hidden = false; $('pname').focus();
  }
  function showDays() { const n = TC.days($('pstart').value, $('pend').value).length; $('pdays').textContent = n ? n + (n === 1 ? ' day' : ' days') + ' of counting' : ''; }
  $('pstart').oninput = $('pend').oninput = showDays;
  $('addst').onclick = () => stationRow({});
  $('cancel').onclick = () => { $('editor').hidden = true; choose(); };
  $('edit').onclick = () => startEdit(current());
  $('add').onclick = () => startEdit(null);
  $('editor').onsubmit = async e => {
    e.preventDefault();
    const err = m => { $('ederr').textContent = m; $('ederr').hidden = false; };
    if ($('pend').value < $('pstart').value) return err('The last day is before the first day.');
    const stations = [...$('stab').rows].slice(1).map(tr => {
      const o = { code: tr.dataset.code }; tr.querySelectorAll('input').forEach(i => { o[i.name] = i.value.trim(); }); return o;
    });
    if (!stations.length) return err('Add at least one station.');
    const body = { code: editing ? editing.code : '', name: $('pname').value.trim(), start: $('pstart').value, end: $('pend').value, status: $('pstatus').value, stations };
    if (!self.TC_API) return err('Practice mode: projects can only be saved once the Google Sheet is connected.');
    try {
      const j = await api({ action: 'saveProject', project: body });
      const keep = editing ? editing.code : j.projects[j.projects.length - 1].code;
      projects = j.projects; fillProjects(keep); $('editor').hidden = true;
      await choose(); $('msg').textContent = 'Saved. Enumerators see the change the next time their app has network.';
    } catch (x) { err('Not saved: ' + x.message); }
  };

  $('login').onsubmit = e => { e.preventDefault(); open(); };
  $('project').onchange = () => { $('editor').hidden = true; choose(); };
  $('file').onchange = async e => {
    try {
      const j = JSON.parse(await e.target.files[0].text()); if (j.app !== 'traffic-count' || !Array.isArray(j.bins)) throw 0;
      extra = extra.concat(j.bins); $('msg').textContent = 'Added ' + j.bins.length + ' quarter-hours from the backup to this screen and the Excel download.'; draw();
    } catch { $('msg').textContent = 'That is not a Traffic Count backup file.'; }
  };
  $('xlsx').onclick = () => {
    const p = current(), a = el('a');
    a.href = URL.createObjectURL(new Blob([TC.workbook(merge(p), p.stations, dates(p), p.name)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = p.name.replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  if (!self.TC_API) open();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
