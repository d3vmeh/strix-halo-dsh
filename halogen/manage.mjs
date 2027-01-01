// strix-halo-dsh add-model [name] | remove-model name
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { engine, folder, installed, MODELS, ROOT } from './common.mjs'

const CATALOG = JSON.parse(readFileSync(new URL('./models.json', import.meta.url), 'utf8'))
const die = (text) => { console.error(`\nStopped: ${text}`); process.exit(1) }
const size = (file) => { try { return statSync(file).size } catch { return 0 } }
const STALL = ['--speed-limit', '10000', '--speed-time', '60'] // a connection that went dead ends after a minute
const run = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: 'inherit' }); if (r.signal || r.status === 130) process.exit(130); return r.status === 0 }

async function sure(question, yes) {
  if (yes) return true
  if (!process.stdin.isTTY) die('No terminal to ask on. Add --yes.')
  const rl = createInterface({ input: process.stdin, output: process.stdout }); rl.on('SIGINT', () => process.exit(130))
  const answer = await rl.question(`${question} [y/N] `); rl.close()
  return /^y/i.test(answer)
}
async function sha256(file) {
  const h = createHash('sha256')
  for await (const part of createReadStream(file, { highWaterMark: 4 << 20 })) h.update(part)
  return h.digest('hex')
}
/** One checksum over all files below a folder and their names. */
async function treeSum(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => !f.isDirectory()).map((f) => join(f.parentPath, f.name)).sort()
  const h = createHash('sha256')
  for (const f of files) h.update(`${await sha256(f)}  ${f.slice(dir.length + 1)}\n`)
  return h.digest('hex')
}
function weightFiles(card) {
  const preset = card.presets.chat, groups = card.variants[preset.variant].services[preset.service].parameters
  const paths = [groups.model, groups.vision].filter(Boolean).flatMap((g) => g.files.map((f) => f.path))
  if (!paths.length || paths.some((p) => !/^parameter\/[\w.-]+$/.test(p))) die('The package names files that were not expected.')
  return paths
}

/**
 * Puts the added models into the model picker. This file belongs to this script; Harness keeps its own settings in the profile.
 * Each model is a provider row of its own: setting the `providers` list here would replace the one of the Local models page.
 */
