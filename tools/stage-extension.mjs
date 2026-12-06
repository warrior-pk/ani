#!/usr/bin/env node
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const output = join(root, 'build');
mkdirSync(output, { recursive: true });

for (const path of ['manifest.json', 'icons', 'vendor']) {
  cpSync(join(root, path), join(output, path), { recursive: true });
}

for (const [directory, files] of Object.entries({
  popup: ['popup.html', 'popup.css', 'viewer.html', 'viewer.css', 'box.png'],
  offscreen: ['offscreen.html'],
})) {
  mkdirSync(join(output, directory), { recursive: true });
  for (const file of files) {
    cpSync(join(root, directory, file), join(output, directory, file));
  }
}
