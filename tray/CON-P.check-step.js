/**
 * CON-P script-2 "Check the contract" - hand-written, pasted as-is.
 *
 * Each section with pages has already been filled in and checked against its own pages by
 * CON-EXTRACT (one compact section each, in `sections`). What needs the whole contract is done
 * here:
 *   kind        what the document is: the parties section's document type, or else what the
 *               page sort said;
 *   required    a lease must state its parties, premises address, term and base rent: a lease
 *               missing any of those waits for a person (an amendment or a notice need not);
 *   not found   a section no page was found for is kept, empty, and says so;
 *   failures    a section CON-EXTRACT could not finish is kept, held, with the reason;
 *   every page  every page of a part that could not be read, a page the model did not sort, a
 *               page no text could be read from, a page missing from the read, and a page whose
 *               words name a renewal option, deposit or holdover the section did not read, are
 *               flagged.
 *   worked out  dates and amounts the document implies but does not print (see derive below).
 * A section with any failed check, and every flag, waits for a person.
 *
 * Inputs: plan (script-0), index (every page's sort), candidates (script-1, every section),
 * sections ([section] from CON-EXTRACT), errors ([{ stage, ref, message }]), table_pages (the
 * pages read again with tables on, from script-3), table_files (their saved readings, from
 * script-3) and part_files (the files of page lines and words CON-READ wrote, passed on as
 * word_files for the review app, each with ocr_url: the part's saved reading).
 */
var DOC_TYPE = { lease: 'Lease', amendment: 'Amendment', renewal: 'Renewal or extension', sublease: 'Sublease', assignment: 'Assignment',
  termination: 'Termination or surrender', details_change: 'Landlord or tenant details change', notice: 'Notice or letter', other: 'Other' };
// Pages whose own words name these, but which the section did not read, are flagged: they are
// rare enough in a lease that a mention is worth a look.
var WATCH = { renewal: 'a renewal option', deposit: 'a security deposit', holdover: 'holding over' };

// ---- Worked out: what the document implies but does not print -------------------------------
//
// Tango wants an expiry date, each renewal term's start and end, the first date notice may be
// given, and each rent period's end and payment amount. Leases often print only a commencement
// date and a length ("5 years from 1 March 2024"), an option length and a
// notice period, an annual rent and a frequency. The model is asked to work these out, but on
// two real leases (2026-12-09) it left most of them empty, and a renewal section never sees the
// term's pages at all. So they are worked out here, from values that passed their own checks:
//   expiration_date  commencement + term length - 1 day
//   rent effective_to   the next period's effective_from - 1 day; the last period: expiration
//   rent period_amount  annual amount / payments a year (frequency)
//   renewal start_date  the day after the term (or the previous option's term) ends
//   renewal end_date    start + option length - 1 day
//   renewal first_notice  the term (or the previous option's term) end - notice period, only when
//                         the notice period is the earliest notice may be given (notice_type
//                         Earliest or Window): "not less than 180 days before" is a deadline,
//                         and gives no first notice date
// A worked-out value fills an empty field, or passes a model's own working-out that matches it;
// it never replaces a value read from the page. It is marked inferred, with how, so a person
// sees it is not printed. A read value that differs is left as it is, failing or not, with the
// worked-out value added to its reason.

var UNITS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
var TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Number words as figures: "twenty-one" and "twenty one" are 21, "five" is 5. */
function figures(t) {
  return t.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b)?/g, function (_, tens, unit) {
    return String(TENS[tens] + (unit ? UNITS[unit] : 0));
  }).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g, function (w) {
    return String(UNITS[w]);
  });
}

/**
 * A length printed in words or figures, as { n, unit } (unit: years, months, weeks, days), or
 * null when there is none or it is not clear. "FIVE (5) Years" and "TWO (2) options of 5 years
 * each" are 5 years; "5 years and 6 months" is 66 months; two separate lengths ("5 years ...
 * 6 months' notice") are not clear, and give null rather than either one.
 */
