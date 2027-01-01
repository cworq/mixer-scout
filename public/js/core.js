// Общая логика без DOM: работает и в браузере, и в сборщике, и в тестах.
export function steamIdOf(avatar) {
  const id = String(avatar || '').match(/7656\d{13}/)?.[0]
  return id ? Number(BigInt(id) - 76561197960265728n) : null
}
// Из мегабайта OpenDota оставляем драфт, составы и итоговые цифры.
export function compactMatch(m) {
  if (!m?.match_id || !Array.isArray(m.players) || m.players.length !== 10) return null
  return {
    id: String(m.match_id), t: m.start_time, d: m.duration, rw: m.radiant_win ? 1 : 0, s: [m.radiant_score, m.dire_score],
    pb: (m.picks_bans || []).slice().sort((a, b) => a.order - b.order).map(p => [p.team, p.is_pick ? 1 : 0, p.hero_id]),
    p: m.players.map(p => ({a: p.account_id || null, s: p.player_slot < 128 ? 0 : 1, h: p.hero_id, k: p.kills, d: p.deaths, as: p.assists, nw: p.net_worth ?? null, gpm: p.gold_per_min ?? null, lane: p.lane_role ?? null, g10: p.gold_t?.[10] ?? null})),
    ga: m.radiant_gold_adv ? m.radiant_gold_adv.filter((_, i) => i % 2 === 0) : null
  }
}
// Варды матча: [номер игрока 0–9, 0 обзорный или 1 сентри, секунда, x, y, сколько простоял, снял ли его соперник].
// Координаты OpenDota в клетках по 128 единиц, храним половинки клеток, чтобы числа были целыми. null: повтор ещё не разобран.
export function wardsOf(m) {
  if (!m.players?.some(p => p.obs_log)) return null
  return m.players.flatMap((p, i) => [['obs', 360], ['sen', 420]].flatMap(([key, life], type) => {
    const left = new Map((p[key + '_left_log'] || []).map(x => [x.ehandle, x]))
    return (p[key + '_log'] || []).map(w => { const x = left.get(w.ehandle), dur = x ? x.time - w.time : Math.min(life, m.duration - w.time); return [i, type, w.time, Math.round(w.x * 2), Math.round(w.y * 2), dur, x && dur < life - 5 && x.attackername ? 1 : 0] })
  })).sort((a, b) => a[2] - b[2])
}

// ---------- снимок истории ----------
// Игры прошлых турниров нужны только странице игрока, поэтому они лежат отдельно (hist), а сила игроков уже посчитана (elo).
export function packBase(full, players, curId, elo = new Map()) {
  const ids = Object.keys(players), pi = new Map(ids.map((id, i) => [id, i]))
  return {at: Date.now(),
    players: ids.map(id => { const p = players[id]; return [id, p.n, p.pro, p.r, p.lb, p.acc, p.win, p.lose, p.roles, Math.round((elo.get(id) || 0) * 10) / 10, ...(p.guess ? [1] : [])] }),
    tours: full.map(({teams, games, parts, moves, v, ...t}) => {
      const ti = new Map(teams.map((x, i) => [x.id, i]))
      return {...t,
        teams: teams.map(x => [x.id, x.name, pi.get(x.cap) ?? -1, x.place, x.players.map(p => pi.get(p) ?? -1)]),
        games: (t.kind || t.id !== curId ? [] : games).map(g => [g.m, g.s, g.w, g.t, g.wo ? 1 : 0, ti.get(g.a), ti.get(g.b), ...(g.la ? [g.la.map(p => pi.get(p) ?? -1), g.lb.map(p => pi.get(p) ?? -1)] : [])]),
        parts: parts.filter(p => pi.has(p.id)).map(p => [pi.get(p.id), p.st, p.bid, p.q, p.cap ? 1 : 0, p.w, p.l, p.earn, p.team ? ti.get(p.team) ?? -1 : -1, p.nb || 0, p.pz ?? null, p.sub || 0])}
    })}
}
export function packHist(full, players, curId) {
  // Свой список игроков: файл не должен зависеть от порядка людей в base.json, иначе после обновления номера съедут.
  const pi = new Map(), at = x => { const p = players[x] === undefined && Object.keys(players).length ? '?' : x; return pi.get(p) ?? (pi.set(p, pi.size), pi.size - 1) } // «?»: кто играл, неизвестно
  const games = Object.fromEntries(full.filter(t => t.id !== curId).map(t => [t.id, t.games.filter(g => g.w && !g.wo && g.la?.length > 2 && g.lb?.length > 2).map(g => [g.w, g.t, t.teams.findIndex(x => x.id === g.a), t.teams.findIndex(x => x.id === g.b), g.la.map(at), g.lb.map(at), g.m])]))
  return {ids: [...pi.keys()], games}
}
// Возвращает прошлым турнирам их игры.
export function addHist(tours, {ids, games}) {
  for (const t of tours) if (games[t.id]) t.games = games[t.id].map(g => ({w: g[0], t: g[1], a: t.teams[g[2]]?.id, b: t.teams[g[3]]?.id, la: g[4].map(i => ids[i]).filter(Boolean), lb: g[5].map(i => ids[i]).filter(Boolean), m: g[6]}))
}
export function unpackBase(b) {
  const ids = b.players.map(p => p[0])
  const players = new Map(b.players.map(p => [p[0], {id: p[0], n: p[1], pro: p[2], r: p[3], lb: p[4], acc: p[5], win: p[6], lose: p[7], roles: p[8] || [], guess: !!p[10]}])), elo = new Map(b.players.map(p => [p[0], p[9] || 0]))
  const tours = b.tours.map(t => ({...t,
    teams: t.teams.map(x => ({id: x[0], name: x[1], cap: ids[x[2]], place: x[3], players: x[4].map(i => ids[i]).filter(Boolean)})),
    games: t.games.map(g => ({m: g[0], s: g[1], w: g[2], t: g[3], wo: !!g[4], a: t.teams[g[5]]?.[0], b: t.teams[g[6]]?.[0], ...(g[7] && {la: g[7].map(i => ids[i]).filter(Boolean), lb: g[8].map(i => ids[i]).filter(Boolean)})})).filter(g => g.a && g.b),
    parts: t.parts.map(p => ({id: ids[p[0]], st: p[1], bid: p[2], q: p[3], cap: !!p[4], w: p[5], l: p[6], earn: p[7], team: t.teams[p[8]]?.[0] || null, nb: p[9] || 0, pz: p[10] ?? undefined, sub: p[11] || 0}))}))
  return {at: b.at, excl: b.excl, alts: b.alts || [], players, tours, elo, ids}
}

