// dsh-monitor, host half: samples the loaded Halogen engine and the computer once a second while a page is watching.
import { readFile, readdir } from 'node:fs/promises'
import { createLoader, inject as needs } from './loader.js'

export const name = 'dsh-monitor'
export const inject = ['webServer', 'agents', ...needs]

const KEEP = 60, IDLE_MS = 15000, GPU = '/sys/class/drm'

const number = async (file, div = 1) => { const n = Number(await readFile(file, 'utf8').catch(() => NaN)); return Number.isFinite(n) ? n / div : null }

// Halogen's /metrics stays out of its log, unlike /slots. Since 0.23 it is live during a reply, before that it only changes at the end.
async function metrics(model) {
  if (!model.url) return null
  try {
    const r = await fetch(model.url.replace(/\/(v1\/?)?$/, '') + '/metrics', { signal: AbortSignal.timeout(900) })
    if (!r.ok) return null
    const text = await r.text(), get = (k) => Number(text.match(new RegExp(`^llamacpp:${k} (\\S+)`, 'm'))?.[1] ?? 0)
    return { read: get('prompt_tokens_total'), readS: get('prompt_seconds_total'), wrote: get('tokens_predicted_total'), wroteS: get('tokens_predicted_seconds_total'), busy: get('requests_processing') }
  } catch { return null }
}

async function findGpu() {
  for (const card of await readdir(GPU).catch(() => [])) {
    const dev = `${GPU}/${card}/device`
    if (!/^card\d+$/.test(card) || await number(dev + '/mem_info_gtt_total') === null) continue
    const [hw] = await readdir(dev + '/hwmon').catch(() => [])
    return { dev, hw: `${dev}/hwmon/${hw}` }
  }
  return null
}

async function computer(gpu) {
  const mem = await readFile('/proc/meminfo', 'utf8').catch(() => ''), kb = (k) => Number(mem.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1] ?? 0) * 1024 / 1e9
  return {
    memory: kb('MemTotal') - kb('MemAvailable'), memoryTotal: kb('MemTotal'),
    gpu: gpu && await number(gpu.dev + '/gpu_busy_percent'),
    gpuMemory: gpu && await number(gpu.dev + '/mem_info_gtt_used', 1e9),
    temp: gpu && await number(gpu.hw + '/temp1_input', 1000), power: gpu && (await number(gpu.hw + '/power1_average', 1e6) ?? await number(gpu.hw + '/power1_input', 1e6)),
  }
}

