const fs = require('node:fs');
const path = require('node:path');
const cjs = path.join(__dirname, '..', 'dist', 'cjs');
fs.mkdirSync(cjs, { recursive: true });
fs.writeFileSync(path.join(cjs, 'package.json'), JSON.stringify({ type: 'commonjs' }, null, 2));
console.log('engine: wrote dist/cjs/package.json');
