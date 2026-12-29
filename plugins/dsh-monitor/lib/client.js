// dsh-monitor, browser half: a speed pill under the message box and a Monitor tab in the right-hand panel.
window.__ModuleLoader__.load({
  id: 'dsh-monitor',
  factory: (require) => {
    const React = require('react')
    const { IconGaugeOutlineRegular, Button } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement, KIND = 'dsh-monitor', POINTS = 60

    const css = `
.dmo { box-sizing: border-box; height: 100%; overflow-y: auto; padding: 16px; container-type: inline-size; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; }
.dmo-in { display: flex; flex-direction: column; gap: 12px; max-width: 560px; margin: 0 auto; }
.dmo-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; padding: 0 2px; font-size: 14px; line-height: 20px; font-weight: 500; }
.dmo-state { display: inline-flex; flex: none; align-items: center; gap: 7px; font-size: 12px; font-weight: 400; color: var(--dsw-alias-label-secondary); }
.dmo-state i { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.dmo-state[data-on] i { background: #5b7cfa; }
.dmo-card { min-width: 0; padding: 12px 14px 14px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-settings-card-fill); }
.dmo-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@container (max-width: 300px) { .dmo-grid { grid-template-columns: minmax(0, 1fr); } }
.dmo-row { display: flex; justify-content: space-between; gap: 16px; }
.dmo-row > :last-child:not(:first-child) { text-align: right; }
.dmo-label { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dmo-num { font-size: 20px; line-height: 28px; font-weight: 500; white-space: nowrap; }
.dmo-num.big { font-size: 30px; line-height: 38px; letter-spacing: -0.01em; }
.dmo-num small { margin-left: 4px; font-size: 12px; font-weight: 400; letter-spacing: 0; color: var(--dsw-alias-label-tertiary); }
.dmo-graph { display: block; width: 100%; height: 34px; margin-top: 8px; overflow: visible; }
.dmo-graph.big { height: 72px; }
.dmo-graph line { stroke: var(--dsw-alias-border-l2); }
.dmo-line { fill: none; stroke: var(--dmo-ink, var(--dsw-alias-label-tertiary)); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.dmo-area { fill: var(--dmo-ink, var(--dsw-alias-label-tertiary)); opacity: .16; }
.dmo-read { fill: var(--dsw-alias-label-tertiary); opacity: .14; }
.dmo-live { --dmo-ink: #5b7cfa; }
.dmo-foot { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dmo-mem { display: flex; flex-direction: column; gap: 10px; margin: 6px 0 0; padding: 0; list-style: none; }
.dmo-mem li { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dmo-mem li > :first-child { min-width: 0; }
.dmo-name { font-size: 14px; line-height: 22px; overflow-wrap: anywhere; }
.dmo-mem button { flex: none; }
.dmo-err { margin: 8px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.dmo-pill { display: inline-flex; align-items: center; gap: 7px; padding: 1px 8px; border: 0; border-radius: 999px; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px); line-height: 20px; white-space: nowrap; font-variant-numeric: tabular-nums; cursor: pointer; }
.dmo-pill:hover, .dmo-pill:focus-visible { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.dmo-pill .dmo-graph { width: 44px; height: 14px; margin: 0; }
`

    // One poll a second, shared by the pill and the tab; none while the page is hidden.
    let data = null, timer = null
    const watchers = new Set()
    const poll = async () => {
      if (!document.hidden) {
        try { const r = await fetch('/dsh-monitor/state'); data = r.ok ? await r.json() : null } catch { data = null }
        for (const w of watchers) w()
      }
      timer = watchers.size ? setTimeout(poll, 1000) : null
    }
    const subscribe = (w) => { watchers.add(w); if (timer === null) { timer = 0; poll() } return () => watchers.delete(w) }
    const useData = () => React.useSyncExternalStore(subscribe, () => data)

    const whole = (n) => Math.round(n).toLocaleString('en-US')
    const rate = (n) => (n == null ? '–' : n < 10 ? n.toFixed(1) : whole(n))
    const plain = (n) => (n == null ? '–' : whole(n))
    const STATE = { none: 'No model loaded', idle: 'Ready', reading: 'Reading', writing: 'Writing' }, OTHER = { loading: 'Loading', busy: 'Running', ready: 'Ready' }
    // A model without live speed, for example one that is still loading.
    const stateText = (d) => { const s = d.samples.at(-1).state; return s === 'none' && d.inMemory[0] ? OTHER[d.inMemory[0].state] : STATE[s] }

    // The last 60 seconds, newest at the right edge. `top`: the value at the upper edge.
    function Graph({ samples, pick, top, big }) {
      const x = (i) => (POINTS - samples.length + i) * 100 / (POINTS - 1), y = (v) => 39 - Math.min(1, v / top) * 37
      const runs = [] // a gap in the values is a gap in the line
      samples.forEach((s, i) => { const v = pick(s); if (v == null) return; const last = runs.at(-1); if (last && last.end === i - 1) { last.p.push([x(i), y(v)]); last.end = i } else runs.push({ end: i, p: [[x(i), y(v)]] }) })
      return h('svg', { className: 'dmo-graph' + (big ? ' big' : ''), viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': true },
        h('line', { x1: 0, x2: 100, y1: 39.5, y2: 39.5, vectorEffect: 'non-scaling-stroke' }),
        big ? samples.map((s, i) => s.state === 'reading' ? h('rect', { key: 'r' + i, className: 'dmo-read', x: x(i) - 100 / (POINTS - 1), y: 2, width: 100 / (POINTS - 1) + .05, height: 37 }) : null) : null,
        runs.map((r) => { const p = r.p.length > 1 ? r.p : [[r.p[0][0] - .8, r.p[0][1]], r.p[0]], d = 'M' + p.map((q) => q.map((n) => n.toFixed(2)).join(' ')).join('L')
          return h(React.Fragment, { key: r.end }, h('path', { className: 'dmo-area', d: `${d}L${p.at(-1)[0].toFixed(2)} 39.5L${p[0][0].toFixed(2)} 39.5Z` }), h('path', { className: 'dmo-line', d })) }))
    }
    const highest = (samples, pick, least) => Math.max(least, ...samples.map((s) => pick(s) ?? 0)) * 1.08
    const speedOf = (s) => s.speed
    // Calmer than a single second: the average of the last three.
    const current = (samples) => { const v = samples.slice(-3).map(speedOf).filter((n) => n != null); return v.length ? v.reduce((a, b) => a + b) / v.length : null }

    function Card({ label, value, unit, samples, pick, top }) {
      return h('section', { className: 'dmo-card', 'aria-label': label },
        h('div', { className: 'dmo-label' }, label), h('div', { className: 'dmo-num' }, value, h('small', null, unit)),
        h(Graph, { samples, pick, top }))
    }

    function Monitor() {
      const d = useData()
      if (!d || !d.samples.length) return h('div', { className: 'dmo' }, h('p', { className: 'dmo-label' }, 'Waiting for the first numbers…'))
      const { samples, reply } = d, now = samples.at(-1), busy = now.state === 'writing' || now.state === 'reading'
      const enough = reply?.readSpeed && reply.read >= 500 // a few tokens say nothing about the speed
      const writing = now.state === 'writing' ? current(samples) : reply?.writeSpeed
      return h('div', { className: 'dmo' }, h('div', { className: 'dmo-in' },
        h('div', { className: 'dmo-head' }, h('span', null, d.model ?? d.inMemory[0]?.name ?? 'Local models'), h('span', { className: 'dmo-state', 'data-on': busy || undefined }, h('i'), stateText(d))),
        h('section', { className: 'dmo-card dmo-live', 'aria-label': 'Speed' },
          h('div', { className: 'dmo-row' },
            h('div', null, h('div', { className: 'dmo-label' }, busy || !reply ? 'Writing' : 'Writing, last reply'), h('div', { className: 'dmo-num big' }, rate(writing), h('small', null, 'tok/s'))),
            h('div', null, h('div', { className: 'dmo-label' }, enough || !d.readAverage ? 'Reading' : 'Reading, average'), h('div', { className: 'dmo-num big' }, rate(enough ? reply.readSpeed : d.readAverage ?? reply?.readSpeed), h('small', null, 'tok/s')))),
          h(Graph, { samples, pick: speedOf, top: highest(samples, speedOf, 40), big: true }),
          h('div', { className: 'dmo-foot' }, h('span', null, reply ? `${whole(reply.wrote)} tokens written${reply.read ? `, ${whole(reply.read)} read` : ''}` : 'Last 60 seconds'), reply ? h('span', null, '60 s') : null)),
        h('section', { className: 'dmo-card', 'aria-label': 'Models in memory' }, h('div', { className: 'dmo-label' }, 'In memory'),
          h('ul', { className: 'dmo-mem' }, d.inMemory.length ? d.inMemory.map((m) => h(Model, { key: m.id, m })) : h('li', null, h('div', { className: 'dmo-name' }, 'No model loaded')))),
        h('div', { className: 'dmo-grid' },
          h(Card, { label: 'GPU load', value: plain(now.gpu), unit: '%', samples, pick: (s) => s.gpu, top: 100 }),
          h(Card, { label: 'Memory', value: plain(now.memory), unit: `of ${now.memoryTotal.toFixed(0)} GB`, samples, pick: (s) => s.memory, top: now.memoryTotal }),
          h(Card, { label: 'GPU temperature', value: plain(now.temp), unit: '°C', samples, pick: (s) => s.temp, top: 100 }),
          h(Card, { label: 'GPU power', value: plain(now.power), unit: 'W', samples, pick: (s) => s.power, top: highest(samples, (s) => s.power, 120) }))))
    }

    const ago = (s) => (s == null ? '' : s < 60 ? ', used just now' : `, unused for ${Math.floor(s / 60)} min`)
    function describe(m) {
      if (m.state === 'loading') return 'Loading…'
      const size = m.gb >= 1 ? `${whole(m.gb)} GB, ` : '', runs = m.runs ? `${m.runs} ${m.runs === 1 ? 'chat' : 'chats'} running` : ''
      return size + (runs || (m.state === 'busy' ? 'answering a request' : 'ready' + ago(m.idle)))
    }

    function Model({ m }) {
      const [step, setStep] = React.useState('') // '', 'sure' (asked once more) or 'going'
      const [error, setError] = React.useState('')
      const active = m.runs > 0 || m.state === 'busy'
      React.useEffect(() => { if (step !== 'sure') return; const t = setTimeout(() => setStep(''), 5000); return () => clearTimeout(t) }, [step])
      const click = async () => {
        if (active && step !== 'sure') { setError(''); return setStep('sure') }
        setStep('going'); setError('')
        try {
          const r = await fetch('/dsh-monitor/unload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: m.id }) })
          if (!r.ok) setError((await r.json()).error)
        } catch { setError('Harness did not answer.') }
        setStep('')
      }
      const text = step === 'going' ? 'Unloading…' : step === 'sure' && active ? 'Stop run and unload' : m.state === 'loading' ? 'Cancel' : 'Unload'
      return h('li', null,
        h('div', null, h('div', { className: 'dmo-name' }, m.name), h('div', { className: 'dmo-label' }, describe(m)), error ? h('p', { className: 'dmo-err', role: 'alert' }, error) : null),
        h(Button, { size: 'sm', variant: 'outline', disabled: step === 'going', onClick: click, 'aria-label': `${text}: ${m.name}` }, text))
    }

    const pill = (open) => function Pill() {
      const d = useData(), now = d?.samples.at(-1)
      if (!now) return null
      const text = now.state === 'writing' ? `${rate(current(d.samples))} tok/s · ${whole(d.reply?.wrote ?? 0)} tokens`
        : now.state === 'reading' ? 'Reading' : d.reply?.writeSpeed ? `${rate(d.reply.writeSpeed)} tok/s · ${whole(d.reply.wrote)} tokens` : stateText(d)
      return h('button', { type: 'button', className: 'dmo-pill dmo-live', title: 'Open the monitor', onClick: open },
        d.samples.some((s) => s.speed != null) ? h(Graph, { samples: d.samples, pick: speedOf, top: highest(d.samples, speedOf, 40) }) : h(IconGaugeOutlineRegular, { size: 14 }), h('span', null, text))
    }

    return {
      name: 'dsh-monitor',
      inject: ['slots', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        ctx.effect(() => { const s = document.createElement('style'); s.dataset.dshMonitor = ''; s.textContent = css; document.head.append(s); return () => s.remove() }, 'dsh-monitor: stylesheet')
        ctx.effect(() => ctx.sidebarRightTabs.register({ id: KIND, kind: KIND, title: () => 'Monitor',
          guide: [{ id: 'monitor', order: 5, title: () => 'Monitor', description: () => 'Speed, memory and temperature', icon: IconGaugeOutlineRegular }] }), 'dsh-monitor: tab')
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: KIND }, Monitor))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({ name: 'conversation.composer.dock', id: KIND, order: 10 }, pill(() => ctx.sidebarRight.openTab(KIND))))
      },
    }
  },
})
