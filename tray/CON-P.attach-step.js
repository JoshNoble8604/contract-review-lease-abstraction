/**
 * CON-P script-3 "Add the tables to the sections" - hand-written, pasted as-is.
 *
 * Input: to_read (script-1, the sections loop-2 sends to CON-EXTRACT) and tables ([{ n, tables }]
 * from script-4, one entry per table page read again with tables on). Output: to_read with each
 * section given the tables on its own pages (candidate.tables: { page: [table, ...] }), which
 * CON-EXTRACT shows the model row by row after the page's text. A section with no table page is
 * passed on as it was.
 */
exports.attach = function (toRead, tables) {
  var byN = {}, files = [];
  (tables || []).forEach(function (t) {
    if (t && t.n && Array.isArray(t.tables) && t.tables.length) { byN[t.n] = t.tables; }
    // A page read with tables on is kept even when it held no table: reading it again costs a page.
    if (t && t.n && t.ocr_url) { files.push({ n: Number(t.n), ocr_url: String(t.ocr_url) }); }
  });
  return {
    to_read: (toRead || []).map(function (c) {
      var mine = {}, any = false;
      (c.pages || []).forEach(function (n) { if (byN[n]) { mine[n] = byN[n]; any = true; } });
      if (!any) { return c; }
      var copy = {};
      Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
      copy.tables = mine;
      return copy;
    }),
    table_pages: Object.keys(byN).map(Number).sort(function (a, b) { return a - b; }),
    table_files: files
  };
};

exports.step = function (input) { return exports.attach(input.to_read, input.tables); };
