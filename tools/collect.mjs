// Сборщик снимка. Запускается сам в GitHub Actions, вручную: npm run collect [сколько матчей докачать за запуск]
//   store/        исходные данные, которые копятся между запусками (турниры, матчи, ход редукциона)
//   public/data/  готовые файлы для сайта
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {compactMatch, steamIdOf, packBase, packHist, buildElo, wardsOf, teamWards, allWards, NEW_MAP, setLineups, fixParts, fixSides, inferAcc, setLedger, settle, isStub, noteRating} from '../public/js/core.js'
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const storeDir = path.join(root, 'store'), out = path.join(root, 'public/data')
fs.mkdirSync(storeDir, {recursive: true}); fs.mkdirSync(out, {recursive: true})
const LIMIT = Number(process.argv[2] || 60)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const read = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }
const save = (f, d) => { const s = JSON.stringify(d); if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === s) return; fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f) }
const S = f => path.join(storeDir, f), O = f => path.join(out, f)
async function gql(api, query, tries = 3) {
  for (let i = 1; ; i++) try {
    const r = await fetch(api, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query}), signal: AbortSignal.timeout(40000)})
    const j = await r.json(); if (j.errors) throw Error(JSON.stringify(j.errors).slice(0, 300)); return j.data
  } catch (e) { if (i >= tries) throw e; await sleep(1500 * i) }
}
const MAIN = 'https://api.mixer-cup.gg'
const SOURCES = [{key: '', api: MAIN}, {key: 'pari-', api: 'https://prod-pari-api.cyberoracle.io', kind: 'super'}, {key: 'winline-', api: 'https://prod-winline-api.cyberoracle.io', kind: 'super'}]

