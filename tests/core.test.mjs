import test from 'node:test'
import assert from 'node:assert/strict'
import * as C from '../public/js/core.js'
const mk = () => ({id: 1, teams: ['A', 'B', 'C', 'D'].map((x, i) => ({id: x, name: x, cap: x + 0, players: [0, 1, 2, 3, 4].map(k => x + k)})),
  games: [{m: 1, s: 'COMPLETE', w: 1, t: '2026-01-01', a: 'A', b: 'B'}, {m: 2, s: 'COMPLETE', w: 2, t: '2026-01-02', a: 'C', b: 'A'}, {m: null, s: 'PENDING', w: 0, t: '2026-01-03', a: 'B', b: 'C'}], parts: []})
test('steamIdOf достаёт account id из ссылки на аватар', () => {
  assert.equal(C.steamIdOf('https://x/avatars/76561198147389464.jpg?X=1'), 187123736)
  assert.equal(C.steamIdOf(null), null)
})
test('упаковка снимка обратима', () => {
  const t = mk(); t.parts = [{id: 'A0', st: 'ACTIVE', bid: 41.5, q: null, cap: true, w: 2, l: 0, earn: 20, team: 'A'}]
  const pl = Object.fromEntries(t.teams.flatMap(x => x.players).map(id => [id, {n: id, r: 7000, roles: []}]))
  const u = C.unpackBase(JSON.parse(JSON.stringify({...C.packBase([t], pl, t.id), excl: 36})))
  assert.equal(u.excl, 36)
  assert.deepEqual(u.tours[0].teams[0].players, t.teams[0].players)
  assert.equal(u.tours[0].teams[0].cap, 'A0'); assert.equal(u.tours[0].games[1].b, 'A')
  assert.equal(u.tours[0].parts[0].team, 'A'); assert.equal(u.players.get('A0').r, 7000)
})
test('победы, Эло и вероятность согласованы', () => {
  const t = mk(), pl = new Map(t.teams.flatMap(x => x.players).map(id => [id, {r: 7000}]))
  assert.deepEqual([C.records(t).get('A').w, C.records(t).get('B').l], [2, 1])
  const {elo} = C.buildElo([t]); assert.ok(elo.get('A0') > 0 && elo.get('B0') < 0)
  const S = C.strengths(t, pl, elo), p = C.winProb(S, 'A', 'B')
  assert.ok(p > .5); assert.ok(Math.abs(p + C.winProb(S, 'B', 'A') - 1) < 1e-9)
  const sim = C.simulate(t, S, 500), sum = k => [...sim.values()].reduce((s, x) => s + x[k], 0)
  assert.ok(Math.abs(sum('top1') - 1) < 1e-9); assert.ok(Math.abs(sum('top3') - 3) < 1e-9); assert.ok(Math.abs(sum('wins') - 3) < 1e-9)
})
test('сторона драфта определяется по победителю', () => {
  assert.deepEqual(C.linkDraft({a: 'A', b: 'B', w: 1}, {rw: 0}).sideOf, {A: 1, B: 0})
  assert.deepEqual(C.linkDraft({a: 'A', b: 'B', w: 2}, {rw: 0}).sideOf, {A: 0, B: 1})
})
test('план банов ставит сыгранного и побеждающего героя выше', () => {
  const d = (h, rw) => ({rw, pb: [], p: [{a: 5, s: 0, h, k: 1, d: 1, as: 1}]})
  const plan = C.banPlan([{acc: 5}], [d(1, 1), d(1, 1), d(1, 1), d(1, 1), d(2, 0), d(2, 0), d(2, 0), d(2, 0), d(3, 1)])
  assert.equal(plan[0].h, 1); assert.ok(!plan.some(x => x.h === 3))
})
test('редукцион: порог, время до цены, доход', () => {
  assert.equal(C.cutoff(Array.from({length: 130}, (_, i) => ({bid: 200 - i}))), 81)
  assert.equal(C.cutoff([{bid: 1}]), null)
  assert.ok(Math.abs(C.minutesTo(100, 91, .009) - 1000) < 1e-6); assert.equal(C.minutesTo(10, 20, .009), 0)
  // #8: первое место, 19-4, API показывает 310 $
  assert.equal(C.payout(19, 23, 0, 1, {winPrize: '10.00', losePrize: '5.00', team1Prize: '500.00'}), 310)
})
test('драфт капитанов: порядок, полнота, вероятности, уже сделанные пики', () => {
  const caps = Array.from({length: 24}, (_, i) => ({id: 'c' + i, r: 8000 - i * 100, roles: ['CARRY']})), pool = Array.from({length: 96}, (_, i) => ({id: 'p' + i, r: 9000 - i * 50, roles: ['MIDLANER']}))
  const o = C.draftOrder(caps); assert.equal(o.length, 96); assert.equal(o[0].id, 'c23'); assert.equal(o[23].id, 'c0'); assert.equal(o[24].id, 'c0'); assert.equal(o[95].id, 'c23')
  const s = C.simulateDraft({captains: caps, pool, runs: 80, done: ['p5']})
  for (const x of s.values()) assert.ok(Math.abs(x.by.reduce((a, b) => a + b.p, 0) - 1) < 1e-9)
  assert.equal(s.get('p5').by[0].id, 'c23'); assert.equal(s.get('p5').by[0].p, 1)
  assert.ok(s.get('p0').turn < s.get('p90').turn)
})
test('Эло берёт настоящую пятёрку матча, а не нынешний состав', () => {
  const t = mk(); t.games = [{...t.games[0], la: ['z0', 'z1', 'z2'], lb: ['B0', 'B1', 'B2']}]
  const {elo} = C.buildElo([t]); assert.ok(elo.get('z0') > 0); assert.equal(elo.has('A0'), false)
})
test('герои игрока: прошлое и текущий турнир складываются', () => {
  const past = {5: [[1, 10, 6, 1, 1, 1, 2, 1, 4, 3]]}, now = [{rw: 1, pb: [], p: [{a: 5, s: 0, h: 1, k: 1, d: 1, as: 1}]}]
  const [x] = C.playerHeroes(now, 5, past); assert.deepEqual([x.n, x.w, x.sn, x.sw], [11, 7, 4, 3])
  assert.equal(C.playerHeroes(now, 5, past, true)[0].n, 3)
})
test('резерв за $1 не капитан, прогон драфта восстанавливает выбор', () => {
  const pl = new Map([['c1', {id: 'c1', n: 'Low', r: 4000, roles: []}], ['c2', {id: 'c2', n: 'High', r: 8000, roles: []}], ['p1', {id: 'p1', n: 'a', r: 7000, roles: ['MID']}], ['p2', {id: 'p2', n: 'b', r: 6000, roles: ['CARRY']}]])
  const parts = [{id: 'x', bid: 1}, {id: 'c1', bid: 50, cap: true}, {id: 'c2', bid: 49, cap: true}, {id: 'p1', bid: 40}, {id: 'p2', bid: 40}]
  assert.ok(C.isReserve(parts[0])); assert.ok(!C.guessCaptains(parts).some(p => p.id === 'x'))
  const r = C.replayDraft([{team: {id: 't1', name: 'Team Low'}, user: {id: 'p2'}}, {team: {id: 't2', name: 'Team Renamed'}, user: {id: 'p1'}}], parts, pl)
  assert.deepEqual(r.map(x => [x.cap.id, x.at, x.cards.length]), [['c1', 1, 2], ['c2', 0, 1]])
  assert.ok(Math.abs(r[0].cards.reduce((s, c) => s + c.c, 0) - 1) < 1e-9)
})

