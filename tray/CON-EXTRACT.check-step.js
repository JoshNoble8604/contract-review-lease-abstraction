/**
 * CON-EXTRACT script-3 "Check the section" - hand-written, pasted as-is.
 *
 * The model has filled in one section of the contract (merlin-generation-1). Nothing it says is
 * trusted until it is found on the section's own pages (script-1). For
 * every field:
 *   quote   the words it was read from are printed, word for word, on the pages read (cited
 *           page first; a quote may run over a page break, and "..." may join its parts);
 *   value   the quote prints the value: the date (in any common format, day/month or
 *           month/day), the amount or number, or the text itself;
 *   form    a date is a date, an amount a number, a choice one of the field's options.
 * A field the pages do not state is empty, which is not a failure here: whether a lease must
 * have it is CON-P's check, once the document type is known. A value the model worked out
 * rather than read ("inferred") fails, for a person to confirm, unless the field allows it
 * (a currency or a country).
 *
 * Returns one compact section (no page text): CON-P keeps every section in run storage, and Tray
 * refuses run storage over about 0.5 MB under one key. The verifying functions are also in
 * lib/verify.ts, which runs them again on a reviewer's corrections; tests/verify.test.ts keeps
 * the two in step.
 */
function parseModel(raw) {
  if (raw && typeof raw === 'object') { raw = raw.text || raw.content || raw.output || JSON.stringify(raw); }
  raw = String(raw || '');
  var a = raw.indexOf('{'), z = raw.lastIndexOf('}');
  return JSON.parse(a !== -1 && z > a ? raw.slice(a, z + 1) : raw);
}

/** Text as compared: compatibility forms folded (a superscript 1ˢᵗ reads 1st, a ligature ﬁ reads fi),
 *  quotes, dashes and spacing made uniform, a word broken over a line joined, lower case. */
