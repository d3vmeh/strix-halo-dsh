// Stands in front of Lemonade when a Halogen model was added, and keeps one big model in memory at a time.
//   /halogen/<name>/v1/...   the added model: its container is started when a chat needs it
//   everything else          goes to Lemonade
import { execFile, spawn } from 'node:child_process'
import http from 'node:http'
import { container, engine, installed, runArgs } from './common.mjs'

const PORT = Number(process.env.LEMONADE_PORT), LEMONADE = PORT + 10, OURS = PORT + 11
const CHAT = new Set(['/v1/chat/completions', '/v1/completions', '/v1/responses', '/v1/messages', '/v1/load'])
const HOLD = 10000 // after an unload the model stays out this long, or the automatic retry of a cut reply would load it again
const models = installed(), tool = engine()
const log = (text) => console.log(new Date().toISOString().slice(0, 19), text)
const pause = (ms) => new Promise((r) => { setTimeout(r, ms) })
const sh = (...args) => new Promise((r) => { execFile(tool, args, { timeout: 90000 }, (error, out, err) => r({ ok: !error, out: out.trim(), err: err.trim() })) })
class Refusal extends Error {}

let active = null // the added model whose container runs
let stopping = 0 // when it was last told to stop
let held = 0 // when the user last unloaded it
const replies = new Map() // 'lemonade' or a model's name -> the chats that are open now
const open = (who) => { if (!replies.has(who)) replies.set(who, new Set()); return replies.get(who) }
let queue = Promise.resolve()
/** Loads, switches and unloads run one after the other. */
const serial = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run }

async function lemonade(path, body, ms = 4000) {
  const key = process.env.LEMONADE_API_KEY
  const r = await fetch(`http://127.0.0.1:${LEMONADE}${path}`, { signal: AbortSignal.timeout(ms), headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  if (!r.ok) throw new Error(`Lemonade answered ${r.status}`)
  return r.json()
}
const up = () => fetch(`http://127.0.0.1:${OURS}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)
const alive = async (name) => (await sh('inspect', '-f', '{{.State.Running}}', container(name))).out === 'true'

async function stop() {
  if (!active) return
  const name = active; stopping = Date.now(); log(`unloading ${name}`)
  await sh('stop', '-t', '20', container(name))
  for (let i = 0; i < 40 && await alive(name); i++) await pause(250)
  active = null; stopping = Date.now()
}

async function start(name) {
  if (active === name && await up()) return
  if (active) await stop()
  const since = stopping, t = Date.now()
  log(`loading ${name}`); active = name
  await sh('rm', '-f', container(name))
  const made = await sh(...runArgs(tool, name, models[name], OURS))
  if (!made.ok) { active = null; throw new Refusal(`${models[name].name} could not be started: ${made.err.split('\n').at(-1)}`) }
  // `run --rm` leaves no log behind, so it is written down while the container lives.
  const logs = spawn(tool, ['logs', '-f', container(name)], { stdio: ['ignore', 'inherit', 'inherit'] }); logs.on('error', () => {})
  while (Date.now() - t < 600000) {
    if (stopping !== since) break
    if (await up()) return log(`${name} is ready after ${Math.round((Date.now() - t) / 1000)} s`)
    if (!await alive(name)) { active = null; throw new Refusal(`${models[name].name} did not start. The reason is at the end of ~/.local/share/strix-halo-dsh/halogen.log`) }
    await pause(500)
  }
  await stop()
  throw new Refusal(`${models[name].name} ${stopping !== since ? 'was unloaded while it was loading' : 'did not start within 10 minutes'}.`)
}

/** Makes room for `who` and loads it. Counts the chat before the next switch can begin. */
const acquire = (who, chat) => serial(async () => {
  const added = who !== 'lemonade', title = (w) => (w === 'lemonade' ? 'Another model' : models[w].name)
  const other = added ? 'lemonade' : active
  if (other && open(other).size) throw new Refusal(`Not loaded: ${title(other)} is writing a reply right now, and two big models don't fit in memory. Try again when it is done.`)
  if (added) {
    if (Date.now() - held < HOLD) throw new Refusal(`${title(who)} was just unloaded. Send your message again in a few seconds to load it.`)
    if (!(active === who && await up())) {
      const health = await lemonade('/v1/health').catch(() => null)
      for (const m of health?.all_models_loaded ?? []) { log(`unloading ${m.model_name}`); await lemonade('/v1/unload', { model_name: m.model_name }, 120000) }
      await start(who)
    }
  } else if (active) await stop()
  open(who).add(chat)
})

const answer = (res, code, data) => { if (!res.headersSent) { const body = JSON.stringify(data); res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }); res.end(body) } }
const refuse = (res, text) => { log(`refused: ${text}`); answer(res, 409, { error: { message: text, type: 'not_loaded' } }) }
const read = async (req) => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts) }

