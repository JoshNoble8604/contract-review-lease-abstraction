/**
 * CON-API script-2 "Write the agent's brief" - hand-written, pasted as-is.
 *
 * A contract was rejected in the review app. This turns the rejection into a short brief for the
 * model step that drafts the follow-up: what is wrong (the reviewer's note), what to ask for (the
 * task for the reason), and the lease's parties, premises and dates as read. The draft goes back
 * to the person who handles the rejection; nothing is sent from Tray.
 */
var TASK_TEXT = {
  request_executed_copy: 'Ask the landlord (or whoever supplied the document) for the fully signed and dated copy of the lease. Say the copy received is unsigned or a draft.',
  request_complete_copy: 'Ask for a complete, legible copy with every page, schedule and exhibit. Say which pages or parts are missing or unreadable if the note says.',
  confirm_property: 'Ask the property team to confirm which store or premises this lease is for. It appears to be filed under the wrong one.',
  request_current_version: 'Ask for the lease, renewal or amendment that is currently in force. The document received appears to be superseded.',
  request_missing_term: 'Ask where the missing term is set (a side letter, schedule or earlier lease) and for a copy of that document.',
  conflict_summary: 'Write a short internal note for the legal team: which terms conflict between this document and the other one on file, and the question they need to decide. This is internal, not to the landlord.'
};
var LABELS = { tenant_name: 'Tenant', landlord_name: 'Landlord', landlord_email: 'Landlord email', located_in: 'Centre or building',
  street: 'Street', unit: 'Unit', city: 'City', agreement_date: 'Agreement date', commencement_date: 'Commencement', expiration_date: 'Expiration' };

exports.brief = function (r) {
  r = r || {};
  var facts = r.facts || {};
  var lines = Object.keys(LABELS).filter(function (k) { return facts[k]; }).map(function (k) { return '- ' + LABELS[k] + ': ' + facts[k]; });
  var internal = r.task === 'conflict_summary';
  return {
    internal: internal,
    to_hint: internal ? 'Legal team' : facts.landlord_email ? facts.landlord_name ? facts.landlord_name + ' <' + facts.landlord_email + '>' : facts.landlord_email
      : facts.landlord_name ? facts.landlord_name : r.task === 'confirm_property' ? 'Property team' : 'Whoever supplied the document',
    brief: [
      'Task: ' + (TASK_TEXT[r.task] || 'Ask for what is needed to resolve the rejection.'),
      'Why the contract was rejected: ' + (r.reason_label || r.reason || 'not given'),
      'What the reviewer found: ' + (r.note || ''),
      'What has to happen next: ' + (r.next || ''),
      'Document: ' + (r.file_name || '') + (r.doc_type ? ' (' + r.doc_type + ')' : ''),
      lines.length ? 'The lease as read:\n' + lines.join('\n') : 'Nothing else was read from the lease.'
    ].join('\n')
  };
};

exports.step = function (input) { return exports.brief(input.r); };
