import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import ts from 'typescript'
import { cycles, guarded, permitted, cycleRegressions } from './graph.js'
import knownCycles from './knownCycles.json'

const {
  values: { root: base, out },
} = parseArgs({
  options: { root: { type: 'string' }, out: { type: 'string' } },
})
const root = resolve(base ?? '.')
const rel = (path: string) => relative(root, path).replaceAll('\\', '/')
const glob = (ext: string[], patterns: string[]) =>
  ts.sys
    .readDirectory(
      root,
      ext,
      [
        '**/node_modules',
        '**/dist',
        '**/dist-stable',
        '**/coverage',
        '**/.git',
      ],
      patterns,
    )
    .map(rel)
    .sort()
const sources = glob(
  ['.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs'],
  [
    'src/**/*',
    'scripts/**/*',
    'packages/**/*',
    'tests/**/*',
    'vendor/**/*',
    'build.ts',
    'vite.config.ts',
  ],
)
const files = new Set(sources)
const packages = new Map<string, string>()
for (const manifest of glob(
  ['.json'],
  ['packages/*/package.json', 'packages/@*/*/package.json'],
)) {
  const { name } = JSON.parse(readFileSync(join(root, manifest), 'utf8')) as {
    name: string
  }
  packages.set(name, dirname(manifest))
}
const web = 'packages/remote-control-server/web/'
const isTest = (p: string) =>
  /(^|\/)(__tests__|tests)\/|\.(test|spec)\.[jt]sx?$/.test(p)
const scope = (p: string) =>
  isTest(p)
    ? 'test'
    : p.startsWith('scripts/') || !p.includes('/')
      ? 'build'
      : p.startsWith('vendor/')
        ? 'vendor'
        : 'product'
const owner = (p: string) =>
  p.match(/^packages\/(?:@[^/]+\/)?[^/]+/)?.[0] ??
  (p.startsWith('src/') ? p.split('/').slice(0, 2).join('/') : 'support')
function locate(from: string, spec: string) {
  let path = spec
  if (spec.startsWith('.')) path = posix.join(posix.dirname(from), spec)
  else if (spec.startsWith('@/') && from.startsWith(web))
    path = web + spec.slice(2)
  else if (!spec.startsWith('src/')) {
    const key = spec
      .split('/')
      .slice(0, spec.startsWith('@') ? 2 : 1)
      .join('/')
    const dir = packages.get(key)
    if (!dir) return undefined
    path = dir + '/src' + spec.slice(key.length)
  }
  const stem = path.replace(/\.[cm]?jsx?$/, '')
  for (const suffix of [
    '.ts',
    '.tsx',
    '/index.ts',
    '/index.tsx',
    '.js',
    '.jsx',
    '/index.js',
    '.d.ts',
  ]) {
    if (files.has(stem + suffix)) return stem + suffix
  }
  return files.has(path) ? path : undefined
}

type Edge = 'static' | 'type' | 'dynamic' | 'require'
const graph = new Map<string, Set<string>>()
const errors: string[] = []
const modules: (string | number)[][] = [
  [
    'path',
    'owner',
    'scope',
    'lines',
    'explicitAny',
    'static',
    'typeOnly',
    'dynamic',
    'require',
  ],
]
const edges: (string | number)[][] = [
  ['from', 'line', 'kind', 'specifier', 'resolvedInternalPath'],
]
let productAny = 0,
  tsFiles = 0,
  internalStatic = 0,
  protectedCount = 0
let testAny = 0,
  otherAny = 0