function lengthOf(s) {
  var t = figures(String(s || '').toLowerCase()).replace(/\s+/g, ' ');
  var re = /(\d+(?:\.\d+)?)\s*(?:\(\s*\d+(?:\.\d+)?\s*\)\s*)?(years?|yrs?|months?|mths?|weeks?|days?)\b/g, m, found = [];
  while ((m = re.exec(t))) { found.push({ n: Number(m[1]), u: m[2].charAt(0), at: m.index, end: re.lastIndex }); }
  if (!found.length) { return null; }
  var unit = function (c) { return c === 'y' ? 'years' : c === 'm' ? 'months' : c === 'w' ? 'weeks' : 'days'; };
  if (found.length === 1) {
    var one = found[0];
    if (!(one.n > 0)) { return null; }
    if (one.n !== Math.floor(one.n)) {
      if (one.u !== 'y' || one.n * 12 !== Math.floor(one.n * 12)) { return null; }
      return { n: one.n * 12, unit: 'months' };
    }
    return { n: one.n, unit: unit(one.u) };
  }
  // "5 years and 6 months": years then months, joined by "and", a comma or "plus".
  if (found.length === 2 && found[0].u === 'y' && found[1].u === 'm' && /^\s*(,|and|plus|,\s*and)\s*$/.test(t.slice(found[0].end, found[1].at))
    && found[0].n === Math.floor(found[0].n) && found[1].n === Math.floor(found[1].n)) {
    return { n: found[0].n * 12 + found[1].n, unit: 'months' };
  }
  return null;
}
function unitOf(uom) {
  var u = String(uom || '').toLowerCase();
  return u.indexOf('year') === 0 ? 'years' : u.indexOf('month') === 0 ? 'months' : u.indexOf('week') === 0 ? 'weeks' : u.indexOf('day') === 0 ? 'days' : null;
}
/** A YYYY-MM-DD date that exists on the calendar, as a UTC date, or null ("2024-02-31" is null). */
function parseIso(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) { return null; }
  var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? d : null;
}
function isoOf(d) { return d.toISOString().slice(0, 10); }
function addDays(d, n) { return new Date(d.getTime() + n * 86400000); }
/** d moved by a length (sign -1 to go back); a month end that does not exist is the month's last day. */
function shift(d, len, sign) {
  if (len.unit === 'days') { return addDays(d, sign * len.n); }
  if (len.unit === 'weeks') { return addDays(d, sign * 7 * len.n); }
  var months = sign * len.n * (len.unit === 'years' ? 12 : 1);
  var y = d.getUTCFullYear(), m = d.getUTCMonth() + months, day = d.getUTCDate();
  var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)));
}
var PER_YEAR = { Monthly: 12, Quarterly: 4, 'Semi-annually': 2, Annually: 1 };
var COUNTRY_CURRENCY = { 'australia': 'AUD', 'new zealand': 'NZD', 'canada': 'CAD', 'united states': 'USD',
  'united states of america': 'USD', 'usa': 'USD', 'united kingdom': 'GBP', 'england': 'GBP', 'scotland': 'GBP',
  'wales': 'GBP', 'northern ireland': 'GBP', 'ireland': 'EUR', 'japan': 'JPY', 'china': 'CNY' };

/** A field that passed its check and has a value. */
function good(f) { return !!(f && !f.empty && f.ok && f.value); }

/** Put a worked-out value on a field, by the rules above. Returns true if the field changed. */
function setWorked(row, key, value, how) {
  if (!row || value === null || value === undefined) { return false; }
  var cur = row[key];
  if (cur && !cur.empty) {
    if (cur.ok) { return false; }
    if (cur.inferred && String(cur.value) === String(value)) {
      cur.ok = true; cur.derived = how; cur.why = 'Worked out: ' + how + '.';
      return true;
    }
    if (String(cur.why || '').indexOf('Worked out from the document') === -1) {
      cur.why = (cur.why ? cur.why + ' ' : '') + 'Worked out from the document: ' + value + ' (' + how + ').';
    }
    return false;
  }
  row[key] = { value: String(value), quote: '', page: null, ok: true, inferred: true, derived: how, why: 'Worked out: ' + how + '.' };
  return true;
}

