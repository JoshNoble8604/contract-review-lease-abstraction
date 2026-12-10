/**
 * CON-READ script-1 "Lay out the pages" - hand-written, pasted as-is.
 *
 * Input: doc = DP-READ's evidence for ONE part of the contract (at most 20 pages, the most
 * Merlin IDP reads in one call), t = the trigger, whose part.first_page says where this part
 * starts in the whole file.
 *
 * Output:
 *   pages       [{ n, lines: [{ t, b: [left, top, width, height], w: words }], cues, strong, schedule, tabular }], with n the
 *               page number in the WHOLE file, not in the part. Boxes are fractions of the page.
 *   transcript  the text the model reads, one "=== PAGE n ===" section per page.
 *
 * cues are the lease sections a page's own words point to. They decide little on their own:
 * CON-P's grouping reads a section from its cue pages when the model tagged no page with it,
 * and adds a schedule page (below) to every section it has cues for.
 *
 * strong are cues specific enough to read a page for whatever the model said: a rent-free
 * period (it moves when rent starts), and a floor area stated in words ("the floor area of the
 * premises is about 150 square metres"), which beats a figure on a plan. Both were
 * missed on a real lease (2026-12-09) because the page was sorted elsewhere or not at all.
 *
 * tabular is true for a page whose words sit in a table: at least three rows (lines at the same
 * height) of three or more separate pieces of text, two of them holding figures, or with two
 * amounts in the row, e.g.
 * "Year 2 | 1 April 2022 | $54,021.44 | $4,501.79". OCR here reads text only (Textract's cheap
 * call); CON-P sends just such pages back through Merlin IDP with tables on, so a rent schedule's
 * cells keep their rows and columns without paying for table reading on every page.
 *
 * schedule is true for a page that lists a lease's terms as numbered items ("Item 4 Lease
 * term: ...") or carries a schedule, particulars or basic lease information heading. Such a
 * page states many sections at once, and the model tends to tag it with only some of them.
 */
var CUES = [
  ['parties', /\b(landlord|lessor)\b[\s\S]*\b(tenant|lessee)\b|\bnotices?\b\s*[:.]/i],
  ['premises', /\bpremises\b|\bsquare\s*(feet|foot|metres|meters)\b|\bsq\.?\s*(ft|m)\b|\bm2\b|\bm²/i,
    /\b(area|approximately|about|comprising|measuring)\b[^.\n]{0,60}?\d[\d,.]*\s*(square\s*(feet|foot|metres|meters)|sq\.?\s*(ft|m)\b|m2\b|m²)/i],
  ['term', /\b(commencement|expiration|expiry|termination)\s+date\b|\bterm\s+of\s+(the\s+|this\s+)?lease\b|\bterm\s*:/i],
  ['rent', /\b(base|minimum|annual|monthly|yearly)\s+rent(al)?\b|\brent\s+schedule\b|\brent\s*:|\brent[\s-]*free\b|\bfree\s+of\s+rent\b|\brent\s+abatement\b/i,
    /\brent[\s-]*free\b|\bfree\s+of\s+rent\b|\brent\s+(abatement|holiday|concession)\b|\babated?\s+rent\b/i],
  ['renewal', /\b(option|right)\s+to\s+(renew|extend)\b|\brenewal\s+(option|term)\b|\bextension\s+option\b|\bfurther\s+terms?\b/i],
  ['deposit', /\bsecurity\s+deposit\b|\bbank\s+guarantee\b|\brental\s+bond\b/i],
  ['subletting', /\bsub-?let(ting)?\b|\bsub-?lease\b|\bassign(ment)?\b/i],
  ['holdover', /\bhold(ing)?[\s-]*over\b|\boverholding\b/i]
];
// A heading line: the whole line is the heading ("SCHEDULE", "FIRST SCHEDULE", "Schedule 1 -
// Particulars", "BASIC LEASE INFORMATION"), not a sentence that refers to a schedule.
var SCHEDULE_HEADING = /^\s*(the\s+)?([a-z]+\s+)?(schedule|particulars|basic\s+lease\s+(information|provisions|terms)|lease\s+summary|summary\s+of\s+(basic\s+)?(lease\s+)?terms|reference\s+(schedule|data))(\s+[a-z0-9]+)?(\s*[-:.]\s*[a-z ]{0,30})?\s*$/i;
// On a schedule page an item names its subject in a word or two ("Item 11 Options: ...",
// "Item 13 Bond: none"), so a schedule page is matched with these as well.
var SCHEDULE_CUES = [
  ['premises', /\bpremises\b|\b(floor|lettable|rentable)\s+area\b/i],
  ['term', /\bterm\b|\bcommencement\b|\bexpiry\b|\bstart\s+date\b/i],
  ['rent', /\brent\b/i],
  ['renewal', /\boptions?\b|\bfurther\s+terms?\b|\brenewal\b|\bextension\b/i],
  ['deposit', /\bbond\b|\bdeposit\b|\bbank\s+guarantee\b/i]
];
var ITEM_LINE = /^\s*item\s+\d+\b/i;

