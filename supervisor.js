(function () {
  const $ = id => document.getElementById(id);
  let rows = [], stations = self.TC_STATIONS, dates = [], timer, extra = [];
  $('d1').value = TC.dateOf(Date.now());

  const el = (tag, text, cls) => { const x = document.createElement(tag); if (text !== undefined) x.textContent = text; if (cls) x.className = cls; return x; };
  // Newest revision of each quarter-hour wins, whether it came from the Google Sheet or a backup file.
  const merge = () => {
    const m = {};
    rows.concat(extra).forEach(r => { if (!m[r.key] || r.rev > m[r.key].rev) m[r.key] = r; });
    return Object.values(m).filter(r => dates.includes(r.date));
  };

  async function load() {
    dates = [$('d1').value, $('d2').value].filter(Boolean);
    if (!self.TC_API) { $('msg').textContent = 'No Google Sheet is connected yet (config.js). You can still open backup files.'; return draw(); }
    try {
      const r = await fetch(self.TC_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'pull', pin: $('code').value.trim(), dates }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error);
      rows = j.rows; if (j.stations.length) stations = j.stations;
      $('msg').textContent = 'Updated ' + TC.clock(Date.now()) + '. Refreshes every minute.'; draw();
    } catch (e) { $('msg').textContent = 'Could not load: ' + e.message + (rows.length ? '. The figures below may be old.' : ''); }
  }

  function draw() {
    const data = merge(), today = TC.dateOf(Date.now());
    $('tools').hidden = false; $('live').hidden = !dates.includes(today);
    const t = $('now'); t.textContent = '';
    const head = t.insertRow();
    ['Station and direction', 'Status', 'Last quarter-hour', 'Enumerators', 'Vehicles excl. MC', 'Motorcycles and tuktuks'].forEach(h => head.append(el('th', h)));
    stations.forEach(s => ['A', 'B'].forEach(d => {
      const mine = data.filter(r => r.station === s.code && r.dir === d && r.date === today).sort((a, b) => (a.bin < b.bin ? 1 : -1));
      const last = mine[0], age = last ? (Date.now() - Date.parse(last.date + 'T' + last.bin + ':00+03:00')) / 60000 : Infinity;
      const tr = t.insertRow(), st = el('td');
      st.append(el('span', age < 30 ? 'Counting' : last ? 'No news' : 'Not started', 'pill ' + (age < 30 ? 'good' : last ? 'late' : 'none')));
      let v = 0, mc = 0;
      TC.hourly(data, s.code, d, today).forEach(h => h.counts.forEach((n, i) => { if (TC.CLASSES[i].group === 'two') mc += n; else v += n; }));
      tr.append(el('td', s.name + ', ' + s['dir' + d]), st, el('td', last ? last.bin : '-'), el('td', [...new Set(mine.map(r => r.enumerator))].join(', ') || '-'), el('td', v), el('td', mc));
    }));
    const box = $('detail'); box.textContent = '';
    stations.forEach(s => dates.forEach(date => ['A', 'B'].forEach(d => {
      if (!data.some(r => r.station === s.code && r.dir === d && r.date === date)) return;
      const p = el('div', undefined, 'panel'), tb = el('table'), h = tb.insertRow(), sc = el('div', undefined, 'scroll');
      p.append(el('h2', s.name + ', ' + s['dir' + d] + ', ' + date));
      ['Hour'].concat(TC.COLS, ['Total excl. MC', 'Minutes watched']).forEach(x => h.append(el('th', x)));
      TC.hourly(data, s.code, d, date).forEach((hr, i) => {
        if (!Math.max(...hr.minutes) && (i < 7 || i > 18)) return;
        const tr = tb.insertRow(), cols = TC.toColumns(hr), m = TC.watchedMinutes(hr);
        tr.append(el('td', String(i).padStart(2, '0') + '-' + String((i + 1) % 24).padStart(2, '0')));
        cols.forEach(n => tr.append(el('td', n === null ? '' : n, n === null ? 'miss' : '')));
        tr.append(el('td', cols.slice(1).reduce((a, b) => a + (b || 0), 0)));
        tr.append(el('td', m + ' of 60' + (hr.clash ? ', two phones' : ''), (m === 0 ? 'miss' : m < 58 ? 'part' : '') + (hr.clash ? ' clash' : '')));
      });
      sc.append(tb); p.append(sc); box.append(p);
    })));
  }

  $('login').onsubmit = e => {
    e.preventDefault(); clearInterval(timer); load();
    timer = setInterval(() => { if (self.TC_API && document.visibilityState === 'visible') load(); }, 60000);
  };
  $('file').onchange = async e => {
    try {
      const j = JSON.parse(await e.target.files[0].text()); if (j.app !== 'traffic-count' || !Array.isArray(j.bins)) throw 0;
      extra = extra.concat(j.bins); $('msg').textContent = 'Added ' + j.bins.length + ' quarter-hours from the backup to this screen and the Excel download.'; draw();
    } catch { $('msg').textContent = 'That is not a Traffic Count backup file.'; }
  };
  $('xlsx').onclick = () => {
    const a = el('a'); a.href = URL.createObjectURL(new Blob([TC.workbook(merge(), stations, dates)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = 'Traffic Count ' + dates.join(' and ') + '.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
