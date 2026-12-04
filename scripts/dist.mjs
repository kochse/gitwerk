#!/usr/bin/env node
// Lokaler Build ohne Upload: `npm run dist` (nach `electron-vite build`).
//
// Unter macOS wird mit dem Zertifikat „Apple Development“ aus dem Schlüsselbund signiert,
// damit die App eine Team ID trägt und die Hardened Runtime das Electron Framework lädt.
// CSC_NAME wählt ein anderes Zertifikat (Teil des Namens genügt). Notarisierung ist bei
// lokalen Builds ausgeschaltet, ebenso der Zeitstempel (eine Anfrage an Apple pro Datei);
// beides macht nur `npm run release` mit Developer ID.
// Weitere Argumente gehen an electron-builder, z. B. `npm run dist -- --dir`.
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const args = ['--publish', 'never', ...process.argv.slice(2)]
const env = { ...process.env }

if (process.platform === 'darwin') {
  const name = (env.CSC_NAME ?? 'Apple Development').trim()
  let identities = ''
  try {
    identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
  } catch {
    // no keychain access: the check below reports it
  }
  const match = identities.split('\n').find((l) => l.includes(`"`) && l.includes(name))
  if (!match) {
    console.error(
      `Kein gültiges Signier-Zertifikat „${name}“ im Schlüsselbund gefunden (security find-identity -v -p codesigning).\n` +
        'Lege es in Xcode unter Settings → Accounts an oder setze CSC_NAME auf ein vorhandenes Zertifikat.',
    )
    process.exit(1)
  }
  console.log(`▸ Signiere mit ${match.slice(match.indexOf('"')).trim()}`)
  env.CSC_NAME = name
  // the keychain identity, not a .p12 file from the environment
  delete env.CSC_LINK
  delete env.CSC_KEY_PASSWORD
  // A secure timestamp needs one request to Apple per signed file (hundreds in Electron) and
  // only matters for notarized builds: local builds sign without it.
  args.push('-c.mac.notarize=false', '-c.mac.timestamp=none')
}

const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve('electron-builder/package.json')), 'cli.js')
const r = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit', env })
process.exit(r.status ?? 1)
