// dsh-updater, host half: asks GitHub for a newer version of this setup and downloads it. The start command installs it.
import { execFile } from 'node:child_process'
import { access, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

export const name = 'dsh-updater'
export const inject = ['webServer', 'agents']

const REPO = 'd3vmeh/strix-halo-dsh', HOURS_12 = 12 * 3600e3
const run = promisify(execFile), curl = async (...args) => (await run('curl', ['-fsSL', '--max-filesize', '20000000', ...args])).stdout

/** A VERSION file: a date, then one line on what is new. Null when it is anything else. */
export function parse(text) {
  const [version, news = ''] = text.split('\n')
  return /^\d{4}-\d{2}-\d{2}(\.\d)?$/.test(version) ? { version, news: news.replace(/[^\x20-\x7e]/g, '').slice(0, 120) } : null
}

export function createUpdater({ root = dirname(process.env.DSH_HOME ?? ''), versionUrl = `https://raw.githubusercontent.com/${REPO}/main/VERSION`, filesUrl = `https://github.com/${REPO}/releases/latest/download/update.tar.gz` } = {}) {
  const at = (p) => join(root, p), here = async (file) => parse(await readFile(file, 'utf8').catch(() => ''))
  let installed, latest = null, checked = 0
  async function check() {
    installed ??= await here(at('VERSION'))
    if (Date.now() - checked < HOURS_12) return
    checked = Date.now()
    try { latest = parse(await curl('-m', '5', versionUrl)) } catch { checked = 0 } // offline: the next page load asks again
  }
  return {
    async state() {
      await check()
      return {
        version: installed?.version ?? null, update: installed && latest?.version > installed.version ? latest : null,
        failed: await access(at('update-failed')).then(() => true, () => false), log: at('update.log'),
      }
    },
    /** Puts the new files into `update`, where the start command looks when Harness has stopped. */
    async download() {
      const dir = at('update.new'), file = at('update.tar.gz')
      try {
        await rm(dir, { recursive: true, force: true }); await mkdir(dir)
        await curl('-m', '120', '-o', file, filesUrl).catch(() => { throw new Error('Could not download the update. Is this computer online?') })
        await run('tar', ['xzf', file, '--strip-components=1', '-C', dir]).catch(() => { throw new Error('The download is damaged. Please try again.') })
        const next = await here(join(dir, 'VERSION'))
        if (!(next?.version > installed?.version)) throw new Error('GitHub has no newer files yet. Please try again in a few minutes.')
        await rm(at('update'), { recursive: true, force: true }); await rename(dir, at('update'))
      } finally { await rm(file, { force: true }); await rm(dir, { recursive: true, force: true }) }
    },
  }
}

export function apply(ctx, config = {}, quit = () => process.kill(process.pid, 'SIGTERM')) {
  const updater = createUpdater(config ?? {}), started = Date.now()
  const running = () => ctx.agents.list().filter((a) => a.status === 'running')
  let going = null
  async function update() {
    await updater.download()
    const agents = running()
    for (const a of agents) a.cancel({ kind: 'user' }, { keepInbox: true }) // what Harness's own Stop button does
    await Promise.race([Promise.allSettled(agents.map((a) => a.whenIdle())), new Promise((ok) => setTimeout(ok, 3000))])
    setTimeout(quit, 300) // after the answer to the page
    return {}
  }
  const route = (path, fn) => ctx.webServer.register({
    kind: 'exact', path: '/dsh-updater/' + path,
    handler: async (req, res, peer) => { // `peer`: only a logged-in page gets in
      let code = 200, out
      if (!peer) { code = 403; out = { error: 'Not signed in' } } else try { out = await fn(req) } catch (e) { code = 409; out = { error: e.message } }
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(out))
    },
  })
  ctx.effect(() => {
    const off = [
      route('state', async () => ({ ...await updater.state(), started, runs: running().length })),
      route('update', (req) => {
        // A JSON request cannot come from another site: the browser would ask first, and dsh does not answer that.
        if (req.method !== 'POST' || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Error('Invalid request')
        return going ??= update().catch((e) => { going = null; throw e })
      }),
    ]
    return () => { for (const f of off) f() }
  }, 'dsh-updater: routes')
}