export function createMonitor(loader, now = Date.now) {
  const streams = new Map() // agent -> { selection, n }: pieces of its reply since the last sample, about one per token
  let samples = [], before = null, reply = null, asked = 0, timer = null, gpu, running = null, models = null, asking = null

  async function sample() {
    if (gpu === undefined) gpu = await findGpu()
    asking ??= loader.list().then((l) => { models = l; asking = null }) // on its own: a busy engine answers late
    if (!models) await asking
    const list = models ?? [], [all, pc] = await Promise.all([Promise.all(list.map(metrics)), computer(gpu)])
    const at = all.findIndex(Boolean), m = all[at] ?? null, i = list[at]?.id
    let state = m ? 'idle' : 'none', speed = null, pieces = 0
    for (const [agent, s] of streams) { if (loader.uses(i, s.selection)) pieces += s.n; s.n = 0; if (s.done) streams.delete(agent) }
    if (m) {
      const same = before && before.i === i && m.wrote >= before.m.wrote && m.read >= before.m.read ? before.m : null
      const d = same ? Object.fromEntries(Object.keys(m).map((k) => [k, m[k] - same[k]])) : null
      if (same && (m.busy || d.read || d.wrote)) {
        if (!same.busy) reply = null // a new reply: count from zero
        reply ??= { read: 0, readS: 0, wrote: 0, wroteS: 0, pieces: 0 }
        for (const k of Object.keys(d)) if (k in reply) reply[k] += d[k]
        reply.pieces += pieces
      }
      if (d?.wrote > 0 && d.wroteS > 0) speed = d.wrote / d.wroteS
      else if (m.busy && pieces && before) speed = pieces / ((now() - before.t) / 1000)
      if (m.busy) state = d?.wrote > 0 || pieces || ((reply?.wrote || reply?.pieces) && !(d?.read > 0)) ? 'writing' : 'reading'
      if (!same) reply = null
    } else reply = null
    before = m && { i, m, t: now() }
    samples = [...samples, { t: now(), state, speed, ...pc }].slice(-KEEP)
    return { model: m ? list[at].name : null, total: m, busy: list.filter((_, n) => all[n]?.busy).map((e) => e.id), reply }
  }

  let latest = { model: null, busy: [], reply: null }
  const tick = () => (running ??= sample().then((r) => { latest = r }).finally(() => { running = null }))
  function stop() { clearInterval(timer); timer = null; samples = []; before = null; reply = null; streams.clear() }

  return {
    async state() {
      asked = now()
      if (!timer) {
        await tick()
        timer ??= setInterval(() => { if (now() - asked > IDLE_MS) stop(); else tick() }, 1000)
        timer.unref?.()
      }
      const r = latest.reply, rate = (n, s) => (s > 0 && n > 0 ? n / s : null)
      const inMemory = (models ?? []).map(({ id, name, state, idle, onGpu }) => ({ id, name, idle, state: state === 'ready' && latest.busy.includes(id) ? 'busy' : state, gb: onGpu && state !== 'loading' ? samples.at(-1)?.gpuMemory ?? null : null }))
      // Reading is over in seconds and easily missed: the average since the model was loaded is always there.
      return { model: latest.model, inMemory, readAverage: latest.total ? rate(latest.total.read, latest.total.readS) : null, reply: r && { read: r.read, wrote: Math.max(r.wrote, r.pieces), readSpeed: rate(r.read, r.readS), writeSpeed: rate(r.wrote, r.wroteS) }, samples }
    },
    async refresh() { models = await loader.list() },
    /** Harness's own stream events. */
    frame(agent, frame) {
      if (!timer) return
      let s = streams.get(agent)
      if (frame.type === 'start' || !s) streams.set(agent, s = { selection: agent.model.current(), n: s?.n ?? 0 })
      if (frame.type === 'chunk' && frame.chunk.type.endsWith('-delta')) s.n++
      s.done = frame.type === 'end'
    },
    tick, stop,
  }
}

const running = (ctx, loader, id) => ctx.agents.list().filter((a) => a.status === 'running' && loader.uses(id, a.model.current()))

/** Stop every run on one model, then unload it. The runs first: cut off by the engine, a chat loses the reply so far, and
 *  a run in the middle of a command would load the model again with its next step. */
export async function unload(ctx, loader, id) {
  await loader.mayUnload(id)
  const agents = running(ctx, loader, id)
  for (const a of agents) a.cancel({ kind: 'user' }, { keepInbox: true }) // what Harness's own Stop button does
  await Promise.race([Promise.allSettled(agents.map((a) => a.whenIdle())), new Promise((ok) => setTimeout(ok, 3000))])
  await loader.unload(id)
  return { stopped: agents.length }
}

async function body(req) {
  let text = ''
  for await (const part of req) { text += part; if (text.length > 1000) throw new Error('Invalid request') }
  return JSON.parse(text)
}

export function apply(ctx, config = {}) {
  const loader = createLoader(ctx, config ?? {}), monitor = createMonitor(loader)
  const route = (path, fn) => ctx.webServer.register({
    kind: 'exact', path: '/dsh-monitor/' + path,
    handler: async (req, res, peer) => { // `peer`: only a logged-in page gets in
      let code = 200, out
      if (!peer) { code = 403; out = { error: 'Not signed in' } } else try { out = await fn(req) } catch (e) { code = 409; out = { error: e.message } }
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(out))
    },
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => monitor.frame(agent, frame))
  ctx.effect(() => {
    const off = [
      route('state', async () => { const s = await monitor.state(); for (const m of s.inMemory) m.runs = running(ctx, loader, m.id).length; return s }),
      route('unload', async (req) => {
        // A JSON body cannot come from another site: the browser would ask first, and dsh does not answer that.
        if (req.method !== 'POST' || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Error('Invalid request')
        const { id } = await body(req)
        if (!(await loader.list())?.some((m) => m.id === id)) throw new Error('This model is not loaded.')
        try { return await unload(ctx, loader, id) } finally { await monitor.refresh() }
      }),
    ]
    return () => { for (const f of off) f(); monitor.stop() }
  }, 'dsh-monitor: routes')
}