/** Passes a request on and the reply back as it comes. Either side closing closes the other. */
function pass(req, res, port, path, body) {
  return new Promise((done) => {
    const headers = { ...req.headers, host: `127.0.0.1:${port}` }; delete headers.connection
    if (body) { headers['content-length'] = body.length; delete headers['transfer-encoding']; if (port === OURS) headers['content-type'] = 'application/json' }
    const on = http.request({ host: '127.0.0.1', port, path, method: req.method, headers }, (r) => {
      const out = { ...r.headers }; delete out.connection; delete out['keep-alive']
      res.writeHead(r.statusCode, out); r.pipe(res); r.on('error', () => res.destroy()); r.on('aborted', () => res.destroy())
    })
    on.on('error', () => { if (res.headersSent) res.destroy(); else answer(res, 502, { error: { message: port === LEMONADE ? 'Lemonade is not answering' : 'The model stopped answering' } }) })
    res.on('close', () => { on.destroy(); done() })
    if (body) on.end(body); else req.pipe(on)
  })
}
async function chat(who, req, res, port, path, body) {
  const mark = {}
  await acquire(who, mark)
  try { if (!res.destroyed) await pass(req, res, port, path, body) } finally { open(who).delete(mark) }
}

async function handle(req, res) {
  const [path] = req.url.split('?'), ours = /^\/halogen\/([\w-]+)(\/v1\/[\w/]+)$/.exec(path)
  if (ours) {
    const [, name, rest] = ours, m = Object.hasOwn(models, name) && models[name]
    if (!m) return answer(res, 404, { error: { message: `The model "${name}" is not installed` } })
    if (req.method === 'GET' && rest === '/v1/models') return answer(res, 200, { object: 'list', data: [{ id: m.model.id, object: 'model' }] })
    if (req.method !== 'POST' || !CHAT.has(rest)) return answer(res, 404, { error: { message: 'Unknown path' } })
    let body; try { body = JSON.parse(await read(req)) } catch { return answer(res, 400, { error: { message: 'The request is not JSON' } }) }
    return chat(name, req, res, OURS, rest, Buffer.from(JSON.stringify({ ...body, model: m.upstream })))
  }
  const plain = path.replace(/^\/api/, '')
  if (req.method === 'POST' && CHAT.has(plain)) return chat('lemonade', req, res, LEMONADE, req.url, await read(req))
  // The Monitor reads what is in memory here, and unloads through here.
  if (req.method === 'POST' && plain === '/v1/unload') {
    const body = await read(req); let id; try { id = JSON.parse(body).model_name } catch {}
    const name = Object.keys(models).find((k) => models[k].model.id === id)
    if (!name) return pass(req, res, LEMONADE, req.url, body)
    held = stopping = Date.now() // the second ends a load that is under way
    await serial(() => (active === name ? stop() : null)); return answer(res, 200, { status: 'success', model_name: id })
  }
  if (req.method === 'GET' && plain === '/v1/health' && active && await up()) {
    const health = await lemonade('/v1/health').catch(() => null)
    if (health) return answer(res, 200, { ...health, all_models_loaded: [...health.all_models_loaded ?? [], { model_name: models[active].model.id, backend_url: `http://127.0.0.1:${OURS}`, is_busy: open(active).size > 0 }] })
  }
  return pass(req, res, LEMONADE, req.url)
}

const server = http.createServer((req, res) => { handle(req, res).catch((e) => { if (!(e instanceof Refusal)) log(e.stack); refuse(res, e.message) }) })
server.requestTimeout = 0; server.timeout = 0
server.on('error', (e) => { log(e.message); process.exit(1) })
let ending = false
async function end() { if (ending) return; ending = true; server.close(); await stop(); process.exit(0) }
process.on('SIGTERM', end); process.on('SIGINT', end); process.on('SIGHUP', end)
for (const name of Object.keys(models)) await sh('rm', '-f', container(name)) // left by a crash
server.listen(PORT, '127.0.0.1', () => log(`ready for ${Object.keys(models).join(', ')}`))
