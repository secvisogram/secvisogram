import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const requiredFiles = [
  'dist/secvisogram-editor.js',
  'dist/secvisogram-editor.js.LICENSE.txt',
  'dist/secvisogram-editor.css',
  'dist/editor.worker.js',
  'dist/json.worker.js',
  'dist/locales/en/translation.json',
  'dist/vendor/first/cvss-v2.0.json',
  'dist/vendor/first/cvss-v3.0.json',
  'dist/vendor/first/cvss-v3.1.json',
  'dist/vendor/first/cvsscalc30.js',
  'dist/vendor/first/cvsscalc31.js',
]

const requiredPatterns = [
  {
    description: 'an emitted chunk (dist/<name>.js)',
    test: (/** @type {string} */ path) =>
      /^dist\/[^/]+\.js$/.test(path) &&
      ![
        'dist/secvisogram-editor.js',
        'dist/editor.worker.js',
        'dist/json.worker.js',
      ].includes(path),
  },
  {
    description: 'the editor font (dist/*.ttf)',
    test: (/** @type {string} */ path) => /^dist\/[^/]+\.ttf$/.test(path),
  },
  {
    description: 'a WebAssembly file (dist/*.wasm)',
    test: (/** @type {string} */ path) => /^dist\/[^/]+\.wasm$/.test(path),
  },
  {
    description: 'user documentation Markdown (dist/docs/user/**/*.md)',
    test: (/** @type {string} */ path) =>
      /^dist\/docs\/user\/.+\.md$/.test(path),
  },
]

const forbiddenPatterns = [
  {
    description: 'HTML file',
    test: (/** @type {string} */ path) => path.endsWith('.html'),
  },
  {
    description: 'the SPA entry bundle or styles',
    test: (/** @type {string} */ path) =>
      /^dist\/(app|style)\.(js|css)(\.LICENSE\.txt)?$/.test(path),
  },
]

/**
 * @param {string[]} paths file paths of the package, relative to the package root
 * @returns {string[]} human-readable problems; empty if the inventory is valid
 */
export function findInventoryProblems(paths) {
  const present = new Set(paths)
  const problems = []

  for (const file of requiredFiles) {
    if (!present.has(file)) problems.push(`Missing required file: ${file}`)
  }
  for (const { description, test } of requiredPatterns) {
    if (!paths.some(test)) problems.push(`Missing ${description}`)
  }
  for (const { description, test } of forbiddenPatterns) {
    for (const path of paths.filter(test)) {
      problems.push(`Unexpected ${description}: ${path}`)
    }
  }

  return problems
}

function listPackedFiles() {
  const output = execFileSync(
    'npm',
    ['pack', '--dry-run', '--json', '--ignore-scripts'],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      shell: process.platform === 'win32',
    },
  )
  /** @type {Array<{ files: Array<{ path: string }> }>} */
  const [packResult] = JSON.parse(output)
  return packResult.files.map((file) => file.path)
}

function main() {
  const editorBundlePath = fileURLToPath(
    new URL('../dist/secvisogram-editor.js', import.meta.url),
  )
  if (!existsSync(editorBundlePath)) {
    console.error(
      'Editor build output is missing. Run `npm run build:editor` from the repository root before packing.',
    )
    process.exit(1)
  }

  const problems = findInventoryProblems(listPackedFiles())
  if (problems.length > 0) {
    console.error('The editor package inventory is invalid:')
    for (const problem of problems) console.error(`- ${problem}`)
    process.exit(1)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
