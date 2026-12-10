/**
 * DP-READ script-3 "Use the saved reading" - hand-written, pasted as-is.
 *
 * The body of the saved reading's file, downloaded by http-client-1: the very object DP-READ
 * returned the first time (script-2's result), written to a file by CON-READ or CON-P and kept by
 * the review app. A file store may hand JSON back as a string, sometimes encoded twice, so it is
 * parsed until it is an object. A reading with no pages fails the step: a part is then recorded
 * as unread, never read as empty.
 */
exports.saved = function (body) {
  var v = body;
  for (var i = 0; i < 3 && typeof v === 'string'; i++) {
    try { v = JSON.parse(v); } catch (e) { throw new Error('The saved reading is not JSON.'); }
  }
  if (v && v.response && Array.isArray(v.response.pages)) { v = v.response; }
  if (!v || typeof v !== 'object' || !Array.isArray(v.pages) || !v.pages.length) {
    throw new Error('The saved reading has no pages.');
  }
  return v;
};

exports.step = function (input) { return exports.saved(input.body); };
