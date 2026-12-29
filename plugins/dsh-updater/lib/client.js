// dsh-updater, browser half: a button in the sidebar when there is a newer version, and the dialog behind it.
window.__ModuleLoader__.load({
  id: 'dsh-updater',
  factory: (require) => {
    const React = require('react')
    const { Button, IconDownloadOutlineRegular, Modal } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    const css = `
.dup { display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: 100%; height: 36px; margin-bottom: 4px; padding: 0 10px; border: 0; border-radius: var(--dsw-radius-lg, 12px); background: color-mix(in srgb, #5b7cfa 16%, transparent); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; white-space: nowrap; cursor: pointer; }
.dup:hover, .dup:focus-visible { background: color-mix(in srgb, #5b7cfa 26%, transparent); }
.dup svg { flex: none; color: #5b7cfa; }
.dup.small { width: 36px; justify-content: center; padding: 0; }
.dup-text { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-secondary); }
.dup-text p { margin: 0 0 10px; overflow-wrap: anywhere; }
.dup-text p:last-child { margin-bottom: 0; }
.dup-text .new { color: var(--dsw-alias-label-primary); }
.dup-text .err { color: var(--dsw-alias-state-error-primary); }
`
    const date = (v) => new Date(v.slice(0, 10) + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

    let data = null
    const watchers = new Set()
    async function load() {
      const r = await fetch('/dsh-updater/state')
      if (r.status === 401 || r.status === 403) return location.reload() // the login page
      if (!r.ok) return
      data = await r.json(); window.__dshUpdaterVersion ??= data.version // on the window: Harness loads this file again after a restart
      for (const w of watchers) w()
    }
    const look = () => { if (!document.hidden) load().then(() => { if (data && data.version !== window.__dshUpdaterVersion) location.reload() }, () => {}) } // updated from another page
    const subscribe = (w) => { watchers.add(w); return () => watchers.delete(w) }

    function Update({ wide }) {
      const d = React.useSyncExternalStore(subscribe, () => data)
      const [open, setOpen] = React.useState(false)
      const [going, setGoing] = React.useState(false)
      const [error, setError] = React.useState('')
      if (!d?.update) return null
      const label = d.failed ? 'Update failed' : 'Update available'
      const start = async () => {
        setGoing(true); setError('')
        try {
          const r = await fetch('/dsh-updater/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
          if (!r.ok) { setError((await r.json()).error); return setGoing(false) }
        } catch {} // Harness may be gone before the answer
        const before = d.started
        for (;;) { await new Promise((ok) => setTimeout(ok, 1500)); await load().catch(() => {}); if (data.started !== before) return location.reload() }
      }
      const show = () => { setError(''); setOpen(true); load().catch(() => {}) }
      const close = () => { if (!going) setOpen(false) }
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'dup' + (wide ? '' : ' small'), title: label, 'aria-label': label, onClick: show }, h(IconDownloadOutlineRegular, { size: 16 }), wide ? label : null),
        h(Modal, {
          open, onClose: close, closeLabel: 'Close', title: going ? 'Updating…' : `Update of ${date(d.update.version)}`,
          footer: going ? undefined : h(React.Fragment, null, h(Button, { variant: 'outline', onClick: close }, 'Later'), h(Button, { variant: 'primary', onClick: start }, d.runs ? 'Stop chats and update' : 'Update')),
        }, h('div', { className: 'dup-text', 'aria-live': 'polite' }, going
          ? h('p', null, 'This usually takes about a minute. The page comes back by itself. You can follow it in the terminal.')
          : [
              d.update.news ? h('p', { key: 'n', className: 'new' }, d.update.news) : null,
              h('p', { key: 'r' }, 'Harness restarts, which usually takes about a minute. Your chats and settings are kept, and a model download continues afterwards.'),
              d.runs ? h('p', { key: 'c', className: 'new' }, d.runs === 1 ? '1 chat is running and will be stopped.' : `${d.runs} chats are running and will be stopped.`) : null,
              error ? h('p', { key: 'e', className: 'err', role: 'alert' }, error)
                : d.failed ? h('p', { key: 'f', className: 'err' }, `The last try did not work, so you still have the version of ${date(d.version)}. What went wrong is in ${d.log}`) : null,
            ])))
    }

    return {
      name: 'dsh-updater',
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => { const s = document.createElement('style'); s.dataset.dshUpdater = ''; s.textContent = css; document.head.append(s); return () => s.remove() }, 'dsh-updater: stylesheet')
        ctx.effect(() => { look(); document.addEventListener('visibilitychange', look); return () => document.removeEventListener('visibilitychange', look) }, 'dsh-updater: check')
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'dsh-updater', order: 1 }, Update))
      },
    }
  },
})