async function loadTour(src, t) {
  const id = src.key ? src.key + t.id : t.id, file = S(`tour-${id}.json`), old = read(file)
  // Законченный турнир перечитываем ещё неделю: места, призы и счёт могут поправить.
  if (t.status === 'COMPLETE' && old?.status === 'COMPLETE' && old.v === 3 && Date.now() - Date.parse(t.endTime || t.startTime) > 7 * 864e5) return old
  const f = `filters:{tournamentId:${t.id}}`
  const d = await gql(src.api, `{
    teams(first:200 ${f}){items{id name captainId place players{id}}}
    games(first:2000 ${f}){items{id matchId status result startTime plannedTime isWalkover team1{id} team2{id}}}
    tournamentEvents(first:2000 filters:{tournamentId:${t.id} type:[PICK_PLAYER,PLAYER_IN,CAPTAIN_IN,PLAYER_OFF,CAPTAIN_OFF]}){items{type createdAt team{id} user{id}}}
    participantList(tournamentId:${t.id} first:2000){items{status bidSize queuePosition isCaptain totalMapWins totalMapLosses earnedOnTournament team{id} player{id nickname proName rating leaderboardRank steamAvatar win lose preferredRoles}}}}`)
  const tour = {...t, v: 3, id, ...(src.kind && {kind: src.kind}),
    teams: d.teams.items.map(x => ({id: x.id, name: x.name, cap: x.captainId, place: x.place, players: x.players.map(p => p.id)})),
    games: d.games.items.filter(g => g.team1 && g.team2 && g.result !== 'CANCELED').map(g => ({id: g.id, m: g.matchId, s: g.status, w: g.result === 'WIN1' ? 1 : g.result === 'WIN2' ? 2 : 0, t: g.startTime || g.plannedTime, wo: g.isWalkover, a: g.team1.id, b: g.team2.id})),
    parts: d.participantList.items.filter(p => p.player).map(p => ({id: p.player.id, st: p.status, bid: Number(p.bidSize), q: p.queuePosition, cap: p.isCaptain, w: p.totalMapWins, l: p.totalMapLosses, earn: Number(p.earnedOnTournament), team: p.team?.id || null,
      n: p.player.nickname, pro: p.player.proName, r: p.player.rating, lb: p.player.leaderboardRank, acc: steamIdOf(p.player.steamAvatar), win: p.player.win, lose: p.player.lose, roles: p.player.preferredRoles || []}))}
  tour.moves = d.tournamentEvents.items.filter(e => e.team && e.user).map(e => [e.user.id, e.team.id, /_OFF$/.test(e.type) ? 0 : e.createdAt])
  // Обрезанный ответ не должен затереть хорошие данные.
  if (['ACTIVE', 'COMPLETE'].includes(t.status) && (!tour.teams.length || !tour.parts.length || tour.games.length < (old?.games.length || 0) * 0.9)) { if (old?.teams.length && old.parts.length) { console.log('Неполный ответ, оставляю прежнее:', id); return old } throw Error('Неполный ответ по турниру ' + id) }
  if (!tour.games.length) return tour
  const rows = []
  for (let o = 0; ; o += 4000) { const {prizes: {items}} = await gql(src.api, `{prizes(first:4000 offset:${o} ${f} sort:CREATED_DESC){items{type gameId userId prizeAmount}}}`); rows.push(...items.map(x => [x.type, x.gameId, x.userId, x.prizeAmount])); if (items.length < 4000) break }
  // В списке участников иногда нет человека, который играл и получил выплату.
  const have = new Set(tour.parts.map(p => p.id)), extra = new Map()
  for (const [type, , u, sum] of rows) if (u && !have.has(u) && /^(GAME|TOURNAMENT)_/.test(type)) extra.set(u, (extra.get(u) || 0) + Number(sum))
  for (const [u, sum] of extra) { const {player: p} = await gql(src.api, `{player(id:"${u}"){id nickname proName rating leaderboardRank steamAvatar win lose preferredRoles}}`); if (p) tour.parts.push({id: u, st: 'ACTIVE', bid: 0, q: null, cap: false, w: 0, l: 0, earn: sum, team: null, n: p.nickname, pro: p.proName, r: p.rating, lb: p.leaderboardRank, acc: steamIdOf(p.steamAvatar), win: p.win, lose: p.lose, roles: p.preferredRoles || []}) }
  setLedger(tour, rows)
  return tour
}
// Официальные составы: кто сыграл в каждой игре. Листаем от новых к старым, пока не найдём все нужные игры.
async function addLineups(src, tours) {
  const need = new Set(tours.filter(t => !t.tried).flatMap(t => t.games.filter(g => g.w && !g.la).map(g => g.id))), lineup = new Map(); if (!need.size) return
  for (let o = 0, total = 1; o < total && [...need].some(id => !(lineup.get(id)?.length >= 10)); o += 4000) {
    const pages = await Promise.all([0, 1000, 2000, 3000].map(k => gql(src.api, `{gameUserStats(first:1000 offset:${o + k} sort:CREATED_DESC){pageInfo{total} items{gameId userId}}}`)))
    total = pages[0].gameUserStats.pageInfo.total
    for (const p of pages) for (const {gameId, userId} of p.gameUserStats.items) { const x = lineup.get(gameId) || lineup.set(gameId, []).get(gameId); if (!x.includes(userId)) x.push(userId) }
  }
  for (const t of tours) { if (t.games.some(g => need.has(g.id))) setLineups(t, lineup, t.moves); if (t.status === 'COMPLETE') t.tried = 1 }
}
// Mixer Cup #test1 (сентябрь 2025): пробный прогон на 6 команд, призы в 10 с лишним раз больше обычных, треть номеров матчей выдумана. Не считаем.
const FAKE = new Set([12])
const TF = 'id name status applicationTime seedTime startTime endTime maxBid winPrize losePrize team1Prize team2Prize team3Prize gamesCompleted gamesTotal participantCount'
const lists = await Promise.all(SOURCES.map(async src => {
  try { const d = await gql(src.api, `{tournaments(first:100){items{${TF}}}}`); const res = []; if (!src.key) d.tournaments.items = d.tournaments.items.filter(t => !FAKE.has(Number(t.id)))
    for (let i = 0; i < d.tournaments.items.length; i += 4) res.push(...await Promise.all(d.tournaments.items.slice(i, i + 4).map(t => loadTour(src, t)))); await addLineups(src, res); for (const t of res) if (t.status === 'COMPLETE') save(S(`tour-${t.id}.json`), t); return res
  } catch (e) { // архивный источник может однажды закрыться, тогда берём сохранённое
    if (!src.key) throw e
    console.log(src.key, 'недоступен, беру сохранённое'); return fs.readdirSync(storeDir).filter(f => f.startsWith('tour-' + src.key)).map(f => read(S(f)))
  }
}))
const full = lists.flat().sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime))
console.log('Турниров:', full.length, 'игр:', full.reduce((s, t) => s + t.games.length, 0))

