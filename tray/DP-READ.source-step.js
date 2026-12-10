/**
 * DP-READ script-0 "Read the page again, or use the saved reading?" - hand-written, pasted as-is.
 *
 * A caller that already has this file's reading (Merlin IDP's output, normalised, kept by the
 * review app after the first read) passes its link as ocr_url, and DP-READ returns it without
 * calling Merlin IDP: a contract read again after a prompt, field or check changes costs no OCR
 * pages. Anything but an https link means read the file.
 */
exports.source = function (t) {
  t = t || {};
  var d = (t.data && typeof t.data === 'object') ? t.data : t;
  return { source: /^https:\/\//i.test(String(d.ocr_url || '')) ? 'saved' : 'fresh' };
};

exports.step = function (input) { return exports.source(input.t); };
