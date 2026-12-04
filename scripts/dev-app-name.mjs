// In development Gitwerk runs inside node_modules/electron/dist/Electron.app, so macOS shows
// "Electron" in the menu bar, the Dock and the app switcher. This renames that bundle to
// "Gitwerk" (and re-signs it ad hoc, since Info.plist is part of the signature).
// Runs after `npm install` and before `npm run dev`; does nothing outside macOS or if done already.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const NAME = 'Gitwerk'

if (process.platform !== 'darwin') process.exit(0)

let app
try {
  const require = createRequire(import.meta.url)
  app = join(dirname(require.resolve('electron/package.json')), 'dist', 'Electron.app')
} catch {
  process.exit(0)
}
const plist = join(app, 'Contents', 'Info.plist')
if (!existsSync(plist)) process.exit(0)

const read = (key) => {
  try {
    return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

if (read('CFBundleName') === NAME && read('CFBundleDisplayName') === NAME) process.exit(0)

for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
  execFileSync('/usr/bin/plutil', ['-replace', key, '-string', NAME, plist])
}
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' })
// let Launch Services pick up the new name
execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app], { stdio: 'ignore' })
console.log(`Electron.app für die Entwicklung in „${NAME}“ umbenannt.`)
