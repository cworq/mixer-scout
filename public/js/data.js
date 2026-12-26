import {addHist, fixParts, setLineups, unpackBase, compactMatch, steamIdOf, wardsOf, teamWards, allWards, mergeWards, buildElo, strengths, simulate, cutoff, SLOTS} from './core.js'
const TF = 'id name status applicationTime seedTime startTime endTime maxBid winPrize losePrize team1Prize team2Prize team3Prize gamesCompleted gamesTotal'
export const db = {players: new Map(), tours: [], cur: null, red: null, drafts: new Map(), draftsOf: new Map(), heroes: {}, avatars: new Map(), changes: [], order: new Map(), price: null, perMin: 0.009, liveAt: 0, error: '', past: {}, log: null, picks: [], choices: [], sig: '', closed: new Set(), alts: new Map(), byPlayer: new Map(), wards: new Map(), hist: false}
// Если браузер запретил хранилище, помним хотя бы до закрытия вкладки.
const memo = new Map()
export const store = {get(k) { if (memo.has(k)) return memo.get(k); try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); memo.delete(k) } catch { memo.set(k, v) } }}
// AbortSignal.timeout есть не во всех браузерах.
export const within = ms => { if (AbortSignal.timeout) return AbortSignal.timeout(ms); const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal }
export async function gql(query) {
  const r = await fetch('https://api.mixer-cup.gg', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query}), signal: within(25000)})
  const j = await r.json(); if (!r.ok || j.errors) throw Error('api'); return j.data
}
const file = async (f, o) => { const r = await fetch('data/' + f + '?2', o); if (!r.ok) throw Error(f); return r.json() }

