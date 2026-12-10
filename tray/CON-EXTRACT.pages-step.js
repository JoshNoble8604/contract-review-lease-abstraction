/**
 * CON-EXTRACT script-1 "Keep this section's pages" - hand-written, pasted as-is.
 *
 * http-client-1, -2 and -3 each download one part file ({ pages: [{ n, lines: [{ t, b, w }] }] })
 * from the candidate's fetch list (CON-P pads it to three links, repeating the last, so a section
 * in one part downloads the same file again). This keeps only the section's pages, each once, in
 * page order. A part file can hold 20 dense pages; a section is a few.
 *
 * No loop and no run storage: a run-storage hiccup is an internal Tray error that Tray retries
 * with waits of minutes whatever the step's error handling (measured 2026-12-09: one append cost
 * four minutes).
 */
function parse(body) {
  var b = body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  return (b && b.pages) || [];
}

exports.pick = function (bodies, candidate) {
  var want = {};
  ((candidate && candidate.pages) || []).forEach(function (n) { want[n] = true; });
  var seen = {}, out = [];
  (bodies || []).forEach(function (body) {
    parse(body).forEach(function (p) {
      if (want[p.n] && !seen[p.n]) { seen[p.n] = true; out.push(p); }
    });
  });
  out.sort(function (a, b) { return a.n - b.n; });
  return { pages: out };
};

exports.step = function (input) {
  var t = input.t || {};
  var d = (t.data && typeof t.data === 'object') ? t.data : t;
  return exports.pick([input.body1, input.body2, input.body3], d.candidate);
};
