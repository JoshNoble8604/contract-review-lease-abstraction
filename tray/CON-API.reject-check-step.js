/**
 * CON-API script-3 "Check the draft" - hand-written, pasted as-is.
 *
 * Takes the model's reply apart: JSON with a subject and a body. A reply that is not that, or that
 * is empty, comes back as { ok: false } with the reason, so the app shows "the agent could not
 * draft it" instead of a broken draft. Always returns all five keys: the reply step maps each by
 * path, and a missing one would fail the step. Never returns more than the app keeps.
 */
exports.check = function (model, brief) {
  var text = String(model == null ? '' : (typeof model === 'object' ? (model.text || model.content || JSON.stringify(model)) : model)).trim();
  var start = text.indexOf('{'), end = text.lastIndexOf('}');
  var parsed = null;
  if (start !== -1 && end > start) { try { parsed = JSON.parse(text.slice(start, end + 1)); } catch (e) { parsed = null; } }
  var subject = parsed && typeof parsed.subject === 'string' ? parsed.subject.trim() : '';
  var body = parsed && typeof parsed.body === 'string' ? parsed.body.trim() : '';
  if (!subject || body.length < 20) {
    return { ok: false, subject: '', body: '', to_hint: '', message: 'The model did not return a usable draft.' };
  }
  return { ok: true, subject: subject.slice(0, 200), body: body.slice(0, 6000), to_hint: String((brief && brief.to_hint) || '').slice(0, 200), message: '' };
};

exports.step = function (input) { return exports.check(input.model, input.brief); };