test('заработок: ночная серия рвётся при пропуске, но набранное остаётся; обнулённые игры восстанавливаются', () => {
  const night = n => `2026-12-${String(n).padStart(2, '0')}T22:00:00Z` // 01:00 по Москве
  const five = from => Array.from({length: 5}, (_, i) => from + i)
  const games = [1, 2, 3, 4, 5].map(n => ({id: 'g' + n, w: 1, t: night(n), a: 'A', b: 'B'}))
  const lineup = new Map(games.map((g, i) => [g.id, [...(i === 4 ? [2, 3, 4, 5, 99] : five(1)), ...five(11)]]))
  const t = {id: 36, winPrize: 10, losePrize: 5, team1Prize: 500, teams: [{id: 'A', place: 1, cap: 2, players: [2, 3, 4, 5, 99]}, {id: 'B', cap: 11, players: five(11)}], games, parts: [
    {id: 1, w: 0, l: 0, earn: 40, team: null, st: 'BID', bid: 1}, {id: 2, w: 5, l: 0, earn: 150, team: 'A', st: 'ACTIVE', bid: 20}]}
  C.setLineups(t, lineup, [[1, 'A', night(1)], [99, 'A', night(5)]]); C.fixParts(t)
  assert.deepEqual(games[4].la, [2, 3, 4, 5, 99])
  assert.deepEqual([t.parts[0].w, t.parts[0].nb, t.parts[0].run], [4, 4, 0])
  assert.deepEqual(C.money(t, t.parts[0]), {games: 40, prize: 0, night: 15, total: 55, bid: 1})
  assert.deepEqual(C.money(t, t.parts[1]), {games: 50, prize: 100, night: 15, total: 165, bid: 20})
  assert.equal(C.nightPay({id: 21}, 6), 60); assert.equal(C.nightPay({id: 'pari-2', kind: 'super'}, 6), 0)
  assert.equal(C.isNight('2026-12-22T21:00:00Z'), true); assert.equal(C.isNight('2026-12-22T04:00:00Z'), false)
})

