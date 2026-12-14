// Static packaging only: never publish the repository root.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = path.join(root, 'dist');
const runtime = [
  'quick-timer-school.mjs', 'quick-timer.mjs', 'quick-timer-model.mjs', 'quick-timer.css',
  'index.html', 'app.js', 'styles.css', 'display-core.mjs', 'native-v2.mjs',
  'portable-snapshot.mjs', 'profile-store.mjs', 'schedule-presentation.mjs',
  'school-setup.mjs', 'timing-overrides.mjs', 'wshs-source.mjs', 'wshs.mjs',
  'agenda/bootstrap.mjs', 'agenda/feature-flag.mjs', 'agenda/context.mjs',
  'agenda/classroom-model.mjs', 'agenda/classroom-sequence.mjs',
  'agenda/classroom-presentation.mjs', 'agenda/classroom-sound.mjs',
  'agenda/classroom-preview.mjs', 'agenda/classroom-preview.css',
  'agenda/classroom-planning.mjs', 'agenda/classroom-planning-ui.mjs',
  'agenda/classroom-backup.mjs', 'agenda/classroom-backup-ui.mjs',
  'public/assets/bellsync-display-icon.png', 'public/samples/classroom-demo.json'
];
// School assets are the only directory-based allowlist. Documentation and
// source extracts are deliberately excluded, including those beside JSON data.
function schoolAssets(directory) {
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) schoolAssets(relative);
    else if (entry.isFile() && entry.name.endsWith('.json')) runtime.push(relative);
  }
}
schoolAssets('public/builtins');
fs.rmSync(destination, { recursive: true, force: true });
for (const relative of runtime) {
  const source = path.join(root, relative);
  if (!fs.lstatSync(source).isFile()) throw new Error(`Not a regular runtime file: ${relative}`);
  const target = path.join(destination, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}
console.log(`Packaged ${runtime.length} runtime files; tests and development files excluded.`);
