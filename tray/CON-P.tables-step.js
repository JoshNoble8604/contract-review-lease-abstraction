/**
 * CON-P script-4 "Keep the page's tables" - hand-written, pasted as-is. Runs in loop-3, once per
 * table page (script-1's table_pages), after DP-READ read that one page again with Merlin IDP's
 * tables on.
 *
 * DP-READ answers with its evidence for a one-page PDF: pages[0].blocks, the table blocks holding
 * rows of cells. Only the cells' text is kept, as rows, under the page's number in the whole
 * contract: CON-P keeps this in run storage, which refuses more than about 0.5 MB under one key,
 * and the page's words are already in its part file.
 *
 * Output: { n, tables: [ [ [cell, cell, ...], ...rows ], ...tables ] }. A page whose read found no
 * table gives tables [].
 */
var MAX_ROWS = 60, MAX_CELL = 300;

exports.tables = function (doc, n) {
  if (doc && doc.response && doc.response.pages) { doc = doc.response; }
  var pages = (doc && doc.pages) || [];
  var out = [];
  pages.forEach(function (p) {
    (p.blocks || []).forEach(function (b) {
      if (b.kind !== 'table' || !Array.isArray(b.table)) { return; }
      var rows = b.table.slice(0, MAX_ROWS).map(function (r) {
        return (r || []).map(function (c) { return String((c && c.text) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CELL); });
      }).filter(function (r) { return r.some(function (c) { return c; }); });
      if (rows.length) { out.push(rows); }
    });
  });
  return { n: Number(n), tables: out };
};

exports.step = function (input) {
  var page = input.page || {};
  var out = exports.tables(input.doc, page.n);
  // The file this page's table reading was saved to, for the app to keep and reuse.
  out.ocr_url = /^https:\/\//i.test(String(input.ocr_url || '')) ? String(input.ocr_url) : '';
  return out;
};
