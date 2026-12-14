/** Copies the static page files next to the compiled scripts (run after `tsc -p tsconfig.web.json`). */
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = join(root, 'dist', 'web');
mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'chat.css']) {
  copyFileSync(join(root, 'src', 'web', file), join(out, file));
}
console.log(`page built in ${out}`);