export async function loadBase() {
  const [base, heroes] = await Promise.all([file('base.json').then(unpackBase), file('heroes.json').catch(() => ({}))])
  Object.assign(db, {players: base.players, tours: base.tours, heroes, baseAt: base.at, baseElo: base.elo, ids: base.ids})
  db.excl = base.excl; db.alts = new Map(base.alts); db.cur = db.tours.find(t => t.id === base.excl) || db.tours.find(t => !t.kind && t.teams.length && t.games.length)
  db.red = db.tours.find(t => ['REDUCTION', 'SEED'].includes(t.status)) || null
  recompute()
}
export async function loadDrafts() {
  const soft = (f, d) => file(f).catch(() => d)
  const [list, past, log] = await Promise.all([soft(`drafts-${db.excl}.json`, []), soft('players.json', {}), soft('red.json', null)])
  for (const d of list) db.drafts.set(d.id, d)
  db.past = past; db.log = log
  // Цена падает ступеньками то по 0,009, то по 0,008: ровную скорость даёт только длинный отрезок.
  const first = log?.id === db.red?.id && log?.price?.[0]; if (first) db.first = {at: first[0] * 6e4, v: first[1]}
  for (const g of db.cur.games) if (g.m && !db.drafts.has(String(g.m))) { const d = store.get('d:' + g.m); if (d && 'w' in d) db.drafts.set(d.id, d) }
}
// Игры прошлых турниров: только для страницы игрока, грузим по запросу.
let histJob = null
export const loadHist = () => histJob ??= file('hist.json').then(h => { addHist(db.tours, h); db.hist = true }, e => { histJob = null; throw e })
// История MMR: {id: [[минута, MMR], …]}. Перечитываем раз в 20 минут, пока страница открыта.
let mmrAt = 0
export async function loadMmr() { if (Date.now() - mmrAt < 12e5) return false; mmrAt = Date.now(); try { db.mmr = await file('mmr.json', {cache: 'no-cache'}); return true } catch (e) { mmrAt = Date.now() - 114e4; throw e } }
export const loadWards = id => file(`wards/${id}.json`, {cache: 'no-cache'}).then(x => { db.wards.set(id, {...x, at: Date.now()}) }, () => { if (!db.wards.has(id)) db.wards.set(id, {who: [], games: [], fail: 1, at: Date.now() - 174e4}) })
// Снимок вардов плюс матчи, сыгранные после него.
export function wardsFor(id) {
  const x = db.wards.get(id); if (!x) return null
  const live = [...db.drafts.values()].filter(d => d.w), t = db.cur.teams.find(t => t.id === id)
  return mergeWards(x, t ? teamWards(db.cur, live, t, i => db.players.get(i)?.acc) : allWards(live))
}
// Повтор матча OpenDota разбирает не сразу: пока вардов нет, матч спрашиваем ещё раз.
const raw = d => d.w === null && Date.now() / 1000 - d.t < 21600
export async function fetchDraft(m) {
  const have = db.drafts.get(String(m)); if (have && !raw(have)) return have
  const r = await fetch('https://api.opendota.com/api/matches/' + m, {signal: within(25000)})
  if (!r.ok) throw Error(r.status)
  const j = await r.json(), d = compactMatch(j)
  if (!d || !d.pb.length) throw Error('empty')
  for (const p of d.p) p.a = db.alts.get(p.a) || p.a
  d.w = wardsOf(j); db.drafts.set(d.id, d); store.set('d:' + m, d); return d
}
// Свежие игры, которых ещё нет в снимке, браузер берёт из OpenDota сам.
let topping = false, rest = 0 // rest: до какого времени OpenDota просил подождать
const tries = new Map()
export async function topUpDrafts() {
  if (topping || Date.now() < rest) return 0
  topping = true; let n = 0
  try {
    const need = g => { const d = db.drafts.get(String(g.m)); return g.w && g.m && (!d || raw(d)) && !(tries.get(g.m)?.next > Date.now()) }
    const miss = db.cur.games.filter(need).sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 15)
    for (const g of miss) try { const had = db.drafts.has(String(g.m)); const n0 = (tries.get(g.m)?.n || 0) + 1; tries.set(g.m, {n: n0, next: Date.now() + Math.min(18e5, 6e4 * 2 ** n0) - 3e4}); const d = await fetchDraft(g.m); if (!had || d.w) n++ } catch (e) { if (e.message === '429') { rest = Date.now() + 6e5; break } }
  } finally { topping = false }
  return n
}
export function recompute() {
  if (db.cur) fixParts(db.cur)
  const by = new Map(); for (const t of db.tours) for (const p of t.parts) if (p.w + p.l > 0 || p.earn > 0) { if (!by.has(p.id)) by.set(p.id, []); by.get(p.id).push({t, p}) }
  db.byPlayer = by
  const {elo} = buildElo(db.cur ? [db.cur] : [], db.baseElo)
  if (db.cur) { db.S = strengths(db.cur, db.players, elo); db.sim = simulate(db.cur, db.S); db.teamOf = new Map(db.cur.teams.flatMap(t => t.players.map(p => [p, t]))) }
}
// Ссылки на аватары временные и каждый раз новые. Живут они около часа. Держим первую 40 минут, чтобы картинки не мигали.
const keepAvatar = p => { const a = db.avatars.get(p.id); if (p.steamAvatar && (!a || Date.now() - a.at > 24e5)) db.avatars.set(p.id, {url: p.steamAvatar, at: Date.now()}) }
export async function loadAvatars() {
  // Запомненные ссылки позволяют браузеру брать картинки из своего кеша.
  for (const [id, x] of Object.entries(store.get('av') || {})) if (Date.now() - x.at < 24e5) db.avatars.set(id, x)
  for (const t of [db.cur, db.red]) if (t) for (const x of (await gql(`{participantList(tournamentId:${t.id} first:2000){items{player{id steamAvatar}}}}`)).participantList.items) if (x.player) { keepAvatar(x.player); const p = db.players.get(x.player.id); if (p && !p.acc) p.acc = steamIdOf(x.player.steamAvatar) }
  store.set('av', Object.fromEntries(db.avatars))
}
const upsert = p => { const old = db.players.get(p.id) || {roles: []}; keepAvatar(p); db.players.set(p.id, {...old, id: p.id, n: p.nickname, pro: p.proName, r: p.rating, lb: p.leaderboardRank ?? old.lb, acc: old.acc || steamIdOf(p.steamAvatar), guess: old.guess, win: p.win ?? old.win, lose: p.lose ?? old.lose, roles: p.preferredRoles || old.roles || []}) }
const place = t => { const i = db.tours.findIndex(x => x.id === t.id); if (i < 0) db.tours.unshift(t); else db.tours[i] = t }
const gameRow = g => ({id: g.id, m: g.matchId, s: g.status, w: g.result === 'WIN1' ? 1 : g.result === 'WIN2' ? 2 : 0, t: g.startTime || g.plannedTime, wo: g.isWalkover, a: g.team1.id, b: g.team2.id})
const GAMES = id => `games(first:1000 filters:{tournamentId:${id}}){items{id matchId status result startTime plannedTime isWalkover team1{id} team2{id}}}`
const PARTS = id => `participantList(tournamentId:${id} first:2000){items{status bidSize queuePosition isCaptain totalMapWins totalMapLosses earnedOnTournament team{id} player{id nickname proName rating leaderboardRank win lose preferredRoles}}}`
const partRow = p => ({id: p.player.id, st: p.status, bid: Number(p.bidSize), q: p.queuePosition, cap: p.isCaptain, w: p.totalMapWins, l: p.totalMapLosses, earn: Number(p.earnedOnTournament), team: p.team?.id || null})

