// GENERATED from /shared/vault-crypto.js by scripts/sync-shared.js - edit the original.
/*
 * vault-crypto — optional at-rest encryption for the offline edition.
 *
 * A random 32-byte data key encrypts the database (AES-256-GCM). The data key itself is wrapped
 * twice: once under a key derived from the shopkeeper's passcode, once under a key derived from a
 * one-time recovery code. Either secret unlocks the data key, so a forgotten passcode is not a
 * total loss. Only the wrapped keys and salts are stored in the clear; the passcode and recovery
 * code are never stored. Uses WebCrypto (SubtleCrypto), available in browsers and Node 20+.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VaultCrypto = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const subtle = (globalThis.crypto && globalThis.crypto.subtle) || null;
  const getRandom = (n) => { const a = new Uint8Array(n); globalThis.crypto.getRandomValues(a); return a; };
  const ITER = 210000;

  const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const enc = new TextEncoder();

  // Crockford-ish base32, no ambiguous letters, grouped for easy reading/typing.
  const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  function randomRecoveryCode() {
    const r = getRandom(20);
    let out = '';
    for (let i = 0; i < 20; i++) { out += ALPHA[r[i] % ALPHA.length]; if (i % 4 === 3 && i < 19) out += '-'; }
    return out; // e.g. ABCD-EF23-...
  }
  const normSecret = (s) => String(s || '').trim();

  async function deriveKey(secret, salt) {
    const base = await subtle.importKey('raw', enc.encode(normSecret(secret)), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function aesEncrypt(key, bytes) {
    const iv = getRandom(12);
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function aesDecrypt(key, blob) {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ct));
    return new Uint8Array(pt);
  }
  async function keyFromRaw(raw) { return subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']); } // extractable so the passcode can be changed without re-entering data

  /** Create a fresh vault protected by `passcode`. Returns { vault, recoveryCode, dataKey }. */
  async function createVault(passcode) {
    if (normSecret(passcode).length < 4) throw new Error('passcode too short');
    const dataRaw = getRandom(32);
    const recoveryCode = randomRecoveryCode();
    const salt = getRandom(16), recSalt = getRandom(16);
    const passKey = await deriveKey(passcode, salt), recKey = await deriveKey(recoveryCode, recSalt);
    const wrapPass = await aesEncrypt(passKey, dataRaw), wrapRec = await aesEncrypt(recKey, dataRaw);
    return { vault: { v: 1, salt: b64(salt), recSalt: b64(recSalt), wrapPass, wrapRec }, recoveryCode, dataKey: await keyFromRaw(dataRaw) };
  }

  /** Unlock with either the passcode or the recovery code. Returns an AES key, or throws 'bad_secret'. */
  async function unlock(vault, secret) {
    try { const k = await deriveKey(secret, unb64(vault.salt)); return await keyFromRaw(await aesDecrypt(k, vault.wrapPass)); } catch (e) { /* try recovery */ }
    try { const k = await deriveKey(secret, unb64(vault.recSalt)); return await keyFromRaw(await aesDecrypt(k, vault.wrapRec)); } catch (e) { const err = new Error('bad_secret'); err.code = 'bad_secret'; throw err; }
  }

  /** Change the passcode, keeping the same data key and recovery code. Needs the current data key. */
  async function changePasscode(vault, dataKey, newPasscode) {
    if (normSecret(newPasscode).length < 4) throw new Error('passcode too short');
    const raw = new Uint8Array(await subtle.exportKey('raw', dataKey).catch(() => { throw new Error('data key not exportable'); }));
    const salt = getRandom(16);
    const passKey = await deriveKey(newPasscode, salt);
    return { ...vault, salt: b64(salt), wrapPass: await aesEncrypt(passKey, raw) };
  }

  async function encryptBytes(dataKey, bytes) { const e = await aesEncrypt(dataKey, bytes); return { iv: e.iv, ct: e.ct }; }
  async function decryptBytes(dataKey, blob) { return aesDecrypt(dataKey, blob); }

  return { supported: !!subtle, randomRecoveryCode, createVault, unlock, changePasscode, encryptBytes, decryptBytes };
});
