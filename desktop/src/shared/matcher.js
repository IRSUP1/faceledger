// GENERATED from /shared/matcher.js by scripts/sync-shared.js - edit the original.
/*
 * Face matching that is safer than a plain nearest-neighbour:
 *  - a match needs distance below the threshold AND a clear margin over the
 *    next-closest *different* customer (avoids confusing look-alikes / siblings)
 *  - a TemporalVoter requires the same answer over several frames before the UI
 *    believes it, so one bad frame never shows the wrong person's account.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FLMatcher = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function distance(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
    return Math.sqrt(s);
  }

  class FaceIndex {
    constructor() { this.entries = []; } // {id, vec: Float32Array}
    static from(customers) {
      const idx = new FaceIndex();
      for (const c of customers) {
        if (c.deleted || !Array.isArray(c.descriptors)) continue;
        for (const d of c.descriptors) if (Array.isArray(d) && d.length === 128) idx.entries.push({ id: c.id, vec: Float32Array.from(d) });
      }
      return idx;
    }
    get size() { return this.entries.length; }

    /**
     * @returns {{id:string|null, distance:number, second:number, ambiguous:boolean}}
     */
    match(desc, { threshold = 0.5, margin = 0.04 } = {}) {
      const best = new Map(); // customer -> min distance
      for (const e of this.entries) {
        const d = distance(desc, e.vec);
        const cur = best.get(e.id);
        if (cur === undefined || d < cur) best.set(e.id, d);
      }
      let b1 = { id: null, d: Infinity }, b2 = Infinity;
      for (const [id, d] of best) {
        if (d < b1.d) { b2 = b1.d; b1 = { id, d }; }
        else if (d < b2) b2 = d;
      }
      if (b1.id === null || b1.d >= threshold) return { id: null, distance: b1.d, second: b2, ambiguous: false };
      if (b2 - b1.d < margin) return { id: null, distance: b1.d, second: b2, ambiguous: true };
      return { id: b1.id, distance: b1.d, second: b2, ambiguous: false };
    }
  }

  /** Majority vote over a sliding window of frames for one camera. */
  class TemporalVoter {
    constructor({ window = 5, need = 3 } = {}) { this.window = window; this.need = need; this.hist = []; }
    push(label) { // label: customer id, 'unknown', or null (no face)
      this.hist.push(label);
      if (this.hist.length > this.window) this.hist.shift();
      const counts = new Map();
      for (const l of this.hist) if (l) counts.set(l, (counts.get(l) || 0) + 1);
      let top = null, n = 0;
      for (const [l, c] of counts) if (c > n) { top = l; n = c; }
      return n >= this.need ? top : null;
    }
    reset() { this.hist = []; }
  }

  /**
   * Is a detected face good enough to *enroll*? Recognition is more forgiving,
   * but saving a blurry/side/small face would poison future matches.
   * box: {width,height}, score: detector confidence, landmarks: 68 points [{x,y}]
   */
  function enrollmentQuality({ box, score, landmarks, frameWidth }) {
    const reasons = [];
    if (box.width < 90 || box.height < 90) reasons.push('too_small');
    if (score < 0.75) reasons.push('low_confidence');
    if (landmarks && landmarks.length >= 68) {
      // yaw estimate: nose tip relative to eye centres
      const eyeL = avg(landmarks.slice(36, 42)), eyeR = avg(landmarks.slice(42, 48)), nose = landmarks[30];
      const eyeDist = Math.abs(eyeR.x - eyeL.x) || 1;
      const mid = (eyeL.x + eyeR.x) / 2;
      const yaw = (nose.x - mid) / eyeDist; // ~0 when frontal
      const roll = Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) * 180 / Math.PI;
      if (Math.abs(yaw) > 0.35) reasons.push('turned_away');
      if (Math.abs(roll) > 20) reasons.push('tilted');
    }
    if (frameWidth && (box.x < 2 || box.x + box.width > frameWidth - 2)) reasons.push('cut_off');
    return { ok: reasons.length === 0, reasons };
  }
  function avg(pts) { let x = 0, y = 0; for (const p of pts) { x += p.x; y += p.y; } return { x: x / pts.length, y: y / pts.length }; }

  /** Keep a diverse set of at most `max` descriptors: drop the one closest to the others. */
  function pruneDescriptors(list, max = 12) {
    const out = list.slice();
    while (out.length > max) {
      let worst = 0, worstScore = Infinity;
      for (let i = 0; i < out.length; i++) {
        let nearest = Infinity;
        for (let j = 0; j < out.length; j++) if (i !== j) nearest = Math.min(nearest, distance(out[i], out[j]));
        if (nearest < worstScore) { worstScore = nearest; worst = i; }
      }
      out.splice(worst, 1);
    }
    return out;
  }

  return { distance, FaceIndex, TemporalVoter, enrollmentQuality, pruneDescriptors };
});