// ---------- модель силы ----------
// Коэффициенты подобраны логистической регрессией на 4353 играх 2025–2026 годов (tools/backtest.mjs).
const W = {mmr: 0.392, elo: 0.572, rec: 0.817}
export const sigmoid = x => 1 / (1 + Math.exp(-x))
const played = g => g.w && !g.wo
// Кто играл: пятёрка из матча, а если матча ещё нет, нынешний состав команды.
const five = (g, side, T) => g['l' + side]?.length > 2 ? g['l' + side] : T.get(g[side])?.players || []
// start: сила игроков до этих турниров, если она уже посчитана.
export function buildElo(tours, start) {
  const elo = new Map(start), count = new Map()
  const games = tours.flatMap(t => {
    const T = new Map(t.teams.map(x => [x.id, x]))
    return t.games.filter(g => played(g) && T.has(g.a) && T.has(g.b)).map(g => ({t: Date.parse(g.t), w: g.w, A: five(g, 'a', T), B: five(g, 'b', T)})).filter(g => g.A.length > 2 && g.B.length > 2)
  }).sort((x, y) => x.t - y.t)
  const avg = p => p.length ? p.reduce((s, i) => s + (elo.get(i) || 0), 0) / p.length : 0
  for (const g of games) {
    const exp = 1 / (1 + 10 ** ((avg(g.B) - avg(g.A)) / 400)), d = 16 * ((g.w === 1 ? 1 : 0) - exp)
    for (const i of g.A) { elo.set(i, (elo.get(i) || 0) + d); count.set(i, (count.get(i) || 0) + 1) }
    for (const i of g.B) { elo.set(i, (elo.get(i) || 0) - d); count.set(i, (count.get(i) || 0) + 1) }
  }
  return {elo, count}
}
export function records(tour) {
  const r = new Map(tour.teams.map(t => [t.id, {w: 0, l: 0, form: []}]))
  for (const g of tour.games.filter(g => g.w).sort((x, y) => Date.parse(x.t) - Date.parse(y.t)))
    for (const [id, won] of [[g.a, g.w === 1], [g.b, g.w === 2]]) { const x = r.get(id); if (x) { x[won ? 'w' : 'l']++; x.form.push(won ? 1 : 0) } }
  return r
}
export function strengths(tour, players, elo) {
  const rec = records(tour)
  return new Map(tour.teams.map(t => {
    const n = t.players.length || 1, r = rec.get(t.id)
    const mmr = t.players.reduce((s, i) => s + (players.get(i)?.r || 0), 0)
    const e = t.players.reduce((s, i) => s + (elo.get(i) || 0), 0) / n
    return [t.id, {mmr, elo: e, ...r, s: W.mmr * mmr / n / 1000 + W.elo * e / 100 + W.rec * (r.w - r.l) / (r.w + r.l + 6)}]
  }))
}
export const winProb = (S, a, b) => sigmoid((S.get(a)?.s || 0) - (S.get(b)?.s || 0))

// Доигрываем турнир много раз. Шум силы отражает, что силу команды мы знаем неточно.
const finalOrder = (tour, w) => tour.teams.map((t, i) => [t.id, t.place || 99, w[i]]).sort((a, b) => a[1] - b[1] || b[2] - a[2]).map(x => x[0])
export function simulate(tour, S, runs = 4000, rnd = Math.random) {
  const ids = tour.teams.map(t => t.id), ix = new Map(ids.map((id, i) => [id, i])), n = ids.length
  const base = new Float64Array(n), left = []
  for (const g of tour.games) {
    if (!ix.has(g.a) || !ix.has(g.b)) continue
    if (g.w) base[ix.get(g.w === 1 ? g.a : g.b)]++
    else if (g.s !== 'COMPLETE') left.push([ix.get(g.a), ix.get(g.b)])
  }
  // Всё сыграно: места уже известны, гадать нечего.
  if (!left.length && n) { const done = finalOrder(tour, base), at = new Map(done.map((id, i) => [id, i])); return new Map(ids.map((id, i) => [id, {top1: +(at.get(id) === 0), top3: +(at.get(id) < 3), wins: base[i]}])) }
  if (n < 3) return new Map(ids.map((id, i) => [id, {top1: 0, top3: 0, wins: base[i]}]))
  const s0 = ids.map(id => S.get(id).s), top1 = Array(n).fill(0), top3 = Array(n).fill(0), wins = Array(n).fill(0)
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd())
  for (let k = 0; k < runs; k++) {
    const w = Float64Array.from(base), s = s0.map(x => x + gauss() * 0.3)
    for (const [a, b] of left) w[rnd() < sigmoid(s[a] - s[b]) ? a : b]++
    const order = [...w.keys()].map(i => [w[i] + rnd() * 0.5, i]).sort((x, y) => y[0] - x[0])
    top1[order[0][1]]++; for (const o of order.slice(0, 3)) top3[o[1]]++
    for (let i = 0; i < n; i++) wins[i] += w[i]
  }
  return new Map(ids.map((id, i) => [id, {top1: top1[i] / runs, top3: top3[i] / runs, wins: wins[i] / runs}]))
}

