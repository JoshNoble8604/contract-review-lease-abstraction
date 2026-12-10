/**
 * CON-P script-0 "Read the job" - hand-written, pasted as-is.
 *
 * CON-P is started by CON-API (action "contract") with call-workflow fire_and_forget, whose
 * inputs arrive flat on the trigger; a test fire may nest them under data. Both are read.
 *
 * The job: job_id, file_name, parts ([{ url, first_page, page_count }], at most 20 pages each,
 * split by the Contract Review app because Merlin IDP reads at most 20 pages per call and Tray
 * has no step that can split a PDF), and pages ([{ n, url }]: each page as a PDF of its own, for
 * reading a table page again with tables on; may be absent). A part or page may carry ocr_url, the
 * link to its saved reading (kept by the app after an earlier read): DP-READ then uses it instead
 * of Merlin IDP. Every part and page gets ocr_url, '' when there is none, so the steps that pass
 * it on always find it.
 *
 * sections (may be absent): the sections and fields an admin defined in the app, sent with every
 * contract read after they were saved. Passed on as sections (to the grouping step, which uses
 * its built-in list when there are none) and sort_sections (each one's id, label, page
 * description and cue words, for CON-READ's sorting; [] means CON-READ's built-in list). The finished review is kept as a file whose link is stored
 * under "contract_review:<job_id>" in account storage; CON-API action contract_status reads it back.
 */
function https(u) { return /^https:\/\//i.test(String(u || '')) ? String(u) : ''; }

exports.plan = function (t) {
  t = t || {};
  var d = (t.data && typeof t.data === 'object' && t.data.parts) ? t.data : t;
  var parts = Array.isArray(d.parts) ? d.parts : [];
  var problems = [];
  if (!d.job_id) { problems.push('job_id is missing'); }
  if (!parts.length) { problems.push('parts is empty'); }
  var clean = parts.map(function (p, i) {
    var first = Number(p && p.first_page), count = Number(p && p.page_count);
    if (!/^https:\/\//i.test(String(p && p.url || ''))) { problems.push('part ' + (i + 1) + ' has no https url'); }
    if (!(first >= 1) || !(count >= 1 && count <= 20)) { problems.push('part ' + (i + 1) + ' has a bad page range'); }
    return { index: i + 1, url: String(p && p.url || ''), first_page: first, page_count: count, last_page: first + count - 1, ocr_url: https(p && p.ocr_url) };
  });
  // Each page as its own PDF: a bad entry is dropped, not a problem (the page is then only read
  // from its text).
  var pages = (Array.isArray(d.pages) ? d.pages : []).filter(function (p) {
    return p && Number(p.n) >= 1 && /^https:\/\//i.test(String(p.url || ''));
  }).map(function (p) { return { n: Number(p.n), url: String(p.url), ocr_url: https(p.ocr_url) }; });
  var sections = (Array.isArray(d.sections) ? d.sections : []).filter(function (s) {
    return s && typeof s === 'object' && /^[a-z][a-z0-9_]{1,39}$/.test(String(s.id || '')) && Array.isArray(s.fields) && s.fields.length;
  });
  return {
    ok: problems.length === 0,
    problems: problems,
    job_id: String(d.job_id || ''),
    file_name: String(d.file_name || 'contract.pdf'),
    parts: clean,
    pages: pages,
    sections: sections,
    sort_sections: sections.map(function (s) { return { id: s.id, label: String(s.label || s.id), sort: String(s.sort || s.hint || s.label || s.id), cues: Array.isArray(s.cues) ? s.cues : [] }; }),
    page_count: clean.reduce(function (n, p) { return Math.max(n, p.last_page || 0); }, 0),
    started_at: new Date().toISOString()
  };
};

exports.step = function (input) { return exports.plan(input.t); };
