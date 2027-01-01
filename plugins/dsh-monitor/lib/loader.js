// The model loader of this setup: Lemonade.
const NAMES = { 'Qwen3.8-Flash-Next-Halogen': 'Qwen3.8 Flash-Next', 'Qwen4-35B-A3B-Halogen': 'Qwen4 35B', 'mistral-5-nano': 'Mistral 5 Nano' }

export const inject = ['credentials']

export function createLoader(ctx, { lemonadeUrl = process.env.LOCAL_SHELF_LEMONADE_URL ?? 'http://127.0.0.1:13305' } = {}) {
  async function api(path, body, ms = 4000) {
    const key = await Promise.resolve(ctx.credentials.resolve('LEMONADE_API_KEY')).then((c) => c?.value, () => null)
    const r = await fetch(lemonadeUrl + path, {
      signal: AbortSignal.timeout(ms), headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message ?? `Lemonade answered ${r.status}`)
    return data
  }
  return {
    /** The models in memory; null when Lemonade gives no answer. */
    async list() {
      const health = await api('/v1/health').catch(() => null)
      return health && (health.all_models_loaded ?? []).map((m) => ({ id: m.model_name, name: NAMES[m.model_name] ?? m.model_name, url: m.backend_url, state: m.is_busy ? 'busy' : 'ready', idle: null, onGpu: true }))
    },
    uses: (id, selection) => selection?.model === id,
    mayUnload: async () => {},
    /** Lemonade lets a reply for another program end first. */
    unload: (id) => api('/v1/unload', { model_name: id }, 60000).catch((e) => { throw e.name === 'TimeoutError' ? new Error('Another program is still getting a reply. The model is unloaded after that.') : e }),
  }
}