// ---------- заработок ----------
// Ночные: серия матчей подряд, начатых с 00:00 до 07:00 по Москве. Пропуск ночного матча своей команды обнуляет
// серию, но уже набранное остаётся. Суммы из канала PARI MIXER CUP: в первом сезоне ступени складывались,
// с мая 2026 платят за лучшую серию. Для супермиксеров ночные не объявляли.
export function nightRule(t) {
  if (t.kind || !(Number(t.id) >= 21)) return null
  return Number(t.id) === 21 ? [[2, 15], [4, 35], [6, 60]] : [[2, 5], [4, 15], [6, 30]]
}
export const isNight = time => new Date(Date.parse(time) + 108e5).getUTCHours() < 7
export const nightPay = (t, best) => (nightRule(t) || []).reduce((s, [n, usd]) => best >= n ? usd : s, 0)
// Mixer Cup отдаёт десятку игроков каждой игры без команд. Делим её по составам и журналу замен.
// lineup: «id игры → [id игроков]», moves: [[id игрока, id команды, время]] из журнала выборов и замен.
export function setLineups(t, lineup, moves) {
  const at = new Map(), add = (p, team, time) => p && team && (at.get(p) || at.set(p, []).get(p)).push([team, time])
  for (const [p, team, time] of moves) add(p, team, time ? Date.parse(time) : 0)
  for (const x of t.teams) { add(x.cap, x.id, 0); for (const p of x.players) if (!at.get(p)?.some(y => y[0] === x.id)) add(p, x.id, 0) }
  for (const p of t.parts) if (p.team && !at.get(p.id)?.some(y => y[0] === p.team)) add(p.id, p.team, 0)
  for (const g of t.games) {
    const ten = lineup.get(g.id); if (!ten?.length || g.ok) continue
    const when = Date.parse(g.t) + 6e5, sides = {a: [], b: []}, unsure = []
    for (const p of ten) {
      const x = (at.get(p) || []).filter(y => y[0] === g.a || y[0] === g.b).sort((x, y) => y[1] - x[1]), one = x.find(y => y[1] <= when) || x[0]
      one ? sides[one[0] === g.a ? 'a' : 'b'].push(p) : unsure.push(p)
    }
    for (const p of unsure) sides[sides.a.length < sides.b.length ? 'a' : 'b'].push(p)
    g.la = sides.a; g.lb = sides.b
  }
  // Запись о замене иногда опаздывает, и выходит 6 на 4. Лишний тот, кто реже всех играл за эту команду.
  const seen = new Map(), key = (p, team) => p + team
  for (const g of t.games) if (g.la?.length === 5 && g.lb.length === 5) for (const [list, team] of [[g.la, g.a], [g.lb, g.b]]) for (const p of list) seen.set(key(p, team), (seen.get(key(p, team)) || 0) + 1)
  for (const g of t.games) if (g.la && !g.ok && g.la.length + g.lb.length === 10) while (g.la.length !== 5) {
    const [from, to, team, other] = g.la.length > 5 ? [g.la, g.lb, g.a, g.b] : [g.lb, g.la, g.b, g.a], n = p => (seen.get(key(p, team)) || 0) - (seen.get(key(p, other)) || 0)
    const p = from.reduce((x, y) => n(y) < n(x) ? y : x); from.splice(from.indexOf(p), 1); to.push(p)
  }
}
// Вместо вышедшего на замену Mixer Cup в супермиксерах пишет «Замена капитана команды …». Это не человек.
export const isStub = p => /^замена капитана/i.test(p?.n || '')
// Официальный журнал выплат: за каждую игру сказано, кому заплатили за победу, а кому за поражение, и кто взял призы.
// rows: [[тип, id игры, id игрока, сумма]]. Составы отсюда точные, такие игры помечаем ok и больше не трогаем.
export function setLedger(t, rows) {
  const games = new Map(), prize = new Map()
  for (const [type, game, user, sum] of rows) {
    if (/^TOURNAMENT_/.test(type)) prize.set(user, (prize.get(user) || 0) + Number(sum))
    else if (/^GAME_(WIN|LOOSE)$/.test(type)) { const x = games.get(game) || games.set(game, {w: new Set(), l: new Set()}).get(game); x[type === 'GAME_WIN' ? 'w' : 'l'].add(user) }
  }
  for (const g of t.games) {
    const x = games.get(g.id); if (!g.w || x?.w.size !== 5 || x.l.size !== 5) continue
    g.la = [...(g.w === 1 ? x.w : x.l)]; g.lb = [...(g.w === 1 ? x.l : x.w)]; g.ok = 1
  }
  for (const p of t.parts) p.pz = prize.get(p.id) || 0
}
const sidesOf = (g, m, acc) => {
  // Где какая команда: по большинству известных аккаунтов.
  const side = new Map(m.p.filter(p => p.a).map(p => [p.a, p.s])), n = [0, 0]
  for (const p of g.la) { const s = side.get(acc(p)); if (s != null) n[s]++ }
  for (const p of g.lb) { const s = side.get(acc(p)); if (s != null) n[1 - s]++ }
  return n[0] === n[1] ? null : n[0] > n[1] ? 0 : 1
}
// Участник без ссылки на Steam: один и тот же незнакомый аккаунт на его стороне почти во всех играх.
export function inferAcc(t, matches) {
  const acc = new Map(t.parts.map(p => [p.id, p.acc])), taken = new Set([...acc.values()].filter(Boolean)), stub = new Set(t.parts.filter(isStub).map(p => p.id)), votes = new Map(), n = new Map(), out = new Map()
  for (const g of t.games) {
    const m = g.la && matches.get(String(g.m)); if (m?.p.length !== 10) continue
    const a = sidesOf(g, m, p => acc.get(p)); if (a == null) continue
    for (const [list, s] of [[g.la, a], [g.lb, 1 - a]]) {
      const extra = m.p.filter(p => p.s === s && p.a && !taken.has(p.a)).map(p => p.a)
      for (const id of list) if (!acc.get(id) && !stub.has(id)) { n.set(id, (n.get(id) || 0) + 1); const v = votes.get(id) || votes.set(id, new Map()).get(id); for (const x of extra) v.set(x, (v.get(x) || 0) + 1) }
    }
  }
  for (const [id, v] of votes) {
    const [x, y] = [...v].sort((a, b) => b[1] - a[1]), all = n.get(id)
    if (x && all >= 4 && x[1] >= all * 0.9 && (y?.[1] || 0) < x[1] * 0.8) out.set(id, x[0])
  }
  const count = new Map(); for (const a of out.values()) count.set(a, (count.get(a) || 0) + 1)
  return new Map([...out].filter(([, a]) => count.get(a) === 1))
}
// Кто на самом деле сидел за каждым аккаунтом. На замене вместо «Замены капитана» ставим настоящего игрока,
// а игры с чужого аккаунта записываем на того, кто играл. who: аккаунт → id, main: id → его основной аккаунт.
// Возвращает матчи, где аккаунты уже основные, и дополняет alts (чужой аккаунт → сколько раз кто с него играл).
export function settle(t, matches, who, main, alts = new Map()) {
  const acc = new Map(t.parts.map(p => [p.id, p.acc])), stub = new Set(t.parts.filter(isStub).map(p => p.id)), out = new Map(matches), jobs = []
  for (const g of t.games) {
    const m = g.la && matches.get(String(g.m)); if (m?.p.length !== 10) continue
    const a = sidesOf(g, m, p => acc.get(p)); if (a == null) continue
    const own = new Map()
    for (const key of ['la', 'lb']) {
      const s = key === 'la' ? a : 1 - a, there = new Set(m.p.filter(p => p.s === s && p.a).map(p => p.a))
      const lost = []; for (const id of g[key]) there.has(acc.get(id)) ? (own.set(acc.get(id), id), there.delete(acc.get(id))) : lost.push(id)
      const all = new Set([...g.la, ...g.lb]), stand = lost.filter(id => stub.has(id)), real = lost.filter(id => !stub.has(id))
      // Замена: ровно одно место и ровно один знакомый аккаунт, которого нет в составе.
      const guests = [...there].filter(x => who.has(x) && !all.has(who.get(x)))
      if (stand.length === 1 && guests.length === 1 && (real.length === 0 || there.size > 1)) {
        const id = who.get(guests[0]); g[key] = g[key].map(p => p === stand[0] ? id : p); own.set(guests[0], id); there.delete(guests[0]); stand.pop()
        let p = t.parts.find(p => p.id === id); if (!p) t.parts.push(p = {id, st: 'SUB', bid: 0, q: null, cap: false, w: 0, l: 0, earn: 0, pz: 0, team: null, acc: guests[0], roles: [], add: 1})
        p.sub = (p.sub || 0) + 1; if (!p.acc) p.acc = guests[0]; acc.set(id, p.acc)
      }
      if (!stand.length && real.length === 1 && there.size === 1) { const x = [...there][0]; own.set(x, real[0]); const v = alts.get(x) || alts.set(x, new Map()).get(x); v.set(real[0], (v.get(real[0]) || 0) + 1) }
      else if (real.length) jobs.push([own, real, there])
    }
    out.set(m.id, {m, own})
  }
  // Двое с чужих аккаунтов в одной команде: узнаём по другим играм.
  for (const [own, real, there] of jobs) for (const x of there) { const id = real.find(p => (alts.get(x)?.get(p) || 0) >= 3); if (id) own.set(x, id) }
  for (const [k, v] of out) if (v.own) out.set(k, {...v.m, p: v.m.p.map(p => { const id = own(v, p.a), x = id && main(id); return x && x !== p.a ? {...p, a: x} : p })})
  return out
  function own(v, a) { return v.own.get(a) }
}
// Кто с кем играл на самом деле. Журнал замен не знает о недельных перестановках в супермиксерах, поэтому стороны
// берём из самого матча OpenDota. Где матча нет, ставим игрока в команду, за которую он играл в ближайшие дни.
// Если и так не выходит 5 на 5, состав стираем: лучше не показать игру, чем показать неправду.
export function fixSides(t, matches) {
  const acc = new Map(t.parts.map(p => [p.id, p.acc])), sure = new Map(), rest = []
  const note = (g, when = Date.parse(g.t)) => { for (const [l, team] of [[g.la, g.a], [g.lb, g.b]]) for (const p of l) (sure.get(p) || sure.set(p, []).get(p)).push([when, team]) }
  for (const g of t.games) {
    if (!g.la || !g.w) continue
    if (g.ok) { note(g); continue }
    const m = matches.get(String(g.m)), ten = [...g.la, ...g.lb]
    if (m?.p.length !== 10 || ten.length !== 10) { rest.push(g); continue }
    const side = new Map(m.p.filter(p => p.a).map(p => [p.a, p.s])), S = [[], []], lost = []
    for (const p of ten) { const s = side.get(acc.get(p)); s == null ? lost.push(p) : S[s].push(p) }
    // Незнакомый аккаунт (играл с другого): место одно, если на другой стороне уже все пятеро.
    if (S[0].length === 5) S[1].push(...lost); else if (S[1].length === 5) S[0].push(...lost)
    else for (const p of lost) { const mates = g.la.includes(p) ? g.la : g.lb, n = s => mates.filter(q => S[s].includes(q)).length; S[n(0) > n(1) ? 0 : 1].push(p) }
    if (S[0].length !== 5 || S[1].length !== 5) { rest.push(g); continue }
    const agree = S[0].filter(p => g.la.includes(p)).length, clean = agree === 5 || agree === 0, a = clean ? (agree ? 0 : 1) : (g.w === 1) === (m.rw === 1) ? 0 : 1
    g.la = S[a]; g.lb = S[1 - a]; note(g)
  }
  if (!t.kind) return
  // Счёт на сайте иногда правили вручную, и победитель не совпадает с OpenDota. Такую игру выдают соседние:
  // почти все игроки оказываются «в чужой команде». Меняем стороны местами.
  for (let again = 0; again < 2; again++) for (const g of t.games) if (g.la?.length === 5 && !g.ok && !rest.includes(g)) {
    const at = Date.parse(g.t); let same = 0, swap = 0
    for (const [l, mine, other] of [[g.la, g.a, g.b], [g.lb, g.b, g.a]]) for (const p of l) for (const [when, team] of sure.get(p)) if (when !== at && Math.abs(when - at) < 3 * 864e5) { if (team === mine) same++; else if (team === other) swap++ }
    if (swap > same * 2) { [g.la, g.lb] = [g.lb, g.la]; for (const [l, team] of [[g.la, g.a], [g.lb, g.b]]) for (const p of l) sure.get(p).find(x => x[0] === at)[1] = team }
  }
  for (const g of rest) {
    const at = Date.parse(g.t), S = {[g.a]: [], [g.b]: []}
    for (const p of [...g.la, ...g.lb]) { const x = (sure.get(p) || []).filter(y => y[1] === g.a || y[1] === g.b).sort((x, y) => Math.abs(x[0] - at) - Math.abs(y[0] - at))[0]; if (x) S[x[1]].push(p) }
    if (S[g.a].length === 5 && S[g.b].length === 5) { g.la = S[g.a]; g.lb = S[g.b] } else if (!S[g.a].every(p => g.la.includes(p)) || !S[g.b].every(p => g.lb.includes(p)) || g.la.length !== 5 || g.lb.length !== 5) { delete g.la; delete g.lb }
  }
}
// Mixer Cup обнуляет победы и поражения тем, кто ушёл из команды, поэтому считаем их по составам игр.
// Оттуда же серия ночных: лучшая за турнир (nb) и текущая (run).
export function fixParts(t) {
  const row = new Map(), games = t.games.filter(g => g.w).sort((x, y) => Date.parse(x.t) - Date.parse(y.t))
  for (const g of games) {
    if (!g.la) continue
    const night = isNight(g.t), here = new Set([...g.la, ...g.lb])
    for (const [list, team, won] of [[g.la, g.a, g.w === 1], [g.lb, g.b, g.w === 2]]) for (const p of list) {
      const x = row.get(p) || {w: 0, l: 0, run: 0, best: 0}; row.set(p, x); x[won ? 'w' : 'l']++; x.team = team
      if (night) x.best = Math.max(x.best, ++x.run)
    }
    if (night && here.size === 10) for (const [p, x] of row) if (!here.has(p) && (x.team === g.a || x.team === g.b)) x.run = 0
  }
  for (const p of t.parts) { const x = row.get(p.id); if (!x) continue; if (x.w + x.l >= p.w + p.l) { p.w = x.w; p.l = x.l } p.nb = x.best; p.run = x.run }
  return t
}
// Из чего сложился заработок игрока за турнир. earn с сайта уже включает призовые за топ-3.
const pay = (t, x) => x.w * (Number(t.winPrize) || 10) + x.l * (Number(t.losePrize) || 5)
// Призы берём из журнала выплат (pz). Если его нет, приз это остаток выплаты у тех, кто закончил турнир в топ-3.
function prizeOf(t, p, x) {
  const place = t.teams.find(y => y.id === p.team)?.place, full = Number([t.team1Prize, t.team2Prize, t.team3Prize][place - 1]) / 5 || 0, rest = p.earn - pay(t, x)
  return full && rest >= full / 2 ? (rest >= full ? full : rest) : 0
}
export function money(t, p) {
  const prize = p.pz ?? prizeOf(t, p, p), night = nightPay(t, p.nb || 0)
  return {games: p.earn - prize, prize, night, total: p.earn + night, bid: p.st === 'REFUNDED' ? 0 : p.bid}
}