function writePicker() {
  const rows = Object.entries(installed()).map(([key, m]) => ({ id: `halogen-${key}`, name: '@deepseek-ai/dsh-llm-pi-ai/provider', config: {
    provider: `halogen-${key}`, displayName: `${m.name} (Halogen)`, apiKeyEnv: 'STRIX_HALO_KEY', api: 'openai-completions', baseURL: `http://127.0.0.1:${process.env.LEMONADE_PORT}/halogen/${key}/v1`, reasoning: m.reasoning, timeoutMs: 7200000, streamIdleTimeoutMs: 1800000,
    retryPolicy: { mode: 'normal', maxRetries: 1, retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TRANSPORT'] }, compat: { supportsReasoningEffort: true }, models: [m.model],
  } }))
  const file = join(ROOT, 'home', 'cordis.patch.yml')
  if (!rows.length) return rmSync(file, { force: true })
  writeFileSync(file, `# Written by "strix-halo-dsh add-model". Changes here are overwritten.\n${JSON.stringify([{ insert: rows }], null, 2)}\n`)
}

async function add(key, yes) {
  const m = CATALOG[key], dir = folder(key), pkg = join(dir, 'package'), tool = engine()
  if (!tool) die('Podman or Docker is needed, and neither answers. Run the installer with --check.')
  if (totalmem() / 2 ** 30 < m.memoryGB) die(`${m.name} needs a computer with 128 GB of memory.`)
  if (JSON.stringify(installed()[key]) === JSON.stringify(m)) { writePicker(); return console.log(`${m.name} is already here.`) }

  const answer = await fetch(`https://huggingface.co/api/models/${m.weights.repo}/tree/${m.weights.revision}?recursive=true`, { signal: AbortSignal.timeout(30000) }).catch(() => null)
  if (!answer?.ok) die('Hugging Face does not answer. Try again later.')
  const remote = new Map((await answer.json()).filter((f) => f.lfs).map((f) => [f.path, f]))
  const here = [...remote.values()].reduce((sum, f) => sum + Math.max(size(join(pkg, f.path)), size(join(pkg, f.path) + '.part')), 0)
  mkdirSync(dir, { recursive: true })
  const { bavail, bsize } = statfsSync(dir), need = m.downloadGB - here / 1e9 + 10, free = bavail * bsize / 1e9
  if (free < need) die(`${Math.ceil(need)} GB of free disk space is needed, and ${Math.floor(free)} GB is free.`)
  console.log(`${m.name}: about ${Math.max(0, Math.round(m.downloadGB - here / 1e9))} GB to download, plus up to 5 GB for the engine.\nThe engine (Halogen) is free but not open source. The model's license: ${m.license}.\nIf it is interrupted, run the same command again and it goes on.`)
  if (!await sure('Go on?', yes)) return console.log('Nothing was downloaded.')
  console.log('\nProgram files')
  const fresh = join(dir, 'program.new'); rmSync(fresh, { recursive: true, force: true }); mkdirSync(fresh)
  const { repo, commit, path } = m.program, tar = join(dir, 'program.tar.gz')
  if (!run('curl', ['-fL', '--retry', '3', ...STALL, '--progress-bar', '-o', tar, `https://codeload.github.com/${repo}/tar.gz/${commit}`])) die('Could not download the program files.')
  if (!run('tar', ['xzf', tar, '-C', fresh, `--strip-components=${path.split('/').length + 1}`, `${repo.split('/')[1]}-${commit}/${path}`])) die('Could not unpack the program files.')
  rmSync(tar)
  const sum = await treeSum(fresh)
  if (sum !== m.program.sha256) { rmSync(fresh, { recursive: true }); die(`The checksum of the program files is wrong (${sum}).`) }
  const paths = weightFiles(JSON.parse(readFileSync(join(fresh, 'model.json'), 'utf8')))
  rmSync(join(dir, 'entry.json'), { force: true }); writePicker() // from here on an older version is no longer complete
  mkdirSync(join(pkg, 'parameter'), { recursive: true })
  for (const name of readdirSync(pkg)) if (name !== 'parameter') rmSync(join(pkg, name), { recursive: true })
  for (const name of readdirSync(fresh)) renameSync(join(fresh, name), join(pkg, name))
  rmSync(fresh, { recursive: true })

  for (const [i, path] of paths.entries()) {
    const want = remote.get(path), file = join(pkg, path), part = file + '.part'
    if (!want) die(`${path} is missing on Hugging Face.`)
    console.log(`Weights ${i + 1} of ${paths.length}, ${(want.size / 1e9).toFixed(1)} GB`)
    if (size(file) === want.size && await sha256(file) === want.lfs.oid) continue
    if (existsSync(file)) rmSync(file)
    if (size(part) > want.size) rmSync(part)
    const get = () => run('curl', ['-fL', ...STALL, '--progress-bar', '-C', '-', '-o', part, `https://huggingface.co/${m.weights.repo}/resolve/${m.weights.revision}/${path}`])
    // Started anew each time, so that it goes on from what is there by then.
    for (let i = 0; size(part) < want.size && !get(); i++) if (i === 5) die('The download stopped. Run the same command again to go on.')
    if (await sha256(part) !== want.lfs.oid) { rmSync(part); die(`The checksum of ${path} is wrong. Run the same command again to download it once more.`) }
    renameSync(part, file)
  }
  for (const name of readdirSync(join(pkg, 'parameter'))) if (!paths.includes(`parameter/${name}`)) rmSync(join(pkg, 'parameter', name)) // from an older version

  console.log('\nEngine')
  if (!run(tool, ['pull', m.image])) die('Could not download the engine.')
  writeFileSync(join(dir, 'entry.json.new'), JSON.stringify(m)); renameSync(join(dir, 'entry.json.new'), join(dir, 'entry.json')); writePicker()
  console.log(`\nDone. Start strix-halo-dsh and choose ${m.name} in the model picker.`)
}

async function remove(key, yes) {
  if (!existsSync(folder(key))) return console.log(`${CATALOG[key].name} is not here.`)
  if (!await sure(`Delete ${CATALOG[key].name} and its files?`, yes)) return console.log('Nothing was deleted.')
  rmSync(join(folder(key), 'entry.json'), { force: true }); writePicker()
  rmSync(folder(key), { recursive: true }); console.log('Removed. The engine image stays in Podman or Docker.')
}

const [action, ...rest] = process.argv.slice(2), yes = rest.includes('--yes'), key = rest.find((a) => !a.startsWith('-'))
process.on('SIGINT', () => process.exit(130))
if (action === 'picker') writePicker() // at every start, because the port can be another one
else if (!key) {
  const have = installed()
  for (const [k, m] of Object.entries(CATALOG)) console.log(`  ${k.padEnd(10)}${m.name}, ${m.downloadGB} GB${have[k] ? ', added' : ''}`)
  console.log(`\nUse: strix-halo-dsh ${action} <name>`)
} else if (!Object.hasOwn(CATALOG, key)) die(`There is no model "${key}". There are: ${Object.keys(CATALOG).join(', ')}`)
else await (action === 'add-model' ? add : remove)(key, yes)