test('варды: повтор в одном месте и времени находится, далёкие и поздние не склеиваются', () => {
  const g = (t, x, y) => ({s: 0, d: 2400, w: [[0, t, x, y, 360, 0, 0], [0, 1500 + t * 9, 300, 200, 100, 1, 0]]})
  const r = C.wardSpots([g(20, 200, 210), g(40, 202, 212), g(60, 199, 209), {s: 1, d: 2400, w: [[0, 20, 200, 210, 360, 0, 0]]}])
  assert.equal(r.games, 3); assert.deepEqual([r.spots[0].n, r.spots[0].of, r.spots[0].hot, r.spots[0].t0, r.spots[0].t1, r.spots[0].end], [3, 3, 3, 20, 60, 400])
  assert.equal(r.spots.length, 2); assert.equal(r.spots[1].hot, 1)
  const m = {match_id: 1, duration: 1000, players: Array.from({length: 10}, (_, i) => ({obs_log: i ? [] : [{time: 10, x: 100, y: 120.5, ehandle: 7}], obs_left_log: i ? [] : [{time: 100, ehandle: 7, attackername: 'npc_dota_hero_axe'}], sen_log: []}))}
  assert.deepEqual(C.wardsOf(m), [[0, 0, 10, 200, 241, 90, 1]]); assert.equal(C.wardsOf({players: [{}]}), null)
  assert.deepEqual(C.wardXY(256, 256).map(x => Math.round(x * 100)), [50, 50])
})

test('варды: свежий матч добавляется к снимку один раз и с правильным игроком', () => {
  const snap = {who: ['a', 'b'], games: [{m: '1', s: 0, w: [[0, 10, 1, 1, 360, 0, 1]]}]}
  const r = C.mergeWards(snap, {who: ['c', 'b'], games: [{m: '1', s: 0, w: []}, {m: '2', s: 1, w: [[0, 20, 2, 2, 360, 0, 0], [0, 30, 2, 2, 360, 0, 1], [1, 5, 3, 3, 9, 0, null]]}]})
  assert.equal(r.games.length, 2); assert.deepEqual(r.who, ['a', 'b', 'c'])
  assert.deepEqual(r.games[1].w.map(x => x.at(-1)), [2, 1, null])
  assert.equal(snap.who.length, 2)
})