function derive(sections) {
  function sec(id) { return sections.filter(function (s) { return s.section === id; })[0]; }
  // A value is worked out only into a field the section defines: an admin may have taken one out.
  function defines(s, key) { return !s || !s.fields || s.fields.some(function (f) { return f.key === key; }); }
  function put(s) { return function (row, key, value, how) { return defines(s, key) && setWorked(row, key, value, how); }; }
  var changed = {};
  var term = sec('term'), t0 = term && term.rows && term.rows[0];
  if (t0 && good(t0.commencement_date) && good(t0.term_length)) {
    var len = lengthOf(t0.term_length.value);
    var start = parseIso(t0.commencement_date.value);
    if (len && start && put(term)(t0, 'expiration_date', isoOf(addDays(shift(start, len, 1), -1)),
      'commencement ' + t0.commencement_date.value + ' plus ' + len.n + ' ' + len.unit + ', less a day')) { changed.term = true; }
  }
  var expiry = t0 && good(t0.expiration_date) ? t0.expiration_date.value : null;

  var rent = sec('rent');
  // Periods are worked out one from the next only when their starts run forwards: a schedule
  // printed newest first, or with a start out of place, is left for a person.
  var starts = ((rent && rent.rows) || []).map(function (r) { return good(r.effective_from) ? parseIso(r.effective_from.value) : null; });
  var known = starts.filter(function (d) { return d; });
  var forwards = known.every(function (d, i) { return i === 0 || d.getTime() > known[i - 1].getTime(); });
  ((rent && rent.rows) || []).forEach(function (row, i, rows) {
    var next = rows[i + 1];
    if (!forwards) {
      // nothing worked out from the order of the periods
    } else if (next && good(next.effective_from)) {
      var d = parseIso(next.effective_from.value);
      if (d && put(rent)(row, 'effective_to', isoOf(addDays(d, -1)), 'the day before the next period starts (' + next.effective_from.value + ')')) { changed.rent = true; }
    } else if (!next && expiry) {
      if (put(rent)(row, 'effective_to', expiry, 'the last period ends with the term (' + expiry + ')')) { changed.rent = true; }
    }
    if (good(row.annual_amount) && good(row.frequency) && PER_YEAR[row.frequency.value]) {
      var per = (Number(row.annual_amount.value) / PER_YEAR[row.frequency.value]).toFixed(2);
      if (put(rent)(row, 'period_amount', per, row.annual_amount.value + ' a year, ' + row.frequency.value.toLowerCase())) { changed.rent = true; }
    }
  });

  var renewal = sec('renewal'), prevEnd = expiry;
  ((renewal && renewal.rows) || []).forEach(function (row) {
    var end = prevEnd ? parseIso(prevEnd) : null;
    if (end) {
      var startOpt = addDays(end, 1);
      if (put(renewal)(row, 'start_date', isoOf(startOpt), 'the day after ' + prevEnd)) { changed.renewal = true; }
      var unit = good(row.option_uom) ? unitOf(row.option_uom.value) : null;
      var opens = good(row.notice_type) && (row.notice_type.value === 'Earliest' || row.notice_type.value === 'Window');
      if (good(row.notice_period) && unit && opens) {
        var notice = { n: Number(row.notice_period.value), unit: unit };
        if (notice.n > 0 && put(renewal)(row, 'first_notice', isoOf(shift(end, notice, -1)), prevEnd + ' less ' + notice.n + ' ' + unit)) { changed.renewal = true; }
      }
    }
    var ol = good(row.option_length) ? lengthOf(row.option_length.value) : null;
    var s0 = good(row.start_date) ? parseIso(row.start_date.value) : null;
    if (ol && s0 && put(renewal)(row, 'end_date', isoOf(addDays(shift(s0, ol, 1), -1)), row.start_date.value + ' plus ' + ol.n + ' ' + ol.unit + ', less a day')) { changed.renewal = true; }
    prevEnd = good(row.end_date) ? row.end_date.value : null;
  });

  // A currency the model guessed (no code printed, only "$") follows the premises' country, so the
  // rent and the deposit of one lease never disagree. A currency read from the page is kept.
  var prem = sec('premises'), p0 = prem && prem.rows && prem.rows[0];
  var country = p0 && good(p0.country) ? String(p0.country.value).trim().toLowerCase() : '';
  var local = COUNTRY_CURRENCY[country];
  if (local) {
    ['rent', 'deposit'].forEach(function (id) {
      var s = sec(id);
      if (!defines(s, 'currency')) { return; }
      ((s && s.rows) || []).forEach(function (row) {
        var c = row.currency;
        if (c && !c.empty && !c.inferred) { return; }
        if (c && !c.empty && String(c.value) === local) { return; }
        row.currency = { value: local, quote: '', page: null, ok: true, inferred: true,
          derived: 'the premises are in ' + p0.country.value,
          why: 'Worked out: the premises are in ' + p0.country.value + '.' + (c && !c.empty ? ' The model had guessed ' + c.value + '.' : '') };
        changed[id] = true;
      });
    });
  }

  // A section whose values changed has its count of values found on the page done again.
  sections.forEach(function (s) {
    if (!changed[s.section]) { return; }
    var bad = 0, filled = 0, worked = 0;
    s.rows.forEach(function (row) {
      Object.keys(row).forEach(function (k) {
        if (!row[k].empty) { filled++; }
        if (!row[k].ok) { bad++; }
        if (row[k].derived) { worked++; }
      });
    });
    s.checks = (s.checks || []).map(function (c) {
      if (c.key !== 'fields') { return c; }
      return { key: 'fields', ok: bad === 0, label: c.label,
        detail: (bad ? bad + ' of ' + filled + ' value(s) could not be confirmed on the page.' : filled + ' value(s) found as printed or worked out.') + (worked ? ' ' + worked + ' worked out from other values.' : '') };
    });
  });
  return changed;
}

