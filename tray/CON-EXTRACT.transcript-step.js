/**
 * CON-EXTRACT script-2 "Write out the section's pages" - hand-written, pasted as-is.
 *
 * transcript  what the model reads: one "=== PAGE n ===" section per page of this section, in
 *             order. A page with no text is said to have none, so the model cannot take silence
 *             for content. A page CON-P read again with tables on (candidate.tables) has its
 *             tables after its text, one row a line, cells joined by " | ", so the model sees
 *             which figures belong to the same row; its quotes still come from the page text.
 * spec        the section and its fields, from the candidate (CON-P puts them there from
 *             lib/fields.ts), written out for the prompt: what each field is and how to write it.
 */
var HOW = {
  text: 'copy it exactly as printed',
  date: 'write it as YYYY-MM-DD; quote the words that print the date',
  money: 'a plain number with two decimals, no currency sign or commas, e.g. 52448.00; quote the words that print the amount',
  number: 'a plain number, no commas, e.g. 800; quote the words that print it',
  yesno: '"Yes" or "No"; quote the words that say so',
  clause: 'the clause word for word, exactly as printed (it is its own quote)'
};

exports.transcript = function (pages, candidate) {
  var byN = {};
  (pages || []).forEach(function (p) { byN[p.n] = p; });
  return ((candidate && candidate.pages) || []).map(function (n) {
    var lines = byN[n] ? byN[n].lines || [] : [];
    var text = '=== PAGE ' + n + ' ===\n' + (lines.length ? lines.map(function (l) { return l.t; }).join('\n') : '[no text was read on this page]');
    var tables = (candidate && candidate.tables && candidate.tables[n]) || [];
    tables.forEach(function (rows, i) {
      text += '\n--- TABLE ' + (i + 1) + ' ON PAGE ' + n + ' (the same words as above, laid out by row; cells separated by " | "; quote from the page text above, not from here) ---\n'
        + rows.map(function (r) { return r.join(' | '); }).join('\n') + '\n--- END OF TABLE ---';
    });
    return text;
  }).join('\n\n');
};

var CHANGES = { amendment: 'an amendment, rider or variation of an existing lease', renewal: 'a renewal or extension of an existing lease',
  sublease: 'a sublease under an existing lease', assignment: 'an assignment of an existing lease', termination: 'a termination or surrender of an existing lease',
  details_change: 'a change of landlord or tenant details under an existing lease', notice: 'a notice or letter about an existing lease', other: 'not a full lease' };

exports.spec = function (c) {
  c = c || {};
  var out = ['SECTION: ' + (c.label || c.section) + ' ("' + c.section + '"): ' + (c.hint || '') + '.'];
  // A document that changes an existing lease (an amendment, rider, renewal...) states only some
  // terms; the rest are in the lease it changes, which is not in these pages.
  var type = String(c.doc_type || '').toLowerCase();
  if (type && type !== 'lease') {
    out.unshift('DOCUMENT: ' + (CHANGES[type] || 'not a full lease') + '. Fill a field only where THIS document states or changes it; '
      + 'leave every other field null (the lease it changes states it, and that lease is not in these pages). Never take a value from the lease it refers to by guesswork.');
  }
  out.push(c.repeat
    ? 'This section REPEATS: return one row per ' + (c.section === 'rent' ? 'period of the rent schedule (each step or year with its own rent)' : c.section === 'renewal' ? 'option' : 'separate ' + String(c.label || c.section).toLowerCase() + ' item') + ', in the order printed. Return "rows": [] if these pages state none.'
    : 'Return exactly one row.');
  out.push('FIELDS (the keys of each row):');
  (c.fields || []).forEach(function (f) {
    var how = f.kind === 'enum' ? 'one of: ' + (f.options || []).join(' | ') + '; quote the words it was read from' : HOW[f.kind] || HOW.text;
    out.push('- ' + f.key + ': ' + f.hint + '. Value: ' + how + '.' + (f.inferable ? ' May be inferred when not printed (set "inferred": true and leave the quote empty).' : '')
      + (f.derived ? ' Can be worked out when not printed: ' + f.derived + ' (set "inferred": true and quote what it was worked out from).' : ''));
  });
  return out.join('\n');
};

exports.step = function (input) {
  var t = input.t || {};
  var d = (t.data && typeof t.data === 'object') ? t.data : t;
  return { transcript: exports.transcript(input.pages, d.candidate), spec: exports.spec(d.candidate), pages_found: (input.pages || []).length };
};
