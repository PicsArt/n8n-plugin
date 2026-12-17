const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('ESLint cache persists, detects edits and deletes only its cache file', () => {
  const cache = require(require.resolve('file-entry-cache', {
    paths: [path.dirname(require.resolve('eslint'))],
  }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picsart-eslint-cache-'));
  try {
    const file = path.join(dir, 'source{literal}.js');
    fs.writeFileSync(file, 'one');
    let entry = cache.create('lint', dir, true);
    assert.equal(entry.hasFileChanged(file), true);
    entry.reconcile();
    entry = cache.create('lint', dir, true);
    assert.equal(entry.hasFileChanged(file), false);
    fs.writeFileSync(file, 'two');
    assert.equal(entry.hasFileChanged(file), true);
    entry.reconcile();
    entry.destroy();
    assert.equal(fs.existsSync(path.join(dir, 'lint')), false);
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
