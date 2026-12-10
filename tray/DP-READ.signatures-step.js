/**
 * Carries the recogniser's signature regions out to the caller.
 *
 * THESE WERE ALREADY BEING PAID FOR AND THROWN AWAY. merlin-idp-1 has always run with
 * `signatures: true`, and the connector has always returned a boxed, confidence-scored
 * region per signature. script-1 reads `pages` and `tables` from that response and nothing
 * else, so the regions were computed on every document this engine has ever read and
 * discarded before anyone saw them.
 *
 * That matters because the alternative on the table was a second vision model with its own
 * key, its own bill and its own failure mode, for a strictly larger version of this answer.
 * This costs nothing and is already authenticated.
 *
 * WHAT IT IS NOT. A signature is one kind of handwriting and not the general case: biro in a
 * margin, a struck-through figure with a corrected total written beside it, a hand-filled
 * form field. Those are the cases that actually move the numbers - the corpus reads
 * handwriting 12 points below print - and nothing here detects them. So the regions are
 * emitted as what they are, `kind: signature`, rather than as a `handwritten` verdict the
 * engine cannot support. A caller can refuse to auto-approve a signature region today; it
 * still cannot be told which figures were written over.
 *
 * THIS RETURN LIST IS THE RESPONSE, so every contract field must be named here. formFields
 * (1.3.0) was added in script-1 and silently dropped by this step for one execution -
 * an explicit passthrough forgets by omission, which is worth remembering when the next
 * field is added.
 */
exports.step = function (input) {
  var doc = input.doc || {};
  // Signatures are absent when the caller asked for tables only.
  var raw = input.sigs !== undefined ? input.sigs : (input.idp || {}).signatures;
  var list = Array.isArray(raw) ? raw : (raw ? [raw] : []);

  var regions = list.map(function (s) {
    var b = s && s.bounding_box;
    if (!b) { return null; }
    return {
      page: Number(s.pageNumber) || 1,
      box: { top: b.top, left: b.left, width: b.width, height: b.height },
      kind: 'signature',
      // Merlin reports confidence as a percentage everywhere else in this response, and
      // script-1 divides by 100 for the same reason: a caller comparing a region's
      // confidence against a word's must not be comparing 0.94 with 94.
      confidence: typeof s.confidence === 'number' ? s.confidence / 100 : null
    };
  }).filter(function (r) {
    // A zero-area region marks nothing and a page-sized one marks everything. Both are the
    // recogniser declining to answer, in a shape that would otherwise be believed.
    return r && r.box.width > 0 && r.box.height > 0
      && !(r.box.width > 0.95 && r.box.height > 0.95);
  });

  return {
    contractVersion: doc.contractVersion,
    engine: doc.engine,
    documentId: doc.documentId || null,
    pages: doc.pages || [],
    boundaries: doc.boundaries || [],
    handwritingRegions: regions,
    formFields: doc.formFields || [],
    tookMs: doc.tookMs,
    warnings: doc.warnings || []
  };
};
