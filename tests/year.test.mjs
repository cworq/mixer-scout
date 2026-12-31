import test from 'node:test'
import assert from 'node:assert/strict'
import {yearOf} from '../tools/year.mjs'
const ids = ['a1', 'a2', 'a3', 'a4', 'a5'], foe = ['b1', 'b2', 'b3', 'b4', 'b5']
const players = new Map([...ids, ...foe].map((id, i) => [id, {id, n: id.toUpperCase(), acc: i + 1}]))
const game = (i, w) => ({m: String(i), w, t: new Date(Date.UTC(2026, 6, i)).toISOString(), a: 'A', b: 'B', la: ids, lb: foe})
const res = 'WLWWWW'
const part = (id, team, w, l, earn) => ({id, team, w, l, earn, bid: 5, cap: false, nb: 0, pz: 0})
const tour = {id: 1, name: 'Кубок', status: 'COMPLETE', startTime: '2026-07-01', teams: [{id: 'A', name: 'Наши', place: 1, players: ids}, {id: 'B', name: 'Они', place: 2, players: foe}], games: [...res].map((r, i) => game(i + 1, r === 'W' ? 1 : 2)), parts: [...ids.map(i => part(i, 'A', 5, 1, 100)), ...foe.map(i => part(i, 'B', 1, 5, 35))]}
const match = (i, r, ga) => [String(i), {id: String(i), t: 0, d: 2400, rw: r === 'W' ? 1 : 0, ga, p: [...ids, ...foe].map((_, k) => ({a: k + 1, s: k < 5 ? 0 : 1, h: k + 1, k: 1, d: 2, as: 3}))}]
const matches = new Map([...res].map((r, i) => match(i + 1, r, i === 2 ? [0, -2000, -9000, -12000, 100, 3000] : [0, 1, 2, 3, 4, 5])))
test('итоги года: победы, титул, герой, камбэк, серия, напарник', () => {
  const list = yearOf({tours: [tour, {...tour, id: 2, startTime: '2025-07-01'}, {...tour, id: 3, status: 'ACTIVE'}], players, matches}), me = list.find(r => r.id === 'a1'), he0 = list.find(r => r.id === 'b1')
  assert.equal(list.length, 10); assert.deepEqual([me.w, me.l, me.tc, me.of], [5, 1, 1, 10])
  assert.deepEqual([me.best.place, me.best.wins, me.best.five.length, me.best.five[0][0]], [1, 1, 5, 'a1'])
  assert.deepEqual([me.earn, me.pay.games, me.pay.prize, me.pay.by], [100, 100, 0, [['Кубок', 100]]]); assert.ok(!me.pay.win)
  assert.deepEqual([he0.pay.win, he0.pay.lose], [[[1, 10]], [[5, 5]]])
  assert.deepEqual(me.hero.slice(0, 3), [1, 6, 5]); assert.equal(Math.min(...me.back.ga), -12000); assert.equal(me.back.vs, 'Они')
  assert.deepEqual([me.run.n, me.run.rows], [4, [['Они', 4]]]); assert.equal(me.mate.s, res)
  const he = list.find(r => r.id === 'b1'); assert.equal(he.best.place, 2); assert.ok(!he.hero && !he.back && !he.run && !he.mate)
})
