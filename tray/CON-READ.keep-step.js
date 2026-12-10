/**
 * CON-READ script-2 "Keep what the part says" - hand-written, pasted as-is.
 *
 * Joins the model's sort of this part's pages (merlin-generation-1) with the layout
 * (script-1) and returns what CON-P keeps for the whole file:
 *
 *   index  one entry per page: { n, sections, doc_type, heading, has_signatures, cues, strong,
 *          schedule, tabular, read } (cues, strong, schedule and tabular come from the layout,
 *          script-1).
 *          A page the model skipped is kept with sorted: false, so a page can never drop out
 *          of the review unseen. Sections the model named that are not ours are dropped.
 *   pages  every page's lines (with their words), for the part file: any page of a contract
 *          may hold a value, so all are kept.
 */
function parseModel(raw) {
  if (raw && typeof raw === 'object') { raw = raw.text || raw.content || raw.output || JSON.stringify(raw); }
  raw = String(raw || '');
  var a = raw.indexOf('{'), z = raw.lastIndexOf('}');
  return JSON.parse(a !== -1 && z > a ? raw.slice(a, z + 1) : raw);
}

// The sections of this contract (the layout's section_ids: the ones the app sent, or the built-in
// list); this list only when a layout carries none.
var SECTIONS = { parties: 1, premises: 1, term: 1, rent: 1, renewal: 1, deposit: 1, subletting: 1, holdover: 1 };
var DOC_TYPES = { lease: 1, amendment: 1, renewal: 1, sublease: 1, assignment: 1, termination: 1, details_change: 1, notice: 1, other: 1 };

exports.keep = function (model, layout) {
  var pages = (layout && layout.pages) || [];
  var known = SECTIONS;
  if (layout && Array.isArray(layout.section_ids) && layout.section_ids.length) {
    known = {};
    layout.section_ids.forEach(function (id) { known[String(id)] = 1; });
  }
  var sorted = {}, parseError = '';
  try {
    (parseModel(model).pages || []).forEach(function (p) { if (p && p.page !== undefined) { sorted[Number(p.page)] = p; } });
  } catch (e) { parseError = String((e && e.message) || e); }

  var index = pages.map(function (p) {
    var s = sorted[p.n];
    var secs = (s && Array.isArray(s.sections) ? s.sections : []).map(String).filter(function (x, i, a) { return known[x] && a.indexOf(x) === i; });
    return {
      n: p.n,
      sorted: !!s,
      sections: secs,
      doc_type: s && DOC_TYPES[String(s.doc_type)] ? String(s.doc_type) : null,
      heading: s && s.heading ? String(s.heading).slice(0, 200) : null,
      has_signatures: !!(s && s.has_signatures),
      cues: p.cues || [],
      strong: p.strong || [],
      schedule: !!p.schedule,
      tabular: !!p.tabular,
      read: p.lines.length > 0
    };
  });
  return {
    index: index,
    pages: pages.map(function (p) { return { n: p.n, lines: p.lines }; }),
    unsorted: index.filter(function (e) { return !e.sorted; }).map(function (e) { return e.n; }),
    parse_error: parseError
  };
};

exports.step = function (input) {
  return exports.keep(input.model, input.layout);
};
