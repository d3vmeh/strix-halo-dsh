import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = process.env.STRIX_ROOT
export const MODELS = join(ROOT, 'models')
export const folder = (key) => join(MODELS, key)
export const container = (key) => `strix-halo-dsh-${key}`

/** The added models. Each keeps its own copy of the entry it was installed with, so an update of this repo changes nothing under it. */
export function installed() {
  const out = {}
  for (const key of existsSync(MODELS) ? readdirSync(MODELS) : []) {
    try { out[key] = JSON.parse(readFileSync(join(folder(key), 'entry.json'), 'utf8')) } catch {} // not complete
  }
  return out
}

const works = (name) => { try { execFileSync(name, ['info'], { stdio: 'ignore', timeout: 20000 }); return true } catch { return false } }
/** Podman when it is there, like Lemonade. */
export const engine = () => ['podman', 'docker'].find(works)

export function runArgs(tool, key, m, port) {
  const groups = tool === 'podman' ? ['keep-groups'] : [...new Set(['/dev/kfd', ...readdirSync('/dev/dri').filter((f) => f.startsWith('renderD')).map((f) => `/dev/dri/${f}`)].map((f) => String(statSync(f).gid)))]
  return ['run', '-d', '--rm', '--name', container(key), '--device', '/dev/kfd', '--device', '/dev/dri', ...groups.flatMap((g) => ['--group-add', g]),
    '--ulimit', 'memlock=-1:-1', '--security-opt', 'seccomp=unconfined', '--security-opt', 'label=disable', '-p', `127.0.0.1:${port}:8731`,
    '-v', `${join(folder(key), 'package')}:/models/package:ro`, '-e', 'HALOGEN_CHECKPOINT=/models/package', ...Object.entries(m.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), m.image]
}
