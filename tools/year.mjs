// Итоги 2026 года для страницы /2026: по каждому игроку, кто сыграл хотя бы одну игру.
// Берёт готовые файлы сайта и матчи из store/, пишет public/data/y26/. В сеть не ходит.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {unpackBase, addHist, money} from '../public/js/core.js'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'public/data/y26')
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))
const save = (f, d) => { const s = JSON.stringify(d), p = path.join(out, f); if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== s) fs.writeFileSync(p, s) }

// Игры на замене в супермиксерах есть в счёте, но не в деньгах. Сколько среди них побед, видно по недостающей сумме.
function paidGames({t, p, m}) {
  const W = Number(t.winPrize) || 10, L = Number(t.losePrize) || 5, miss = p.w * W + p.l * L - m.games, sw = p.sub ? (miss - L * p.sub) / (W - L) : 0, ok = Number.isInteger(sw) && sw >= 0 && sw <= p.sub
  return {w: {n: p.w - (ok ? sw : 0), usd: W}, l: {n: p.l - (ok ? p.sub - sw : 0), usd: L}}
}

export function yearOf({tours, players, alts = new Map(), matches, year = '2026'}) {
  const Y = tours.filter(t => t.startTime?.startsWith(year) && t.status === 'COMPLETE'), nick = id => players.get(id)?.pro || players.get(id)?.n || '?', who = ids => ids.filter(i => i && i !== '?').map(i => [i, nick(i)])
  const res = new Map(), get = id => res.get(id) || (res.set(id, {tours: [], games: []}), res.get(id))
  for (const t of Y) {
    const T = new Map(t.teams.map(x => [x.id, x]))
    for (const p of t.parts) if (p.w + p.l > 0) { const m = money(t, p); get(p.id).tours.push({t, p, team: T.get(p.team), m, $: m.total}) }
    for (const g of t.games) if (g.w && !g.wo) for (const [side, l, foe, a, b] of [[1, g.la, g.lb, g.a, g.b], [2, g.lb, g.la, g.b, g.a]]) for (const id of l || []) if (id !== '?') get(id).games.push({t, g, at: Date.parse(g.t), won: g.w === side, mine: l, foe, team: T.get(a)?.name, vs: T.get(b)?.name})
  }
  for (const [id, x] of res) if (!x.tours.length || !players.has(id)) res.delete(id)
  const rank = [...res].map(([id, x]) => [id, x.tours.reduce((s, r) => s + r.$, 0)]).sort((a, b) => b[1] - a[1]), place = new Map(rank.map(([id], i) => [id, i + 1]))
  // Счёт финала: последние подряд игры первой команды со второй.
  const finals = new Map(Y.map(t => {
    const a = t.teams.find(x => x.place === 1), b = t.teams.find(x => x.place === 2); if (!a || !b) return [t, null]
    const l = t.games.filter(g => g.w && !g.wo && [g.a, g.b].includes(a.id)).sort((p, q) => Date.parse(q.t) - Date.parse(p.t)), n = l.findIndex(g => ![g.a, g.b].includes(b.id)), f = n < 0 ? l : l.slice(0, n)
    const w = f.filter(g => (g.w === 1) === (g.a === a.id)).length; return [t, w >= 2 && w > f.length - w && f.length < 6 ? [w, f.length - w, b.name] : null]
  }))
  const list = []
  for (const [id, x] of res) {
    const w = x.tours.reduce((s, r) => s + r.p.w, 0), l = x.tours.reduce((s, r) => s + r.p.l, 0), earn = Math.round(place.get(id) && rank[place.get(id) - 1][1]), acc = players.get(id).acc
    const r = {id, n: nick(id), acc: acc || 0, w, l, tc: x.tours.length, earn, rank: place.get(id), of: res.size}
    // Из чего сложились деньги. За победу и поражение платят по-разному, в супермиксерах вдвое больше.
    if (earn > 0) {
      const rate = k => { const o = new Map(); for (const r of x.tours) { const {n, usd} = paidGames(r)[k]; if (n) o.set(usd, (o.get(usd) || 0) + n) } return [...o].sort((a, b) => a[0] - b[0]).map(([usd, n]) => [n, usd]) }
      const sum = l => l.reduce((s, [n, usd]) => s + n * usd, 0), part = k => Math.round(x.tours.reduce((s, r) => s + r.m[k], 0)), win = rate('w'), lose = rate('l'), paid = part('games')
      r.pay = {games: paid, ...(sum(win) + sum(lose) === paid ? {win, lose} : {big: x.tours.every(r => r.t.kind) ? 2 : x.tours.some(r => r.t.kind) ? 1 : 0}), prize: part('prize'), night: part('night'), sub: x.tours.reduce((s, r) => s + (r.p.sub || 0), 0), by: x.tours.slice().sort((a, b) => Date.parse(a.t.startTime) - Date.parse(b.t.startTime)).map(r => [r.t.name, Math.round(r.$)])}
    }
    // Лучший турнир: титул важнее, дальше призовые места, дальше деньги.
    const score = r => (r.team?.place <= 3 ? 1e6 * (4 - r.team.place) : 0) + (r.t.kind ? 1e5 : 0) * (r.team?.place <= 3 ? 1 : 0) + r.$, best = x.tours.slice().sort((a, b) => score(b) - score(a))[0]
    const wins = x.tours.filter(r => r.team?.place === 1).length, pl = best.team?.place || 0
    r.best = {name: best.t.name, place: pl, w: best.p.w, l: best.p.l, earn: Math.round(best.$), team: best.team?.name || '', five: best.team ? who([id, ...best.team.players.filter(i => i !== id)]).slice(0, 6) : [], final: pl === 1 ? finals.get(best.t) : null, wins}
    x.games.sort((a, b) => a.at - b.at)
    // Герои
    const H = new Map(), seen = []
    if (acc) for (const g of x.games) { const m = matches.get(String(g.g.m)), q = m?.p.find(q => (alts.get(q.a) || q.a) === acc); if (!q || ((q.s === 0) === (m.rw === 1)) !== g.won) continue; seen.push({g, m, q}); const o = H.get(q.h) || [q.h, 0, 0, 0, 0, 0]; o[1]++; o[2] += g.won; o[3] += q.k; o[4] += q.d; o[5] += q.as; H.set(q.h, o) }
    r.hn = H.size; r.hg = seen.length; r.heroes = [...H.values()].sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, 5).map(o => o.slice(0, 3))
    const top = [...H.values()].sort((a, b) => b[2] - a[2] || a[1] - b[1]); if (top[0]?.[2] >= 3) r.hero = [...top[0], top[1]?.[2] === top[0][2] ? 1 : 0]
    // Камбэк: самая большая яма по золоту в выигранном матче
    let cb = null
    for (const s of seen) if (s.g.won && s.m.ga?.length > 5) { const ga = s.m.ga.map(v => s.q.s ? -v : v), low = Math.min(...ga); if (low <= -5000 && (!cb || low < cb.low)) cb = {...s, ga, low} }
    if (cb) r.back = {t: cb.g.at, tour: cb.g.t.name, team: cb.g.team, vs: cb.g.vs, min: Math.floor(cb.m.d / 60), ga: cb.ga, us: cb.m.p.filter(p => p.s === cb.q.s).map(p => p.h), them: cb.m.p.filter(p => p.s !== cb.q.s).map(p => p.h), h: cb.q.h, kda: [cb.q.k, cb.q.d, cb.q.as]}
    // Серия
    let cur = [], run = []; for (const g of x.games) { if (g.won) { cur.push(g); if (cur.length > run.length) run = cur.slice() } else cur = [] }
    if (run.length >= 4) {
      const rows = [], teams = new Map(); for (const g of run) { const p = rows.at(-1); if (p && p[0] === g.vs && p[2] === g.t.id) p[1]++; else rows.push([g.vs, 1, g.t.id]); const k = g.t.id + '|' + g.team, o = teams.get(k) || {name: g.team, n: 0, five: new Map()}; o.n++; const f = g.mine.slice().sort().join(); o.five.set(f, (o.five.get(f) || 0) + 1); teams.set(k, o) }
      const o = [...teams.values()].sort((a, b) => b.n - a.n)[0], f = [...o.five].sort((a, b) => b[1] - a[1])[0][0].split(',')
      r.run = {n: run.length, from: run[0].at, to: run.at(-1).at, rows: rows.map(x => x.slice(0, 2)), team: o.name, tn: o.n, five: who([id, ...f.filter(i => i !== id)])}
    }
    // Напарник
    const M = new Map(); for (const g of x.games) for (const q of g.mine) if (q !== id && q !== '?') { const o = M.get(q) || {q, s: '', d: 0, from: g.at}; o.s += g.won ? 'W' : 'L'; o.d += g.won ? 1 : -1; o.to = g.at; M.set(q, o) }
    const mate = [...M.values()].filter(o => o.s.length >= 5 && o.d > 0).sort((a, b) => b.d - a.d || b.s.length - a.s.length)[0]
    if (mate) r.mate = {id: mate.q, n: nick(mate.q), s: mate.s, from: mate.from, to: mate.to}
    list.push(r)
  }
  return list.sort((a, b) => a.rank - b.rank)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  // Две недели после Нового года ещё могут поправить счёт и призы, дальше итоги не меняются.
  if (Date.now() > Date.UTC(2027, 0, 15)) process.exit()
  const b = unpackBase(read('public/data/base.json')), heroes = read('public/data/heroes.json'); addHist(b.tours, read('public/data/hist.json'))
  const matches = new Map(); for (const f of fs.readdirSync(path.join(root, 'store'))) if (/^matches-/.test(f)) for (const m of read('store/' + f)) if (m?.id) matches.set(String(m.id), m)
  const list = yearOf({tours: b.tours, players: b.players, alts: new Map(b.alts), matches})
  if (list.length < 300) throw Error('Мало игроков: ' + list.length)
  fs.mkdirSync(out, {recursive: true})
  const shards = {}; for (const r of list) (shards[r.id[0]] ??= {})[r.id] = r
  for (const [k, v] of Object.entries(shards)) save(k + '.json', v)
  save('list.json', list.map(r => [r.id, r.n, b.players.get(r.id).n === r.n ? '' : b.players.get(r.id).n, r.w + r.l]))
  save('heroes.json', Object.fromEntries(Object.entries(heroes).map(([k, h]) => [k, h.slice(0, 2)])))
  console.log('Итоги года: игроков', list.length)
}
