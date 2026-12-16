import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findInventoryProblems } from './validate-package.js'

const validInventory = [
  'LICENSE.md',
  'README.md',
  'package.json',
  'dist/secvisogram-editor.js',
  'dist/secvisogram-editor.js.LICENSE.txt',
  'dist/secvisogram-editor.css',
  'dist/editor.worker.js',
  'dist/json.worker.js',
  'dist/05764570b11bbff5a16b.js',
  'dist/1171.js',
  'dist/f6283f7ccaed1249d9eb.ttf',
  'dist/684a8206fedf65b9119b.wasm',
  'dist/locales/en/translation.json',
  'dist/vendor/first/cvss-v2.0.json',
  'dist/vendor/first/cvss-v3.0.json',
  'dist/vendor/first/cvss-v3.1.json',
  'dist/vendor/first/cvsscalc30.js',
  'dist/vendor/first/cvsscalc31.js',
  'dist/docs/user/document-spec.en.md',
]

test('accepts the complete editor inventory', () => {
  assert.deepEqual(findInventoryProblems(validInventory), [])
})

for (const missing of [
  'dist/secvisogram-editor.js',
  'dist/secvisogram-editor.js.LICENSE.txt',
  'dist/secvisogram-editor.css',
  'dist/editor.worker.js',
  'dist/json.worker.js',
  'dist/locales/en/translation.json',
  'dist/vendor/first/cvsscalc31.js',
  'dist/f6283f7ccaed1249d9eb.ttf',
  'dist/684a8206fedf65b9119b.wasm',
  'dist/docs/user/document-spec.en.md',
]) {
  test(`rejects an inventory without ${missing}`, () => {
    const problems = findInventoryProblems(
      validInventory.filter((path) => path !== missing),
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /Missing/)
  })
}

test('rejects an inventory without emitted chunks', () => {
  const problems = findInventoryProblems(
    validInventory.filter(
      (path) =>
        path !== 'dist/05764570b11bbff5a16b.js' && path !== 'dist/1171.js',
    ),
  )
  assert.equal(problems.length, 1)
})

for (const spaArtifact of [
  'dist/index.html',
  'dist/docs/index.html',
  'dist/app.js',
  'dist/app.css',
  'dist/style.js',
  'dist/style.css',
]) {
  test(`rejects the SPA artifact ${spaArtifact}`, () => {
    const problems = findInventoryProblems([...validInventory, spaArtifact])
    assert.equal(problems.length, 1)
    assert.match(problems[0], new RegExp(spaArtifact.replace('.', '\\.')))
  })
}
