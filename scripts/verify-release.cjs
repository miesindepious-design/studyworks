/**
 * scripts/verify-release.cjs
 *
 * Check the installer that was just built against the manifest the app will
 * actually read. Run it after `node scripts/make-release.mjs` and after the
 * manifest in `server/src/app.ts` has been updated, but before publishing —
 * the failure it catches is a signature that looks fine in a diff.
 *
 * Two decodes before anything is checked. Minisign ED signatures cover
 * blake2b-512 of the file, not the file, and both the `.sig` and the `pubkey`
 * are base64 of the whole minisign *text*. Stopping one decode early yields
 * `algorithm 'un'` and key id `7472757374656420` — ASCII "trusted " — which
 * reads as a corrupt signature rather than as a wrong parse.
 *
 * The negative control is not optional: the same check against the raw bytes
 * must fail. A verifier that answers true for both is checking nothing.
 *
 * Usage:
 *   node scripts/verify-release.cjs
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const root = path.resolve(__dirname, '..');
const version = require(path.join(root, 'src-tauri/tauri.conf.json')).version;
const exe = path.join(root, `src-tauri/target/release/bundle/nsis/StudyWorks_${version}_x64-setup.exe`);

// The manifest as served, not as built: this is the exact value the app reads.
const appTs = fs.readFileSync(path.join(root, 'server/src/app.ts'), 'utf8');
const block = appTs.slice(appTs.indexOf("'/api/releases/latest'"));
const sigB64 = /signature: "([^"]+)"/.exec(block)[1];
const manifestUrl = /url: "([^"]+)"/.exec(block)[1];
const pubB64 = require(path.join(root, 'src-tauri/tauri.conf.json')).plugins.updater.pubkey;

const text = (b64) => Buffer.from(b64, 'base64').toString('utf8');

// ── signature ───────────────────────────────────────────────────────────────
const sigText = text(sigB64);
const sigLines = sigText.split('\n');
if (!/^untrusted comment: signature from tauri secret key$/.test(sigLines[0])) {
  throw new Error('unexpected signature header: ' + sigLines[0]);
}
const blob = Buffer.from(sigLines[1], 'base64');
const algorithm = blob.subarray(0, 2).toString('latin1');
const keyId = blob.subarray(2, 10);
const sig = blob.subarray(10, 74);
if (algorithm !== 'ED') throw new Error('not a prehashed signature: ' + algorithm);
if (sig.length !== 64) throw new Error('bad signature length ' + sig.length);

// ── pubkey ──────────────────────────────────────────────────────────────────
const pubText = text(pubB64);
const pubBlob = Buffer.from(pubText.split('\n')[1], 'base64');
const pubAlgorithm = pubBlob.subarray(0, 2).toString('latin1');
const pubKeyId = pubBlob.subarray(2, 10);
const pub = pubBlob.subarray(10, 42);
if (pubAlgorithm !== 'Ed') throw new Error('unexpected pubkey algorithm: ' + pubAlgorithm);
if (!keyId.equals(pubKeyId)) throw new Error('key id mismatch: manifest ' + keyId.toString('hex') + ' vs conf ' + pubKeyId.toString('hex'));

// ── verify ──────────────────────────────────────────────────────────────────
const bytes = fs.readFileSync(exe);
const prehash = crypto.createHash('blake2b512').update(bytes).digest();
const key = crypto.createPublicKey({
  key: { kty: 'OKP', crv: 'Ed25519', x: pub.toString('base64url') },
  format: 'jwk',
});
const ok = crypto.verify(null, prehash, key, sig);

// Negative control: the same check against the raw bytes must fail. A verifier
// that answers true for both is not checking anything.
const wrong = crypto.verify(null, bytes, key, sig);

console.log('installer   ', (bytes.length / 1048576).toFixed(2) + ' MiB', path.basename(exe));
console.log('key id      ', keyId.toString('hex'));
console.log('algorithm   ', algorithm);
console.log('manifest url', manifestUrl);
console.log('prehashed   ', ok ? 'VALID' : 'INVALID');
console.log('raw bytes   ', wrong ? 'VALID (control broken!)' : 'rejected as expected');

process.exit(ok && !wrong ? 0 : 1);