for (const path of sources) {
  const body = readFileSync(join(root, path), 'utf8')
  const ast = ts.createSourceFile(path, body, ts.ScriptTarget.Latest, false)
  const role = scope(path)
  const counts = { static: 0, type: 0, dynamic: 0, require: 0 }
  const isProduct = role === 'product'
  const check = isProduct && guarded(path)
  if (check) protectedCount++
  if (/\.tsx?$/.test(path)) tsFiles++
  if (
    isProduct &&
    /\.jsx?$/.test(path) &&
    files.has(path.replace(/\.j(sx?)$/, '.t$1'))
  )
    errors.push('Duplicate JS entry point ' + path)
  if (
    isProduct &&
    path.endsWith('.d.ts') &&
    ['.ts', '.tsx'].some(suffix => files.has(path.slice(0, -5) + suffix))
  )
    errors.push('Shadowed type declaration ' + path)
  const targets = new Set<string>()
  if (isProduct) graph.set(path, targets)
  let any = 0
  function add(spec: ts.Expression | undefined, kind: Edge) {
    if (!spec || !ts.isStringLiteralLike(spec)) {
      if (check) errors.push(path + ' has a computed dependency')
      return
    }
    const name = spec.text
    const target = locate(path, name)
    const line = ast.getLineAndCharacterOfPosition(spec.getStart(ast)).line + 1
    counts[kind]++
    if (out) edges.push([path, line, kind, name, target ?? ''])
    if (kind === 'type') return
    if (
      check &&
      (!permitted(path, target ?? name) || (target && isTest(target)))
    )
      errors.push(path + '(' + line + ') -> ' + (target ?? name))
    if (
      isProduct &&
      kind === 'static' &&
      target &&
      scope(target) === 'product'
    ) {
      internalStatic++
      targets.add(target)
    }
  }
  function visit(node: ts.Node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) any++
    if (ts.isImportDeclaration(node)) {
      const c = node.importClause
      const names = c?.namedBindings
      const type =
        c?.isTypeOnly ||
        (!c?.name &&
          names &&
          ts.isNamedImports(names) &&
          names.elements.length > 0 &&
          names.elements.every(n => n.isTypeOnly))
      add(node.moduleSpecifier, type ? 'type' : 'static')
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const names = node.exportClause
      const type =
        node.isTypeOnly ||
        (names &&
          ts.isNamedExports(names) &&
          names.elements.length > 0 &&
          names.elements.every(n => n.isTypeOnly))
      add(node.moduleSpecifier, type ? 'type' : 'static')
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression, node.isTypeOnly ? 'type' : 'require')
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node.argument.literal, 'type')
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
        add(node.arguments[0], 'dynamic')
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require'
      )
        add(node.arguments[0], 'require')
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (isProduct) productAny += any
  else if (role === 'test') testAny += any
  else otherAny += any
  modules.push([
    path,
    owner(path),
    role,
    ast.getLineStarts().length,
    any,
    counts.static,
    counts.type,
    counts.dynamic,
    counts.require,
  ])
}
const groups = cycles(graph)
// Compare members rather than totals. Removing one cycle must not mask a new one.
for (const path of cycleRegressions(groups, knownCycles))
  errors.push('New static cycle member: ' + path)
const cycleProtected = (path: string) =>
  guarded(path) ||
  path === 'src/query.ts' ||
  path.startsWith('src/query/') ||
  path.startsWith('src/state/')
for (const group of groups)
  if (group.some(cycleProtected))
    errors.push(
      'Cycle touching a guarded module: ' +
        group.filter(cycleProtected).join(', '),
    )
const metrics = {
  workspaces: packages.size,
  modules: sources.length,
  tsFiles,
  product: graph.size,
  productAny,
  testAny,
  otherAny,
  protectedCount,
  internalStatic,
  cycles: groups.length,
  cycleMembers: groups.flat().length,
  largestCycle: groups[0]?.length ?? 0,
}
if (out) {
  mkdirSync(out, { recursive: true })
  for (const [file, rows] of [
    ['modules', modules],
    ['edges', edges],
  ] as const) {
    const data = rows
      .map(row =>
        row.map(s => '"' + String(s).replaceAll('"', '""') + '"').join(','),
      )
      .join('\n')
    writeFileSync(join(out, file + '.csv'), data + '\n')
  }
  writeFileSync(
    join(out, 'summary.json'),
    JSON.stringify({ metrics, errors, groups }, null, 2) + '\n',
  )
}
console.log(JSON.stringify(metrics))
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}
