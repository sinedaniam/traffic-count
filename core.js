// Shared logic for the counting screen and the supervisor screen. No page access in here.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // The 13 classes on the KeNHA manual count form. col = column in the analysis workbook.
  const CLASSES = [
    { id: 'mc', name: 'Motorcycle', hint: '', group: 'two', col: 'MC' },
    { id: 'tt', name: 'TukTuk', hint: '', group: 'two', col: 'MC' },
    { id: 'car', name: 'Car', hint: '', group: 'car', col: 'C' },
    { id: 'pu', name: 'Pick-up, SUV', hint: 'van, jeep', group: 'car', col: '4J/P' },
    { id: 'mcb', name: 'Micro-bus', hint: '10-14 seats', group: 'bus', col: 'MCB' },
    { id: 'mb', name: 'Minibus', hint: '15-25 seats', group: 'bus', col: 'MB' },
    { id: 'bus', name: 'Bus', hint: '26-53 seats', group: 'bus', col: 'Bus' },
    { id: 'omni', name: 'Omni bus', hint: 'over 53', group: 'bus', col: 'Omni Bus' },
    { id: 'lgv', name: 'Light truck', hint: '', group: 'truck', col: 'LGV' },
    { id: 'mgv', name: 'Medium truck', hint: '2 axles', group: 'truck', col: 'MGV' },
    { id: 'hgv', name: 'Heavy truck', hint: '3-4 axles', group: 'truck', col: 'HGV' },
    { id: 'ahgv', name: 'Articulated', hint: 'trailer', group: 'truck', col: 'AHGV' },
    { id: 'oth', name: 'Others', hint: 'tractor, plant', group: 'other', col: 'OTHERS' }
  ];
  const COLS = ['MC', 'C', '4J/P', 'MCB', 'MB', 'Bus', 'Omni Bus', 'LGV', 'MGV', 'HGV', 'AHGV', 'OTHERS'];
  // What one phone is responsible for, so two people on one direction never count the same vehicle.
  const DUTIES = {
    all: { name: 'All vehicles', has: () => true },
    two: { name: 'Motorcycles and tuktuks only', has: c => c.group === 'two' },
    four: { name: 'Everything except motorcycles and tuktuks', has: c => c.group !== 'two' }
  };
  const BIN = 15;

  const pad = n => String(n).padStart(2, '0');
  // Kenya is UTC+3 all year, so the phone's own time zone setting does not matter.
  const eat = ms => new Date(ms + 3 * 3600e3);
  const dateOf = ms => { const d = eat(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const clock = ms => { const d = eat(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  const binOf = ms => { const d = eat(ms); return pad(d.getUTCHours()) + ':' + pad(Math.floor(d.getUTCMinutes() / BIN) * BIN); };
  const minuteBit = ms => 1 << (eat(ms).getUTCMinutes() % BIN);
  const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };

  const newBin = (shift, ms) => ({
    key: [shift.device].concat(shift.project ? [shift.project] : [], [shift.station, shift.dir, shift.duty, dateOf(ms), binOf(ms)]).join('|'),
    project: shift.project, device: shift.device, station: shift.station, dir: shift.dir, duty: shift.duty, enumerator: shift.enumerator,
    date: dateOf(ms), bin: binOf(ms), mask: 0, counts: CLASSES.map(() => 0), rev: 0, sent: 0
  });

  // Adds up rows for one station, direction and date into 24 hours.
  // Two phones counting the same classes in the same minutes would double the count, so the
  // row that watched longer is used and the clash is reported.
  function hourly(rows, station, dir, date) {
    const hours = Array.from({ length: 24 }, () => ({ counts: CLASSES.map(() => 0), minutes: CLASSES.map(() => 0), clash: false }));
    const byBin = {};
    rows.filter(r => r.station === station && r.dir === dir && r.date === date)
      .forEach(r => (byBin[r.bin] = byBin[r.bin] || []).push(r));
    Object.keys(byBin).forEach(bin => {
      const h = hours[+bin.slice(0, 2)];
      CLASSES.forEach((c, i) => {
        const list = byBin[bin].filter(r => DUTIES[r.duty] && DUTIES[r.duty].has(c))
          .sort((a, b) => bits(b.mask) - bits(a.mask) || (a.key < b.key ? -1 : 1));
        let used = 0;
        list.forEach(r => {
          if (bits(used & r.mask) >= 3) { h.clash = true; return; }
          used |= r.mask;
          h.counts[i] += r.counts[i];
        });
        h.minutes[i] += bits(used);
      });
    });
    return hours;
  }

  // 13 form classes to the 12 workbook columns. null = nobody watching that hour, which is not the same as zero.
  function toColumns(hour) {
    return COLS.map(col => {
      let n = 0, watched = false;
      CLASSES.forEach((c, i) => { if (c.col === col) { n += hour.counts[i]; if (hour.minutes[i]) watched = true; } });
      return watched ? n : null;
    });
  }
  const watchedMinutes = hour => Math.min(...hour.minutes);

  // ---- small .xlsx writer: sheets = [{name, cells: {A1: value | {f: formula} | {v, s}}, widths, merges}]
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
    const le = (n, w) => { const a = []; for (let i = 0; i < w; i++) a.push((n >>> (8 * i)) & 255); return a; };
    files.forEach(([name, text]) => {
      const nm = enc.encode(name), data = enc.encode(text);
      const meta = [].concat(le(20, 2), le(0x800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc32(data), 4), le(data.length, 4), le(data.length, 4), le(nm.length, 2), le(0, 2));
      const local = new Uint8Array([].concat(le(0x04034b50, 4), meta));
      dir.push([new Uint8Array([].concat(le(0x02014b50, 4), le(20, 2), meta, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4))), nm]);
      parts.push(local, nm, data); off += local.length + nm.length + data.length;
    });
    const start = off;
    dir.forEach(([h, nm]) => { parts.push(h, nm); off += h.length + nm.length; });
    parts.push(new Uint8Array([].concat(le(0x06054b50, 4), le(0, 4), le(dir.length, 2), le(dir.length, 2), le(off - start, 4), le(start, 4), le(0, 2))));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let p = 0;
    parts.forEach(x => { out.set(x, p); p += x.length; });
    return out;
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  const colName = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const colNum = s => s.split('').reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  function xlsx(sheets) {
    const names = {};
    const sheetName = n => { // Excel limits: 31 characters, no []:*?/\ and no repeats
      const base = n.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet'; let x = base, i = 2;
      while (names[x.toLowerCase()]) { const t = ' ' + i++; x = base.slice(0, 31 - t.length) + t; }
      names[x.toLowerCase()] = 1; return x;
    };
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const body = sheets.map(s => {
      const rows = {};
      Object.keys(s.cells).forEach(a => { const m = /^([A-Z]+)(\d+)$/.exec(a); (rows[m[2]] = rows[m[2]] || []).push([colNum(m[1]), a, s.cells[a]]); });
      const data = Object.keys(rows).map(Number).sort((a, b) => a - b).map(r => '<row r="' + r + '">' + rows[r].sort((a, b) => a[0] - b[0]).map(([, a, c]) => {
        if (c === null || c === undefined) return '';
        const o = typeof c === 'object' ? c : { v: c }, st = o.s ? ' s="' + o.s + '"' : '';
        if (o.f) return '<c r="' + a + '"' + st + '><f>' + esc(o.f) + '</f></c>';
        if (typeof o.v === 'number') return '<c r="' + a + '"' + st + '><v>' + o.v + '</v></c>';
        return '<c r="' + a + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + esc(o.v) + '</t></is></c>';
      }).join('') + '</row>').join('');
      const cols = s.widths ? '<cols>' + s.widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '';
      const merges = s.merges && s.merges.length ? '<mergeCells count="' + s.merges.length + '">' + s.merges.map(m => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>' : '';
      return xml + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + cols + '<sheetData>' + data + '</sheetData>' + merges + '</worksheet>';
    });
    const titles = sheets.map(s => sheetName(s.name));
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const files = [
      ['[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + body.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'],
      ['_rels/.rels', xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', xml + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"><sheets>' + titles.map((t, i) => '<sheet name="' + esc(t) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'],
      ['xl/_rels/workbook.xml.rels', xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + body.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + R + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (body.length + 1) + '" Type="' + R + '/styles" Target="styles.xml"/></Relationships>'],
      // styles: 0 plain, 1 bold header, 2 time, 3 bold total, 4 warning text
      ['xl/styles.xml', xml + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="h:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Garamond"/></font><font><b/><sz val="11"/><name val="Garamond"/></font><font><b/><sz val="11"/><color rgb="FFB00020"/><name val="Garamond"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9E1F2"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf><xf xfId="0" numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1"/><xf xfId="0" fontId="1" borderId="1" applyFont="1" applyBorder="1"/><xf xfId="0" fontId="2" applyFont="1"/></cellXfs></styleSheet>']
    ];
    body.forEach((b, i) => files.push(['xl/worksheets/sheet' + (i + 1) + '.xml', b]));
    return zip(files);
  }

  // Every date from start to end, both included.
  function days(start, end) {
    const out = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return out;
    for (let t = Date.parse(start + 'T00:00:00Z'); t <= Date.parse(end + 'T00:00:00Z') && out.length < 62; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  }
  const WORDS = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN'];
  // One sheet per station, in the same cells as the KeNHA station sheet: a block of 19 rows per day, so
  // day 1 is rows 10-21, day 2 rows 29-40, day 3 rows 48-59 and so on. Direction A is B:M, direction B is O:Z.
  function stationSheet(rows, st, dates, title) {
    const cells = { A1: { v: title || '', s: 3 }, A2: { v: st.name, s: 3 } }, merges = [];
    const put = (c, r, v) => { if (v !== null) cells[colName(c) + r] = v; };
    dates.map((d, k) => [5 + 19 * k, 10 + 19 * k]).forEach(([top, first], k) => {
      const date = dates[k];
      const dn = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][new Date(date + 'T00:00:00Z').getUTCDay()];
      cells['A' + top] = { v: 'DAY ' + (WORDS[k] || k + 1) + ': ' + dn + ' (12HR)', s: 3 };
      cells['J' + top] = 'DATE'; cells['M' + top] = date;
      cells['A' + (top + 1)] = 'COUNTY'; cells['E' + (top + 1)] = st.county || ''; cells['M' + (top + 1)] = 'REGION'; cells['T' + (top + 1)] = st.region || '';
      const h = first - 1;
      cells['A' + h] = { v: 'HOUR ENDING', s: 1 };
      [['A', 2], ['B', 15]].forEach(([dir, c0]) => {
        cells[colName(c0) + (h - 1)] = { v: st['dir' + dir], s: 1 };
        merges.push(colName(c0) + (h - 1) + ':' + colName(c0 + 11) + (h - 1));
        COLS.forEach((c, j) => put(c0 + j, h, { v: c, s: 1 }));
        put(c0 + 12, h, { v: 'Total (excl. MC)', s: 1 });
        const hrs = hourly(rows, st.code, dir, date);
        for (let i = 0; i < 12; i++) {
          const r = first + i, hour = hrs[7 + i];
          cells['A' + r] = { v: (8 + i) / 24, s: 2 };
          toColumns(hour).forEach((v, j) => put(c0 + j, r, v));
          cells[colName(c0 + 12) + r] = { f: 'SUM(' + colName(c0 + 1) + r + ':' + colName(c0 + 11) + r + ')', s: 3 };
          const m = watchedMinutes(hour), notes = [];
          if (m < 58) notes.push(dir + ': ' + m + ' of 60 min counted');
          if (hour.clash) notes.push(dir + ': two phones counted the same vehicles, longer one used');
          if (notes.length) { const a = 'AC' + r; cells[a] = { v: (cells[a] ? cells[a].v + '; ' : '') + notes.join('; '), s: 4 }; }
        }
      });
      cells['AB' + h] = { v: 'Total Two-Way (excl. MC)', s: 1 };
      for (let r = first; r < first + 12; r++) cells['AB' + r] = { f: 'N' + r + '+AA' + r, s: 3 };
      const t = first + 12; cells['A' + t] = { v: '12HR', s: 3 };
      for (let c = 2; c <= 28; c++) cells[colName(c) + t] = { f: 'SUM(' + colName(c) + first + ':' + colName(c) + (t - 1) + ')', s: 3 };
    });
    return { name: st.name, cells, merges, widths: [13].concat(Array(27).fill(8)) };
  }
  function rawSheet(rows) {
    const heads = ['Station', 'Direction', 'Date', '15 min from', 'Enumerator', 'Counting', 'Minutes watched'].concat(CLASSES.map(c => c.name)), cells = {};
    heads.forEach((h, j) => { cells[colName(j + 1) + 1] = { v: h, s: 1 }; });
    rows.slice().sort((a, b) => (a.station + a.dir + a.date + a.bin < b.station + b.dir + b.date + b.bin ? -1 : 1)).forEach((r, i) => {
      [r.station, r.dir, r.date, r.bin, r.enumerator, DUTIES[r.duty] ? DUTIES[r.duty].name : r.duty, bits(r.mask)].concat(r.counts)
        .forEach((v, j) => { cells[colName(j + 1) + (i + 2)] = v; });
    });
    return { name: '15-minute data', cells, widths: [14, 10, 12, 12, 22, 30, 14].concat(Array(13).fill(11)) };
  }
  const workbook = (rows, stations, dates, title) => xlsx(stations.map(s => stationSheet(rows, s, dates, title)).concat([rawSheet(rows)]));

  return { CLASSES, COLS, DUTIES, BIN, dateOf, clock, binOf, minuteBit, bits, newBin, hourly, toColumns, watchedMinutes, xlsx, workbook, days };
});
