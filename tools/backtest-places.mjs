// Честность шансов на топ-3: прошлые турниры «замораживаем» после N игр и сверяем прогноз с итогом.
import fs from 'node:fs'
import * as C from '../public/js/core.js'
const read = f => JSON.parse(fs.readFileSync(new URL('../public/data/' + f, import.meta.url))), {players, tours, ids} = C.unpackBase(read('base.json'))
C.addHist(tours, read('hist.json'), ids)
const done = tours.filter(t => t.status === 'COMPLETE' && t.teams.length === 24)
for (const cut of [70, 120, 190]) {
  const bins = {}; let brier = 0, base = 0, n = 0
  for (const t of done) {
    const games = t.games.slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t)).map((g, i) => i < cut ? g : {...g, w: 0, s: 'PENDING'})
    const frozen = {...t, games}, past = [...tours.filter(x => Date.parse(x.startTime) < Date.parse(t.startTime)), frozen]
    const S = C.strengths(frozen, players, C.buildElo(past).elo), sim = C.simulate(frozen, S, 2000)
    const wins = C.records(t), top = [...t.teams].sort((a, b) => (a.place || 99) - (b.place || 99) || wins.get(b.id).w - wins.get(a.id).w).slice(0, 3).map(x => x.id)
    for (const x of t.teams) { const p = sim.get(x.id).top3, y = top.includes(x.id) ? 1 : 0; brier += (p - y) ** 2; base += (.125 - y) ** 2; n++; const b = [0, .05, .15, .3, .5, .7, .9].filter(v => p >= v).pop(); const q = bins[b] ??= [0, 0, 0]; q[0]++; q[1] += p; q[2] += y }
  }
  console.log(`после ${cut} игр: Brier ${(brier / n).toFixed(4)} (наугад ${(base / n).toFixed(4)})`, Object.entries(bins).sort((a, b) => a[0] - b[0]).map(([, v]) => `${(v[1] / v[0] * 100).toFixed(0)}%→${(v[2] / v[0] * 100).toFixed(0)}% (${v[0]})`).join('  '))
}