/** Whether a page's lines (sorted, with boxes) sit in a table: see "tabular" above. */
function tabularPage(lines) {
  var rows = [], cur = null;
  lines.forEach(function (l) {
    if (!l.b) { return; }
    if (cur && Math.abs(l.b[1] - cur.top) <= 0.006) { cur.cells.push(l); }
    else { cur = { top: l.b[1], cells: [l] }; rows.push(cur); }
  });
  // An amount: "$52,448.00", "4,370.67", "32000.00". OCR sometimes reads a row's cells as one
  // line, so a row with two amounts counts too.
  var AMOUNT = /(?:[$€£]\s?)?\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b|(?:[$€£]\s?)\d+(?:\.\d{2})?\b|\b\d+\.\d{2}\b/g;
  var tableRows = rows.filter(function (r) {
    var amounts = r.cells.reduce(function (n, c) { return n + (c.t.match(AMOUNT) || []).length; }, 0);
    if (amounts >= 2) { return true; }
    if (r.cells.length < 3) { return false; }
    return r.cells.filter(function (c) { return /\d/.test(c.t); }).length >= 2;
  });
  return tableRows.length >= 3;
}
exports.tabularPage = tabularPage;

function readTrigger(t) {
  t = t || {};
  return (t.data && typeof t.data === 'object') ? t.data : t;
}

exports.layout = function (doc, firstPage) {
  if (doc && doc.response && doc.response.pages) { doc = doc.response; }
  doc = doc || {};
  var offset = Math.max(0, (Number(firstPage) || 1) - 1);
  var r4 = function (n) { return typeof n === 'number' && isFinite(n) ? Math.round(n * 10000) / 10000 : null; };

  var pages = (doc.pages || []).slice().sort(function (a, b) { return a.number - b.number; }).map(function (p) {
    var lines = [];
    (p.blocks || []).forEach(function (blk) {
      if (blk.kind !== 'text') { return; }
      (blk.lines || []).forEach(function (l) {
        var t = String(l.text || '').replace(/\s+/g, ' ').trim();
        if (!t) { return; }
        var b = l.box ? [r4(l.box.left), r4(l.box.top), r4(l.box.width), r4(l.box.height)] : null;
        // Every word with its box, as the review app picks a value by clicking it:
        // [text, left, top, width, height, confidence], fractions of the page.
        var w = (l.words || []).filter(function (x) { return x && x.box && String(x.text || '').trim(); }).map(function (x) {
          return [String(x.text), r4(x.box.left), r4(x.box.top), r4(x.box.width), r4(x.box.height),
            typeof x.confidence === 'number' ? Math.round(x.confidence * 100) / 100 : null];
        });
        lines.push({ t: t, b: b, w: w });
      });
    });
    // Reading order: top to bottom, then left to right on the same row.
    lines.sort(function (a, b) {
      if (!a.b || !b.b) { return 0; }
      var dy = a.b[1] - b.b[1];
      return Math.abs(dy) > 0.006 ? dy : a.b[0] - b.b[0];
    });
    var text = lines.map(function (l) { return l.t; }).join('\n');
    var hits = CUES.filter(function (c) { return c[1].test(text); }).map(function (c) { return c[0]; });
    var strong = CUES.filter(function (c) { return c[2] && c[2].test(text); }).map(function (c) { return c[0]; });
    var items = lines.filter(function (l) { return ITEM_LINE.test(l.t); }).length;
    var schedule = items >= 2 || lines.slice(0, 4).some(function (l) { return l.t.length < 60 && SCHEDULE_HEADING.test(l.t); });
    if (schedule) {
      SCHEDULE_CUES.forEach(function (c) { if (hits.indexOf(c[0]) === -1 && c[1].test(text)) { hits.push(c[0]); } });
    }
    return { n: p.number + offset, lines: lines, cues: hits, strong: strong, schedule: schedule, tabular: tabularPage(lines) };
  });

  var transcript = pages.map(function (p) {
    return '=== PAGE ' + p.n + ' ===\n' + (p.lines.length ? p.lines.map(function (l) { return l.t; }).join('\n') : '[no text was read on this page]');
  }).join('\n\n');

  return { pages: pages, transcript: transcript, warnings: doc.warnings || [] };
};

exports.step = function (input) {
  var d = readTrigger(input.t);
  var part = d.part || {};
  var out = exports.layout(input.doc, part.first_page);
  out.part = part;
  return out;
};