const matches = new Map(full.map(t => [t.id, new Map((read(S(`matches-${t.id}.json`), [])).map(m => [m.id, m]))]))
// Один человек на разных площадках имеет разные id. Сводим по Steam к id основного сайта.
for (const t of full) { fixSides(t, matches.get(t.id)); const found = inferAcc(t, matches.get(t.id)); for (const p of t.parts) if (!p.acc && found.has(p.id)) { p.acc = found.get(p.id); p.guess = 1 } }
// Один Steam, один человек: берём id основного сайта, сначала тот, где есть ник. full идёт от новых к старым.
const byAcc = new Map()
for (const ok of [p => p.n, () => true]) for (const kind of [false, true]) for (const t of full) if (!!t.kind === kind) for (const p of t.parts) if (p.acc && !isStub(p) && ok(p) && !byAcc.has(p.acc)) byAcc.set(p.acc, p.id)
for (const t of full) {
  const map = new Map(t.parts.filter(p => !isStub(p)).map(p => [p.id, byAcc.get(p.acc) || p.id])), id = i => map.get(i) || i, seen = new Map()
  for (const g of t.games) if (g.la) { g.la = g.la.map(id); g.lb = g.lb.map(id) }
  for (const x of t.teams) { x.players = x.players.map(id); x.cap = id(x.cap) }
  t.parts = t.parts.filter(p => { p.id = id(p.id); const o = seen.get(p.id); if (!o) { seen.set(p.id, p); return true } if (p.earn + p.w + p.l > o.earn + o.w + o.l) { const {...c} = p; Object.assign(o, c) } return false })
}

const cur = full.find(t => !t.kind && t.status === 'ACTIVE') || full.find(t => !t.kind && t.games.length)
const red = full.find(t => !t.kind && ['REDUCTION', 'SEED'].includes(t.status))
// Кто и когда появился в редукционе: API времени не отдаёт, поэтому записываем сами.
if (red) {
  const f = S(`red-${red.id}.json`), log = read(f, {id: red.id, seen: {}, price: []}), now = Math.round(Date.now() / 60000)
  for (const p of red.parts) log.seen[p.id] ??= [now, p.bid]
  try { const {currentBid: b} = await gql(MAIN, `{currentBid(tournamentId:${red.id}){currentBid}}`); if (b && now - (log.price.at(-1)?.[0] || 0) >= 55) log.price.push([now, Number(b.currentBid)]) } catch {}
  save(f, log); save(O('red.json'), log)
}
// История MMR: Mixer Cup показывает только текущее число, поэтому каждый запуск спрашиваем всех и записываем изменения.
// Одиночный запрос игрока отдаёт только участников текущих турниров, а списки турниров отдают живое число всех.
const mmr = read(S('mmr.json'), {}), rating = new Map()
{
  const now = Math.round(Date.now() / 60000), known = new Set(full.flatMap(t => t.parts.map(p => p.id))); let n = 0
  for (const t of full) if (!t.kind) try {
    for (const {player: p} of (await gql(MAIN, `{participantList(tournamentId:${t.id} first:2000){items{player{id rating leaderboardRank}}}}`)).participantList.items) if (p?.rating && known.has(p.id)) rating.set(p.id, p)
  } catch (e) { console.log('MMR: турнир', t.id, 'не ответил,', e.message.slice(0, 120)) }
  for (const [id, p] of rating) n += noteRating(mmr, id, p.rating, now)
  console.log('MMR: игроков', rating.size, 'изменений', n); save(S('mmr.json'), mmr); save(O('mmr.json'), mmr)
}
save(O('heroes.json'), await (async () => { try { const h = await (await fetch('https://api.opendota.com/api/heroes', {signal: AbortSignal.timeout(20000)})).json(); return Object.fromEntries(h.map(h => [h.id, [h.localized_name, h.name.replace('npc_dota_hero_', ''), h.primary_attr]])) } catch { return read(O('heroes.json'), {}) } })())

