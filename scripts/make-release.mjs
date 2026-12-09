/**
 * scripts/make-release.mjs
 *
 * Run after `npm run tauri:build` to:
 *   1. Collect the signature tauri wrote for the NSIS installer
 *   2. Update releases/latest.json with the new version + signature
 *   3. Print what to upload to GitHub Releases
 *
 * Usage:
 *   node scripts/make-release.mjs
 *
 * The build must have had TAURI_SIGNING_PRIVATE_KEY exported, or there is no
 * .sig to collect. Remember to update the matching endpoint in
 * server/src/app.ts — that is the one the updater actually reads.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root  = resolve(__dir, '..');

// No key is read here. Signing happens in `tauri build`, which needs
// TAURI_SIGNING_PRIVATE_KEY exported in its own environment; this script only
// collects what that build left behind.

// ── Read the current version from tauri.conf.json ────────────────────────────
const tauriConf  = JSON.parse(readFileSync(resolve(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version    = tauriConf.version;
const exePath    = resolve(root, `src-tauri/target/release/bundle/nsis/StudyWorks_${version}_x64-setup.exe`);

if (!existsSync(exePath)) {
  console.error(`❌  Installer not found: ${exePath}`);
  console.error('    Run `npm run tauri:build` first.');
  process.exit(1);
}

// ── Take the signature tauri already produced ────────────────────────────────
// `tauri build` writes `<installer>.sig` next to the installer, and that file is
// the minisign text encoded as base64 — which is exactly what the updater's
// `verify_signature()` expects in the manifest: it base64-decodes the field,
// then decodes the four lines as minisign.
//
// Do NOT sign the bytes here. Signing raw bytes produces a plain Ed25519
// signature with no comment lines, no trusted comment and no algorithm marker,
// and the updater rejects it — while looking perfectly valid in a diff. The
// real signature is ED (prehashed): it covers blake2b-512 of the file, which is
// why verifying it against the raw bytes reports false for a good build.
const sigPath = `${exePath}.sig`;

if (!existsSync(sigPath)) {
  console.error(`❌  Signature not found: ${sigPath}`);
  console.error('    `tauri build` writes it when TAURI_SIGNING_PRIVATE_KEY is exported.');
  console.error('    Export the key (strip the CR — .env is CRLF) and rebuild.');
  process.exit(1);
}

const signature = readFileSync(sigPath, 'utf8').trim();

if (!Buffer.from(signature, 'base64').toString('utf8').startsWith('untrusted comment: ')) {
  console.error('❌  The .sig file does not decode to a minisign signature.');
  process.exit(1);
}

// ── Update releases/latest.json ──────────────────────────────────────────────
const releaseFile = resolve(root, 'releases/latest.json');
const existing    = JSON.parse(readFileSync(releaseFile, 'utf8'));

const updated = {
  ...existing,
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: `https://github.com/miesindepious-design/studyworks/releases/download/v${version}/StudyWorks_${version}_x64-setup.exe`,
    },
  },
};

writeFileSync(releaseFile, JSON.stringify(updated, null, 2) + '\n', 'utf8');

console.log(`\n✅  Release v${version} prepared.\n`);
console.log('Next steps:');
console.log(`  1. git add releases/latest.json && git commit -m "release: v${version}" && git push`);
console.log(`  2. Go to github.com/miesindepious-design/studyworks/releases/new`);
console.log(`  3. Tag: v${version}`);
console.log(`  4. Upload:  src-tauri/target/release/bundle/nsis/StudyWorks_${version}_x64-setup.exe`);
console.log(`             src-tauri/target/release/bundle/msi/StudyWorks_${version}_x64_en-US.msi`);
console.log(`  5. Publish the release.\n`);
console.log('Existing users will see the update banner next time they open the app.');
