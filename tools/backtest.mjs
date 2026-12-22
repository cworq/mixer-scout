// Точность прогноза матчей: коэффициенты учим на прошлых турнирах, проверяем на следующих.
import fs from 'node:fs'
import * as C from '../public/js/core.js'
const read = f => JSON.parse(fs.readFileSync(new URL('../public/data/' + f, import.meta.url))), {players, tours, ids} = C.unpackBase(read('base.json'))
C.addHist(tours, read('hist.json'), ids)
const at = t => Date.parse(t.startTime), main = tours.filter(t => !t.kind && t.teams.length === 24).sort((a, b) => at(a) - at(b))
function rows(useSuper) {
  const elo = new Map(), res = [], T = new Map(tours.map(t => [t.id, new Map(t.teams.map(x => [x.id, x.players]))])), rec = new Map()
  const games = tours.filter(t => useSuper || !t.kind).flatMap(t => t.games.filter(g => g.w && !g.wo).map(g => ({t, g}))).sort((a, b) => Date.parse(a.g.t) - Date.parse(b.g.t))
  const mean = (p, f) => p.length ? p.reduce((s, i) => s + f(i), 0) / p.length : 0
  for (const {t, g} of games) {
    const A = g.la?.length > 2 ? g.la : T.get(t.id).get(g.a) || [], B = g.lb?.length > 2 ? g.lb : T.get(t.id).get(g.b) || []
    if (A.length < 3 || B.length < 3) continue
    const e = p => mean(p, i => elo.get(i) || 0), m = p => mean(p, i => players.get(i)?.r || 0) / 1000, r = x => { const q = rec.get(t.id + x) || [0, 0]; return (q[0] - q[1]) / (q[0] + q[1] + 6) }, y = g.w === 1 ? 1 : 0
    if (!t.kind) res.push({t: t.id, y, f: [m(A) - m(B), (e(A) - e(B)) / 100, r(g.a) - r(g.b)]})
    const d = 16 * (y - 1 / (1 + 10 ** ((e(B) - e(A)) / 400)))
    for (const i of A) elo.set(i, (elo.get(i) || 0) + d); for (const i of B) elo.set(i, (elo.get(i) || 0) - d)
    for (const [x, w] of [[g.a, y], [g.b, 1 - y]]) { const q = rec.get(t.id + x) || [0, 0]; q[w ? 0 : 1]++; rec.set(t.id + x, q) }
  }
  return res
}
const P = (w, f, ix) => C.sigmoid(ix.reduce((s, i, j) => s + w[j] * f[i], 0))
function fit(R, ix) { let w = ix.map(() => 0); for (let k = 0; k < 800; k++) { const g = ix.map(() => 0); for (const r of R) { const d = r.y - P(w, r.f, ix); ix.forEach((i, j) => { g[j] += d * r.f[i] }) } w = w.map((v, j) => v + g[j] / R.length * 2) } return w }
for (const s of [false, true]) { const R = rows(s)
  for (const [n, ix] of [['только MMR', [0]], ['всё', [0, 1, 2]]]) { let ll = 0, ok = 0, c = 0
    for (const t of main.slice(-8)) { const i = main.indexOf(t), past = new Set(main.slice(0, i).map(x => x.id)), w = fit(R.filter(r => past.has(r.t)), ix); for (const r of R.filter(r => r.t === t.id)) { const p = P(w, r.f, ix); ll -= Math.log(r.y ? p : 1 - p); ok += (p > .5) === !!r.y; c++ } }
    console.log(s ? 'с супермиксерами' : 'без супермиксеров', n, 'logloss', (ll / c).toFixed(4), 'угадано', (ok / c * 100).toFixed(1) + '%', 'игр', c, 'веса', fit(R, ix).map(x => x.toFixed(3)).join(' ')) } }