exports.lengthOf = lengthOf;
exports.parseIso = parseIso;
exports.derive = derive;

function emptyRow(fields) {
  var row = {};
  (fields || []).forEach(function (f) { row[f.key] = { value: '', quote: '', page: null, ok: true, empty: true, why: 'Not stated on the pages read.' }; });
  return row;
}

exports.check = function (input) {
  var plan = input.plan || {};
  var index = (input.index || []).slice().sort(function (a, b) { return a.n - b.n; });
  var entryOf = {};
  index.forEach(function (e) { entryOf[e.n] = e; });
  var errors = input.errors || [];
  var byId = {};
  (input.sections || input.reports || []).forEach(function (s) { if (s && s.id) { byId[s.id] = s; } });

  var sections = (input.candidates || []).map(function (c) {
    var s = byId[c.id];
    if (s) { s.fields = c.fields; return s; }
    var err = errors.filter(function (e) { return e.stage === 'extract' && e.ref === c.id; })[0];
    var none = !(c.pages || []).length;
    return {
      id: c.id, section: c.section, label: c.label, repeat: !!c.repeat, pages: c.pages || [], source: c.source || 'none', fields: c.fields,
      rows: c.repeat ? [] : [emptyRow(c.fields)], note: '',
      checks: none
        ? [{ key: 'found', ok: true, label: 'Pages for this section', detail: 'No page of the document states this section.' }]
        : [{ key: 'read', ok: false, label: 'Section filled in', detail: err ? 'The section could not be filled in: ' + err.message : 'The section was not filled in.' }]
    };
  });

  derive(sections);

  var parties = sections.filter(function (s) { return s.section === 'parties'; })[0];
  var docType = parties && parties.rows[0] && parties.rows[0].document_type && parties.rows[0].document_type.value;
  var sortedType = null;
  index.forEach(function (e) { if (!sortedType && e.doc_type) { sortedType = e.doc_type; } });
  docType = docType || (sortedType ? DOC_TYPE[sortedType] : '') || '';

  sections.forEach(function (s) {
    s.checks = (s.checks || []).filter(function (x) { return x.key !== 'required'; });
    if (docType === 'Lease') {
      var missing = (s.fields || []).filter(function (f) {
        return f.required && !s.rows.some(function (r) { return r[f.key] && !r[f.key].empty; });
      }).map(function (f) { return f.label; });
      if (missing.length) {
        s.checks.push({ key: 'required', ok: false, label: 'Everything a lease must state', detail: 'Not found: ' + missing.join(', ') + '.' });
      }
    }
    s.status = s.checks.every(function (x) { return x.ok; }) ? 'ready' : 'held';
    delete s.fields;
  });

  var read = {};
  sections.forEach(function (s) { read[s.section] = {}; s.pages.forEach(function (n) { read[s.section][n] = true; }); });
  var flags = [], flagged = {};
  function flag(n, reason) { if (!flagged[n]) { flagged[n] = true; flags.push({ page: n, reason: reason }); } }
  errors.filter(function (e) { return e.stage === 'read'; }).forEach(function (e) {
    var part = (plan.parts || []).filter(function (p) { return p.index === e.ref; })[0];
    if (part) { for (var n = part.first_page; n <= part.last_page; n++) { flag(n, 'Pages ' + part.first_page + '-' + part.last_page + ' could not be read: ' + e.message); } }
  });
  index.forEach(function (e) {
    if (e.read === false) { flag(e.n, 'No text could be read on this page'); return; }
    if (e.sorted === false) { flag(e.n, 'The page was not sorted'); return; }
    Object.keys(WATCH).forEach(function (sid) {
      if ((e.cues || []).indexOf(sid) !== -1 && !(read[sid] || {})[e.n]) { flag(e.n, 'Mentions ' + WATCH[sid] + ', but was not read for that section'); }
    });
  });
  var total = Math.max(plan.page_count || 0, index.length ? index[index.length - 1].n : 0);
  for (var p = 1; p <= total; p++) { if (!entryOf[p] && !flagged[p]) { flag(p, 'The page is missing from the read'); } }
  flags.sort(function (a, b) { return a.page - b.page; });

  return {
    ok: true,
    message: '',
    // The version of lib/fields.ts this was read under (FIELDS_VERSION there): the app holds the
    // fields whose meaning changed since, on a review read under an older one.
    fields_version: 2,
    job_id: plan.job_id || '',
    file_name: plan.file_name || '',
    page_count: total,
    parts: (plan.parts || []).length,
    doc_type: docType,
    page_index: index.map(function (e) {
      var secs = sections.filter(function (s) { return read[s.section][e.n]; }).map(function (s) { return s.section; });
      return { n: e.n, sections: secs, tagged: e.sections || [], heading: e.heading || null, doc_type: e.doc_type || null,
        tabular: !!e.tabular, table_read: (input.table_pages || []).indexOf(e.n) !== -1 };
    }),
    sections: sections,
    flags: flags,
    held: sections.filter(function (s) { return s.status === 'held'; }).length + flags.length,
    errors: errors,
    // Where the page words are: one file per part, written by CON-READ. The app copies them when it
    // collects the review, keeping the words of the pages a section read or a flag names.
    word_files: (input.part_files || []).map(function (f) { return { first_page: f.first_page, last_page: f.last_page, url: f.url }; }),
    // Each part's and table page's saved reading, for the app to keep: reading the contract again
    // then sends them back and Merlin IDP is not called.
    ocr_files: {
      parts: (input.part_files || []).filter(function (f) { return f.ocr_url; }).map(function (f) { return { first_page: f.first_page, last_page: f.last_page, url: f.ocr_url }; }),
      tables: (input.table_files || []).filter(function (f) { return f.ocr_url; }).map(function (f) { return { n: f.n, url: f.ocr_url }; })
    },
    started_at: plan.started_at || null,
    finished_at: new Date().toISOString()
  };
};

exports.step = function (input) { return exports.check(input); };