// ---------- драфты ----------
// Сторону определяем по победителю, поэтому замены в составах ничего не ломают.
export function linkDraft(game, d) {
  if (!d || !game.w) return null
  const aSide = (game.w === 1) === (d.rw === 1) ? 0 : 1
  return {...d, sideOf: {[game.a]: aSide, [game.b]: 1 - aSide}}
}
export function teamDrafts(tour, drafts, teamId) {
  return tour.games.filter(g => g.a === teamId || g.b === teamId).map(g => {
    const d = linkDraft(g, drafts.get(String(g.m)))
    return d && {game: g, d, side: d.sideOf[teamId], won: (g.w === 1) === (g.a === teamId), opp: g.a === teamId ? g.b : g.a}
  }).filter(Boolean)
}
// past: строки [герой, игр, побед, у, с, п, игр за 90 дней, побед за 90 дней, игр в супермиксерах, побед там].
export function playerHeroes(allDrafts, acc, past = {}, recent = false) {
  const h = new Map((past[acc] || []).map(r => [r[0], recent ? {h: r[0], n: r[6], w: r[7], k: 0, d: 0, as: 0} : {h: r[0], n: r[1], w: r[2], k: r[3], d: r[4], as: r[5], sn: r[8], sw: r[9]}]))
  if (acc) for (const d of allDrafts) for (const p of d.p) if (p.a === acc) {
    const x = h.get(p.h) || {h: p.h, n: 0, w: 0, k: 0, d: 0, as: 0}
    x.n++; x.w += (p.s === 0) === (d.rw === 1) ? 1 : 0; x.k += p.k; x.d += p.d; x.as += p.as; h.set(p.h, x)
  }
  return [...h.values()].filter(x => x.n).sort((a, b) => b.n - a.n || b.w - a.w)
}
export function heroMeta(drafts) {
  const m = new Map(), get = h => m.get(h) || (m.set(h, {h, pick: 0, ban: 0, win: 0, ban1: 0}), m.get(h))
  for (const d of drafts) d.pb.forEach(([side, pick, h], i) => {
    const x = get(h)
    if (pick) { x.pick++; if ((side === 0) === (d.rw === 1)) x.win++ } else { x.ban++; if (i < 7) x.ban1++ }
  })
  return {n: drafts.length, list: [...m.values()].sort((a, b) => b.pick + b.ban - a.pick - a.ban)}
}
// Кого банить против команды: сыгранность героя у нынешнего состава плюс результат на нём.
export function banPlan(roster, allDrafts, limit = 8, past = {}) {
  const out = new Map()
  for (const p of roster) for (const x of playerHeroes(allDrafts, p.acc, past, true)) {
    if (x.n < 2) continue
    const wr = (x.w + 3) / (x.n + 6) // сглаживание: 2 победы из 2 ещё не 100 %
    const score = Math.sqrt(x.n) * (wr - 0.32)
    const o = out.get(x.h)
    if (o) { o.score += score * 0.6; o.by.push({p, ...x}) } else out.set(x.h, {h: x.h, score, by: [{p, ...x}]})
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}

// ---------- игроки ----------
// Все игры двух людей: вместе или друг против друга, новые сверху.
export function common(tours, a, b) {
  return tours.flatMap(t => t.games.filter(g => played(g) && g.la?.length === 5 && g.lb?.length === 5).flatMap(g => {
    const x = g.la.includes(a) ? 1 : g.lb.includes(a) ? 2 : 0, y = g.la.includes(b) ? 1 : g.lb.includes(b) ? 2 : 0
    return x && y ? [{t, m: g.m, at: Date.parse(g.t), same: x === y, won: x === g.w}] : []
  })).sort((p, q) => q.at - p.at)
}
export function mates(tours, id) {
  const m = new Map()
  for (const t of tours) {
    for (const g of t.games) if (played(g) && g.la?.length === 5 && g.lb?.length === 5) for (const [mine, other, won] of [[g.la, g.lb, g.w === 1], [g.lb, g.la, g.w === 2]]) {
      if (!mine.includes(id)) continue
      const add = (q, k) => { const x = m.get(q) || {id: q, with: [0, 0], vs: [0, 0]}; x[k][won ? 0 : 1]++; m.set(q, x) }
      for (const q of mine) if (q !== id && q !== '?') add(q, 'with')
      for (const q of other) if (q !== '?') add(q, 'vs')
    }
  }
  return [...m.values()]
}

// ---------- редукцион ----------
export const SLOTS = 120
// Порог входа: 120-я по величине ставка. Кто поставил меньше, в основу сразу не попал.
export function cutoff(parts, n = SLOTS) {
  const b = parts.map(p => p.bid).filter(x => x > 1).sort((x, y) => y - x)
  return b.length >= n ? b[n - 1] : null
}
// Сколько минут до цены при линейном падении.
export const minutesTo = (price, target, perMin) => perMin > 0 && price > target ? (price - target) / perMin : 0
export function payout(wins, games, bid, place, t = {}) {
  const prize = [t.team1Prize, t.team2Prize, t.team3Prize][place - 1]
  return wins * (Number(t.winPrize) || 10) + (games - wins) * (Number(t.losePrize) || 5) + (prize ? prize / 5 : 0) - bid
}

// ---------- драфт капитанов ----------
// Правила: первые 24 купивших становятся капитанами. Первым выбирает капитан с самым низким MMR,
// и так в каждом круге: с 1-го до 24-го (с января 2027, раньше очередь шла змейкой). Капитану показывают 8 сильнейших свободных. Веса выбора подобраны на 15 драфтах.
export const WINDOW = 8
const PICK = {place: 1.0, main: 0.43, any: 0.1, mates: 0.8}
export function draftOrder(captains, rounds = 4) {
  const asc = captains.slice().sort((a, b) => a.r - b.r || (a.id < b.id ? -1 : 1))
  return Array.from({length: rounds}, () => asc).flat()
}
// Кто капитан: отметка сайта, а пока её нет, 24 самые дорогие ставки (цена только падает, значит, они были первыми).
export function guessCaptains(parts, n = 24) {
  const marked = parts.filter(p => p.cap)
  if (marked.length >= n) return marked.slice(0, n)
  return parts.filter(p => p.bid > 1).sort((a, b) => b.bid - a.bid).slice(0, n)
}
export function simulateDraft({captains, pool, order = draftOrder(captains), done = [], mates = () => false, runs = 600, rnd = Math.random}) {
  const P = pool.slice().sort((a, b) => b.r - a.r), ix = new Map(P.map((p, i) => [p.id, i])), cix = new Map(captains.map((c, i) => [c.id, i]))
  const n = P.length, m = captains.length, got = Array.from({length: n}, () => new Uint32Array(m)), seen = Array.from({length: n}, () => new Uint32Array(m)), turn = new Float64Array(n), taken = new Uint32Array(n)
  const know = P.map(p => captains.map(c => mates(c.id, p.id) ? PICK.mates : 0))
  for (let k = 0; k < runs; k++) {
    const free = P.map((_, i) => i), main = captains.map(c => new Set(c.roles?.slice(0, 1))), any = captains.map(c => new Set(c.roles || [])), saw = Array.from({length: n}, () => new Set())
    order.forEach((c, step) => {
      const ci = cix.get(c.id); if (!free.length) return
      let at
      if (step < done.length) { at = free.indexOf(ix.get(done[step])); if (at < 0) return }
      else {
        const w = []; let sum = 0
        for (let j = 0; j < Math.min(WINDOW, free.length); j++) {
          const p = P[free[j]], r = p.roles || []
          saw[free[j]].add(ci)
          sum += w[j] = Math.exp(-PICK.place * j / 10 + (r[0] && main[ci].has(r[0]) ? 0 : PICK.main) + (r.some(x => !any[ci].has(x)) ? PICK.any : 0) + know[free[j]][ci])
        }
        let x = rnd() * sum; at = 0
        while (at < w.length - 1 && (x -= w[at]) > 0) at++
      }
      const i = free.splice(at, 1)[0], r = P[i].roles || []
      got[i][ci]++; turn[i] += step + 1; taken[i]++
      if (r[0]) main[ci].add(r[0]); for (const x of r) any[ci].add(x)
    })
    saw.forEach((s, i) => { for (const c of s) seen[i][c]++ })
  }
  return new Map(P.map((p, i) => [p.id, {rank: i + 1, turn: taken[i] ? turn[i] / taken[i] : null, taken: taken[i] / runs,
    by: captains.map((c, j) => ({id: c.id, p: got[i][j] / runs, seen: seen[i][j] / runs})).sort((a, b) => b.p - a.p)}]))
}
// За $1 по промокоду берут резерв: такие игроки не попадают ни в капитаны, ни в драфт.
export const isReserve = p => !(p.bid > 1)
// Шансы карточек перед капитаном в конкретный момент драфта. taken: кого он уже взял.
export function pickChances(captain, taken, cards, mates = () => false) {
  const team = [captain, ...taken], main = new Set(team.map(p => p.roles?.[0])), any = new Set(team.flatMap(p => p.roles || []))
  const w = cards.map((p, j) => Math.exp(-PICK.place * j / 10 + (p.roles?.[0] && main.has(p.roles[0]) ? 0 : PICK.main) + (p.roles?.some(x => !any.has(x)) ? PICK.any : 0) + (mates(captain.id, p.id) ? PICK.mates : 0)))
  const sum = w.reduce((a, b) => a + b, 0)
  return w.map(x => x / sum)
}
export const seeded = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
// Один полный прогон драфта глазами капитана me. mine: кого он сам решил взять на своих пиках.
// Если выбранного уже нет среди восьми карточек или выбора нет, берём самого подходящего по расчёту.
export function mockDraft({captains, pool, order = draftOrder(captains), done = [], mates, me, mine = [], rnd = Math.random}) {
  const free = pool.slice().sort((a, b) => b.r - a.r), got = new Map(captains.map(c => [c.id, []])), steps = []
  let own = 0
  order.forEach((c, i) => {
    const x = rnd(), k = c.id === me ? own++ : -1, cards = free.slice(0, WINDOW); if (!cards.length) return
    let at = -1, how = 'sim'
    if (i < done.length) { at = free.findIndex(p => p.id === done[i]); how = 'real' }
    else if (k >= 0 && mine[k]) { at = cards.findIndex(p => p.id === mine[k]); how = 'mine' }
    if (at < 0 && i < done.length) return steps.push({n: i + 1, c, p: null, k, how, cards})
    if (at < 0) {
      const w = pickChances(c, got.get(c.id), cards, mates); how = 'sim'
      if (k >= 0) at = w.indexOf(Math.max(...w)); else { let y = x; at = 0; while (at < w.length - 1 && (y -= w[at]) > 0) at++ }
    }
    const p = free.splice(at, 1)[0]; got.get(c.id).push(p); steps.push({n: i + 1, c, p, k, how, cards})
  })
  return {steps, teams: captains.map(c => ({c, five: [c, ...got.get(c.id)]}))}
}
// На каждом пике капитана: кто и в какой доле прогонов окажется среди его карточек.
export function turnChances(opt, runs = 300) {
  const out = []
  for (let i = 0; i < runs; i++) for (const s of mockDraft({...opt, rnd: seeded(7919 * (i + 1))}).steps) if (s.k >= 0) { const m = out[s.k] ??= new Map(); for (const p of s.cards) m.set(p.id, (m.get(p.id) || 0) + 1 / runs) }
  return out
}
// Восстанавливаем прошлый драфт по журналу: кто выбирал, какие карточки видел, кого взял.
export function replayDraft(picks, parts, players, mates) {
  const P = id => players.get(id) || {id, r: 0, roles: []}, key = s => (s || '').replace(/^Team /, '').trim().toLowerCase()
  const drafted = new Set(picks.map(e => e.user.id)), caps = guessCaptains(parts.filter(p => !drafted.has(p.id))).map(p => P(p.id)), capOf = new Map(), used = new Set()
  const teams = [...new Map(picks.map(e => [e.team.id, e.team])).values()]
  for (const t of teams) { const c = caps.find(c => !used.has(c.id) && key(t.name) && [key(c.n), key(c.pro)].includes(key(t.name))); if (c) { capOf.set(t.id, c); used.add(c.id) } }
  // Капитан сменил ник: отдаём команде оставшегося капитана по порядку MMR.
  const rest = caps.filter(c => !used.has(c.id)).sort((a, b) => a.r - b.r)
  for (const t of teams) if (!capOf.has(t.id) && rest.length) capOf.set(t.id, rest.shift())
  const free = picks.map(e => P(e.user.id)).sort((a, b) => b.r - a.r), got = new Map(teams.map(t => [t.id, []]))
  return picks.map((e, i) => {
    const cap = capOf.get(e.team.id) || {id: '', n: key(e.team.name), r: 0, roles: []}, cards = free.slice(0, WINDOW), ch = pickChances(cap, got.get(e.team.id), cards, mates), at = free.findIndex(p => p.id === e.user.id)
    const row = {i, team: e.team, cap, cards: cards.map((p, j) => ({p, c: ch[j]})), pick: P(e.user.id), at}
    got.get(e.team.id).push(row.pick); free.splice(at, 1); return row
  })
}
export function matesIndex(tours) {
  const s = new Set()
  for (const t of tours) for (const T of t.teams) for (const a of T.players) for (const b of T.players) if (a !== b) s.add(a + b)
  return (a, b) => s.has(a + b)
}

// ---------- варды ----------
export const NEW_MAP = Date.parse('2026-11-18T21:28:00Z') / 1000 // патч 7.42 передвинул врата, лагеря и середину
// Места на карте в долях от её стороны. Клетка OpenDota равна 128 единицам, карта показывает мир от −8399 до 8399.
export const wardXY = (x, y) => [(x * 64 - 16384 + 8399) / 16798, 1 - (y * 64 - 16384 + 8399) / 16798]
// Ищем повторы: одно и то же место (радиус около 450 единиц) в разных играх, а внутри него время, когда вард
// ставят чаще всего (±90 секунд). games: [{s: сторона, d: длина, w: [[вид, секунда, x, y, сколько простоял, снят ли, кто ставил]]}].
export function wardSpots(games, {type = 0, side = 0, from = -120, to = 1e5, top = 10} = {}) {
  const list = games.filter(g => g.s === side), P = [], of = list.filter(g => g.d > from).length
  list.forEach((g, i) => { for (const w of g.w) if (w[0] === type && w[1] < to && w[1] + w[4] > from) P.push({g: i, t: w[1], x: w[2], y: w[3], dur: w[4], kill: w[5], by: w[6]}) })
  const cell = new Map(), key = (x, y) => (x >> 3) + '_' + (y >> 3)
  P.forEach((p, i) => { const k = key(p.x, p.y); cell.has(k) ? cell.get(k).push(i) : cell.set(k, [i]) })
  const near = P.map(p => { const r = []; for (let a = -8; a <= 8; a += 8) for (let b = -8; b <= 8; b += 8) for (const j of cell.get(key(p.x + a, p.y + b)) || []) { const q = P[j]; if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= 49) r.push(j) } return r })
  const used = new Uint8Array(P.length), spots = [], need = Math.max(of >= 8 ? 3 : 2, of * 0.1), uniq = l => new Set(l.map(p => p.g)).size
  const mid = a => a.slice().sort((x, y) => x - y)[a.length >> 1], main = l => { const m = {}; for (const p of l) if (p.by != null) m[p.by] = (m[p.by] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null }
  while (spots.length < top) {
    let best = null, n = 0
    for (let i = 0; i < P.length; i++) if (!used[i] && near[i].length > n) { const c = near[i].filter(j => !used[j]), m = uniq(c.map(j => P[j])); if (m > n) { n = m; best = c } }
    if (!best || n < need) break
    best.forEach(j => { used[j] = 1 })
    const c = best.map(j => P[j]); let hot = [], hn = 0
    for (const p of c) { const h = c.filter(q => Math.abs(q.t - p.t) <= 90), k = uniq(h); if (k > hn) { hn = k; hot = h } }
    const ts = hot.map(p => p.t).sort((a, b) => a - b), avg = f => c.reduce((s, p) => s + f(p), 0) / c.length
    spots.push({x: avg(p => p.x), y: avg(p => p.y), n, of, all: c.length, kills: c.filter(p => p.kill).length, q: [0.25, 0.75].map(k => c.map(p => p.t).sort((a, b) => a - b)[Math.floor((c.length - 1) * k)]), hot: hn, t0: ts[0], t1: ts.at(-1), end: mid(hot.map(p => p.t + p.dur)), by: main(c)})
  }
  return {games: list.length, points: P, spots}
}
// Варды команды: её игры в текущем турнире и прошлые игры нынешних игроков на той же карте.
export function teamWards(tour, matches, team, accOf) {
  const out = [], who = [], acc = new Map(team.players.map(i => [accOf(i), i]).filter(x => x[0])), idOf = a => acc.get(a) || null
  const add = (m, s, c, ok) => {
    const w = m.w.filter(x => m.p[x[0]].s === s && ok(m.p[x[0]])).map(([i, ...x]) => { const id = idOf(m.p[i].a); let k = null; if (id) { k = who.indexOf(id); if (k < 0) k = who.push(id) - 1 } return [...x, k] })
    if (w.filter(x => x[0] === 0).length >= (c ? 1 : 3)) out.push({m: m.id, s, c, d: m.d, w})
  }
  for (const m of matches) {
    if (!m.w || m.t < NEW_MAP) continue
    const g = tour.games.find(g => String(g.m) === m.id)
    if (g) { if (g.a !== team.id && g.b !== team.id) continue; const a = (g.w === 1) === (m.rw === 1) ? 0 : 1; add(m, g.a === team.id ? a : 1 - a, 1, () => true) }
    else for (const s of [0, 1]) if (m.p.some(p => p.s === s && acc.has(p.a))) add(m, s, 0, p => acc.has(p.a))
  }
  return {who, games: out}
}
// Все команды сразу: каждая сторона каждого матча турнира.
export const allWards = matches => ({who: [], games: matches.filter(m => m.w).flatMap(m => [0, 1].map(s => ({m: m.id, s, c: 1, d: m.d, w: m.w.filter(x => m.p[x[0]].s === s).map(([, ...x]) => [...x, null])})))})
// К снимку вардов добавляем матчи, которые браузер скачал сам и которых в снимке ещё нет.
export function mergeWards(a, b) {
  const have = new Set(a.games.map(g => g.m)), who = a.who.slice(), at = b.who.map(id => { const i = who.indexOf(id); return i < 0 ? who.push(id) - 1 : i })
  return {...a, who, games: [...a.games, ...b.games.filter(g => !have.has(g.m)).map(g => ({...g, w: g.w.map(x => [...x.slice(0, -1), x.at(-1) == null ? null : at[x.at(-1)]])}))]}
}

// ---------- история MMR ----------
// Журнал: id игрока → [[минута, MMR, минута последнего прежнего значения (если между ними большой пропуск, иначе 0), 1 если это пересчёт шкалы], …].
// 31 июля 2026 (патч 7.41e) Valve сжала MMR сильных игроков, а с 13 августа Mixer Cup перевёл на новую шкалу всех: 14 300 стало 8 400, 10 000 стало 7 000. Это не слив.
// Кривая снята с 250 таких переводов. Кто-то обновил рейтинг сразу, кто-то через месяцы.
const PATCH = Date.UTC(2026, 6, 31) / 6e4
export const RESCALE = Date.UTC(2026, 7, 13) / 6e4
const CURVE = [[0, 0], [5500, 5600], [6000, 5850], [7000, 6200], [8000, 6450], [9000, 6650], [10000, 7000], [11000, 7300], [12000, 7750], [13300, 8080], [14300, 8400], [16200, 8950]]
export function toNewScale(r) { const i = Math.max(1, CURVE.findIndex(x => x[0] >= r)), [a, b] = [CURVE[i - 1], CURVE[i]]; return a[1] + (b[1] - a[1]) * (r - a[0]) / (b[0] - a[0]) }
export function isRescale(list, r, now) {
  const [t, old] = list.at(-1); // Переведённое число иногда на пару дней возвращали к старому.
  if (r > 9500 && r > old * 1.3 && list.some(x => x[3])) return true
  if (now < PATCH || old < 5000 || old < 9500 && (t >= RESCALE || list.some(x => x[3]))) return false
  // Число старой шкалы, упавшее на пятую часть и больше: в новой шкале таких чисел просто нет.
  if (old >= 9500 && r < old * .8) return true
  // Первые дни волны: переводились все. Позже верим только большому числу, которое легло на кривую.
  if (t < RESCALE && now >= RESCALE && now < RESCALE + 12 * 1440) return true
  return old >= 7000 && Math.abs(r / toNewScale(old) - 1) < .1
}
export function noteRating(log, id, r, now, gap = 0) {
  if (!(r > 0)) return false
  const l = log[id] ??= []; if (l.at(-1)?.[1] === r) return false
  const scale = l.length > 0 && isRescale(l, r, now)
  l.push(scale ? [now, r, gap, 1] : gap ? [now, r, gap] : [now, r]); return true
}
// Что изменилось с момента since. Если тогда за игроком ещё не следили, считаем от первого известного числа, а после пересчёта шкалы от нового.
export function mmrSince(list, since = 0) {
  if (!list?.length) return null
  const l = list.slice(Math.max(0, list.findLastIndex(x => x[3]))), base = l.filter(x => x[0] <= since).at(-1) || l[0], last = l.at(-1)
  return {from: base[1], to: last[1], d: last[1] - base[1], at: last[0], ...(last[2] && {gap: 1}), n: l.filter(x => x[0] > Math.max(since, l[0][0])).length}
}
