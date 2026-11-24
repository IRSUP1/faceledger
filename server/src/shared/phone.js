// GENERATED from /shared/phone.js by scripts/sync-shared.js - edit the original.
/* Bangladesh phone numbers and SMS text helpers. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FLPhone = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const BN = '০১২৩৪৫৬৭৮৯';

  /** Normalise to 8801XXXXXXXXX (13 digits) or return null if not a valid BD mobile. */
  function normalizeBD(input) {
    if (!input) return null;
    let s = String(input).replace(/[০-৯]/g, (d) => String(BN.indexOf(d))).replace(/[^\d+]/g, '');
    if (s.startsWith('+')) s = s.slice(1);
    if (s.startsWith('00')) s = s.slice(2);
    if (/^01[3-9]\d{8}$/.test(s)) s = '88' + s;
    else if (/^1[3-9]\d{8}$/.test(s)) s = '880' + s;
    return /^8801[3-9]\d{8}$/.test(s) ? s : null;
  }

  /** Fill {placeholders}. Unknown placeholders are left as-is. */
  function fillTemplate(tpl, vars) {
    return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }

  /** SMS parts: GSM-7 160/153, Unicode (Bangla) 70/67 per part. */
  function smsParts(text) {
    const unicode = /[^\x00-\x7F]/.test(text);
    const len = [...text].length;
    const single = unicode ? 70 : 160, multi = unicode ? 67 : 153;
    return { unicode, length: len, parts: len <= single ? 1 : Math.ceil(len / multi) };
  }

  return { normalizeBD, fillTemplate, smsParts };
});