// Одновременно идёт только одна полная загрузка: остальные ждут её же.
let whole = null
export const refreshAll = () => whole ??= doRefresh().finally(() => { whole = null })
async function doRefresh() {
  const d = await gql(`{activeTournament{${TF}} ongoingTournament{${TF} participantCount}}`)
  let act = d.activeTournament, on = d.ongoingTournament
  // Набор и драфт это ещё не турнир, каким бы полем его ни отдали.
  if (act && ['REDUCTION', 'SEED'].includes(act.status)) { on ??= act; act = null }
  const jobs = []
  if (act) jobs.push(refreshTour(act))
  // Турнир закончился, пока сайт был открыт: дочитываем последние игры и места.
  if (db.cur && db.cur.id !== act?.id && !db.closed.has(db.cur.id) && (db.cur.status !== 'COMPLETE' || !db.liveAt)) { const id = db.cur.id; jobs.push(gql(`{tournament(id:${id}){${TF}}}`).then(async ({tournament: t}) => { if (t && db.cur.id === id) { await refreshTour(t); if (t.status === 'COMPLETE') db.closed.add(id) } })) }
  if (on && on.id !== act?.id) jobs.push(on.status === 'SEED' ? refreshPicks(on.id) : null, gql(`{${PARTS(on.id)}}`).then(d => {
    const parts = d.participantList.items.filter(p => p.player); parts.forEach(p => upsert(p.player))
    db.red = {teams: [], games: [], ...on, parts: parts.map(partRow)}; place(db.red)
  }), refreshPrice(on.id))
  else { db.red = null; db.price = null }
  await Promise.all(jobs)
  recompute(); db.liveAt = Date.now(); db.error = ''; db.sig = sigOf(d.activeTournament, d.ongoingTournament)
}
async function refreshTour(act) {
  const old = db.tours.find(t => t.id === act.id), known = (old?.games || []).filter(g => g.w && g.la).length, need = Math.min(3000, Math.max(100, ((act.gamesCompleted || 0) - known + 8) * 10))
  const d = await gql(`{teams(first:100 filters:{tournamentId:${act.id}}){items{id name captainId place players{id nickname proName rating leaderboardRank win lose preferredRoles}}} ${GAMES(act.id)} ${PARTS(act.id)} tournamentEvents(first:500 filters:{tournamentId:${act.id} type:[PLAYER_IN,PLAYER_OFF,CAPTAIN_IN,CAPTAIN_OFF]} sort:[CREATED_AT_DESC]){items{type createdAt team{id name} user{id nickname proName}}} tournamentTable(tournamentId:${act.id}){rows{team{id}}} gameUserStats(first:${need} sort:CREATED_DESC){items{gameId userId}}}`)
  const games = d.games.items.filter(g => g.team1 && g.team2 && g.status !== 'CANCELED').map(gameRow), parts = d.participantList.items.filter(p => p.player)
  // Команды уже есть, а расписания или участников ещё нет: пока показываем прошлый турнир.
  if (!d.teams.items.length || !games.length || !parts.length) return
  parts.forEach(p => upsert(p.player))
  for (const t of d.teams.items) for (const p of t.players) upsert(p)
  const was = new Map((old?.games || []).filter(g => g.la && g.m).map(g => [g.m, g]))
  const cur = {...act, teams: d.teams.items.map(t => ({id: t.id, name: t.name, cap: t.captainId, place: t.place, players: t.players.map(p => p.id)})), games, parts: parts.map(partRow)}
  // Составы новых игр свежее снимка, остальные переносим из него.
  const lineup = new Map(); for (const x of d.gameUserStats.items) { const ten = lineup.get(x.gameId) || lineup.set(x.gameId, []).get(x.gameId); if (!ten.includes(x.userId)) ten.push(x.userId) }
  setLineups(cur, new Map([...lineup].filter(x => x[1].length === 10)), d.tournamentEvents.items.filter(e => e.team && e.user).map(e => [e.user.id, e.team.id, /_OFF$/.test(e.type) ? 0 : e.createdAt]))
  for (const g of cur.games) { const x = was.get(g.m); if (x) { g.la = x.la; g.lb = x.lb } }
  db.order = new Map(d.tournamentTable.rows.map((r, i) => [r.team.id, i]))
  db.cur = cur; place(cur); db.changes = groupChanges(d.tournamentEvents.items)
}
// Журнал выборов прошлого драфта: нужен только странице прогона, поэтому грузим по запросу.
export async function loadReplay(id = db.cur.id) {
  const d = await gql(`{tournamentEvents(first:200 filters:{tournamentId:${id} type:[PICK_PLAYER]} sort:[CREATED_AT_DESC]){items{createdAt team{id name} user{id nickname}}}}`)
  db.replay = {id, picks: d.tournamentEvents.items.reverse().filter(e => e.team && e.user)}
}
// Во время драфта капитанов: кого уже выбрали и какие карточки сейчас перед капитаном.
export async function refreshPicks(id) {
  const d = await gql(`{tournamentEvents(first:200 filters:{tournamentId:${id} type:[PICK_PLAYER,PICK_SKIP]} sort:[CREATED_AT_DESC]){items{type createdAt team{id name} user{id}}} captainPickChoices(tournamentId:${id}){choices{id}}}`)
  db.picks = d.tournamentEvents.items.reverse(); db.choices = (d.captainPickChoices?.choices || []).map(c => c.id)
}
// Лёгкая проверка каждые 10 секунд: пара сотен байт. Полная загрузка идёт, только если что-то изменилось.
const sigOf = (a, o) => JSON.stringify([a && [a.id, a.status, a.gamesCompleted], o && [o.id, o.status, o.participantCount]])
let playingNow = null
export async function pulse() {
  const r = db.red?.id
  const d = await gql(`{activeTournament{id status gamesCompleted} ongoingTournament{id status participantCount} games(first:30 filters:{tournamentId:${db.cur.id} status:ACTIVE}){items{matchId team1{id}}} ${r ? `currentBid(tournamentId:${r}){currentBid bidAvailableTill}` : ''}}`)
  if (r) takePrice(d.currentBid)
  const now = JSON.stringify(d.games.items), moved = playingNow !== null && playingNow !== now
  // Отпечаток запоминает сама полная загрузка, поэтому после её сбоя попробуем ещё раз.
  if (moved || db.sig !== sigOf(d.activeTournament, d.ongoingTournament)) { await refreshAll(); playingNow = now; return true }
  playingNow = now; db.liveAt = Date.now(); db.error = ''
  // Идёт драфт капитанов: перечитываем только сами выборы.
  if (d.ongoingTournament?.status === 'SEED') { const was = db.picks.length + ':' + db.choices.join(); await refreshPicks(d.ongoingTournament.id); return was !== db.picks.length + ':' + db.choices.join() }
  return false
}
export async function refreshPrice(id = db.red?.id) {
  if (!id) return
  const {currentBid: b} = await gql(`{currentBid(tournamentId:${id}){currentBid bidAvailableTill}}`)
  takePrice(b)
}
function takePrice(b) {
  if (!b) { db.price = null; return }
  const p = {v: Number(b.currentBid), till: Date.parse(b.bidAvailableTill)}
  const f = db.first, min = f && (Date.now() - f.at) / 6e4
  if (min > 60 && f.v > p.v) db.perMin = (f.v - p.v) / min
  db.price = p
}
// Журнал пишет «ушёл» и «пришёл» отдельными строками. Склеиваем в замену, если между ними меньше 5 минут.
export function groupChanges(items) {
  const res = [], open = {}
  for (const e of items.slice().reverse()) {
    if (!e.team || !e.user) continue
    const [role, dir] = e.type.split('_'), k = e.team.id + role, at = Date.parse(e.createdAt)
    let c = open[k]
    if (!c || at - c.at > 3e5 || (dir === 'OFF' && c.in.length && (c.off.length || at - c.at > 3000))) { c = open[k] = {team: e.team, role, at, in: [], off: []}; res.push(c) }
    c[dir === 'IN' ? 'in' : 'off'].push({id: e.user.id, n: e.user.proName || e.user.nickname}); c.at = at
  }
  return res.reverse()
}
export const cutoffs = () => db.tours.filter(t => !t.kind && t.status !== 'REDUCTION' && t.parts.length > SLOTS).map(t => ({t, c: cutoff(t.parts), k: cutoff(t.parts, 24)})).filter(x => x.c)
