import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
execFileSync(process.execPath, ['scripts/prepare-deployment.mjs'], { cwd: root });
const files = fs.readdirSync(output, { recursive: true }).filter(p => fs.statSync(path.join(output, p)).isFile());
assert(files.length > 50);
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json')));
assert.equal(config.outputDirectory, 'dist');
assert.equal(config.buildCommand, 'node scripts/prepare-deployment.mjs');
// Privacy comes from the output allowlist, not an unsupported deployment flag.
assert.deepEqual(Object.keys(config).sort(), ['$schema', 'buildCommand', 'framework', 'installCommand', 'outputDirectory'].sort());
assert.equal(config.framework, null);
assert.equal(config.installCommand, '');
for (const relative of files) {
  assert(!/(^|\/)(tests|fixtures|docs|scripts|\.git|node_modules)(\/|$)/.test(relative), relative);
  assert(!/\.(swift|md|py|bellsync|bellsyncdisplay)$/.test(relative), relative);
  assert.deepEqual(fs.readFileSync(path.join(output, relative)), fs.readFileSync(path.join(root, relative)), relative);
  if (!/\.(mjs|js|html|css)$/.test(relative)) continue;
  const source = fs.readFileSync(path.join(output, relative), 'utf8');
  // Check literal relative runtime dependencies, including lazy imports/CSS.
  for (const match of source.matchAll(/["'](\.{1,2}\/[^"'`$]+\.(?:mjs|js|css|png|json)(?:\?[^"']*)?)["']/g)) {
    // Rendered image URLs and fetch paths resolve from the document; module
    // imports and the lazy stylesheet resolve from their owning module.
    const base = /\.(png|json)(?:\?|$)/.test(match[1]) ? output : path.join(output, path.dirname(relative));
    assert(fs.existsSync(path.resolve(base, match[1].split('?')[0])), `${relative}: ${match[1]}`);
  }
}
for (const school of ['rmhs', 'walton', 'wshs', 'wmhs', 'gms', 'doyle', 'woodville', 'ferryway']) {
  assert(fs.existsSync(path.join(output, 'public/builtins', school)), school);
}
assert(fs.existsSync(path.join(output, 'agenda/bootstrap.mjs')));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/synthetic-preschool-v2.json')));
assert.equal(fixture.schoolProfileID, 'synthetic-preschool');
assert.match(fixture.schoolDefinitionSnapshot.displayName, /Synthetic/);
console.log(`PASS deployment privacy: ${files.length} byte-identical runtime files; dependencies present; development files excluded.`);
