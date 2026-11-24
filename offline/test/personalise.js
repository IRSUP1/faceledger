'use strict';
// Test helper: personalise the template the same way the Key Generator does (visible seller line + hidden key copy).
const fs = require('fs');
const path = require('path');
const nacl = require('../../desktop/node_modules/tweetnacl');

const guardSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'guard.js'), 'utf8');
const SLOT = /const SLOT = '([^']+)'/.exec(guardSrc)[1];
const MASK = JSON.parse(/const MASK = (\[[^\]]+\])/.exec(guardSrc)[1].replace(/0x([0-9a-f]+)/gi, (m, h) => String(parseInt(h, 16))));

function personalise(templatePath, outPath, { trialDays = 0, name = 'Test Seller', phone = '01700000000', keyPair } = {}) {
  const kp = keyPair || nacl.sign.keyPair();
  const html = fs.readFileSync(templatePath, 'utf8');
  const seller = JSON.stringify({ publicKey: Buffer.from(kp.publicKey).toString('base64'), name, phone, trialDays });
  const slot = Array.from(kp.publicKey, (b, i) => (b ^ MASK[i]).toString(16).padStart(2, '0')).join('') + Math.min(255, trialDays).toString(16).padStart(2, '0');
  const out = html.replace('window.FL_SELLER = null; /*__FL_SELLER__*/', () => `window.FL_SELLER = ${seller}; /*__FL_SELLER__*/`).replace(SLOT, () => slot);
  if (out === html || out.includes(SLOT)) throw new Error('personalise: markers not found');
  fs.writeFileSync(outPath, out);
  return kp;
}
module.exports = { personalise };
