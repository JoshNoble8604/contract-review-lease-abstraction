/**
 * CON-API script-1 "Read the request" - hand-written, pasted as-is.
 *
 * CON-API is the contract review app's one door into Tray: an API Management operation (POST
 * /contracts-api), so the app calls it with an API client token held as a Helix authentication and
 * no workflow URL or secret is ever handed out. It checks the request and says which branch runs:
 *
 *   contract       { job_id, file_name, parts: [{ url, first_page, page_count }] } starts CON-P
 *                  (fire and forget) with the parts the app split the PDF into (at most 20
 *                  pages each, https links Tray can download), and optionally pages: [{ n, url }],
 *                  each page as its own PDF, for reading a table page again with tables on, and
 *                  sections: the sections and fields an admin defined in the app (none: the
 *                  built-in list);
 *   contract_status  { job_id } reads back what CON-P left in account storage under
 *                  contract_review:<job_id> when it finished: the link to the review file, or
 *                  { ok: false, pending: true } while it is still reading;
 *   contract_forget  { job_ids: up to 20 } deletes those keys, when the app deletes a contract;
 *   contract_rejected  { rejection_id, job_id, file_name, reason, reason_label, next, task, note,
 *                  facts } asks the agent to draft the follow-up a rejection calls for (the request
 *                  for the signed copy, the missing pages, ...). It replies with { ok, subject, body,
 *                  to_hint }; nothing is sent from Tray, the person who handles it sends it;
 *   invalid        a known action with a malformed body (invalid_reason says what is wrong);
 *   unknown        anything else.
 */
var ID = /^[\w-]{6,60}$/;

exports.read = function (t) {
  t = t || {};
  var b = (t.body && typeof t.body === 'object') ? t.body : (t.data && typeof t.data === 'object') ? t.data : t;
  var requested = String(b.action || '').toLowerCase();
  var action = ['contract', 'contract_status', 'contract_forget', 'contract_rejected'].indexOf(requested) !== -1 ? requested : 'unknown';
  var why = '';
  var out = {};

  if (action === 'contract') {
    var jobId = b.job_id == null ? '' : String(b.job_id).trim();
    var fname = b.file_name == null ? '' : String(b.file_name).trim();
    var parts = Array.isArray(b.parts) ? b.parts : [];
    var badPart = parts.some(function (p) {
      return !p || typeof p !== 'object' || !/^https:\/\//i.test(String(p.url || ''))
        || !(p.first_page >= 1 && p.first_page === Math.floor(p.first_page))
        || !(p.page_count >= 1 && p.page_count <= 20 && p.page_count === Math.floor(p.page_count));
    });
    if (!ID.test(jobId)) { why = 'job_id is required (letters, digits, - and _)'; }
    else if (!/\.pdf$/i.test(fname)) { why = 'file_name must be the PDF\'s name, ending .pdf'; }
    else if (!parts.length || parts.length > 200) { why = 'parts must list 1 to 200 parts'; }
    else if (badPart) { why = 'each part needs an https url, a first_page and a page_count of 1 to 20'; }
    else if (!Array.isArray(b.sections || []) || (b.sections || []).length > 20 || (b.sections || []).some(function (s) {
      return !s || typeof s !== 'object' || !/^[a-z][a-z0-9_]{1,39}$/.test(String(s.id || '')) || !Array.isArray(s.fields) || !s.fields.length || s.fields.length > 60;
    })) { why = 'sections must list at most 20 sections, each with an id and 1 to 60 fields'; }
    else {
      // Each page as its own PDF, optional: CON-P reads a table page again from it. Bad entries
      // are dropped; more than 400 are not taken (a page past that is read from its text only).
      var pages = (Array.isArray(b.pages) ? b.pages : []).filter(function (p) {
        return p && typeof p === 'object' && p.n >= 1 && p.n === Math.floor(p.n) && /^https:\/\//i.test(String(p.url || ''));
      }).slice(0, 400).map(function (p) { return { n: p.n, url: String(p.url), ocr_url: https(p.ocr_url) }; });
      out = { job_id: jobId, file_name: fname.slice(0, 200),
        // ocr_url: the part's saved reading from an earlier read, used instead of Merlin IDP.
        parts: parts.map(function (p) { return { url: String(p.url), first_page: p.first_page, page_count: p.page_count, ocr_url: https(p.ocr_url) }; }),
        pages: pages,
        sections: Array.isArray(b.sections) ? b.sections : [] };
    }
  }

  if (action === 'contract_status') {
    var sid = b.job_id == null ? '' : String(b.job_id).trim();
    if (!ID.test(sid)) { why = 'job_id is required (letters, digits, - and _)'; }
    else { out = { job_id: sid, storage_key: 'contract_review:' + sid }; }
  }

  if (action === 'contract_forget') {
    var ids = Array.isArray(b.job_ids) ? b.job_ids.map(function (x) { return String(x == null ? '' : x).trim(); }) : [];
    if (!ids.length || ids.length > 20 || ids.some(function (x) { return !ID.test(x); })) { why = 'job_ids must list 1 to 20 job ids'; }
    else { out = { storage_keys: ids.map(function (x) { return 'contract_review:' + x; }) }; }
  }

  if (action === 'contract_rejected') {
    var TASKS = ['request_executed_copy', 'request_complete_copy', 'confirm_property', 'request_current_version', 'request_missing_term', 'conflict_summary'];
    var rid = String(b.rejection_id == null ? '' : b.rejection_id).trim();
    var rjob = String(b.job_id == null ? '' : b.job_id).trim();
    var task = String(b.task || '');
    var note = String(b.note == null ? '' : b.note).trim();
    if (!/^[\w-]{6,90}$/.test(rid)) { why = 'rejection_id is required'; }
    else if (!ID.test(rjob)) { why = 'job_id is required (letters, digits, - and _)'; }
    else if (TASKS.indexOf(task) === -1) { why = 'task must be one of ' + TASKS.join(', '); }
    else if (note.length < 10) { why = 'note must say what is wrong'; }
    else {
      // Facts: short strings only (parties, premises, dates as read); anything else is dropped.
      var facts = {};
      var raw = (b.facts && typeof b.facts === 'object') ? b.facts : {};
      Object.keys(raw).slice(0, 20).forEach(function (k) {
        if (/^[a-z_]{2,40}$/.test(k) && typeof raw[k] === 'string' && raw[k].trim()) { facts[k] = raw[k].trim().slice(0, 200); }
      });
      out = { rejection_id: rid, job_id: rjob, file_name: String(b.file_name || '').slice(0, 200), doc_type: String(b.doc_type || '').slice(0, 60),
        reason: String(b.reason || '').slice(0, 40), reason_label: String(b.reason_label || '').slice(0, 120), next: String(b.next || '').slice(0, 400),
        task: task, note: note.slice(0, 1000), facts: facts };
    }
  }

  if (why) { action = 'invalid'; }
  return { action: action, requested_action: requested, record_input: out, invalid_reason: why };
};

function https(u) { return /^https:\/\//i.test(String(u || '')) ? String(u) : ''; }

exports.step = function (input) { return exports.read(input.t); };
