/**
 * Turns one recogniser's output into the shape every caller sees.
 *
 * THIS STEP IS THE SWAP POINT. Everything above it is Merlin-specific; everything below and
 * downstream is not. When a self-hosted detection and recognition pair replaces Merlin, this
 * script is what changes, and no caller notices. That is the entire reason the normalising
 * is a step of its own rather than folded into whatever asked for the document.
 *
 * IT KNOWS NOTHING ABOUT DOCUMENTS. No field names, no regexes for anybody's form codes, no
 * idea what a claim or a patient is. An earlier build put exactly those things in its reader
 * and ended up with one manufacturer's vocabulary wired through the middle of a component
 * three other applications wanted to use. The rule here is that this file could be handed a
 * lease, an invoice or a lab report and behave identically.
 *
 * PAGES ARRIVE DUPLICATED from this connector - a 2-page PDF comes back as four page objects
 * numbered 1,2,1,2 - so they are de-duplicated on page number plus line count before
 * anything else looks at them.
 *
 * EVERY WORD KEEPS ITS BOX, and that is not decoration. A value without the region it came
 * from cannot be checked against the page, and confidence will not save you: an earlier
 * build auto-approved a five-digit ZIP read at 99% that belonged to the prescriber rather
 * than the patient. Perfectly legible, entirely wrong, and only its position could tell.
 *
 * FORM PAIRS AND SIGNATURES PASS THROUGH AS EVIDENCE, added in 1.3.0 after the first real
 * caller was rewired onto this contract and its extraction turned out to lean on the
 * recogniser's form output - which the contract had silently dropped. The engine still
 * decides nothing: 'Zip Code sat next to 43214' is a fact about the page. A value that is
 * EMPTY but BOXED is kept, not dropped: an empty box beside a label is how a tick box
 * presents, and dropping it silently erased every tick box from the evidence.
 *
 * `calibrated` is left null here on purpose. This step has no way to know what a confidence
 * of 0.9 has historically meant - that comes from corrections, and lives in the service that
 * collects them. Emitting a plausible-looking number would be worse than emitting nothing,
 * because thresholds would get set against it.
 */
exports.step = function (input) {
  // Merlin's whole response arrives as `idp`: an output the caller turned off (tables, form_items,
  // signatures) is simply absent, and a variable pointing at an absent output fails the step.
  var idp = input.idp || {};
  if (input.pages === undefined) { input.pages = idp.pages; }
  if (input.tables === undefined) { input.tables = idp.tables; }
  if (input.formItems === undefined) { input.formItems = idp.form_items; }
  if (input.signatures === undefined) { input.signatures = idp.signatures; }
  var t = input.t || {};
  var d = (t.data && typeof t.data === 'object') ? t.data : t;
  var started = Date.now();
  var warnings = [];

  var seen = {}, pages = [], duplicates = 0;
  (input.pages || []).forEach(function (p) {
    var key = p.number + ':' + ((p.lines || []).length);
    if (seen[key]) { duplicates++; return; }
    seen[key] = true;
    pages.push(p);
  });
  if (duplicates) {
    warnings.push(duplicates + ' duplicate page object(s) dropped; the recogniser returns '
      + 'each page more than once.');
  }

  function box(b) {
    if (!b) { return null; }
    return { top: b.top, left: b.left, width: b.width, height: b.height };
  }

  function conf(c) {
    return typeof c === 'number' ? c / 100 : null;
  }

  var tableList = Array.isArray(input.tables) ? input.tables
                : (input.tables ? [input.tables] : []);

  var outPages = pages.map(function (p) {
    var lines = [];
    (p.lines || []).forEach(function (line) {
      var items = (line.items || []).filter(function (it) {
        return String(it.text || '').trim();
      });
      if (!items.length) { return; }

      var words = items.map(function (it) {
        return {
          text: it.text,
          box: box(it.bounding_box),
          confidence: conf(it.confidence),
          calibrated: null,
          handwritten: null
        };
      });

      var boxed = words.filter(function (w) { return w.box; });
      var lineBox = null;
      if (boxed.length) {
        var top = Math.min.apply(null, boxed.map(function (w) { return w.box.top; }));
        var left = Math.min.apply(null, boxed.map(function (w) { return w.box.left; }));
        var right = Math.max.apply(null, boxed.map(function (w) { return w.box.left + w.box.width; }));
        var bottom = Math.max.apply(null, boxed.map(function (w) { return w.box.top + w.box.height; }));
        lineBox = { top: top, left: left, width: right - left, height: bottom - top };
      }

      lines.push({
        text: words.map(function (w) { return w.text; }).join(' '),
        box: lineBox,
        words: words
      });
    });

    var blocks = [];
    if (lines.length) {
      blocks.push({ kind: 'text', box: null, lines: lines });
    }

    tableList.forEach(function (tbl) {
      if (!tbl || (tbl.pageNumber && tbl.pageNumber !== p.number)) { return; }
      var rows = (tbl.rows || []).map(function (r) {
        return (r.cells || []).map(function (c) {
          return {
            box: box(c.bounding_box),
            text: String(c.text || '').trim(),
            rowSpan: c.rowSpan || 1,
            colSpan: c.colSpan || 1
          };
        });
      });
      if (rows.length) {
        blocks.push({ kind: 'table', box: box(tbl.bounding_box), lines: [], table: rows });
      }
    });

    return {
      number: p.number,
      width: p.width || null,
      height: p.height || null,
      blocks: blocks,
      preprocessing: [],
      rotation: 0
    };
  });

  if (!outPages.length) {
    warnings.push('The recogniser returned no pages. The file may not be a document.');
  }

  // Printed form key/value pairs, verbatim as evidence. Document-level because this
  // recogniser does not say which page a pair came from; the boxes still say where.
  var formFields = [];
  (Array.isArray(input.formItems) ? input.formItems : []).forEach(function (f) {
    if (!f || !f.key || !String(f.key.text || '').trim()) { return; }
    var vText = f.value ? String(f.value.text === undefined || f.value.text === null ? '' : f.value.text).trim() : '';
    var vBox = f.value ? box(f.value.bounding_box) : null;
    formFields.push({
      key: {
        text: String(f.key.text).trim(),
        box: box(f.key.bounding_box),
        confidence: conf(f.key.confidence !== undefined ? f.key.confidence : f.confidence)
      },
      value: (vText || vBox)
        ? {
            text: vText,
            box: vBox,
            confidence: conf(f.value.confidence !== undefined ? f.value.confidence : f.confidence)
          }
        : null,
      page: (typeof f.pageNumber === 'number' && f.pageNumber >= 1) ? f.pageNumber : null
    });
  });

  // Signature marks, the one kind of handwriting this recogniser reports on its own.
  var handwritingRegions = [];
  (Array.isArray(input.signatures) ? input.signatures : []).forEach(function (s) {
    if (!s || !s.bounding_box) { return; }
    handwritingRegions.push({
      page: (typeof s.pageNumber === 'number' && s.pageNumber >= 1) ? s.pageNumber : 1,
      box: box(s.bounding_box),
      kind: 'signature',
      confidence: conf(s.confidence)
    });
  });

  return {
    contractVersion: '1.3.0',
    engine: { recogniser: 'merlin-idp', version: '1.0' },
    documentId: d.document_id || d.documentId || null,
    pages: outPages,
    boundaries: [],
    handwritingRegions: handwritingRegions,
    formFields: formFields,
    tookMs: Date.now() - started,
    warnings: warnings
  };
};