test('стороны берутся из матча, а не из журнала замен', () => {
  const ids = [...'abcdefghij'], parts = ids.map((id, i) => ({id, acc: i + 1})), p = ids.map((_, i) => ({a: i + 1, s: i < 5 ? 0 : 1}))
  const g = {id: 'g', m: '1', w: 2, t: '2026-09-10T10:00:00Z', a: 'A', b: 'B', la: ['a', 'b', 'c', 'f', 'g'], lb: ['d', 'e', 'h', 'i', 'j']}
  const t = {kind: 'super', parts, teams: [], games: [g]}
  C.fixSides(t, new Map([['1', {id: '1', rw: 1, p}]]))
  assert.deepEqual([g.la, g.lb], [['f', 'g', 'h', 'i', 'j'], ['a', 'b', 'c', 'd', 'e']])
  assert.deepEqual(C.common([t], 'a', 'f').map(x => [x.same, x.won]), [[false, true]])
  assert.deepEqual(C.mates([t], 'a').find(x => x.id === 'f'), {id: 'f', with: [0, 0], vs: [1, 0]})
})

test('история игр не зависит от порядка игроков в основном файле', () => {
  const ten = [...'abcdefghij'], g = {w: 1, m: '7', t: '2026-09-10T10:00:00Z', a: 'A', b: 'B', la: ten.slice(0, 5), lb: ten.slice(5)}, teams = [{id: 'A'}, {id: 'B'}]
  const h = JSON.parse(JSON.stringify(C.packHist([{id: 1, teams, games: [g]}], {}, 2))), tours = [{id: 1, teams, games: []}]
  C.addHist(tours, h)
  assert.deepEqual([tours[0].games[0].la, tours[0].games[0].lb, tours[0].games[0].m], [g.la, g.lb, '7'])
})

