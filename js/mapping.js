/*
 * Branch mapping: reads the HM "Master_Location_Mapping.xlsx" (or a CSV with
 * the same headers) and links each POS store name ("B99, Mec Haram") to its
 * city, zone, area manager, ROM and operations chain by branch code.
 *
 * The mapping is uploaded by the user and kept in the browser (or the cloud
 * database); it is never committed to the repository.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MugsMapping = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FIELDS = {
    name: 'BRANCHES_CODES_NAME', city: 'CITY', region: 'REGION', zone: 'ZONE_NAME', subZone: 'SUB_ZONE_NAME',
    type: 'LOCATION_TYPE', driveThru: 'DRIVE_THRU_TYPE', am: 'AREA_MANAGER', rom: 'ROM', om: 'ACTING_OM',
    doo: 'DOO', coo: 'COO', opened: 'OPENING_DATE'
  };

  function clean(v) { return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim(); }
  // "B05 Rajhi Bank", "B121- Madina Haram", "b99" -> "B5", "B121", "B99"
  function codeOf(s) {
    var m = clean(s).match(/^B\s*0*(\d+)/i);
    return m ? 'B' + parseInt(m[1], 10) : '';
  }
  function cleanPerson(v) {
    v = clean(v);
    return v === '—' || v === '-' ? '' : v;
  }

  function sheetRows(XLSX, ws) { return XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }); }
  function headerIndex(rows, must) {
    for (var r = 0; r < Math.min(rows.length, 15); r++) {
      var h = rows[r].map(function (c) { return clean(c).toUpperCase(); });
      if (must.every(function (m) { return h.indexOf(m) >= 0; })) return { row: r, cols: h };
    }
    return null;
  }

  function parseWorkbook(XLSX, wb) {
    var branches = {}, mainCount = 0, extraCount = 0;
    // 1. Main sheet: Location_Mapping (any sheet that has SYRVE_CODE + AREA_MANAGER)
    var mainName = wb.SheetNames.filter(function (n) { return /location.?mapping/i.test(n); })[0];
    var order = mainName ? [mainName].concat(wb.SheetNames.filter(function (n) { return n !== mainName; })) : wb.SheetNames;
    var found = false;
    order.forEach(function (name) {
      if (found) return;
      var rows = sheetRows(XLSX, wb.Sheets[name]);
      var h = headerIndex(rows, ['SYRVE_CODE', 'AREA_MANAGER']);
      if (!h) return;
      found = true;
      var col = {}; Object.keys(FIELDS).forEach(function (k) { col[k] = h.cols.indexOf(FIELDS[k]); });
      var codeCol = h.cols.indexOf('SYRVE_CODE');
      for (var i = h.row + 1; i < rows.length; i++) {
        var code = codeOf(rows[i][codeCol]);
        if (!code) continue;
        var b = { code: code, source: 'mapping' };
        Object.keys(col).forEach(function (k) { b[k] = col[k] >= 0 ? (k === 'am' || k === 'rom' || k === 'om' || k === 'doo' || k === 'coo' ? cleanPerson(rows[i][col[k]]) : clean(rows[i][col[k]])) : ''; });
        branches[code] = b; mainCount++;
      }
    });
    if (!found) throw new Error('This file has no sheet with SYRVE_CODE and AREA_MANAGER columns. Use the Master Location Mapping workbook.');

    // 2. "Excluded" sheet: fills gaps for new/unonboarded branches that have a B-code (e.g. B121 Madina Haram)
    var ex = wb.SheetNames.filter(function (n) { return /excluded/i.test(n); })[0];
    if (ex) {
      var rows = sheetRows(XLSX, wb.Sheets[ex]);
      var h = headerIndex(rows, ['SOURCE_CODE', 'AREA_MANAGER']);
      if (h) {
        var c = function (k) { return h.cols.indexOf(k); };
        for (var i = h.row + 1; i < rows.length; i++) {
          var code = codeOf(rows[i][c('SOURCE_CODE')]);
          if (!code || branches[code]) continue;
          var status = clean(rows[i][c('STATUS')]);
          if (/closed/i.test(status) && !/held out|new/i.test(status)) continue;
          branches[code] = {
            code: code, source: 'excluded', name: clean(rows[i][c('SOURCE_NAME')]), city: '', region: '', zone: '', subZone: '',
            type: clean(rows[i][c('CATEGORY')]), driveThru: '', am: cleanPerson(rows[i][c('AREA_MANAGER')]), rom: cleanPerson(rows[i][c('ROM')]),
            om: cleanPerson(rows[i][c('ACTING_OM')]), doo: cleanPerson(rows[i][c('DOO')]), coo: cleanPerson(rows[i][c('COO')]),
            opened: clean(rows[i][c('OPENING_DATE')])
          };
          extraCount++;
        }
      }
    }
    return { branches: branches, count: mainCount + extraCount, mainCount: mainCount, extraCount: extraCount };
  }

  // Operations structure workbook ("Store List": Store ID, Store Name, Region, City, Area Manager,
  // Regional Ops Manager). Returns null when the workbook is not in that format.
  function personName(v) { return cleanPerson(v).replace(/\s*\((?:direct|acting[^)]*)\)\s*$/i, '').toUpperCase(); }
  function parseOps(XLSX, wb) {
    var order = wb.SheetNames.slice().sort(function (a, b) { return (/store.?list/i.test(b) ? 1 : 0) - (/store.?list/i.test(a) ? 1 : 0); });
    for (var n = 0; n < order.length; n++) {
      var rows = sheetRows(XLSX, wb.Sheets[order[n]]);
      var h = headerIndex(rows, ['STORE ID', 'AREA MANAGER']);
      if (!h) continue;
      var c = function (k) { return h.cols.indexOf(k); };
      var romCol = c('REGIONAL OPS MANAGER') >= 0 ? c('REGIONAL OPS MANAGER') : c('ROM');
      var ops = {}, count = 0;
      for (var i = h.row + 1; i < rows.length; i++) {
        var code = codeOf(rows[i][c('STORE ID')]);
        if (!code) continue;
        ops[code] = { name: clean(rows[i][c('STORE NAME')]), region: clean(rows[i][c('REGION')]), city: clean(rows[i][c('CITY')]),
          am: personName(rows[i][c('AREA MANAGER')]), rom: romCol >= 0 ? personName(rows[i][romCol]) : '' };
        count++;
      }
      if (count) return { ops: ops, count: count };
    }
    return null;
  }

  function lookup(mapping, storeName) {
    if (!mapping || !(mapping.branches || mapping.ops)) return null;
    var code = typeof storeName === 'string' && /^B\d+$/.test(storeName) ? storeName : codeOf(storeName);
    var base = (mapping.branches && mapping.branches[code]) || (mapping.manual && mapping.manual[code]) || null;
    // Ops structure file: area manager, ROM, city and region (newer than the location mapping).
    var op = mapping.ops && mapping.ops[code];
    // Admin exceptions (e.g. a branch moved to a new area manager) win over everything and survive syncs.
    var ov = mapping.overrides && mapping.overrides[code];
    if (!op && !ov) return base;
    var out = {}; var k;
    for (k in (base || {})) out[k] = base[k];
    if (op) {
      ['am', 'rom', 'city', 'region'].forEach(function (f) { if (op[f]) out[f] = op[f]; });
      if (!base) { out.name = op.name; out.source = 'ops'; }
      out.fromOps = true;
    }
    if (ov) { for (k in ov) if (ov[k]) out[k] = ov[k]; out.overridden = true; }
    out.code = code;
    return out;
  }
  // Every branch code the mapping knows, with its effective details.
  function allBranches(mapping) {
    var codes = {};
    if (!mapping) return [];
    [mapping.branches, mapping.manual, mapping.ops].forEach(function (src) { Object.keys(src || {}).forEach(function (k) { codes[k] = 1; }); });
    return Object.keys(codes).map(function (c) { return lookup(mapping, c); }).filter(Boolean);
  }

  var ABBR = { MKK: 'Makkah', MEC: 'Makkah', JED: 'Jeddah', RIY: 'Riyadh', MED: 'Madinah', DMM: 'Dammam', KBR: 'Khobar' };
  function mode(list) {
    var c = {}, best = '', n = 0;
    list.forEach(function (v) { if (!v) return; c[v] = (c[v] || 0) + 1; if (c[v] > n) { n = c[v]; best = v; } });
    return best;
  }
  // Fill a missing branch from the area manager's other branches (ROM, operations chain)
  // and the city written in the store name when there is one.
  function inferBranch(mapping, storeName, am) {
    var all = allBranches(mapping);
    var mine = all.filter(function (b) { return b.am && b.am.toUpperCase() === am.toUpperCase(); });
    var cities = {}; all.forEach(function (b) { if (b.city) cities[b.city.toLowerCase()] = b.city; });
    var lower = clean(storeName).toLowerCase(), city = '';
    Object.keys(cities).forEach(function (c) { if (!city && lower.indexOf(c) >= 0) city = cities[c]; });
    if (!city) { var ab = clean(storeName).toUpperCase().match(/\b(MKK|MEC|JED|RIY|MED|DMM|KBR)\b/); if (ab) city = ABBR[ab[1]]; }
    if (!city) city = mode(mine.map(function (b) { return b.city; }));
    var inCity = all.filter(function (b) { return b.city === city; });
    return {
      code: codeOf(storeName), source: 'manual', name: clean(storeName).replace(/^B\s*0*\d+\s*[-,]?\s*/i, ''),
      city: city, region: mode(inCity.map(function (b) { return b.region; })) || mode(mine.map(function (b) { return b.region; })),
      zone: mode(inCity.map(function (b) { return b.zone; })) || mode(mine.map(function (b) { return b.zone; })),
      subZone: '', type: 'Branch', driveThru: '',
      am: mine.length ? mine[0].am : am, rom: mode(mine.map(function (b) { return b.rom; })),
      om: mode(mine.map(function (b) { return b.om; })), doo: mode(mine.map(function (b) { return b.doo; })),
      coo: mode(mine.map(function (b) { return b.coo; })), opened: ''
    };
  }

  return { parseWorkbook: parseWorkbook, parseOps: parseOps, lookup: lookup, allBranches: allBranches, codeOf: codeOf, inferBranch: inferBranch };
});