function norm(s) {
  return String(s == null ? '' : s).normalize('NFKC')
    .replace(/[‘’‛`]/g, "'").replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1').replace(/([(])\s+/g, '$1')
    .trim().toLowerCase();
}
/** Letters and digits only: for a value inside a quote, whatever the spacing or punctuation. */
function bare(s) { return norm(s).replace(/[^a-z0-9]/g, ''); }

/** Where a quote is printed: true if every part (split at "...") is found, in order, in the text. */
function quoteIn(quote, text) {
  var parts = norm(quote).split(/\s*(?:\.\.\.|…)\s*/).filter(function (p) { return p.length > 0; });
  if (!parts.length) { return false; }
  var at = 0;
  for (var i = 0; i < parts.length; i++) {
    var k = text.indexOf(parts[i], at);
    if (k === -1) { return false; }
    at = k + parts[i].length;
  }
  return true;
}

var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
var ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
  'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
function pad(n) { return (n < 10 ? '0' : '') + n; }
function year(y) { y = Number(y); return y < 100 ? 2000 + y : y; }
function iso(y, m, d) {
  y = year(y); m = Number(m); d = Number(d);
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2200)) { return null; }
  // A day the month does not have ("31 February") is no date at all.
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) { return null; }
  return y + '-' + pad(m) + '-' + pad(d);
}
function mon(s) { return MONTHS[String(s || '').slice(0, 3).toLowerCase()] || 0; }

/** Every date printed in some text, as YYYY-MM-DD. A numeric date is read both day/month and month/day. */
function datesIn(s) {
  var t = String(s || '').replace(/\b(twenty|thirty)[\s-]+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/gi, function (_, tens, unit) {
    return String((tens.toLowerCase() === 'twenty' ? 20 : 30) + ORD.indexOf(unit.toLowerCase()));
  }).replace(/\bthirtieth\b/gi, '30').replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\b/gi, function (w) {
    return String(ORD.indexOf(w.toLowerCase()));
  });
  var out = [], m, re;
  function add(x) { if (x && out.indexOf(x) === -1) { out.push(x); } }
  re = /\b(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/g;
  while ((m = re.exec(t))) { add(iso(m[1], m[2], m[3])); }
  re = /\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\b/g;
  while ((m = re.exec(t))) { add(iso(m[3], m[1], m[2])); add(iso(m[3], m[2], m[1])); }
  re = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g;
  while ((m = re.exec(t))) { if (mon(m[1])) { add(iso(m[3], mon(m[1]), m[2])); } }
  re = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?([A-Za-z]{3,9})\.?,?\s+(?:in\s+the\s+year\s+)?(\d{4})\b/gi;
  while ((m = re.exec(t))) { if (mon(m[2])) { add(iso(m[3], mon(m[2]), m[1])); } }
  re = /\b(\d{1,2})[\s-]([A-Za-z]{3})[\s-](\d{2,4})\b/g;
  while ((m = re.exec(t))) { if (mon(m[2])) { add(iso(m[3], mon(m[2]), m[1])); } }
  return out;
}
/**
 * A day printed with the wrong ending ("2th", "21th", "3nd"), as found in a quote, or null. OCR
 * drops a digit and leaves the ending: on a real lease a "20th" was read as "2th", and the 2nd
 * passed as printed (2026-12-09). Such a date cannot be taken
 * from the page as it stands; a person reads it.
 */
function misprintedDay(s) {
  var m, re = /\b(\d{1,2})(st|nd|rd|th)\b/gi;
  while ((m = re.exec(String(s || '')))) {
    var n = Number(m[1]), want = (n % 100 >= 11 && n % 100 <= 13) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    if (m[2].toLowerCase() !== want) { return m[0]; }
  }
  return null;
}

/** A value meant as a date, as YYYY-MM-DD, or null. */
function toDate(s) {
  s = String(s || '').trim();
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) { return iso(m[1], m[2], m[3]); }
  var d = datesIn(s);
  return d.length ? d[0] : null;
}

/** Every number printed in some text: "52,448.00", "$4,370.67", "800". */
function numbersIn(s) {
  var out = [], m, re = /\d[\d,]*(?:\.\d+)?/g, t = String(s || '').replace(/(\d)\s(?=\d{3}\b)/g, '$1');
  while ((m = re.exec(t))) { var n = Number(m[0].replace(/,/g, '')); if (isFinite(n)) { out.push(n); } }
  return out;
}
function toNumber(s) {
  var t = String(s == null ? '' : s).replace(/[^0-9.\-]/g, '');
  return t && isFinite(Number(t)) ? Number(t) : null;
}

/**
 * Check one field the model filled in, against the text of the pages read (pageText: { n: text }
 * normalised, nums: the pages in order). Returns the field as kept: its value in house form,
 * the quote, the page it is on, whether it passes, and why.
 */
function checkField(f, raw, pageText, nums) {
  if (raw === null || raw === undefined || typeof raw !== 'object') { raw = { value: raw }; }
  var value = raw.value === null || raw.value === undefined ? '' : String(raw.value).trim();
  var quote = String(raw.quote || '').trim();
  var cited = Number(raw.page) || null;
  var inferred = !!raw.inferred;
  if (f.kind === 'clause' && !quote) { quote = value; }
  var out = { value: value, quote: quote, page: cited, inferred: inferred, ok: true, why: '' };
  if (!value || /^(n\/?a|none|null|not stated|not applicable)$/i.test(value)) {
    out.value = ''; out.quote = ''; out.page = null; out.empty = true; out.why = 'Not stated on the pages read.';
    return out;
  }
  function fail(why) { out.ok = false; out.why = why; return out; }

  // Form.
  if (f.kind === 'date') { var d = toDate(value); if (!d) { return fail('"' + value + '" is not a date.'); } out.value = d; }
  if (f.kind === 'money' || f.kind === 'number') {
    var n = toNumber(value);
    if (n === null) { return fail('"' + value + '" is not a number.'); }
    out.value = f.kind === 'money' ? n.toFixed(2) : String(n);
  }
  if (f.kind === 'enum') {
    var opt = (f.options || []).filter(function (o) { return o.toLowerCase() === value.toLowerCase(); })[0];
    if (!opt) { return fail('"' + value + '" is not one of: ' + (f.options || []).join(', ') + '.'); }
    out.value = opt;
  }
  if (f.kind === 'yesno') {
    if (/^(y|yes|true)$/i.test(value)) { out.value = 'Yes'; }
    else if (/^(n|no|false)$/i.test(value)) { out.value = 'No'; }
    else { return fail('"' + value + '" is not Yes or No.'); }
  }

  // Quote.
  if (!quote) {
    if (f.inferable) { out.why = 'Not printed: inferred from the document.'; return out; }
    if (f.kind === 'yesno' && out.value === 'No') { out.why = 'No such clause on the pages read.'; return out; }
    return fail('No words from the page were given for it.');
  }
  var where = null;
  var order = cited && pageText[cited] !== undefined ? [cited].concat(nums.filter(function (n) { return n !== cited; })) : nums;
  for (var i = 0; i < order.length && !where; i++) { if (quoteIn(quote, pageText[order[i]] || '')) { where = order[i]; } }
  if (!where && quoteIn(quote, nums.map(function (n) { return pageText[n] || ''; }).join(' '))) { where = cited || nums[0]; }
  if (!where) { return fail('The quoted words are not printed on the pages read: "' + quote.slice(0, 140) + '"'); }
  out.page = where;

  // Value against the quote.
  if (f.kind === 'date' && misprintedDay(quote)) {
    return fail('The day is printed or read as "' + misprintedDay(quote) + '": read the date on the page.');
  }
  if (f.kind === 'date' && datesIn(quote).indexOf(out.value) === -1) {
    return fail(inferred ? 'Worked out, not printed: ' + out.value + ' from "' + quote.slice(0, 120) + '"' : 'The quoted words do not print ' + out.value + '.');
  }
  if ((f.kind === 'money' || f.kind === 'number') && !numbersIn(quote).some(function (x) { return Math.abs(x - Number(out.value)) < 0.005; })) {
    return fail(inferred ? 'Worked out, not printed: ' + out.value + ' from "' + quote.slice(0, 120) + '"' : 'The quoted words do not print ' + out.value + '.');
  }
  if (f.kind === 'text' && bare(quote).indexOf(bare(value)) === -1) {
    if (inferred && f.inferable) { out.why = 'Not printed as such: inferred from "' + quote.slice(0, 120) + '"'; return out; }
    return fail('"' + value + '" is not in the quoted words.');
  }
  if (f.kind === 'clause' && value !== quote && !quoteIn(value, pageText[where] || '') && !quoteIn(value, nums.map(function (n) { return pageText[n] || ''; }).join(' '))) {
    return fail('The clause is not printed word for word on the pages read.');
  }
  if (inferred && !f.inferable && f.kind !== 'date' && f.kind !== 'money' && f.kind !== 'number') {
    return fail('Worked out, not printed: check it against the page.');
  }
  out.why = 'Found on page ' + where + '.';
  return out;
}

exports.norm = norm;
exports.bare = bare;
exports.quoteIn = quoteIn;
exports.datesIn = datesIn;
exports.toDate = toDate;
exports.misprintedDay = misprintedDay;
exports.numbersIn = numbersIn;
exports.checkField = checkField;

exports.check = function (c, pages, model) {
  c = c || {};
  var byN = {};
  (pages || []).forEach(function (p) { byN[p.n] = p; });
  var nums = (c.pages || []).slice().sort(function (a, b) { return a - b; });
  var pageText = {};
  nums.forEach(function (n) { pageText[n] = byN[n] ? norm(byN[n].lines.map(function (l) { return l.t; }).join('\n')) : ''; });
  var fields = c.fields || [];

  // The lines on a page that hold a quote: a line inside the quote, or a short quote inside a line.
  function boxesFor(q, n) {
    var want = norm(q).replace(/\s*(?:\.\.\.|…)\s*/g, ' '), out = [];
    if (!want || !byN[n]) { return out; }
    byN[n].lines.forEach(function (l) {
      var t = norm(l.t);
      if (out.length < 15 && l.b && ((t.length >= 6 && want.indexOf(t) !== -1) || t.indexOf(want) !== -1)) {
        out.push({ page: n, left: l.b[0], top: l.b[1], width: l.b[2], height: l.b[3] });
      }
    });
    return out;
  }

  var ex = null, why = '';
  try { ex = parseModel(model); } catch (e) { why = 'The model\'s answer could not be read.'; }
  if (!why && (!ex || typeof ex !== 'object' || Array.isArray(ex))) { why = 'The model\'s answer could not be read.'; }
  ex = ex && typeof ex === 'object' && !Array.isArray(ex) ? ex : {};
  var rowsIn = Array.isArray(ex.rows) ? ex.rows : ex.fields && typeof ex.fields === 'object' ? [ex.fields] : [];
  if (!c.repeat) { rowsIn = [rowsIn[0] || {}]; }
  var rows = rowsIn.slice(0, 40).map(function (raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    var row = {};
    fields.forEach(function (f) {
      var v = checkField(f, raw[f.key], pageText, nums);
      if (v.quote && v.page) { v.boxes = boxesFor(v.quote, v.page); }
      row[f.key] = v;
    });
    return row;
  }).filter(function (row) {
    // A repeating section's row with nothing in it is no row at all.
    return !c.repeat || fields.some(function (f) { return !row[f.key].empty; });
  });

  var checks = [];
  if (why) { checks.push({ key: 'read', ok: false, label: 'Section filled in', detail: why }); }
  var missingPages = nums.filter(function (n) { return !byN[n]; });
  if (missingPages.length) { checks.push({ key: 'read', ok: false, label: 'Section pages read', detail: 'The text of page ' + missingPages.join(', ') + ' could not be fetched.' }); }
  if ((c.dropped || []).length) {
    checks.push({ key: 'pages', ok: false, label: 'Every page about this section read',
      detail: (c.dropped.length) + ' more page(s) were tagged for this section but not read (at most ' + nums.length + ' are): page ' + c.dropped.join(', ') + '.' });
  }
  var bad = 0, filled = 0;
  rows.forEach(function (row) { fields.forEach(function (f) { if (!row[f.key].empty) { filled++; } if (!row[f.key].ok) { bad++; } }); });
  checks.push({ key: 'fields', ok: bad === 0, label: 'Every value found on the page',
    detail: bad ? bad + ' of ' + filled + ' value(s) could not be confirmed on the page.' : filled ? filled + ' value(s) found as printed.' : 'Nothing for this section on the pages read.' });

  return {
    id: c.id,
    section: c.section,
    label: c.label,
    repeat: !!c.repeat,
    pages: nums,
    source: c.source || 'sorted',
    rows: rows,
    note: String(ex.note || '').slice(0, 1000),
    checks: checks
  };
};

exports.step = function (input) {
  var t = input.t || {};
  var d = (t.data && typeof t.data === 'object') ? t.data : t;
  return exports.check(d.candidate, input.pages, input.model);
};