// ---------- журнал выплат, замены, чужие аккаунты ----------
const ten = (acc, a = 0) => ({p: acc.map((x, i) => ({a: x, s: (i < 5 ? a : 1 - a), h: i + 1}))})
const five = p => [1, 2, 3, 4, 5].map(i => p + i)
const cup = (la, lb, parts) => ({id: 1, kind: 'super', teams: [], parts: parts || [...la, ...lb].map((id, i) => ({id, n: id, acc: i + 100, w: 0, l: 0, earn: 0})), games: [{id: 'g', m: 9, w: 1, a: 'A', b: 'B', la, lb}]})
test('журнал выплат задаёт стороны и призы', () => {
  const t = cup(five('b'), five('a')); delete t.games[0].la
  C.setLedger(t, [...five('a').map(p => ['GAME_WIN', 'g', p, '10']), ...five('b').map(p => ['GAME_LOOSE', 'g', p, '5']), ['TOURNAMENT_GOLD', null, 'a1', '500']])
  assert.deepEqual(t.games[0].la, five('a')); assert.deepEqual(t.games[0].lb, five('b')); assert.equal(t.parts.find(p => p.id === 'a1').pz, 500)
})
test('вместо «Замены капитана» в игру попадает тот, кто играл', () => {
  const t = cup(five('a'), five('b')); Object.assign(t.parts[0], {n: 'Замена капитана команды X', acc: null})
  const m = {id: '9', ...ten([777, 101, 102, 103, 104, 105, 106, 107, 108, 109])}
  C.settle(t, new Map([['9', m]]), new Map([[777, 'guest']]), () => 0)
  assert.equal(t.games[0].la[0], 'guest'); assert.equal(t.parts.find(p => p.id === 'guest').sub, 1)
})
test('чужой аккаунт записывается на того, кто за ним сидел', () => {
  const t = cup(five('a'), five('b')), m = {id: '9', ...ten([555, 101, 102, 103, 104, 105, 106, 107, 108, 109])}
  assert.equal(C.settle(t, new Map([['9', m]]), new Map(), id => id === 'a1' ? 100 : 0).get('9').p[0].a, 100)
})
test('после последней игры шансы равны итоговым местам', () => {
  const t = {status: 'COMPLETE', teams: ['A', 'B', 'C', 'D'].map((id, i) => ({id, place: [2, 1, 3, 4][i]})), games: [{w: 1, a: 'A', b: 'C', s: 'COMPLETE'}, {w: 1, a: 'B', b: 'D', s: 'COMPLETE'}]}, r = C.simulate(t, new Map(t.teams.map(x => [x.id, {s: 0}])))
  assert.equal(r.get('B').top1, 1); assert.equal(r.get('A').top1, 0); assert.equal(r.get('D').top3, 0)
})
test('история MMR: пишем только изменения и считаем за срок', () => {
  const log = {}
  assert.equal(C.noteRating(log, 'a', 5000, 100), true)
  assert.equal(C.noteRating(log, 'a', 5000, 200), false)
  assert.equal(C.noteRating(log, 'a', 0, 250), false)
  C.noteRating(log, 'a', 5400, 300); C.noteRating(log, 'a', 5100, 400)
  assert.deepEqual(log.a, [[100, 5000], [300, 5400], [400, 5100]])
  assert.deepEqual(C.mmrSince(log.a, 350), {from: 5400, to: 5100, d: -300, at: 400, n: 1})
  assert.deepEqual(C.mmrSince(log.a), {from: 5000, to: 5100, d: 100, at: 400, n: 2})
  assert.equal(C.mmrSince(log.a, 500).n, 0)
  assert.equal(C.mmrSince([[600, 7000]], 500).d, 0)
  assert.equal(C.mmrSince(undefined), null)
})
test('история MMR: пересчёт шкалы не считается сливом', () => {
  const R = C.RESCALE, log = {}, add = (id, ...l) => l.forEach(([t, r]) => C.noteRating(log, id, r, R + t * 1440))
  add('a', [-30, 13808], [2, 8174], [40, 8400])
  assert.equal(log.a[1][3], 1); assert.equal(log.a[2][3], undefined); assert.equal(C.mmrSince(log.a).d, 226)
  assert.equal(C.mmrSince(log.a, R - 1440 * 60).d, 226)
  add('b', [-30, 12930], [90, 8300]); assert.equal(log.b[1][3], 1)
  add('c', [20, 8600], [60, 6700]); assert.equal(C.mmrSince(log.c).d, -1900)
  add('d', [-30, 6000], [60, 7000]); assert.equal(C.mmrSince(log.d).d, 1000)
  add('e', [-30, 9000], [-10, 7500]); assert.equal(C.mmrSince(log.e).d, -1500)
})
test('симуляция: у капитана четыре пика, его выбор соблюдается, игроки не повторяются', () => {
  const caps = Array.from({length: 24}, (_, i) => ({id: 'c' + i, r: 9000 - i, roles: ['MID']})), pool = Array.from({length: 96}, (_, i) => ({id: 'p' + i, r: 8000 - i * 10, roles: ['CARRY']}))
  const opt = {captains: caps, pool, mates: () => false, me: 'c20'}, a = C.mockDraft({...opt, rnd: C.seeded(1)}), own = a.steps.filter(s => s.k >= 0)
  assert.deepEqual(own.map(s => s.n), [4, 45, 52, 93]); assert.equal(new Set(a.steps.map(s => s.p.id)).size, 96)
  assert.deepEqual(own.map(s => s.cards.length), [8, 8, 8, 4])
  const want = own[0].cards[6].id, b = C.mockDraft({...opt, mine: [want], rnd: C.seeded(1)}); assert.equal(b.steps[3].p.id, want); assert.equal(b.steps[3].how, 'mine')
  assert.deepEqual(b.steps.slice(0, 3).map(s => s.p.id), a.steps.slice(0, 3).map(s => s.p.id))
  const live = C.mockDraft({...opt, done: ['p5', null, 'p0', 'p9'], rnd: C.seeded(1)}); assert.deepEqual(live.steps.slice(0, 4).map(s => s.p?.id ?? null), ['p5', null, 'p0', 'p9']); assert.equal(live.steps[3].how, 'real')
  const ch = C.turnChances(opt, 40); assert.equal(ch.length, 4); assert.ok(Math.abs([...ch[0].values()].reduce((x, y) => x + y) - 8) < 1e-6)
})
