// GENERATED from /shared/money.js by scripts/sync-shared.js - edit the original.
/*
 * Money is always stored as integer paisa (1 taka = 100 paisa) so totals never
 * drift because of floating-point rounding. Only the UI converts to decimals.
 * UMD: works with require() in Node/Electron main and as window.FLMoney in the renderer.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FLMoney = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_PAISA = 100000000000; // 1,000,000,000 taka hard ceiling for any single value

  /** Parse user input ("1,250.5", 1250.5, "১২৫০") into integer paisa. Returns NaN when invalid. */
  function toPaisa(input) {
    if (typeof input === 'number') {
      if (!isFinite(input)) return NaN;
      return Math.round(input * 100);
    }
    if (typeof input !== 'string') return NaN;
    const s = bnToAsciiDigits(input).replace(/[,\s৳$]/g, '').trim();
    if (s === '') return 0;
    if (!/^-?\d+(\.\d{0,2})?$/.test(s)) {
      // allow more decimals but round
      if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    }
    const n = Number(s);
    return isFinite(n) ? Math.round(n * 100) : NaN;
  }

  function fromPaisa(p) {
    return (p || 0) / 100;
  }

  function isValidPaisa(p, { allowNegative = false } = {}) {
    return Number.isInteger(p) && Math.abs(p) <= MAX_PAISA && (allowNegative || p >= 0);
  }

  /** Parse quantity; supports up to 3 decimals (e.g. 1.25 kg). */
  function toQty(input) {
    const s = typeof input === 'number' ? String(input) : bnToAsciiDigits(String(input || '')).trim();
    if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN;
    const n = Number(s);
    return n > 0 && n <= 1000000 ? n : NaN;
  }

  /** Line total in paisa for qty × unit price (paisa). */
  function lineTotal(qty, unitPaisa) {
    return Math.round(qty * unitPaisa);
  }

  function sumItems(items) {
    return items.reduce((s, it) => s + lineTotal(it.qty, it.price), 0);
  }

  const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
  function bnToAsciiDigits(s) {
    return String(s).replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  }
  function asciiToBnDigits(s) {
    return String(s).replace(/[0-9]/g, (d) => BN_DIGITS[+d]);
  }

  /** Format paisa for display. lang 'bn' uses Bangla digits and South-Asian grouping. */
  function format(paisa, { lang = 'en', symbol = '৳' } = {}) {
    const neg = paisa < 0;
    const abs = Math.abs(paisa || 0);
    const whole = Math.floor(abs / 100);
    const frac = abs % 100;
    let str = groupIndian(String(whole));
    if (frac) str += '.' + String(frac).padStart(2, '0');
    if (lang === 'bn') str = asciiToBnDigits(str);
    return (neg ? '−' : '') + (symbol ? symbol + ' ' : '') + str;
  }

  // 12,34,567 grouping used in Bangladesh/India
  function groupIndian(digits) {
    if (digits.length <= 3) return digits;
    const last3 = digits.slice(-3);
    let rest = digits.slice(0, -3);
    const parts = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    return parts.join(',') + ',' + last3;
  }

  /** Plain decimal string for input fields, e.g. 125050 -> "1250.5" */
  function toInputString(paisa) {
    return String((paisa || 0) / 100);
  }

  // Amount in words, Indian numbering (hundred / thousand / lakh / crore), for receipts.
  const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function twoWords(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
  function enWords(num) {
    num = Math.floor(num);
    if (num === 0) return 'Zero';
    const parts = [];
    const crore = Math.floor(num / 10000000); num %= 10000000;
    const lakh = Math.floor(num / 100000); num %= 100000;
    const thou = Math.floor(num / 1000); num %= 1000;
    const hund = Math.floor(num / 100); num %= 100;
    if (crore) parts.push(enWords(crore) + ' Crore');
    if (lakh) parts.push(twoWords(lakh) + ' Lakh');
    if (thou) parts.push(twoWords(thou) + ' Thousand');
    if (hund) parts.push(ONES[hund] + ' Hundred');
    if (num) parts.push(twoWords(num));
    return parts.join(' ');
  }
  /** "One Hundred Eighty Taka only" (+ "and NN Poisha" when there are paisa). */
  function toWords(paisa) {
    const p = Math.max(0, Math.round(paisa));
    const taka = Math.floor(p / 100), poisha = p % 100;
    return enWords(taka) + ' Taka' + (poisha ? ' and ' + twoWords(poisha) + ' Poisha' : '') + ' only';
  }

  return { toPaisa, fromPaisa, isValidPaisa, toQty, lineTotal, sumItems, format, toInputString, toWords, bnToAsciiDigits, asciiToBnDigits, MAX_PAISA };
});
