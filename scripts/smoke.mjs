import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';

const buildDir = 'static/ui/build';
const html = readFileSync(join(buildDir, 'index.html'), 'utf8');
if (!html.includes('id="root"')) {
  throw new Error('Forge UI build is missing the root element.');
}

const assets = walk(join(buildDir, 'assets')).filter((file) => file.endsWith('.js'));
const leaked = [];
for (const file of assets) {
  const source = readFileSync(file, 'utf8');
  if (source.includes('PAY-214') || source.includes('Auth token rotation')) leaked.push(file);
}
if (leaked.length > 0) {
  throw new Error(`Production UI bundle contains fixture copy: ${leaked.join(', ')}`);
}

const manifest = yaml.load(readFileSync('manifest.yml', 'utf8'));
if (manifest.app?.id !== 'ari:cloud:ecosystem::app/6e53dcc7-4242-4911-bd15-cf574d17aa69') {
  throw new Error('manifest.yml must carry the registered Forge app id.');
}
if (!statSync(join(buildDir, 'icons/shipgate.svg')).isFile()) {
  throw new Error('ShipGate icon was not copied into the Forge resource.');
}

console.log(`smoke ok: ${assets.length} js assets, fixture strings absent, manifest has the registered app id`);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