function publish() {
  const players = {}
  for (const k of [false, true]) for (const t of full) if (!!t.kind === k) for (const p of t.parts) if (!isStub(p) && !p.add) { const x = players[p.id] ??= {n: p.n, pro: p.pro, r: p.r, lb: p.lb, acc: p.acc, win: p.win, lose: p.lose, roles: p.roles, guess: p.acc && p.guess}; x.n ||= p.n; if (!x.acc || (x.guess && p.acc && !p.guess)) { x.acc = p.acc; x.guess = p.guess } }
  // У тех, кто сейчас не играет, в сохранённых турнирах лежит старый MMR.
  for (const [id, x] of rating) if (players[id]) { players[id].r = x.rating; players[id].lb = x.leaderboardRank }
  const alts = new Map(), clean = new Map()
  for (const t of full) { fixSides(t, matches.get(t.id)); clean.set(t.id, settle(t, matches.get(t.id), byAcc, i => players[i]?.acc, alts)); fixParts(t) }
  // Если кроме времени ничего не изменилось, файл не трогаем: незачем зря выкладывать сайт заново.
  const base = {...packBase(full, players, cur.id, buildElo(full.filter(t => t !== cur)).elo), excl: cur.id, alts: [...alts].flatMap(([a, v]) => { const [x, y] = [...v].sort((p, q) => q[1] - p[1]); return !byAcc.has(a) && x[1] >= 3 && !y && players[x[0]]?.acc ? [[a, players[x[0]].acc]] : [] })}, was = read(O('base.json'))
  if (JSON.stringify({...base, at: 0}) !== JSON.stringify({...was, at: 0})) save(O('base.json'), base)
  save(O('hist.json'), packHist(full, players, cur.id))
  save(O(`drafts-${cur.id}.json`), [...clean.get(cur.id).values()].map(({w, ...m}) => m))
  // Варды: по файлу на команду, чтобы страница открывалась быстро.
  const wd = O('wards'), seen = [...clean.values()].flatMap(l => [...l.values()]).filter(m => m.w && m.t > NEW_MAP), names = new Set(['all.json'])
  fs.mkdirSync(wd, {recursive: true})
  for (const t of cur.teams) { names.add(t.id + '.json'); save(path.join(wd, t.id + '.json'), teamWards(cur, seen, t, i => players[i]?.acc)) }
  save(path.join(wd, 'all.json'), allWards(seen.filter(m => clean.get(cur.id).has(m.id))))
  for (const f of fs.readdirSync(wd)) if (!names.has(f)) fs.unlinkSync(path.join(wd, f))
  for (const f of fs.readdirSync(out)) if (/^drafts-/.test(f) && f !== `drafts-${cur.id}.json`) fs.unlinkSync(O(f))
  // Герои каждого игрока по всем турнирам, кроме текущего (его сайт считает вживую).
  const agg = {}, fresh = Date.now() / 1000 - 90 * 86400
  for (const t of full) if (t.id !== cur.id) for (const m of clean.get(t.id).values()) for (const p of m.p) if (p.a) {
    const x = (agg[p.a] ??= {})[p.h] ??= [0, 0, 0, 0, 0, 0, 0, 0, 0], won = (p.s === 0) === (m.rw === 1) ? 1 : 0
    x[0]++; x[1] += won; x[2] += p.k; x[3] += p.d; x[4] += p.as
    if (m.t > fresh) { x[5]++; x[6] += won }
    if (t.kind) { x[7]++; x[8] += won }
  }
  save(O('players.json'), Object.fromEntries(Object.entries(agg).map(([a, h]) => [a, Object.entries(h).map(([k, v]) => [+k, ...v])])))
}
publish()
const order = [cur, ...full.filter(t => t.kind), ...full.filter(t => !t.kind && t !== cur)]
// Варды появляются после разбора повтора, поэтому свежие матчи без них спрашиваем ещё раз.
const needWards = m => m.t > NEW_MAP && (m.w === undefined || (m.w === null && m.t > Date.now() / 1000 - 2 * 86400))
const all = order.flatMap(t => t.games.filter(g => g.m && g.s === 'COMPLETE' && ((matches.get(t.id).get(String(g.m))?.p.length || 0) < 10 || needWards(matches.get(t.id).get(String(g.m))))).map(g => ({t: t.id, m: g.m, tries: 0, max: Date.now() - Date.parse(t.startTime) > 30 * 864e5 ? 1 : 5})))
const skip = read(S('skip.json'), {}), queue = all.filter(j => (skip[j.m] || 0) < j.max).slice(0, LIMIT)
console.log('Не хватает матчей:', all.length, 'в этом запуске:', queue.length)
// Одна общая очередь: 50 запросов в минуту при лимите 60. На 429 ждём новую минуту и возвращаем матч в очередь.
let ok = 0, bad = 0, slot = 0, stop = false, waits = 0
const errors = {}
const dirty = new Set()
const flush = () => { for (const id of dirty) save(S(`matches-${id}.json`), [...matches.get(id).values()].sort((a, b) => a.t - b.t)); dirty.clear(); save(S('skip.json'), skip) }
async function worker() {
  while (queue.length && !stop) {
    const job = queue.shift(); slot = Math.max(slot + 1200, Date.now()); await sleep(slot - Date.now())
    try {
      const r = await fetch('https://api.opendota.com/api/matches/' + job.m, {signal: AbortSignal.timeout(30000)})
      if (r.status === 429) {
        if (++waits > 40 || Number(r.headers.get('x-rate-limit-remaining-day') ?? 1) <= 0) { console.log('Лимит OpenDota, остальное в следующий раз'); stop = true; break }
        queue.unshift(job); slot = Math.max(slot, Date.now() + 61000 - Date.now() % 60000); continue
      }
      if (!r.ok) throw Object.assign(Error('ответ ' + r.status), {gone: r.status === 404})
      const j = await r.json(), c = compactMatch(j); if (c) c.w = wardsOf(j); // Без списка банов прошлый матч всё равно годится: герои и счёт игроков в нём есть.
      if (!c || !c.p.every(p => p.h) || (job.t === cur.id && !c.pb.length)) throw Object.assign(Error('пустой матч'), {gone: true})
      matches.get(job.t).set(c.id, c); dirty.add(job.t); ok++
      if (ok % 50 === 0) { console.log(ok, 'готово, осталось', queue.length); flush() }
    } catch (e) { if (++job.tries < 2 && !e.gone) queue.push(job); else { bad++; const why = e.cause?.code || e.message; errors[why] = (errors[why] || 0) + 1; if (e.gone && job.t !== cur.id) skip[job.m] = (skip[job.m] || 0) + 1 } }
  }
}
await Promise.all([0, 1, 2, 3].map(worker))
flush(); publish()
console.log('Матчи: +' + ok, 'не удалось:', bad, bad ? JSON.stringify(errors) : '')
