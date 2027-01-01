import * as C from './core.js'
import {db, store, within, loadBase, loadDrafts, topUpDrafts, fetchDraft, refreshAll, pulse, cutoffs, loadReplay, loadAvatars, loadHist, loadWards, wardsFor, loadMmr} from './data.js'

// Старые телефоны не знают этих двух функций.
if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {value(i) { return this[i < 0 ? this.length + i : i] }})
if (!Array.prototype.findLastIndex) Object.defineProperty(Array.prototype, 'findLastIndex', {value(f) { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i; return -1 }})
if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) { this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r); this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath() }

// ---------- шаблоны: всё, что подставлено, экранируется само ----------
class Raw { constructor(s) { this.s = s } toString() { return this.s } }
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
const put = v => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : v === false || v == null ? '' : esc(v)
const html = (s, ...v) => new Raw(s.reduce((a, x, i) => a + put(v[i - 1]) + x))
const $ = s => document.querySelector(s)
const app = $('#app')

// ---------- форматирование ----------
const num = x => Math.round(x).toLocaleString('ru-RU')
const pct = x => { const p = x * 100; return p > 0 && p < 1 ? '<1%' : p > 99 && p < 100 ? '>99%' : Math.round(p) + '%' }
const usd = (x, d = 2) => (x <= -0.5 / 10 ** d ? '−' : '') + '$' + Math.abs(x).toLocaleString('ru-RU', {minimumFractionDigits: d, maximumFractionDigits: d})
const time = t => new Date(t).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})
const clockSec = t => new Date(t).toLocaleTimeString('ru-RU')
const day = t => new Date(t).toLocaleDateString('ru-RU', {weekday: 'short', day: 'numeric', month: 'long'})
const when = t => new Date(t).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}) + ', ' + time(t)
const plural = (n, a, b, c) => n + ' ' + ({one: a, few: b}[new Intl.PluralRules('ru').select(n)] || c)
const ofGames = n => n + (n % 10 === 1 && n % 100 !== 11 ? ' игры' : ' игр')
function left(ms) {
  if (!Number.isFinite(ms)) return 'время уточняется'
  const m = Math.max(0, Math.floor(ms / 6e4)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60)
  return d ? `${d} д ${h} ч` : h ? `${h} ч ${m % 60} мин` : `${m} мин`
}
const ROLE = {CARRY: 'керри', MIDLANER: 'мид', MID: 'мид', OFFLANER: 'оффлейн', SOFT_SUPPORT: 'четвёрка', HARD_SUPPORT: 'пятёрка'}
const roles = p => (p.roles || []).map(r => ROLE[r] || r.toLowerCase()).join(', ')

// ---------- сущности ----------
const P = id => db.players.get(id) || {id, n: 'Неизвестный игрок', r: 0, roles: []}
const nick = p => p.pro || p.n || 'Без имени'
const T = id => db.cur.teams.find(t => t.id === id)
const short = s => (s || 'Неизвестная команда').replace(/^Team /, '')
const tname = id => short(T(id)?.name)
const heroName = h => db.heroes[h]?.[0] || 'Герой ' + h
const hero = (h, s) => html`<img class="hero ${s ? 's' : ''}" loading="lazy" alt="${heroName(h)}" title="${heroName(h)}" src="https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/${db.heroes[h]?.[1] || 'none'}.png">`
const letter = p => ([...nick(p)].find(c => /[\p{L}\p{N}]/u.test(c)) || '?').toUpperCase()
// Буква видна, пока картинка грузится или если её нет.
const ava = (p, size = '') => html`<span class="ava ${size}" title="${nick(p)}" aria-hidden="true">${letter(p)}${db.avatars.has(p.id) && html`<img alt="" loading="lazy" decoding="async" src="${db.avatars.get(p.id).url}">`}</span>`
const capOf = t => P(t?.cap)
// Знак команды: своя цветная полоса. Лица оставляем игрокам.
const tmark = id => html`<i class="tm" style="--h:${Math.round(db.cur.teams.map(t => t.id).sort().indexOf(id) * 137.5 % 360)}" aria-hidden="true"></i>`
const allDrafts = () => [...db.drafts.values()]
const curDrafts = () => db.cur.games.map(g => g.m && db.drafts.get(String(g.m))).filter(Boolean)
const roster = t => t.players.map(P).sort((a, b) => (b.id === t.cap) - (a.id === t.cap) || b.r - a.r)
const gid = g => g.a + '_' + g.b
const isLive = g => !g.w && ['ACTIVE', 'PAUSED', 'ON_HOLD'].includes(g.s)
const ahead = g => !g.w && g.s !== 'COMPLETE' && !isLive(g)
const waiting = g => isLive(g) || (ahead(g) && Date.parse(g.t) > Date.now() - 54e5)
const byTime = (a, b) => Date.parse(a.t) - Date.parse(b.t)
const gamesOf = id => db.cur.games.filter(g => g.a === id || g.b === id).sort(byTime)
const me = () => store.get('me')
const myTeam = () => db.teamOf.get(me())
const nextGame = id => gamesOf(id).find(isLive) || gamesOf(id).find(waiting)
// Какие команды раскрыты в таблице.
const topen = new Set()
const standings = () => db.cur.teams.slice().sort((a, b) => { if (db.cur.status === 'COMPLETE' && a.place && b.place) return a.place - b.place; const x = db.S.get(a.id), y = db.S.get(b.id); return y.w - x.w || (db.order.get(a.id) ?? 99) - (db.order.get(b.id) ?? 99) || y.s - x.s })
// Вся история игрока одной сводкой: игры, победы, деньги.
function career(id) {
  const hist = (db.byPlayer.get(id) || []).map(x => ({...x, $: C.money(x.t, x.p)})), sum = f => hist.reduce((s, x) => s + f(x), 0)
  const w = sum(x => x.p.w), l = sum(x => x.p.l), earn = sum(x => x.$.total), bids = sum(x => x.$.bid)
  return {hist, w, l, earn, bids, net: earn - bids, games: sum(x => x.$.games), prize: sum(x => x.$.prize), night: sum(x => x.$.night), sub: sum(x => x.p.sub || 0)}
}
// Все, кто хоть раз сыграл, по заработку. Пересчитываем только после обновления данных.
let ranked = {at: null, list: [], pos: new Map()}
function ranking() {
  if (ranked.at !== db.byPlayer) { const list = [...db.byPlayer.keys()].map(id => ({p: P(id), c: career(id)})).sort((a, b) => b.c.earn - a.c.earn); ranked = {at: db.byPlayer, list, pos: new Map(list.map((x, i) => [x.p.id, i + 1]))} }
  return ranked
}

const playerRow = (p, end, note) => html`<a class="line" href="#/player/${p.id}">${ava(p)}<span class="who"><b>${nick(p)}</b><span>${note ?? (roles(p) || 'роль не указана')}</span></span><span class="end n">${end ?? num(p.r)}</span></a>`
const playerCell = (p, note) => html`<a class="cell" href="#/player/${p.id}">${ava(p)}<span><b>${nick(p)}</b>${note && html`<span class="dim small">${note}</span>`}</span></a>`
function gameRow(g, mine) {
  const side = (id, won) => html`<span class="t ${g.w && !won ? 'lost' : ''}">${id === g.b && html`<span>${tname(id)}</span>`}${tmark(id)}${id === g.a && html`<span>${tname(id)}</span>`}</span>`
  const mid = g.w ? (g.w === 1 ? '1 : 0' : '0 : 1') : isLive(g) ? 'идёт' : html`<span class="dim vs">против</span>`
  return html`<a class="game ${mine && (g.a === mine || g.b === mine) ? 'mine' : ''}" href="#/match/${gid(g)}">${side(g.a, g.w === 1)}<span class="m n">${mid}</span>${side(g.b, g.w === 2)}</a>`
}
// Игры одного тура начинаются одновременно, поэтому время пишем один раз над группой.
function bySlots(games, mine) {
  const slots = new Map()
  for (const g of games) { const k = g.w ? day(g.t) : isLive(g) ? 'now' : g.t; slots.set(k, [...(slots.get(k) || []), g]) }
  return [...slots].map(([k, list]) => html`<div class="slot">${k === 'now' ? html`<b>Сейчас играют</b>` : list[0].w ? html`<b>${k}</b>` : html`<b class="n">${time(k)}</b><span class="dim">${day(k)}</span>`}</div>${list.map(g => gameRow(g, mine))}`)
}
function bansView(t, limit = 5) {
  const list = C.banPlan(roster(t), allDrafts(), limit, db.past)
  if (!list.length) return html`<p class="dim">Этот состав ещё мало играл, советовать нечего.</p>`
  return html`<div class="bans">${list.map(x => { const b = x.by.sort((a, b) => b.n - a.n)[0]; return html`<div>${hero(x.h)}<b>${heroName(x.h)}</b><span>${nick(b.p)}, побед ${b.w} из ${b.n}</span></div>` })}</div>`
}
// Плакат матча. Слева всегда своя команда, если она играет.
function duel(g, tag = 'h2') {
  const mine = myTeam()?.id, a = g.b === mine ? g.b : g.a, b = a === g.a ? g.b : g.a, won = id => (g.w === 1) === (g.a === id)
  const side = id => { const s = db.S.get(id), name = html`<a href="#/team/${id}">${tname(id)}</a>`; return html`<div class="side"><div>${tag === 'h1' ? html`<h1>${name}</h1>` : html`<h2>${name}</h2>`}${g.w > 0 && html`<p class="lab">в турнире ${s.w}–${s.l}</p>`}</div><div class="faces">${roster(T(id)).map(x => ava(x))}</div><div class="chance"><div class="odds">${g.w ? (won(id) ? 1 : 0) : html`${s.w}–${s.l}`}</div><p class="lab">${g.w ? (won(id) ? 'победа' : 'поражение') : 'счёт в турнире'}</p></div></div>` }
  const t = Date.parse(g.t), clock = g.w ? html`<b>${day(g.t)}</b>` : isLive(g) ? html`<b>Идёт</b><span>с ${time(g.t)}</span>` : html`<b data-until="${t}">${left(t - Date.now())}</b><span>${when(g.t)}</span>`
  return html`<div class="duel">${side(a)}${side(b)}<div class="clock n">${clock}</div></div>`
}
const fact = (label, value, note, cls = '') => html`<div><dt>${label}</dt><dd class="n ${cls}">${value}${note && html`<small>${note}</small>`}</dd></div>`
const tabs = (items, cur) => html`<div class="row">${items.map(([href, label]) => html`<a class="btn" ${href === cur ? new Raw('aria-current="true"') : ''} href="#/${href}">${label}</a>`)}</div>`
const PLAYERS = [['players', 'Все'], ['players/now', 'В составах'], ['players/bench', 'Запасные'], ['players/mmr', 'История MMR'], ['heroes', 'Герои']]
// Прогноз драфта имеет смысл, только когда места купили все 24 капитана. Резерв за $1 капитанами не считается.
const capsN = () => Math.min(24, (db.red?.parts || []).filter(p => !C.isReserve(p) && !['REFUNDED', 'DISQUALIFIED', 'OFF'].includes(p.st)).length)
const capsReady = () => db.red?.status === 'SEED' || capsN() >= 24
const next = () => [['reduction', 'Цена'], ['draft', capsReady() ? 'Симуляция драфта' : `Симуляция драфта (${capsN()} из 24)`], ['replay', 'Прошлый драфт']]

// Герои игрока. foe: команда соперника, тогда отмечаем, кого из этих героев она банит.
function heroesView(p, foe, limit = 6) {
  const list = C.playerHeroes(allDrafts(), p.acc, db.past), banned = new Map()
  if (foe) for (const x of C.teamDrafts(db.cur, db.drafts, foe)) for (const [k, pick, h] of x.d.pb) if (!pick && k === x.side) banned.set(h, (banned.get(h) || 0) + 1)
  if (!list.length) return html`<p class="dim">${p.acc ? 'Разобранных игр этого игрока пока нет.' : 'Mixer Cup не показывает Steam этого игрока, поэтому героев не найти.'}</p>`
  const row = x => html`<div class="line">${hero(x.h)}<span class="who"><b>${heroName(x.h)}</b><span>${plural(x.n, 'игра', 'игры', 'игр')}${banned.get(x.h) > 1 ? `, соперник банил ${plural(banned.get(x.h), 'раз', 'раза', 'раз')}` : ''}</span></span><span class="end n">${pct(x.w / x.n)}</span></div>`
  const rest = list.slice(limit), n = list.reduce((a, x) => a + x.n, 0), c = career(p.id), all = c.w + c.l
  return html`${list.slice(0, limit).map(row)}${rest.length > 0 && html`<details class="more"><summary>Ещё ${plural(rest.length, 'герой', 'героя', 'героев')}</summary>${rest.map(row)}</details>`}${all > n && html`<p class="dim small" style="margin-top:12px">Герои известны в ${n} из ${ofGames(all)}. Матчей до июля 2026 года в OpenDota нет, по ним видны только счёт и деньги.</p>`}`
}
function careerFacts(id) {
  const c = career(id), n = c.w + c.l, r = ranking()
  return html`<dl class="facts">${fact('Заработал', usd(c.earn, 0), r.pos.has(id) ? `${r.pos.get(id)}-е место из ${num(r.list.length)}` : '')}${fact('Выиграл', c.w)}${fact('Проиграл', c.l)}${fact('Побед', n ? pct(c.w / n) : 'нет игр')}</dl>`
}
function moneyView(id) {
  const c = career(id); if (!c.hist.length) return ''
  const row = (a, b, cls = '') => html`<tr class="${cls}"><td>${a}</td><td class="n strong">${b}</td></tr>`
  return html`<section><h2>Из чего сложился заработок</h2><div class="cols"><table><tbody>${row('За сыгранные матчи', usd(c.games, 0))}${row('Призовые за топ-3', usd(c.prize, 0))}${row('Ночные серии', usd(c.night, 0))}${row('Всего', usd(c.earn, 0), 'sum')}${row('Ставки за участие', usd(-c.bids, 0))}${row('Чистыми', usd(c.net, 0), 'sum')}</tbody></table>
    <div class="next dim small"><p>Хайлайты, лучшие катки, розыгрыши и бонусы за друзей не учитываются.</p><p>Матчи и призовые берутся с Mixer Cup. Ночные посчитаны по правилам из канала PARI MIXER CUP: матчи подряд с 00:00 до 07:00 по Москве, 2 матча дают $5, 4 дают $15, 6 дают $30. В марте 2026 платили $15, $35 и $60. Если пропустить ночной матч, серия начинается заново, но набранное остаётся. Организаторы свой расчёт по игрокам не публикуют, поэтому ночные могут отличаться на одну ступень.</p>${c.sub > 0 && html`<p>${plural(c.sub, 'игра', 'игры', 'игр')} в супермиксерах сыграны на замене. Они есть в счёте, но не в деньгах: кому за них заплатили, Mixer Cup не пишет.</p>`}<p>Для супермиксеров правил ночных в канале нет, там они не посчитаны.</p></div></div></section>`
}
// Сколько ночных уже набрано в этом турнире и что нужно до следующей ступени.
function nightView(id, t) {
  const p = db.cur.parts.find(x => x.id === id), rule = C.nightRule(db.cur); if (!rule || !p) return ''
  const ahead = gamesOf(t.id).filter(g => waiting(g) && C.isNight(g.t)), run = p.run || 0, got = C.nightPay(db.cur, p.nb || 0), next = rule.find(([n]) => n > (p.nb || 0)), need = next && next[0] - run
  if (!ahead.length && !got) return ''
  return html`<section><h2>Твои ночные</h2><div class="nights">${rule.map(([n, usd$]) => html`<div class="${(p.nb || 0) >= n ? 'got' : ''}"><b>$${usd$}</b><span>${n} подряд</span></div>`)}</div>
    <p style="margin-top:16px">${got ? html`Уже набрано <b>$${got}</b>. ` : ''}Серия сейчас: ${run}. ${next ? (need <= ahead.length ? `Ещё ${plural(need, 'ночной матч', 'ночных матча', 'ночных матчей')} подряд, и будет $${next[1]}.` : `До $${next[1]} ночных матчей уже не хватит.`) : 'Это максимум.'}${ahead.length ? ` Ближайший ночной: ${when(ahead[0].t)}, всего впереди ${ahead.length}.` : ''}</p></section>`
}

// ---------- страницы ----------
const pages = {
  ''() {
    const id = me(), t = myTeam()
    if (!id || !db.players.has(id)) return hello()
    const p = P(id), g = t && nextGame(t.id)
    if (!t) return html`${playerHead(p, true)}<p style="margin-top:24px">${inBench(id) || html`Сейчас тебя нет в составах «${db.cur.name}».`} <a href="#/draft/${id}">К кому попадёшь в следующем</a></p>${careerFacts(id)}${playerBody(p)}`
    const s = db.S.get(t.id), sim = db.sim.get(t.id), place = standings().indexOf(t) + 1
    if (!g) return html`${playerHead(p, true)}<p style="margin-top:24px">${gamesOf(t.id).some(x => !x.w) ? 'Время следующего матча пока не назначено. Сейчас у команды' : 'Все матчи твоей команды сыграны:'} ${s.w}–${s.l}, место ${place}.</p>${careerFacts(id)}${playerBody(p)}`
    const foe = g.a === t.id ? g.b : g.a, swap = db.changes.find(c => c.team.id === foe && Date.now() - c.at < 864e5 && c.in.length), later = gamesOf(t.id).filter(x => waiting(x) && x !== g).slice(0, 4), c = career(id)
    return html`${duel(g, 'h1')}
      <div class="under"><a class="btn main" href="#/match/${gid(g)}">Разбор матча</a><a class="btn" href="#/wards/${foe}">Варды соперника</a><button class="btn" data-act="sheet" data-id="${foe}">Шпаргалка для команды</button>${isLive(g) ? TWITCH : canNotify && html`<button class="btn" data-act="notify" aria-pressed="${!!store.get('notify')}" title="Работает, пока сайт открыт">Напомнить за 30 минут</button>`}<button class="btn" data-act="ics">Все матчи в календарь</button></div>
      ${swap && html`<p style="margin-top:18px">У соперника замена: ${swap.off.length > 0 && html`<span class="loss">${swap.off.map(x => x.n).join(', ')}</span> → `}<b>${swap.in.map(x => x.n).join(', ')}</b></p>`}
      <section><h2>Кого банить</h2>${bansView(T(foe))}</section>
      <section class="cols"><div><h2>Твои герои</h2>${heroesView(p, foe)}</div><div><h2 class="next">Кто против тебя</h2>${roster(T(foe)).map(x => playerRow(x))}</div></section>
      <section><div class="head" style="margin-bottom:20px"><h2 style="margin:0">${nick(p)}</h2><button class="btn" data-act="card" data-id="${id}">Скачать карточку</button></div><dl class="facts" style="margin-top:0">${fact('Ты заработал', usd(c.earn, 0), ranking().pos.has(id) ? `${ranking().pos.get(id)}-е место из ${num(ranking().list.length)}` : '')}${fact('Твои игры', html`${c.w}–${c.l}`, c.w + c.l ? 'побед ' + pct(c.w / (c.w + c.l)) : '')}${fact('Место команды', place, `в турнире ${s.w}–${s.l}`)}${fact('Шанс на топ-3', pct(sim.top3), `на первое место ${pct(sim.top1)}`)}</dl></section>
      ${nightView(id, t)}
      ${later.length > 0 && html`<section><h2>Дальше</h2>${later.map(x => { const o = x.a === t.id ? x.b : x.a; return html`<a class="line" href="#/match/${gid(x)}">${tmark(o)}<span class="who"><b>${tname(o)}</b><span>${when(x.t)}</span></span><span class="end n">${db.S.get(o).w}–${db.S.get(o).l}</span></a>` })}<p class="dim small" style="margin-top:12px">Справа счёт соперника в турнире.</p></section>`}${moneyView(id)}`
  },
  matches(q) {
    const mine = myTeam()?.id, view = q || '', all = db.cur.games.slice().sort(byTime)
    let list = view === 'past' ? all.filter(g => g.w).reverse() : view === 'my' && mine ? gamesOf(mine) : all.filter(waiting), rest = 0
    if (!view) { const near = [...new Set(list.map(g => isLive(g) ? 'now' : g.t))].slice(0, Math.max(3, new Set(list.slice(0, 10).map(g => isLive(g) ? 'now' : g.t)).size)), cut = list.filter(g => near.includes(isLive(g) ? 'now' : g.t)); rest = list.length - cut.length; list = cut }
    return html`<div class="head"><h1>Матчи</h1>${tabs([['matches', 'Ближайшие'], ...(mine ? [['matches/my', 'Мои']] : []), ['matches/past', 'Сыгранные']], ['matches', view].filter(Boolean).join('/'))}</div>
      ${bySlots(list, view === 'my' ? null : mine)}${!list.length && html`<p class="dim">Таких матчей нет.</p>`}${(rest > 0 || view === 'all') && html`<div class="under">${view !== 'all' && html`<a class="btn" href="#/matches/all">Показать ещё ${rest}</a>`}</div>`}`
  },
  match(key = '') {
    const [a, b] = key.split('_'), g = db.cur.games.find(g => (g.a === a && g.b === b) || (g.a === b && g.b === a))
    if (!g) return html`<h1>Матч не найден</h1><p class="dim">Возможно, он из другого турнира. <a href="#/matches">Все матчи</a></p>`
    const d = g.m && C.linkDraft(g, db.drafts.get(String(g.m))), mine = myTeam()?.id, order = g.b === mine ? [g.b, g.a] : [g.a, g.b]
    if (g.w && g.m && !d) setTimeout(() => fetchDraft(g.m).then(soft).catch(() => { const x = $('#wait'); if (x) x.textContent = 'OpenDota пока не отдаёт этот матч. Попробуй позже.' }))
    if (g.w) return html`${duel(g, 'h1')}${d ? playedView(g, d, order) : html`<p class="dim" id="wait" style="margin-top:24px">${g.m ? 'Загружаю драфт из OpenDota…' : 'У игры нет номера матча: скорее всего, техническая победа.'}</p>`}`
    const inMatch = order[0] === mine
    return html`${duel(g, 'h1')}<div class="under">${isLive(g) && TWITCH}${(inMatch ? [order[1]] : order).map(id => html`<a class="btn" href="#/wards/${id}">Варды ${tname(id)}</a>`)}</div>
      <section><h2>${inMatch ? 'Кого банить тебе' : 'Кого банить против ' + tname(order[1])}</h2>${bansView(T(order[1]))}</section>
      <section><h2>${inMatch ? 'Кого могут забанить вам' : 'Кого банить против ' + tname(order[0])}</h2>${bansView(T(order[0]))}</section>
      <section class="cols">${order.map(id => html`<div><h2 class="next">${tname(id)}</h2>${roster(T(id)).map(p => { const c = career(p.id); return playerRow(p, html`${c.w}–${c.l}`, num(p.r) + ' MMR' + (roles(p) ? ', ' + roles(p) : '')) })}</div>`)}</section><p class="dim small" style="margin-top:14px">Справа счёт игрока во всех миксерах.</p>${accuracy}`
  },
  table() {
    const mine = myTeam()?.id, byR = store.get('tsort') === 'mmr', sum = new Map(db.cur.teams.map(t => [t.id, t.players.reduce((a, i) => a + P(i).r, 0)]))
    const list = byR ? db.cur.teams.slice().sort((a, b) => sum.get(b.id) - sum.get(a.id)) : standings()
    const member = (t, p) => playerRow(p, html`<b>${num(p.r)}</b>${p.lb && html`<span class="dim small">топ ${p.lb}</span>`}`, [p.id === t.cap && 'капитан', roles(p)].filter(Boolean).join(', ') || null)
    return html`<div class="head"><div><h1>Таблица</h1><p class="dim">${db.cur.name}, сыграно ${db.cur.games.filter(g => g.w).length} из ${db.cur.games.length}</p></div></div>
      <div class="row" style="margin-bottom:10px"><button class="btn" data-tsort="place" aria-pressed="${!byR}">По месту</button><button class="btn" data-tsort="mmr" aria-pressed="${byR}">По рейтингу</button></div>
      <p class="dim small">Рейтинг команды: сумма MMR пяти игроков. Нажми на команду, чтобы увидеть состав. «Топ» у игрока это его место в мировой таблице Dota 2.</p>
      <table class="teams"><thead><tr><th>Команда</th><th>Счёт</th><th>Рейтинг</th><th>Топ-3</th><th>Первое место</th></tr></thead><tbody>${list.map((t, i) => { const s = db.S.get(t.id), m = db.sim.get(t.id), open = topen.has(t.id); return html`<tr class="${t.id === mine ? 'me' : ''}"><td><button class="cell" data-topen="${t.id}" aria-expanded="${open}"><span class="rank n">${i + 1}</span>${tmark(t.id)}<b>${short(t.name)}</b></button></td><td class="n strong">${s.w}–${s.l}</td><td class="n strong">${num(sum.get(t.id))}</td><td class="n">${pct(m.top3)}</td><td class="n">${pct(m.top1)}</td></tr>${open && html`<tr class="squad"><td colspan="5">${t.players.map(P).sort((a, b) => b.r - a.r).map(p => member(t, p))}<a class="btn" href="#/team/${t.id}">Страница команды</a></td></tr>`}` })}</tbody></table>${accuracy}
      <details><summary>Последние замены</summary>${changes(db.changes.slice(0, 15))}</details>`
  },
  team(id) {
    const t = T(id)
    if (!t) return html`<h1>Команды нет в текущем турнире</h1><p><a href="#/table">Все команды</a></p>`
    const ours = myTeam()?.id === id, s = db.S.get(id), sim = db.sim.get(id), ds = C.teamDrafts(db.cur, db.drafts, id), g = nextGame(id), m = new Map()
    for (const x of ds) for (const [k, p, h] of x.d.pb) if (p && k === x.side) { const y = m.get(h) || {h, n: 0, w: 0}; y.n++; y.w += x.won; m.set(h, y) }
    const fav = [...m.values()].sort((a, b) => b.n - a.n || b.w - a.w).slice(0, 5), ch = db.changes.filter(c => c.team.id === id)
    return html`<div class="head"><div class="row" style="gap:20px;flex-wrap:nowrap">${tmark(id)}<div><h1>${tname(id)}</h1></div></div>${g && html`<a class="btn main" href="#/match/${gid(g)}">${isLive(g) ? 'Играют сейчас' : 'Следующий матч ' + when(g.t)}</a>`}</div>
      <dl class="facts">${fact('Место', standings().indexOf(t) + 1)}${fact('Счёт', html`${s.w}–${s.l}`)}${fact('Топ-3', pct(sim.top3))}${fact('Первое место', pct(sim.top1))}</dl>
      <div class="under"><a class="btn" href="#/wards/${id}">${ours ? 'Где мы ставим варды' : 'Где они ставят варды'}</a>${!ours && html`<button class="btn" data-act="sheet" data-id="${id}">Шпаргалка для команды</button>`}</div>
      <section><h2>${ours ? 'Кого могут забанить вам' : 'Кого банить против них'}</h2>${bansView(t)}</section>
      <section class="cols"><div><h2>Состав</h2>${roster(t).map(p => playerRow(p, null, (p.id === t.cap ? 'капитан' + (roles(p) ? ', ' : '') : '') + roles(p)))}</div><div><h2 class="next">Чаще всего берут</h2>${fav.length ? fav.map(x => html`<div class="line">${hero(x.h)}<span class="who"><b>${heroName(x.h)}</b><span>${plural(x.n, 'раз', 'раза', 'раз')}</span></span><span class="end n">${x.w}–${x.n - x.w}</span></div>`) : html`<p class="dim">Драфтов пока нет.</p>`}</div></section>
      <details><summary>Все матчи команды</summary>${bySlots(gamesOf(id))}</details>${ch.length > 0 && html`<details style="margin-top:0"><summary>Замены: ${ch.length}</summary>${changes(ch)}</details>`}`
  },
  players(q) {
    if (q === 'mmr') return mmrPage()
    if (q === 'bench') {
      const rows = db.cur.parts.filter(p => p.st === 'BID' && p.q > 0).sort((a, b) => a.q - b.q)
      return html`<div class="head"><h1>Запасные</h1>${tabs(PLAYERS, 'players/bench')}</div><p class="dim">Очередь на замену в «${db.cur.name}».</p><table><thead><tr><th>Игрок</th><th>MMR</th><th>Ставка</th></tr></thead><tbody>${rows.map(x => { const p = P(x.id); return html`<tr class="${x.id === me() ? 'me' : ''}"><td><a class="cell" href="#/player/${p.id}"><span class="rank n">${x.q}</span>${ava(p)}<span><b>${nick(p)}</b><span class="dim small">${roles(p)}</span></span></a></td><td class="n">${num(p.r)}</td><td class="n">${usd(x.bid)}</td></tr>` })}</tbody></table>`
    }
    const k = {earn: 1, w: 1, wr: 1, mmr: 1}[store.get('psort2')] ? store.get('psort2') : 'earn'
    const val = {earn: x => x.c.earn, w: x => x.c.w, wr: x => { const n = x.c.w + x.c.l; return n ? x.c.w / n + (n >= 20 ? 1 : 0) : -1 }, mmr: x => x.p.r}
    const now = q === 'now', src = now ? db.cur.teams.flatMap(t => t.players.map(i => ({p: P(i), c: career(i)}))) : ranking().list
    const sorted = src.slice().sort((a, b) => val[k](b) - val[k](a)), f = pfind.trim().toLowerCase(), found = f ? sorted.filter(x => (nick(x.p) + ' ' + x.p.n).toLowerCase().includes(f)) : sorted, rows = found.slice(0, pshow), no = new Map(sorted.map((x, i) => [x.p.id, i + 1]))
    const th = (key, label, c = '') => html`<th class="${c}"><button data-sort="${key}" aria-pressed="${k === key}">${label}</button></th>`
    return html`<div class="head"><h1>Игроки</h1>${tabs(PLAYERS, now ? 'players/now' : 'players')}</div><p class="dim">${now ? 'Составы «' + db.cur.name + '».' : `Все, кто сыграл хоть раз: ${num(src.length)}.`} Деньги за матчи, топ-3 и ночные серии, без хайлайтов и розыгрышей.${k === 'wr' ? ' Сначала те, у кого хотя бы 20 игр.' : ''}</p>
      <input id="pfind" type="search" value="${pfind}" placeholder="Найти по нику" aria-label="Найти игрока в списке" autocomplete="off" style="max-width:360px;margin:8px 0 14px">
      <table><thead><tr><th>Игрок</th>${th('earn', 'Заработал')}${th('w', 'Игры')}${th('wr', 'Побед', 'opt')}${th('mmr', 'MMR', 'opt')}</tr></thead><tbody>${rows.map(({p, c}) => html`<tr class="${p.id === me() ? 'me' : ''}"><td><a class="cell" href="#/player/${p.id}"><span class="rank n">${no.get(p.id)}</span>${ava(p)}<span><b>${nick(p)}</b>${db.teamOf.has(p.id) && html`<span class="dim small">${tname(db.teamOf.get(p.id).id)}</span>`}</span></a></td><td class="n strong">${usd(c.earn, 0)}</td><td class="n">${c.w}–${c.l}</td><td class="n opt">${c.w + c.l ? pct(c.w / (c.w + c.l)) : 'новичок'}</td><td class="n opt">${num(p.r)}</td></tr>`)}</tbody></table>
      ${found.length > rows.length && html`<div class="under"><button class="btn" data-act="more">Показать ещё, осталось ${found.length - rows.length}</button></div>`}${!found.length && html`<p class="dim">Такого ника нет.</p>`}`
  },
  player(id) {
    const p = db.players.get(id)
    if (!p) return html`<h1>Игрок не найден</h1><p><a href="#/players">Все игроки</a></p>`
    return html`${playerHead(p)}${careerFacts(id)}${playerBody(p)}`
  },
  heroes() {
    const m = C.heroMeta(curDrafts()), k = ['all', 'pick', 'ban', 'wr'].includes(store.get('hsort')) ? store.get('hsort') : 'all'
    const val = {all: x => x.pick + x.ban, pick: x => x.pick, ban: x => x.ban, wr: x => x.pick >= 5 ? x.win / x.pick : -1}
    const th = (key, label, c = '') => html`<th class="${c}"><button data-hsort="${key}" aria-pressed="${k === key}">${label}</button></th>`
    return html`<div class="head"><h1>Герои</h1>${tabs(PLAYERS, 'heroes')}</div><p class="dim">${db.cur.name}, ${plural(m.n, 'драфт', 'драфта', 'драфтов')}. Доля побед видна после пяти игр.</p>
      <table><thead><tr><th>Герой</th>${th('all', 'В драфтах')}${th('pick', 'Взяли', 'opt')}${th('ban', 'Забанили', 'opt')}${th('wr', 'Побед')}</tr></thead><tbody>${m.list.sort((a, b) => val[k](b) - val[k](a)).map(x => html`<tr><td><span class="cell">${hero(x.h, 1)}<b>${heroName(x.h)}</b></span></td><td class="n strong">${pct((x.pick + x.ban) / m.n)}</td><td class="n opt">${x.pick}</td><td class="n opt">${x.ban}</td><td class="n">${x.pick >= 5 ? pct(x.win / x.pick) : html`<span class="dim">мало игр</span>`}</td></tr>`)}</tbody></table>`
  },
  reduction() {
    const r = db.red, cs = cutoffs(), last = cs[0], eta = v => v < db.price.v ? 'Такая цена будет примерно ' + when(Date.now() + C.minutesTo(db.price.v, v, db.perMin) * 6e4) + '.' : 'Цена уже ниже.', rounds = db.cur.teams.length - 1, cur = r || db.cur
    const by = r ? r.parts.slice().sort((a, b) => b.bid - a.bid || P(b.id).r - P(a.id).r) : [], main = by.filter(p => !C.isReserve(p)), res = by.filter(C.isReserve)
    const row = (x, i) => playerRow(P(x.id), i == null ? 'резерв' : usd(x.bid), num(P(x.id).r) + ' MMR' + (i == null ? '' : i < 24 ? ', капитан' : i < C.SLOTS ? '' : ', запасной'))
    return html`<div class="head"><div><h1>Редукцион</h1><p class="dim">${r ? r.name + ', старт ' + new Date(r.startTime).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'}) : 'Сейчас набора нет'}</p></div>${tabs(next(), 'reduction')}</div>
      ${r && db.price ? html`<p class="price n" id="price">${usd(db.price.v)}</p><p style="margin-top:14px">Столько стоит место сейчас. За сутки цена падает примерно на ${usd(db.perMin * 1440, 0)}.</p>` : html`<p class="dim">${r ? 'Mixer Cup сейчас не отдаёт цену.' : 'Набор на следующий турнир ещё не открыт.'}</p>`}
      ${last && html`<section class="cols"><div class="panel"><h3>Стать капитаном</h3><p class="n" style="font:34px/1.2 var(--big)">${usd(last.k, 0)}</p><p class="dim">Первые 24 купивших. ${r && db.price ? eta(last.k) : ''}</p></div><div class="panel next">
        <h3>Попасть в состав</h3><p class="n" style="font:34px/1.2 var(--big)">${usd(last.c, 0)}</p><p class="dim">Первые 120 купивших. ${r && db.price ? eta(last.c) : ''}</p></div></section><p class="dim small" style="margin-top:14px">Последние места ушли по этим ценам в «${last.t.name}». Кто купит позже, попадёт в запасные.</p>`}
      ${bellBox()}
      <section class="cols"><div><h2>Окупится ли</h2><div class="row" style="align-items:end;margin-bottom:16px"><label class="f">Моя ставка, $<input id="bid" type="number" min="0" max="230" step="0.5" value="${store.get('target') || Math.round(last?.c || 40)}" style="width:120px"></label><label class="f">Место команды<select id="place"><option value="0">ниже третьего</option><option value="1">первое</option><option value="2">второе</option><option value="3">третье</option></select></label></div><label class="f">Побед из ${rounds}<input id="wins" type="range" min="0" max="${rounds}" value="${store.get('wins') ?? 11}"></label><p id="calc" role="status" style="margin-top:12px"></p><p class="dim small">Победа приносит ${usd(+cur.winPrize, 0)}, поражение ${usd(+cur.losePrize, 0)} каждому. Приз за топ-3 делят те пятеро, кто сыграл последний матч.</p></div>
      <div><h2 class="next">Прошлые турниры</h2><table><thead><tr><th>Турнир</th><th>Капитан</th><th>Состав</th></tr></thead><tbody>${cs.slice(0, 5).map(x => html`<tr><td>${x.t.name}</td><td class="n">${usd(x.k)}</td><td class="n">${usd(x.c)}</td></tr>`)}</tbody></table></div></section>
      ${r && html`<section class="cols"><div><h2>Купили место: ${main.length} из 120</h2>${main.length ? main.map(row) : html`<p class="dim">Пока никто. Обычно покупают в последние дни, когда цена упадёт.</p>`}</div><div><h2 class="next">Резерв за $1: ${res.length}</h2><p class="dim small">Это регистрация по промокоду. В капитаны и в драфт с ней не попадают, но могут позвать на замену.</p>${res.map(x => row(x))}</div></section>`}`
  },
  draft(arg) {
    if (!capsReady()) {
      const r = db.red, n = capsN(), last = cutoffs()[0], soon = r && last && db.price && db.price.v > last.k && Date.now() + C.minutesTo(db.price.v, last.k, db.perMin) * 6e4
      return html`<div class="head"><h1>К кому попадёшь: скоро</h1>${tabs(next(), 'draft')}</div>
        <div class="panel wait"><p class="n big">${n} из 24</p><p class="dim">капитанов готово</p><p>${n ? 'Столько капитанов уже купили место.' : 'Капитаны ещё не купили места.'} Как только наберутся все 24, здесь сам появится прогноз: к какому капитану ты попадёшь и с каким шансом.</p><div class="bar"><i style="width:${n / .24}%"></i></div>
        ${soon ? html`<p>Ориентир: ${when(soon)}. К этому времени цена упадёт до ${usd(last.k, 0)}, за столько ушло последнее место капитана в прошлый раз.</p>` : ''}${r?.seedTime && html`<p>Сам драфт начнётся ${when(r.seedTime)}.</p>`}${!r && html`<p>Набор на следующий турнир ещё не открыт.</p>`}</div>
        <div class="under"><a class="btn main" href="#/replay">Посмотреть прошлый драфт</a><a class="btn" href="#/reduction">Цена места сейчас</a></div>`
    }
    const id = arg || me(), p = id && db.players.has(id) && P(id), mine = db.red?.parts.find(x => x.id === id), reserve = mine && C.isReserve(mine), auto = db.red && C.guessCaptains(db.red.parts).some(x => x.id === id), asCap = capView.get(id) ?? auto
    const you = id === me(), pick = html`<section><label class="f" style="max-width:380px">${p ? 'Посмотреть другого' : 'Твой ник'}<input id="who" type="search" autocomplete="off" placeholder="Начни вводить ник"></label><div id="wholist" style="max-width:380px"></div></section>`
    const title = !p ? 'К кому ты попадёшь' : asCap ? (you ? 'Кого ты сможешь взять' : 'Кого возьмёт ' + nick(p)) : (you ? 'К кому ты попадёшь' : 'К кому попадёт ' + nick(p))
    const head = html`<div class="head"><h1>${title}</h1>${tabs(next(), 'draft')}</div>`
    if (!p) return html`${head}${pick}${DRAFT_NOTE}`
    const d = draftFor(id, asCap), pos = new Map(d.order.slice(0, 24).map((c, i) => [c.id, i + 1])), took = d.live && db.picks.find(e => e.user?.id === id)
    const intro = html`<div class="row" style="margin-bottom:18px"><button class="btn" data-cap="0" data-id="${id}" aria-pressed="${!asCap}">Как игрок</button><button class="btn" data-cap="1" data-id="${id}" aria-pressed="${!!asCap}">Как капитан</button></div>
      ${took ? html`<p><b>${nick(p)} уже в команде ${short(took.team.name)}.</b></p>` : d.live ? html`<p><b>Драфт идёт, выбрано ${d.done.filter(Boolean).length} из 96.</b></p>` : html`${reserve && html`<p><b>Сейчас это резерв за $1: в драфт с ним не попадают.</b> Ниже расчёт на случай, если купить место.</p>`}${d.known < 120 && html`<p class="dim">Места купили ${d.known} из 120, остальных я взял из «${db.cur.name}», они помечены «место не купил». Чем больше ставок, тем точнее симуляция.</p>`}`}`
    const cards = d.live && db.choices.length > 0 && html`<section><h2>Сейчас перед капитаном</h2><div class="cards">${db.choices.map(P).map(x => html`<a class="pick" href="#/player/${x.id}">${ava(x)}<b>${nick(x)}</b><span>${num(x.r)} MMR</span></a>`)}</div></section>`
    if (d.out && !took) return html`${head}${intro}<p>${asCap ? 'Среди капитанов' : 'Среди игроков, которых выбирают капитаны,'} ${you ? 'тебя' : nick(p)} нет.${mine && !reserve ? (asCap ? '' : ' Возможно, это капитан: нажми «Как капитан».') : ' Место в этом турнире не куплено.'}</p>${cards}${pick}`
    if (asCap) {
      return html`${head}${intro}${cards}${mockView(d, id, you)}${DRAFT_NOTE}${pick}`
    }
    if (took) return html`${head}${intro}${pick}`
    const s = d.sim.get(id); if (!s) return html`${head}${intro}${pick}`
    return html`${head}${intro}<dl class="facts">${fact('MMR', num(p.r), `${s.rank}-й по силе из ${d.pool.length}`)}${fact('Заберут', s.turn ? Math.round(s.turn) + '-м' : 'не выберут', s.turn ? 'примерно, из 96 пиков' : '')}${fact('Круг', Math.min(4, Math.ceil((s.turn || 1) / 24)), 'из четырёх')}</dl>${cards}${oneDraft(d, id, you)}
      <section><h2>Самые вероятные капитаны</h2><table><thead><tr><th>Капитан</th><th class="opt">Выбирает</th><th>Увидит</th><th>Возьмёт</th></tr></thead><tbody>${s.by.slice(0, 8).map(b => html`<tr><td>${playerCell(P(b.id), num(P(b.id).r) + ' MMR' + (db.mates(b.id, id) ? ', уже играли вместе' : ''))}</td><td class="n opt">${pos.get(b.id)}-м</td><td class="n">${pct(b.seen)}</td><td class="n strong">${pct(b.p)}</td></tr>`)}</tbody></table></section>${DRAFT_NOTE}${pick}`
  },
  wards(arg) {
    const mine = myTeam(), g = mine && nextGame(mine.id), foe = g ? (g.a === mine.id ? g.b : g.a) : standings()[0].id, id = arg === 'all' || T(arg) ? arg : foe
    const have = db.wards.get(id)
    if (!have || Date.now() - have.at > 18e5) loadWards(id).then(() => { if (location.hash.startsWith('#/wards')) soft() })
    setTimeout(drawWards)
    const teams = db.cur.teams.slice().sort((a, b) => short(a.name).localeCompare(short(b.name), 'ru'))
    return html`<div class="head"><div><h1>Варды</h1><p class="dim">Цифрами отмечены места, где вард стоит из игры в игру. Нажми на место, и увидишь, что с него видно.</p></div></div>
      <div class="wctl"><select id="wteam" aria-label="Команда" data-id="${id}">${[['all', 'Все команды'], ...teams.map(t => [t.id, short(t.name) + (t.id === foe && g ? ', твой соперник' : t === mine ? ', твоя команда' : '')])].map(([v, n]) => html`<option value="${v}" ${v === id ? new Raw('selected') : ''}>${n}</option>`)}</select>
        <div class="seg" role="group" aria-label="Вид варда"><button data-w="type:0">Обзорные</button><button data-w="type:1">Сентри</button></div>
        <div class="seg" role="group" aria-label="Сторона"><button data-w="side:0">За Свет</button><button data-w="side:1">За Тьму</button></div></div>
      <div class="wgrid"><div><div class="wmap" id="wmap"><img src="map.webp" alt="Карта Dota 2, патч 7.42" width="908" height="908"><canvas width="454" height="454" aria-hidden="true"></canvas><div id="wpins"></div></div>
        <div class="wtime"><div class="seg wide" role="group" aria-label="Время игры">${WTIME.map(([a, b, n]) => html`<button data-w="time:${a}-${b}">${n}</button>`)}</div>
          <div class="two"><input type="range" id="wfrom" min="0" max="60" aria-label="С какой минуты"><input type="range" id="wto" min="0" max="60" aria-label="По какую минуту"></div><p class="n" id="wlab"></p></div></div>
        <div id="wlist"></div></div>`
  },
  // Прогон прошлого драфта по журналу официального сайта.
  replay() {
    const head = html`<div class="head"><div><h1>Прошлый драфт</h1><p class="dim">${db.cur.name}, как всё было на самом деле</p></div>${tabs(next(), 'replay')}</div>`
    if (db.replay?.id !== db.cur.id) { loadReplay().then(render, () => { const x = $('#wait'); if (x) x.textContent = 'Mixer Cup не отдал журнал драфта. Попробуй позже.' }); return html`${head}<p class="dim" id="wait">Загружаю журнал…</p>` }
    const rows = replayRows(); if (!rows.length) return html`${head}<p class="dim">Журнала драфта для этого турнира нет.</p>`
    step = Math.min(step, rows.length - 1)
    const x = rows[step], turn = rows.slice(0, 24), hit = n => rows.filter(r => r.cards.slice().sort((a, b) => b.c - a.c).slice(0, n).some(c => c.p.id === r.pick.id)).length / rows.length
    const teams = [...new Map(turn.map(r => [r.team.id, r])).values()]
    return html`${head}<div class="play"><button class="btn main" data-act="play" style="min-width:128px">${playing ? 'Пауза' : 'Запустить'}</button><input id="step" type="range" min="0" max="${rows.length - 1}" value="${step}" aria-label="Номер пика"><span class="n"><b>${step + 1}</b> из ${rows.length}</span></div>
      <div class="now">${ava(x.cap)}<div><b style="font-size:20px">Выбирает ${nick(x.cap)}</b><br><span class="dim">${num(x.cap.r)} MMR, круг ${Math.floor(step / 24) + 1}</span></div></div>
      <div class="cards">${x.cards.map(({p, c}) => html`<a class="pick ${p.id === x.pick.id ? 'took' : ''}" href="#/player/${p.id}">${ava(p)}<b>${nick(p)}</b><span>${num(p.r)} MMR</span><span>${p.id === x.pick.id ? `взял, прогноз ${pct(c)}` : 'прогноз ' + pct(c)}</span></a>`)}</div>
      ${x.at >= C.WINDOW && html`<p style="margin-top:14px">Взял <a href="#/player/${x.pick.id}">${nick(x.pick)}</a>, ${num(x.pick.r)} MMR. По нынешнему MMR он не входил в первую восьмёрку: рейтинг с тех пор мог измениться.</p>`}
      <section><h2>Порядок капитанов</h2><p class="dim">Первым выбирал капитан с самым низким MMR, ${rows[24]?.team.id === rows[23]?.team.id ? 'во втором круге очередь развернулась. Так было раньше, с января 2027 каждый круг снова начинает первый капитан' : 'и так в каждом круге'}. MMR здесь нынешний, поэтому местами порядок чуть сбит.</p><table><thead><tr><th>Капитан</th><th>MMR</th><th class="l opt">Кого взял</th></tr></thead><tbody>${teams.map((t, i) => html`<tr><td><a class="cell" href="#/player/${t.cap.id}"><span class="rank n">${i + 1}</span>${ava(t.cap)}<b>${nick(t.cap)}</b></a></td><td class="n strong">${num(t.cap.r)}</td><td class="l opt">${rows.filter(r => r.team.id === t.team.id).map(r => nick(r.pick)).join(', ')}</td></tr>`)}</tbody></table></section>
      <p class="dim small" style="margin-top:18px">Прогноз называл выбранного игрока первым в ${pct(hit(1))} пиков и держал его в первой тройке в ${pct(hit(3))}. Наугад из восьми было бы 13% и 38%.</p>`
  }
}
// ---------- карта вардов ----------
const WTIME = [[0, 60, 'Вся игра'], [0, 5, '0–5'], [5, 10, '5–10'], [10, 20, '10–20'], [20, 30, '20–30'], [30, 60, '30+']]
const wv = {type: 0, side: 0, from: 0, to: 60, sel: null, past: true}
const mmss = s => (s < 0 ? '−' : '') + Math.floor(Math.abs(s) / 60) + ':' + String(Math.round(Math.abs(s)) % 60).padStart(2, '0')
const habit = s => s.hot >= Math.max(s.n >= 5 ? 3 : 2, s.n * 0.35)
const span = s => s.t1 <= 0 ? 'до выхода крипов' : s.t0 <= 0 ? 'с начала до ' + mmss(s.t1) : s.t1 - s.t0 < 20 ? 'около ' + mmss(s.t0) : mmss(s.t0) + '–' + mmss(s.t1)
let heatRamp = null
function drawWards() {
  const sel = $('#wteam'), box = $('#wlist'); if (!sel || !box) return
  const id = sel.dataset.id, data = wardsFor(id), all = data?.games || [], cur = all.filter(g => g.c), games = wv.past ? all : cur, old = all.length - cur.length
  app.querySelectorAll('[data-w]').forEach(b => { const [k, v] = b.dataset.w.split(':'); b.setAttribute('aria-pressed', k === 'time' ? v === wv.from + '-' + wv.to : String(wv[k]) === v) })
  $('#wfrom').value = wv.from; $('#wto').value = wv.to; $('.two').style.cssText = `--a:${wv.from / 60};--b:${wv.to / 60}`
  $('#wlab').textContent = wv.to >= 60 ? (wv.from ? `С ${wv.from}-й минуты и до конца` : 'Вся игра') : `С ${wv.from}-й по ${wv.to}-ю минуту`
  const r = C.wardSpots(games, {type: wv.type, side: wv.side, from: wv.from ? wv.from * 60 : -200, to: wv.to >= 60 ? 1e6 : wv.to * 60}), side = wv.side ? 'Тьму' : 'Свет'
  if (wv.sel >= r.spots.length) wv.sel = null
  heat($('#wmap canvas'), r)
  $('#wpins').innerHTML = html`${r.spots.map((s, i) => { const [x, y] = C.wardXY(s.x, s.y); return html`${wv.sel === i && html`<i class="see" style="left:${x * 100}%;top:${y * 100}%;width:${(wv.type ? 2000 : 3200) / 167.98}%"></i>`}<button class="pin ${wv.sel === i ? 'on' : ''} ${wv.sel != null && wv.sel !== i ? 'off' : ''}" data-pin="${i}" style="left:clamp(17px,${x * 100}%,calc(100% - 17px));top:clamp(17px,${y * 100}%,calc(100% - 17px))" aria-label="Место ${i + 1}, ${s.n} из ${ofGames(s.of)}">${i + 1}</button>` })}`.s
  const who = s => s.by != null && data.who[s.by] ? P(data.who[s.by]) : null
  box.innerHTML = (!data ? html`<p class="dim">Загружаю варды…</p>` : html`<h2>${wv.type ? 'Сентри' : 'Обзорные'}: что повторяется</h2><p class="dim">${plural(r.games, 'игра', 'игры', 'игр')} за ${side}${wv.past && old > 0 ? ', вместе с прошлыми турнирами этих игроков' : ''}.${r.games && r.games < 5 ? ' Игр мало, выводы осторожные.' : ''}${wv.from ? ' Видны и варды, которые поставили раньше, но они ещё стоят.' : ''}</p>
    ${r.spots.map((s, i) => html`<button class="spot" data-pin="${i}" aria-pressed="${wv.sel === i}"><span class="no">${i + 1}</span><span class="who"><b>${habit(s) ? span(s) : `${mmss(Math.max(0, s.q[0]))}–${mmss(Math.max(0, s.q[1]))}`}</b><span>${habit(s) ? `в это время ${plural(s.hot, 'игра', 'игры', 'игр')}, стоит примерно до ${mmss(s.end)}` : 'примерно, время каждый раз разное'}${who(s) ? '. Чаще ставит ' + nick(who(s)) : ''}</span></span><span class="end n">${s.n} из ${s.of}<small>${ofGames(s.of).split(' ')[1]}</small></span></button>`)}
    ${!r.spots.length && html`<p>${r.games ? 'В это время варды не повторяются. На карте видно, где ставили чаще.' : 'Игр за эту сторону на новой карте ещё нет. Посмотри другую сторону.'}</p>`}
    ${old > 0 && html`<label class="chk"><input type="checkbox" id="wpast" ${wv.past ? new Raw('checked') : ''}> Учитывать прошлые игры этих игроков</label><p class="dim small">Команда новая, а привычки у игроков старые. Берём только игры на нынешней карте, с 19 ноября.</p>`}`).s
}
function heat(cv, r) {
  const W = cv.width, x = cv.getContext('2d', {willReadFrequently: true}); x.clearRect(0, 0, W, W); if (!r.points.length) return
  const a = Math.min(0.5, 1.6 / Math.max(3, r.games))
  for (const p of r.points) { const [u, v] = C.wardXY(p.x, p.y), g = x.createRadialGradient(u * W, v * W, 0, u * W, v * W, 17); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(u * W - 17, v * W - 17, 34, 34) }
  if (!heatRamp) { const c = Object.assign(document.createElement('canvas'), {width: 256, height: 1}).getContext('2d'), g = c.createLinearGradient(0, 0, 256, 0); [[0, '#ffe14d'], [.45, '#ffb01f'], [.75, '#ff5a2b'], [1, '#d0103a']].forEach(([s, k]) => g.addColorStop(s, k)); c.fillStyle = g; c.fillRect(0, 0, 256, 1); heatRamp = c.getImageData(0, 0, 256, 1).data }
  const d = x.getImageData(0, 0, W, W); let top = 1; for (let i = 3; i < d.data.length; i += 4) if (d.data[i] > top) top = d.data[i]
  for (let i = 0; i < d.data.length; i += 4) { const k = d.data[i + 3] / top; if (!k) continue; const c = Math.min(255, k * 255 | 0) * 4; d.data[i] = heatRamp[c]; d.data[i + 1] = heatRamp[c + 1]; d.data[i + 2] = heatRamp[c + 2]; d.data[i + 3] = Math.min(225, 60 + k * 230) * Math.min(1, k * 7) }
  x.putImageData(d, 0, 0)
}
let pshow = 100, pfind = ''
let step = 0, playing = null, replayKey = '', replayVal = []
function replayRows() {
  const k = db.replay.id + ':' + db.replay.picks.length
  if (k !== replayKey) { db.mates ??= C.matesIndex(db.tours); const before = C.matesIndex(db.tours.filter(t => t !== db.cur)); replayVal = C.replayDraft(db.replay.picks, db.cur.parts, db.players, before); replayKey = k }
  return replayVal
}
function play() {
  if (playing) { clearInterval(playing); playing = null }
  else { if (step >= replayRows().length - 1) step = 0; playing = setInterval(() => { if (!location.hash.startsWith('#/replay') || step >= replayRows().length - 1) { clearInterval(playing); playing = null } else step++; if (location.hash.startsWith('#/replay')) render() }, 1400) }
  render()
}
const TWITCH = html`<a class="btn main" href="https://www.twitch.tv/pari_mixercup" target="_blank" rel="noopener">Смотреть на Twitch</a>`
const accuracy = html`<p class="dim small" style="margin-top:22px">Шансы считаются по играм в турнире, прошлым миксерам игроков и MMR. На 2 052 прошлых играх победитель угадан в 64% случаев.</p>`
function hello() {
  const all = [...new Set([...db.cur.teams.flatMap(t => t.players), ...db.cur.parts.filter(p => p.st === 'BID').map(p => p.id)])].map(P).sort((a, b) => nick(a).localeCompare(nick(b), 'ru'))
  return html`<div class="hello"><h1>Кто ты?</h1><p>Впиши ник или найди себя ниже. Покажу твой матч, кого банить и где соперник ставит варды.</p><input id="iam" type="search" autocomplete="off" aria-label="Твой ник" placeholder="Твой ник"><div id="more"></div>
    <div class="wall">${all.map(p => html`<button data-me="${p.id}" data-q="${(nick(p) + ' ' + p.n).toLowerCase()}">${ava(p)}<span>${nick(p)}</span></button>`)}</div></div>`
}
const inBench = id => { const x = db.cur.parts.find(p => p.id === id && p.st === 'BID' && p.q > 0); return x && html`Ты в запасных «${db.cur.name}», ${x.q}-й в очереди на замену.` }
// ---------- история MMR ----------
const wantMmr = () => { loadMmr().then(ok => { if (ok && /^#\/(player|$)|^$/.test(location.hash)) soft() }, () => {}) }
// Журнал пишется раз в 20 минут, а живой MMR приходит сразу. Если они разошлись, дописываем последнее число сами.
const mmrOf = id => { const l = db.mmr?.[id], r = P(id).r; return l?.length && r && l.at(-1)[1] !== r && db.liveAt && (db.teamOf.has(id) || db.red?.parts.some(x => x.id === id)) ? [...l, [Math.round(Date.now() / 6e4), r]] : l }
const mday = m => new Date(m * 6e4).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short', ...(new Date(m * 6e4).getFullYear() !== new Date().getFullYear() && {year: 'numeric'})})
const mwhen = x => x[2] ? `между ${mday(x[2])} и ${mday(x[0])}` : mday(x[0])
const mdiff = d => html`<span class="${d > 0 ? 'win' : d < 0 ? 'loss' : ''}">${d > 0 ? '+' : d < 0 ? '−' : ''}${num(Math.abs(d))}</span>`
function mmrChart(l) {
  const W = 900, H = 200, pts = [...l.map(x => [x[0], x[1]]), [Date.now() / 6e4, l.at(-1)[1]]], t0 = pts[0][0], t1 = pts.at(-1)[0], v = l.map(x => x[1]), lo = Math.min(...v), hi = Math.max(...v), X = t => (t - t0) / (t1 - t0 || 1) * W, Y = r => H - 14 - (r - lo) / (hi - lo || 1) * (H - 28)
  const d = pts.map(([t, r], i) => i ? `H${X(t).toFixed(1)}V${Y(r).toFixed(1)}` : `M${X(t).toFixed(1)} ${Y(r).toFixed(1)}`).join('')
  return html`<div class="mchart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="MMR от ${num(lo)} до ${num(hi)}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke"/></svg><div class="row dim small"><span>${mday(t0)}</span><span>от ${num(lo)} до ${num(hi)}</span><span>сегодня</span></div></div>`
}
function mmrView(p) {
  wantMmr(); const l = mmrOf(p.id), now = l?.slice(Math.max(0, l.findLastIndex(x => x[3])))
  if (!l) return db.mmr ? '' : html`<section><h2>История MMR</h2><p class="dim">Загружаю…</p></section>`
  const rows = l.map((x, i) => i && [x, l[i - 1][1]]).filter(Boolean).reverse(), all = C.mmrSince(l), row = ([x, was]) => html`<div class="line"><span class="who"><b class="n">${num(was)} → ${num(x[1])}</b><span>${mwhen(x)}</span></span><span class="end n">${x[3] ? html`<span class="dim small">пересчёт шкалы</span>` : mdiff(x[1] - was)}</span></div>`
  return html`<section><h2>История MMR</h2>${rows.length ? html`<p>${all.n ? html`С ${mday(now[0][0])}: ${num(all.from)} → ${num(all.to)}, <b>${mdiff(all.d)}</b>` : `С ${mday(now[0][0])} не менялся: ${num(all.to)}.`}</p>${all.n > 0 && mmrChart(now)}${now.length < l.length && html`<p class="dim small">31 июля 2026 года Valve сжала MMR сильных игроков Dota 2, и в августе на Mixer Cup числа стали намного меньше. Это не слив, поэтому подъём и слив считаются после перевода.</p>`}${rows.slice(0, 5).map(row)}${rows.length > 5 && html`<details class="more"><summary>Ещё ${plural(rows.length - 5, 'изменение', 'изменения', 'изменений')}</summary>${rows.slice(5).map(row)}</details>`}` : html`<p class="dim">С ${mday(l[0][0])} MMR не менялся: ${num(l[0][1])}.</p>`}</section>`
}
const SPANS = [['7', 'За неделю'], ['30', 'За месяц'], ['90', 'За 3 месяца'], ['0', 'За всё время']]
const MSORT = [['up', 'Кто поднял'], ['down', 'Кто слил'], ['new', 'Последние']]
function mmrPage() {
  wantMmr()
  const pick = (k, list) => list.some(x => x[0] === store.get(k)) ? store.get(k) : null, span = pick('mspan', SPANS) || '30', sort = pick('msort', MSORT) || 'up', head = html`<div class="head"><h1>История MMR</h1>${tabs(PLAYERS, 'players/mmr')}</div>`
  if (!db.mmr) return html`${head}<p class="dim">Загружаю…</p>`
  const since = +span ? Date.now() / 6e4 - span * 1440 : 0, f = pfind.trim().toLowerCase(), first = Math.min(...Object.values(db.mmr).map(l => l[0][0]))
  const every = Object.keys(db.mmr).filter(id => db.players.has(id)).map(id => ({p: P(id), m: C.mmrSince(mmrOf(id), since)})).filter(x => x.m.n > 0)
  const list = every.filter(x => sort === 'new' || (sort === 'up' ? x.m.d > 0 : x.m.d < 0)).sort((a, b) => sort === 'new' ? b.m.at - a.m.at : sort === 'up' ? b.m.d - a.m.d : a.m.d - b.m.d), no = new Map(list.map((x, i) => [x.p.id, i + 1])), found = f ? list.filter(x => (nick(x.p) + ' ' + x.p.n).toLowerCase().includes(f)) : list, rows = found.slice(0, pshow)
  const seg = (k, list, cur) => html`<div class="row" style="margin-bottom:10px">${list.map(([v, label]) => html`<button class="btn" data-set="${k}:${v}" aria-pressed="${v === cur}">${label}</button>`)}</div>`
  return html`${head}<p class="dim">Mixer Cup показывает только текущий MMR. Сайт сам записывает каждое изменение. Первые записи: ${mday(first).replace(/\.$/, '')}. Августовский пересчёт MMR после патча 7.41e сливом не считается.</p>${seg('msort', MSORT, sort)}${seg('mspan', SPANS, span)}
    <input id="pfind" type="search" value="${pfind}" placeholder="Найти по нику" aria-label="Найти игрока в списке" autocomplete="off" style="max-width:360px;margin:8px 0 14px">
    ${rows.length ? html`<table><thead><tr><th>Игрок</th><th>Изменение</th><th>Когда</th></tr></thead><tbody>${rows.map(({p, m}) => html`<tr class="${p.id === me() ? 'me' : ''}"><td><a class="cell" href="#/player/${p.id}"><span class="rank n">${no.get(p.id)}</span>${ava(p)}<span><b>${nick(p)}</b><span class="dim small n">${num(m.from)} → ${num(m.to)}</span></span></a></td><td class="n strong">${mdiff(m.d)}</td><td class="n dim">${m.gap ? 'до ' : ''}${mday(m.at)}</td></tr>`)}</tbody></table>` : html`<p class="dim">${f ? 'Такого ника здесь нет.' : 'За это время никто не менял MMR.'}</p>`}
    ${found.length > rows.length && html`<div class="under"><button class="btn" data-act="more">Показать ещё, осталось ${found.length - rows.length}</button></div>`}`
}

function playerHead(p, self) {
  const t = db.teamOf.get(p.id)
  return html`<div class="head" style="margin-bottom:0"><div class="row" style="gap:22px;flex-wrap:nowrap">${ava(p, 'big')}<div><h1>${nick(p)}</h1><p class="dim">${num(p.r)} MMR${roles(p) ? ', ' + roles(p) : ''}${t ? html`, <a href="#/team/${t.id}">${tname(t.id)}</a>` : ''}</p></div></div><div class="row">${!self && p.id !== me() && html`<button class="btn main" data-me="${p.id}">Это я</button>`}<button class="btn" data-act="card" data-id="${p.id}">Скачать карточку</button>${p.acc && !p.guess && html`<a class="btn" href="https://www.dotabuff.com/players/${p.acc}" target="_blank" rel="noopener">Dotabuff</a>`}</div></div>`
}
function playerBody(p) {
  if (!db.hist) loadHist().then(() => { if (/^#\/(player|$)|^$/.test(location.hash)) soft() }, () => {})
  const ms = db.hist ? C.mates(db.tours, p.id) : [], games = x => x[0] + x[1], best = ms.filter(x => games(x.with) >= 8).sort((a, b) => rate(b.with) - rate(a.with)).slice(0, 5), vs = me() && me() !== p.id && ms.find(x => x.id === me()), {hist} = career(p.id)
  const both = vs ? C.common(db.tours, me(), p.id) : [], score = same => { const l = both.filter(x => x.same === same), w = l.filter(x => x.won).length; return [w, l.length - w] }, [tw, tl] = score(true), [vw, vl] = score(false)
  return html`${both.length > 0 && html`<section><h2>Ты и ${nick(p)}</h2><dl class="facts" style="margin-top:0">${fact('В одной команде', tw + tl ? html`${tw}–${tl}` : 'не играли', tw + tl ? plural(tw, 'победа', 'победы', 'побед') + ', ' + plural(tl, 'поражение', 'поражения', 'поражений') : '')}${fact('Друг против друга', vw + vl ? html`${vw}–${vl}` : 'не играли', vw + vl ? 'ты выиграл ' + vw + ', проиграл ' + vl : '')}</dl><details class="more"><summary>Все общие игры: ${both.length}</summary>${both.map(x => html`<a class="line" href="https://www.dotabuff.com/matches/${x.m}" target="_blank" rel="noopener"><span class="who"><b>${x.same ? 'Вместе' : 'Против'}</b><span>${new Date(x.at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'})}, ${x.t.name}</span></span><span class="end ${x.won ? 'win' : 'loss'}">${x.won ? 'победа' : 'поражение'}</span></a>`)}</details></section>`}
    <section class="cols"><div><h2>Герои</h2>${heroesView(p, null, 8)}</div><div><h2 class="next">Лучшие напарники</h2>${best.length ? best.map(x => playerRow(P(x.id), html`${x.with[0]}–${x.with[1]}`)) : html`<p class="dim">${db.hist ? 'Нужно хотя бы 8 игр в одной команде.' : 'Загружаю…'}</p>`}</div></section>
    ${mmrView(p)}${moneyView(p.id)}<section><h2>Турниры</h2>${hist.length ? html`<table><thead><tr><th>Турнир</th><th>Игры</th><th class="opt">Матчи</th><th class="opt">Призовые</th><th class="opt">Ночные</th><th>Всего</th><th class="opt">Ставка</th></tr></thead><tbody>${hist.map(x => html`<tr><td>${x.t.name}</td><td class="n">${x.p.w}–${x.p.l}</td><td class="n opt">${usd(x.$.games, 0)}</td><td class="n opt">${x.$.prize ? usd(x.$.prize, 0) : '0'}</td><td class="n opt">${C.nightRule(x.t) ? (x.$.night ? usd(x.$.night, 0) : '0') : 'нет данных'}</td><td class="n strong">${usd(x.$.total, 0)}</td><td class="n opt dim">${x.p.st === 'REFUNDED' ? 'возвращена' : x.p.st === 'SUB' ? 'на замене' : usd(x.p.bid)}</td></tr>`)}</tbody></table>` : html`<p class="dim">Ещё не играл в миксерах.</p>`}</section>`
}
// ---------- драфт капитанов ----------
const DRAFT_NOTE = html`<p class="dim small" style="margin-top:22px">Первым выбирает капитан с самым низким MMR, и так в каждом из четырёх кругов: с 1-го капитана до 24-го. Каждый видит 8 сильнейших свободных. На пяти прошлых драфтах из восьми игроков, которых симуляция ставила капитану на пик, у него и правда были 5–6. <a href="#/replay">Посмотреть прошлый драфт по шагам</a></p>`
function draftField(id, asCap) {
  const r = db.red, live = r?.status === 'SEED', real = r ? r.parts.filter(p => !C.isReserve(p) && !['REFUNDED', 'DISQUALIFIED', 'OFF'].includes(p.st)).sort((a, b) => b.bid - a.bid).slice(0, C.SLOTS) : []
  let caps = C.guessCaptains(real).map(p => p.id), pool = real.map(p => p.id).filter(x => !caps.includes(x))
  // Драфт уже идёт: состав известен, никого не добавляем.
  if (live) return {caps: caps.map(P), pool: pool.map(P), known: real.length, out: !(asCap ? caps : pool).includes(id)}
  // Сначала те, кто уже купил место. Недостающих берём из прошлого турнира и честно об этом пишем.
  const old = db.cur.parts.filter(p => !C.isReserve(p)).sort((a, b) => b.cap - a.cap || b.bid - a.bid).slice(0, C.SLOTS), used = new Set([...caps, ...pool, id])
  caps = caps.filter(x => x !== id); pool = pool.filter(x => x !== id)
  const oldCaps = C.guessCaptains(old).map(p => p.id), fill = (list, n, from) => { for (const x of from) if (list.length < n && !used.has(x)) { list.push(x); used.add(x) } }
  // Себя ставим первым: если мест уже нет, выпадает последний из списка, а не тот, для кого считаем.
  ;(asCap ? caps : pool).unshift(id)
  fill(caps, 24, oldCaps); fill(caps, 24, old.map(p => p.id)); fill(pool, 96, old.map(p => p.id).filter(x => !oldCaps.includes(x))); fill(pool, 96, oldCaps)
  return {caps: caps.slice(0, 24).map(P), pool: pool.slice(0, 96).map(P), known: real.length}
}
const capView = new Map() // для кого переключили «как игрок» или «как капитан»
let simKey = '', simVal = null
function draftFor(id, asCap) {
  const f = draftField(id, asCap), live = db.red?.status === 'SEED', done = live ? db.picks.map(e => e.type === 'PICK_PLAYER' && e.user && f.pool.some(p => p.id === e.user.id) ? e.user.id : null) : []
  const key = [f.caps.map(c => c.id + c.r), f.pool.map(p => p.id + p.r), done].join('|')
  if (key !== simKey) { db.mates ??= C.matesIndex(db.tours); simVal = C.simulateDraft({captains: f.caps, pool: f.pool, done, mates: db.mates, runs: 800}); simKey = key }
  return {...f, sim: simVal, live, done, order: C.draftOrder(f.caps)}
}
// Симуляция: один расклад драфта, который можно переигрывать. mine: кого капитан решил взять, tab: какой пик открыт.
const mocks = new Map(), mockOf = id => mocks.get(id) || mocks.set(id, {seed: 1, mine: [], tab: -1}).get(id)
let chanceKey = '', chanceVal = null
const mockOpt = (d, id, m) => ({captains: d.caps, pool: d.pool, order: d.order, done: d.done, mates: db.mates, me: id, mine: m.mine})
const bought = id => db.red?.status === 'SEED' || !!db.red?.parts.some(p => p.id === id && !C.isReserve(p) && !['REFUNDED', 'DISQUALIFIED', 'OFF'].includes(p.st))
const ALLROLES = [['керри', ['CARRY']], ['мид', ['MID', 'MIDLANER']], ['оффлейн', ['OFFLANER']], ['четвёрка', ['SOFT_SUPPORT']], ['пятёрка', ['HARD_SUPPORT']]]
const noRole = five => ALLROLES.filter(([, k]) => !five.some(p => p.roles?.some(x => k.includes(x)))).map(x => x[0])
const mmrSum = five => five.reduce((s, p) => s + p.r, 0)
const teamPlace = (run, id) => run.teams.map(t => [t.c.id, mmrSum(t.five)]).sort((a, b) => b[1] - a[1]).findIndex(t => t[0] === id) + 1
const fiveView = (five, title, note) => html`<div class="panel five"><h3>${title}</h3><div>${five.map((p, i) => html`<a href="#/player/${p.id}">${ava(p)}<b>${nick(p)}</b><span>${i ? roles(p) : 'капитан'}</span></a>`)}</div><p class="dim">${note}</p></div>`
const wholeDraft = run => html`<details><summary>Весь драфт в этом раскладе</summary><div class="wide-t"><table><thead><tr><th>Капитан</th>${[1, 2, 3, 4].map(k => html`<th class="l">${k}-й пик</th>`)}</tr></thead><tbody>${run.teams.slice().sort((a, b) => a.c.r - b.c.r).map(t => html`<tr><td><b>${nick(t.c)}</b></td>${[1, 2, 3, 4].map(k => html`<td class="l">${t.five[k] ? nick(t.five[k]) : ''}</td>`)}</tr>`)}</tbody></table></div></details>`
function mockView(d, id, you) {
  const m = mockOf(id), opt = mockOpt(d, id, m), run = C.mockDraft({...opt, rnd: C.seeded(m.seed)}), own = run.steps.filter(s => s.k >= 0), key = simKey + id + m.mine
  if (!own.length) return ''
  if (key !== chanceKey) { chanceVal = C.turnChances(opt); chanceKey = key }
  const left = own.findIndex(s => s.how !== 'real'), k = m.tab >= 0 && own[m.tab] ? m.tab : Math.max(0, left), x = own[k], ch = chanceVal[k] || new Map(), five = run.teams.find(t => t.c.id === id).five
  const shown = new Set(x.cards.map(p => p.id)), more = [...ch].filter(([q, c]) => !shown.has(q) && c >= .05).sort((a, b) => b[1] - a[1]).slice(0, 10), before = run.steps.filter(s => s.n < x.n && s.k < 0 && s.p && (k === 0 || s.n > own[k - 1].n)), miss = noRole(five)
  return html`<section class="mock"><h2>${you ? 'Твои четыре пика' : 'Четыре пика ' + nick(P(id))}</h2><p class="dim">Нажми на карточку, чтобы взять игрока. Дальше драфт пересчитается под этот выбор.</p>
    <div class="slots">${own.map((s, i) => html`<button data-mtab="${i}" data-id="${id}" aria-pressed="${i === k}"><span>${i + 1}-й пик</span>${s.p && ava(s.p)}<b>${s.p ? nick(s.p) : 'пропуск'}</b><span class="${s.how}">${s.how === 'real' ? 'уже в команде' : s.how === 'mine' ? 'выбран' : 'подсказка'}</span></button>`)}</div>
    <h3>${you ? 'Ты увидишь' : 'Увидит'} на ${k + 1}-м пике</h3><p class="dim">Это ${x.n}-й выбор из 96. ${x.how === 'real' ? 'Он уже сделан.' : 'Процент: как часто игрок попадается именно на этом пике. Зелёная рамка: кого подсказывает расчёт.'}${x.cards.length < C.WINDOW ? ` Свободных к этому пику останется всего ${x.cards.length}.` : ''}</p>
    <div class="cards">${x.cards.map(p => html`<button class="pick ${p.id === x.p?.id ? (x.how === 'sim' ? 'hint' : 'took') : ''}" data-take="${p.id}" data-id="${id}" data-k="${k}" ${x.how === 'real' ? new Raw('disabled') : ''}>${ava(p)}<b>${nick(p)}</b><span>${num(p.r)} MMR</span><span>${roles(p)}</span>${!bought(p.id) && html`<span class="nb">место не купил</span>`}${x.how !== 'real' && html`<span class="n odd">${pct(Math.min(1, ch.get(p.id) || 0))}</span>`}</button>`)}</div>
    <div class="row acts"><button class="btn main" data-reroll="${id}">Другой расклад</button>${m.mine.some(Boolean) && html`<button class="btn" data-clear="${id}">Сбросить мой выбор</button>`}</div>
    ${x.how !== 'real' && more.length > 0 && html`<h3>Кто ещё может попасться на ${k + 1}-м пике</h3><div class="maybe">${more.map(([q, c]) => html`<a href="#/player/${q}">${ava(P(q), 'sm')}<b>${nick(P(q))}</b><span class="n">${num(P(q).r)}</span><span class="n">${pct(Math.min(1, c))}</span></a>`)}</div>`}
    ${fiveView(five, you ? 'Твоя пятёрка' : 'Пятёрка', html`Всего ${num(mmrSum(five))} MMR, ${teamPlace(run, id)}-е место из ${run.teams.length} по сумме. ${miss.length ? 'В команде не хватает: ' + miss.join(', ') + '.' : 'Все роли закрыты.'}`)}
    ${before.length > 0 && html`<details><summary>${k ? `Кого заберут между ${k}-м и ${k + 1}-м пиком` : 'Кого заберут до 1-го пика'}: ${before.length}</summary><p>${before.map(s => nick(s.p)).join(', ')}</p></details>`}${wholeDraft(run)}</section>`
}
// Для игрока: один расклад целиком, кто взял и с кем он оказался.
function oneDraft(d, id, you) {
  const m = mockOf(id), run = C.mockDraft({...mockOpt(d, id, {mine: []}), rnd: C.seeded(m.seed)}), s = run.steps.find(s => s.p?.id === id)
  const five = s && run.teams.find(t => t.c.id === s.c.id).five
  return html`<section class="mock"><h2>Как может пройти драфт</h2>${s ? html`<p>${you ? 'Тебя берёт' : 'Берёт'} <b>${nick(s.c)}</b> на ${five.findIndex(p => p.id === id)}-м пике. Это ${s.n}-й выбор из 96.</p>${fiveView(five, 'Команда ' + nick(s.c), html`Всего ${num(mmrSum(five))} MMR, ${teamPlace(run, s.c.id)}-е место из ${run.teams.length} по сумме.`)}` : html`<p>В этом раскладе ${you ? 'тебя' : 'игрока'} никто не взял.</p>`}
    <div class="row acts"><button class="btn main" data-reroll="${id}">Другой расклад</button></div>${wholeDraft(run)}</section>`
}
const rate = ([w, l]) => (w + 2) / (w + l + 4)
const changes = list => list.length ? list.map(c => html`<div style="padding:9px 0">${T(c.team.id) ? html`<a href="#/team/${c.team.id}">${tname(c.team.id)}</a>` : c.team.name} <span class="dim small">${when(c.at)}${c.role === 'CAPTAIN' ? ', капитан' : ''}</span><br>${c.off.length > 0 && html`<span class="loss">${c.off.map(x => x.n).join(', ')}</span>`}${c.off.length > 0 && c.in.length > 0 && ' → '}${c.in.map((x, i) => html`${i ? ', ' : ''}<a class="win" href="#/player/${x.id}">${x.n}</a>`)}</div>`) : html`<p class="note">Замен не было.</p>`
function playedView(g, d, order) {
  const byAcc = new Map([...db.players.values()].filter(p => p.acc).sort((a, b) => !!nick(a) - !!nick(b)).map(p => [p.acc, p]))
  // Состав матча точнее общего списка. Один незнакомый аккаунт на стороне и один ненайденный игрок: это он и есть.
  for (const [id, list] of [[g.a, g.la], [g.b, g.lb]]) if (list) {
    const there = d.p.filter(p => p.s === d.sideOf[id]), ten = list.map(P); for (const p of ten) if (p.acc) byAcc.set(p.acc, p)
    const miss = ten.filter(p => !there.some(x => x.a && x.a === p.acc)), extra = there.filter(x => !ten.some(p => p.acc && p.acc === x.a))
    if (miss.length === 1 && extra.length === 1) byAcc.set(extra[0].a, miss[0])
  }
  const col = (id, i) => { const s = d.sideOf[id]; return html`<div><h2 class="${i ? 'next' : ''}">${tname(id)}: ${d.s[s]}</h2>${d.p.filter(p => p.s === s).sort((x, y) => (y.nw || 0) - (x.nw || 0)).map(p => { const q = byAcc.get(p.a); return html`<${q ? new Raw('a href="#/player/' + esc(q.id) + '"') : new Raw('div')} class="line">${hero(p.h)}<span class="who"><b>${q ? nick(q) : 'Аноним'}</b><span>${heroName(p.h)}</span></span><span class="end n">${p.k} / ${p.d} / ${p.as}</span></${new Raw(q ? 'a' : 'div')}>` })}</div>` }
  const bans = id => d.pb.filter(([k, p]) => !p && k === d.sideOf[id])
  return html`<section class="cols">${order.map(col)}</section><p class="dim small" style="margin-top:12px">Справа убийства, смерти и помощь.</p>
    ${d.pb.length > 0 && html`<section><h2>Баны</h2><div class="cols">${order.map(id => html`<div><h3>${tname(id)}</h3><div class="draft">${bans(id).map(([, , h]) => html`<figure class="b">${hero(h, 1)}<figcaption>${heroName(h)}</figcaption></figure>`)}</div></div>`)}</div></section>`}
    ${d.ga?.length > 2 && html`<section><h2>Преимущество по золоту</h2>${goldChart(d, g, order)}</section>`}
    <p class="dim small" style="margin-top:18px">Игра шла ${Math.floor(d.d / 60)} мин. <a href="https://www.opendota.com/matches/${d.id}" target="_blank" rel="noopener">Матч на OpenDota</a></p>`
}
function goldChart(d, g, [us, them]) {
  const sign = d.sideOf[us] === 0 ? 1 : -1, v = d.ga.map(x => x * sign), top = x => { const m = Math.max(0, ...v.map(y => y * x)); return m >= 1000 ? 'до +' + (m / 1000).toFixed(1).replace('.', ',') + 'к' : m > 0 ? 'меньше +1к' : 'ни разу' }
  const m = Math.max(1000, ...v.map(Math.abs)), X = i => i / (v.length - 1) * 900, Y = x => 110 - x / m * 104
  const area = `M0,110 ` + v.map((x, i) => `L${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(' ') + ` L900,110Z`, cap = (id, x) => html`<p class="gold"><span>Впереди ${tname(id)}</span><b class="n">${top(x)}</b></p>`
  return html`${cap(us, 1)}<svg class="chart" viewBox="0 0 900 220" aria-hidden="true"><defs><clipPath id="up"><rect width="900" height="110"/></clipPath><clipPath id="dn"><rect y="110" width="900" height="110"/></clipPath></defs>
    <path d="${area}" fill="var(--us)" clip-path="url(#up)"/><path d="${area}" fill="var(--them)" clip-path="url(#dn)"/><path d="M0,110H900" stroke="var(--dim)"/></svg>${cap(them, -1)}<p class="dim small">Слева начало игры, справа ${(v.length - 1) * 2}-я минута.</p>`
}

// ---------- показ и события ----------
let shown = null, last = ''
const oops = html`<h1>Страница не открылась</h1><p>Это наша ошибка, остальной сайт работает. <a href="#/">На главную</a></p>`
const lost = () => html`<h1>Такой страницы нет</h1><p><a href="#/">На главную</a></p>`
const focusable = () => [...app.querySelectorAll('a,button,summary,select')]
function build() {
  let path = location.hash.replace(/^#\/?/, ''); try { path = decodeURIComponent(path) } catch { return [lost(), ''] }
  const [name = '', arg] = path.split('/')
  // Ошибка на одной странице не должна останавливать обновление и меню.
  try { return [Object.prototype.hasOwnProperty.call(pages, name) ? pages[name](arg) : lost(), name] } catch (e) { console.error(e); return [oops, name] }
}
function render() {
  const [page, name] = build(), same = shown === location.hash
  if (!same || page.s !== last || !app.firstElementChild) {
    // Та же страница: раскрытые списки, введённый текст и фокус остаются как были.
    const open = same ? [...app.querySelectorAll('details')].map(d => d.open) : [], typed = same ? ['iam', 'who', 'place'].map(id => [id, $('#' + id)?.value]) : [], at = same ? focusable().indexOf(document.activeElement) : -1, text = at >= 0 && document.activeElement.textContent, y = scrollY
    app.innerHTML = last = page.s
    app.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true })
    for (const [id, v] of typed) { const x = v && $('#' + id); if (x) { x.value = v; x.dispatchEvent(new Event('input', {bubbles: true})) } }
    const f = at >= 0 && focusable()[at]; if (f && f.textContent === text) f.focus({preventScroll: true})
    if (same && scrollY !== y) scrollTo(0, y)
  }
  const home = {match: 'matches', team: 'table', player: 'players', heroes: 'players', draft: 'reduction', replay: 'reduction'}[name] || name
  document.querySelectorAll('nav a').forEach(a => a.getAttribute('href').slice(2) === home ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))
  document.body.classList.toggle('known', !!me() && db.players.has(me()))
  document.title = (app.querySelector('h1')?.textContent || '') + ' · Миксер-скаут'
  if (!same) { if (shown !== null) scrollTo(0, 0); shown = location.hash }
  calc(); bellSet(); stamp()
}
// Фоновое обновление не должно сбивать человека, который печатает или выделяет текст.
const soft = () => {
  if (playing || (!getSelection().isCollapsed && app.contains(getSelection().anchorNode))) return
  if (!app.contains(document.activeElement) || !/INPUT|SELECT/.test(document.activeElement.tagName)) render()
}
function stamp() { $('#stamp').textContent = db.error || (db.liveAt ? 'Обновлено в ' + clockSec(db.liveAt) : 'Показан снимок от ' + when(db.baseAt) + ', загружаю свежее…') }
// Имя бота уведомлений (папка bot). Пока оно пустое, блока на сайте нет.
const BOT = 'ReductionAlert_bot'
const bell = () => { const b = store.get('bell') || {}, ok = (x, max, d) => Number.isInteger(x) && x >= 0 && x <= max ? x : d; return {caps: ok(b.caps, 23, 5), places: ok(b.places, 115, 50)} }
const bellCode = b => `c${b.caps}p${b.places}`
const bellSay = b => ({caps: b.caps ? 'останется ' + b.caps + ' из 24' : 'не писать', places: b.places ? 'останется ' + b.places + ' из 120' : 'не писать'})
function bellBox() {
  if (!BOT) return ''
  const b = bell(), t = bellSay(b)
  return html`<section class="panel bell"><h2>Уведомление в Telegram</h2><p class="dim">Бот напишет, когда мест останется мало. Сайт держать открытым не нужно.</p>
    <div class="cols"><label class="f">Места капитанов: <b id="bcapsay">${t.caps}</b><input id="bcaps" type="range" min="0" max="23" value="${b.caps}"></label><label class="f">Места в составе: <b id="bplacesay">${t.places}</b><input id="bplaces" type="range" min="0" max="115" step="5" value="${b.places}"></label></div>
    <div class="under"><a class="btn main" id="bgo" target="_blank" rel="noopener">Подключить Telegram</a></div>
    <ol><li>Выбери числа ползунками.</li><li>Нажми «Подключить Telegram», откроется бот.</li><li>Нажми в нём «Старт» (Start). Бот ответит, что всё включено.</li></ol>
    <p class="dim small">Ник вписывать не надо: уведомления придут тому, кто нажал «Старт». Автор сайта видит имя в Telegram и выбранные числа. Захочешь другие числа, выбери их здесь и подключи ещё раз. Если ссылка не открылась, найди в Telegram <b>@${BOT}</b> и отправь ему <b id="bcode"></b></p></section>`
}
function bellSet() {
  if (!$('#bcaps')) return
  const b = {caps: +$('#bcaps').value, places: +$('#bplaces').value}, t = bellSay(b), off = !b.caps && !b.places, go = $('#bgo')
  store.set('bell', b); $('#bcapsay').textContent = t.caps; $('#bplacesay').textContent = t.places; $('#bcode').textContent = '/start ' + bellCode(b)
  if (off) go.removeAttribute('href'); else go.href = `https://t.me/${BOT}?start=${bellCode(b)}`
  go.textContent = off ? 'Выбери хотя бы одно число' : 'Подключить Telegram'
}
function calc() {
  if (!$('#calc')) return
  const bid = +$('#bid').value || 0, wins = +$('#wins').value, pl = +$('#place').value, t = db.red || db.cur, all = +$('#wins').max, x = C.payout(wins, all, bid, pl, t)
  $('#calc').innerHTML = html`${plural(wins, 'победа', 'победы', 'побед')} из ${all}: заработаешь ${usd(x + bid, 0)}, чистыми <b class="n ${x < 0 ? 'loss' : 'win'}">${usd(x, x % 1 ? 2 : 0)}</b>`.s
  store.set('target', bid); store.set('wins', wins)
}
const plain = q => q.trim().toLowerCase().replace(/^team /, '')
function search(q, onlyPlayers) {
  q = plain(q); if (!q) return []
  const hit = s => (s || '').toLowerCase().includes(q), pl = [...db.players.values()].filter(p => hit(p.n) || hit(p.pro))
  pl.sort((a, b) => db.teamOf.has(b.id) - db.teamOf.has(a.id) || nick(b).toLowerCase().startsWith(q) - nick(a).toLowerCase().startsWith(q) || b.r - a.r)
  if (onlyPlayers) return [...new Set([...pl.filter(p => db.teamOf.has(p.id)), ...db.cur.teams.filter(t => hit(t.name)).flatMap(t => t.players.map(P)), ...pl])].slice(0, 7)
  return [...db.cur.teams.filter(t => hit(t.name)).slice(0, 3).map(t => ({href: '#/team/' + t.id, t: t.id, a: tname(t.id), b: 'команда'})), ...pl.slice(0, 7).map(p => ({href: '#/player/' + p.id, p, a: nick(p), b: db.teamOf.has(p.id) ? tname(db.teamOf.get(p.id).id) : num(p.r) + ' MMR'}))]
}
$('#find').oninput = e => { const r = search(e.target.value), box = $('#found'); box.hidden = !e.target.value.trim(); box.innerHTML = r.length ? html`${r.map(x => html`<a class="hit" href="${x.href}">${x.t ? tmark(x.t) : ava(x.p, 'sm')}<span>${x.a}</span><span class="dim small">${x.b}</span></a>`)}`.s : 'Никого не нашли' }
$('#find').onfocus = e => { if (e.target.value.trim()) e.target.oninput(e) }
$('#find').onkeydown = e => { if (e.key === 'Enter') $('#found a')?.click(); if (e.key === 'Escape') { e.target.value = ''; $('#found').hidden = true } }
const where = p => db.teamOf.has(p.id) ? tname(db.teamOf.get(p.id).id) : num(p.r) + ' MMR'
app.addEventListener('input', e => {
  const q = e.target.value
  if (e.target.id === 'who') $('#wholist').innerHTML = html`${search(q, true).map(p => html`<a class="hit" href="#/draft/${p.id}">${ava(p, 'sm')}<span>${nick(p)}</span><span class="dim small">${where(p)}</span></a>`)}`.s
  else if (e.target.id === 'iam') {
    // Стена лиц сужается по мере ввода; тех, кого нет в составах, показываем списком.
    const s = plain(q); let n = 0
    for (const b of app.querySelectorAll('.wall button')) { const ok = b.dataset.q.includes(s); b.classList.toggle('off', !ok); n += ok }
    const out = s.length > 1 ? search(q, true).filter(p => !app.querySelector(`.wall [data-me="${p.id}"]`)).slice(0, 6) : []
    $('#more').innerHTML = html`${out.map(p => html`<button class="hit" data-me="${p.id}">${ava(p, 'sm')}<span>${nick(p)}</span><span class="dim small">${where(p)}</span></button>`)}${s && !n && !out.length && html`<p class="dim">Такого ника нет. Напиши его так же, как на Mixer Cup: обычно это латиница.</p>`}`.s
  } else if (e.target.id === 'step') { step = +q; render(); $('#step').focus() }
  else if (e.target.id === 'pfind') { pfind = q; pshow = 100; render(); const x = $('#pfind'); x.focus(); x.setSelectionRange(q.length, q.length) }
  else if (e.target.id === 'wfrom' || e.target.id === 'wto') { const f = +$('#wfrom').value, t = +$('#wto').value; if (e.target.id === 'wfrom') { wv.from = Math.min(f, 59); wv.to = Math.max(t, wv.from + 1) } else { wv.to = Math.max(t, 1); wv.from = Math.min(f, wv.to - 1) } wv.sel = null; drawWards() }
  else { calc(); bellSet() }
})
app.addEventListener('keydown', e => { 
  if (e.key !== 'Enter') return
  if (e.target.id === 'who') $('#wholist a')?.click()
  if (e.target.id !== 'iam') return
  // Входим, только если понятно, кто это: ник совпал целиком или остался один человек.
  const q = plain(e.target.value); if (!q) return
  const left = [...app.querySelectorAll('.wall button:not(.off),#more button')], is = f => left.filter(b => { const p = P(b.dataset.me); return [p.pro, p.n].some(x => x && f(x.toLowerCase())) }), exact = is(x => x === q), start = is(x => x.startsWith(q))
  const one = exact.length ? exact : start.length === 1 ? start : left; if (one.length === 1) one[0].click()
})
app.addEventListener('change', e => { if (e.target.id === 'wteam') { wv.sel = null; location.hash = '#/wards/' + e.target.value } else if (e.target.id === 'wpast') { wv.past = e.target.checked; wv.sel = null; drawWards() } else calc() })
app.addEventListener('error', e => { if (e.target.matches?.('.ava img')) e.target.remove() }, true)
document.addEventListener('click', e => {
  if (!e.target.closest('.find') || e.target.closest('#found a')) { $('#found').hidden = true; if (e.target.closest('#found a')) $('#find').value = '' }
  const b = e.target.closest('button'); if (!b) return
  if (b.dataset.me) { store.set('me', b.dataset.me); location.hash = '#/'; render(); scrollTo(0, 0) }
  if (b.dataset.pin) { wv.sel = wv.sel === +b.dataset.pin ? null : +b.dataset.pin; drawWards(); $(`.spot[data-pin="${b.dataset.pin}"]`)?.focus({preventScroll: true}) }
  if (b.dataset.w) { const [k, v] = b.dataset.w.split(':'); if (k === 'time') [wv.from, wv.to] = v.split('-').map(Number); else wv[k] = +v; wv.sel = null; drawWards() }
  if (b.dataset.cap) { capView.set(b.dataset.id, b.dataset.cap === '1'); render() }
  if (b.dataset.mtab) { mockOf(b.dataset.id).tab = +b.dataset.mtab; render() }
  if (b.dataset.take) { const m = mockOf(b.dataset.id), k = +b.dataset.k; m.mine = [...Array.from({length: k}, (_, i) => m.mine[i]), b.dataset.take]; m.tab = Math.min(3, k + 1); render(); $('.slots')?.scrollIntoView({block: 'nearest', behavior: 'smooth'}) }
  if (b.dataset.reroll) { mockOf(b.dataset.reroll).seed++; render() }
  if (b.dataset.clear) { Object.assign(mockOf(b.dataset.clear), {mine: [], tab: 0}); render() }
  if (b.dataset.sort) { store.set('psort2', b.dataset.sort); render() }
  if (b.dataset.set) { const [k, v] = b.dataset.set.split(':'); store.set(k, v); pshow = 100; render() }
  if (b.dataset.tsort) { store.set('tsort', b.dataset.tsort); render() }
  if (b.dataset.topen) { const id = b.dataset.topen; if (!topen.delete(id)) topen.add(id); render() }
  if (b.dataset.hsort) { store.set('hsort', b.dataset.hsort); render() }
  if (b.dataset.act === 'forget') { store.set('me', null); location.hash = '#/'; render() }
  if (b.dataset.act === 'play') play()
  if (b.dataset.act === 'more') { pshow += 100; render() }
  if (b.dataset.act === 'card') { b.disabled = true; card(b.dataset.id).catch(() => alert('Не получилось собрать картинку. Попробуй ещё раз.')).finally(() => { b.disabled = false }) }
  if (b.dataset.act === 'sheet') { b.disabled = true; sheet(b.dataset.id).catch(() => alert('Не получилось собрать картинку. Попробуй ещё раз.')).finally(() => { b.disabled = false }) }
  if (b.dataset.act === 'theme') { const d = document.documentElement, dark = d.dataset.theme !== 'dark'; d.dataset.theme = dark ? 'dark' : 'light'; try { localStorage.theme = d.dataset.theme } catch {} }
  if (b.dataset.act === 'ics') calendar()
  if (b.dataset.act === 'notify') toggleNotify()
})
// Картинка для чата. Фото берём через api/avatar: напрямую чужой сервер не даёт вставить его в картинку.
async function photo(p) {
  try { const r = await fetch('api/avatar?id=' + encodeURIComponent(p.id), {signal: within(9000)}); return r.ok ? await createImageBitmap(await r.blob()) : null } catch { return null }
}
async function card(id) {
  const p = P(id), [face] = await Promise.all([photo(P(id)), document.fonts.load('60px "Dela Gothic One"')]), c = career(id), W = 1200, H = 675, cv = Object.assign(document.createElement('canvas'), {width: W, height: H}), x = cv.getContext('2d')
  const css = getComputedStyle(document.documentElement), us = css.getPropertyValue('--us'), them = css.getPropertyValue('--them'), ink = '#101719'
  x.fillStyle = us; x.fillRect(0, 0, W, H); x.fillStyle = them; x.beginPath(); x.moveTo(900, 0); x.lineTo(W, 0); x.lineTo(W, H); x.lineTo(735, H); x.fill()
  const put = (t, X, Y, size, max, font = '"Dela Gothic One"') => { x.fillStyle = ink; do { x.font = `${size}px ${font}`; size -= 2 } while (x.measureText(t).width > max && size > 14); x.fillText(t, X, Y) }
  x.save(); x.beginPath(); x.roundRect(900, 56, 244, 244, 36); x.fillStyle = ink; x.fill(); x.clip()
  if (face) { const k = Math.min(face.width, face.height); x.drawImage(face, (face.width - k) / 2, (face.height - k) / 2, k, k, 900, 56, 244, 244) } else { x.fillStyle = '#fff'; x.font = '130px "Dela Gothic One"'; x.textAlign = 'center'; x.fillText([...nick(p)][0].toUpperCase(), 1022, 225) }
  x.restore()
  put(nick(p), 60, 130, 84, 740); put(`${num(p.r)} MMR${roles(p) ? ', ' + roles(p) : ''}`, 60, 182, 30, 700, '"Golos Text"')
  put(usd(c.earn, 0), 60, 430, 170, 720); put(ranking().pos.has(id) ? `заработал в Mixer Cup, ${ranking().pos.get(id)}-е место из ${ranking().list.length}` : 'ещё не играл в Mixer Cup', 60, 490, 30, 660, '"Golos Text"')
  put(`${c.w}–${c.l}`, 60, 600, 62, 330); put('mixer.jauap.fun', 60, 645, 26, 400, '"Golos Text"')
  if (c.w + c.l) { put(pct(c.w / (c.w + c.l)), 880, 430, 110, 280); put('побед', 880, 490, 30, 280, '"Golos Text"') } else put('новичок', 850, 430, 60, 300)
  await give(cv, 'mixer-cup.png')
}
// На телефоне открываем меню «Поделиться», на компьютере сохраняем файл.
async function give(cv, name) {
  const blob = await new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(Error('blob')))), file = new File([blob], name, {type: 'image/png'})
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({files: [file]})) try { return await navigator.share({files: [file]}) } catch (e) { if (e.name === 'AbortError') return }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
// Шпаргалка перед игрой: баны и первые варды соперника одной картинкой, чтобы скинуть своим в чат.
async function sheet(id) {
  const t = T(id), img = new Image(); img.src = 'map.webp'
  await Promise.all([img.decode(), document.fonts.load('60px "Dela Gothic One"'), document.fonts.load('30px "Golos Text"'), document.fonts.load('600 30px "Golos Text"'), db.wards.has(id) || loadWards(id)])
  const W = 1200, H = 1390, cv = Object.assign(document.createElement('canvas'), {width: W, height: H}), x = cv.getContext('2d'), ink = '#101719', css = getComputedStyle(document.documentElement)
  const put = (s, X, Y, size, max, font = '"Golos Text"', col = ink) => { x.fillStyle = col; do { x.font = font.startsWith('600 ') ? `600 ${size}px ${font.slice(4)}` : `${size}px ${font}`; size -= 1 } while (x.measureText(s).width > max && size > 16); x.fillText(s, X, Y) }
  x.fillStyle = '#e6eceb'; x.fillRect(0, 0, W, H); x.fillStyle = css.getPropertyValue('--them'); x.fillRect(0, 0, W, 190)
  const mine = myTeam(), g = mine && gamesOf(mine.id).filter(waiting).find(g => g.a === id || g.b === id)
  put('Против ' + tname(id), 50, 100, 66, 1100, '"Dela Gothic One"'); put(g ? (isLive(g) ? 'Игра идёт' : new Date(g.t).toLocaleString('ru-RU', {timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'}) + ' по Москве') : db.cur.name, 50, 155, 32, 1100)
  put('Банить', 50, 262, 40, 400, '"Dela Gothic One"')
  C.banPlan(roster(t), allDrafts(), 6, db.past).forEach((b, i) => { const X = 50 + i % 2 * 560, Y = 318 + (i >> 1) * 62; put(`${i + 1}. ${heroName(b.h)}`, X, Y, 32, 530, '600 "Golos Text"'); put(b.by.slice(0, 2).map(o => nick(o.p)).join(', '), X + 36, Y + 27, 22, 480, '"Golos Text"', '#556164') })
  put('Где стоят их варды', 50, 555, 40, 1100, '"Dela Gothic One"')
  const games = wardsFor(id).games
  for (const s of [0, 1]) {
    const X = 50 + s * 560, Y = 640, M = 540, r = C.wardSpots(games, {type: 0, side: s, from: -200, to: 1200, top: 5})
    put(s ? 'Когда они за Тьму' : 'Когда они за Свет', X, 618, 30, M, '600 "Golos Text"')
    x.save(); x.beginPath(); x.roundRect(X, Y, M, M, 22); x.clip(); x.filter = 'saturate(.5) brightness(.8)'; x.drawImage(img, X, Y, M, M); x.restore()
    // Рисуем с конца, чтобы самые частые места лежали сверху.
    ;[...r.spots.entries()].reverse().forEach(([i, p]) => { const [u, v] = C.wardXY(p.x, p.y); const px = X + Math.min(M - 22, Math.max(22, u * M)), py = Y + Math.min(M - 22, Math.max(22, v * M)); x.beginPath(); x.arc(px, py, 20, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3; x.strokeStyle = ink; x.stroke(); x.textAlign = 'center'; put(i + 1 + '', px, py + 9, 26, 40, '600 "Golos Text"'); x.textAlign = 'left' })
    r.spots.slice(0, 5).forEach((p, i) => put(`${i + 1}. ${habit(p) ? span(p) : 'в разное время'}, ${p.n} из ${ofGames(p.of)}`, X, Y + M + 36 + i * 30, 25, M))
    if (!r.spots.length) put('Повторов пока нет', X, Y + M + 36, 25, M)
  }
  put('mixer.jauap.fun', 50, H - 16, 24, 500, '"Golos Text"', '#556164')
  await give(cv, 'shpargalka.png')
}
// Календарь напомнит и при закрытом сайте.
function calendar() {
  const t = myTeam(), z = d => new Date(d).toISOString().replace(/[-:]|\.\d+/g, ''), clean = s => s.replace(/[\\;,]/g, '\\$&').replace(/[\r\n]/g, ' ')
  const ev = gamesOf(t.id).filter(g => ahead(g) && Date.parse(g.t)).map(g => ['BEGIN:VEVENT', `UID:${gid(g)}@mixer-scout`, 'DTSTAMP:' + z(Date.now()), 'DTSTART:' + z(g.t), 'DTEND:' + z(Date.parse(g.t) + 36e5), `SUMMARY:${clean(tname(g.a) + ' против ' + tname(g.b))}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Mixer Cup', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT'].join('\r\n'))
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//mixer-scout//RU', ...ev, 'END:VCALENDAR'].join('\r\n')], {type: 'text/calendar'})); a.download = 'mixer-cup.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
// На телефонах такие уведомления не работают, там остаётся календарь.
const canNotify = 'Notification' in window && !matchMedia('(pointer:coarse)').matches
async function toggleNotify() {
  if (store.get('notify')) store.set('notify', false)
  else if (canNotify && await Notification.requestPermission() === 'granted') store.set('notify', true)
  else return alert('Браузер не разрешил уведомления. Добавь матчи в календарь, он напомнит сам.')
  render()
}
function tick() {
  document.querySelectorAll('[data-until]').forEach(x => { x.textContent = left(x.dataset.until - Date.now()) })
  const t = store.get('notify') && myTeam(), g = t && nextGame(t.id)
  if (g && ahead(g)) { const m = (Date.parse(g.t) - Date.now()) / 6e4; if (canNotify && m > 0 && m <= 30 && store.get('told') !== gid(g)) try { new Notification('Игра через ' + Math.ceil(m) + ' мин', {body: tname(g.a) + ' против ' + tname(g.b)}); store.set('told', gid(g)) } catch {} }
}
const failed = () => { db.error = 'Mixer Cup не отвечает. Показаны последние загруженные данные.'; stamp() }
const pause = ms => new Promise(r => setTimeout(r, ms))
// Плашку итогов года в феврале убираем сами.
if (Date.now() > Date.UTC(2027, 1, 1)) $('#y26')?.remove()
async function boot() {
  for (let n = 1; ; n++) {
    try { await loadBase(); break } catch (e) { console.error(e); app.innerHTML = '<h1>Не удалось загрузить данные</h1><p>Проверь интернет. Пробую ещё раз сам.</p>'; await pause(Math.min(30000, 3000 * n)) }
  }
  addEventListener('hashchange', render); render()
  setInterval(tick, 15000)
  const top = () => topUpDrafts().then(n => { if (n) soft() }, () => {})
  let gone = 0
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { gone = Date.now(); return }
    // Вкладку открыли спустя часы: проще и надёжнее загрузить сайт заново.
    if (gone && Date.now() - gone > 108e5) return location.reload()
    pulse().then(ch => ch ? soft() : stamp(), failed)
  })
  setInterval(() => { if (!document.hidden) top() }, 60000)
  setInterval(() => { if (!document.hidden) loadAvatars().then(soft, () => {}) }, 245e4)
  setInterval(() => { if (!document.hidden) refreshAll().then(soft, failed) }, 6e5 + Math.random() * 12e4)
  loadAvatars().then(soft, () => {})
  await Promise.all([loadDrafts().then(soft), refreshAll().then(soft, failed)])
  top()
  // Следующая проверка ставится только после ответа на прошлую, поэтому запросы не копятся.
  for (;;) {
    if (!document.hidden) try {
      if (await pulse()) { soft(); top() }
      else { const x = $('#price'); if (x && db.price) x.textContent = usd(db.price.v); stamp() }
    } catch (e) { console.error(e); failed() }
    await pause(9000 + Math.random() * 2000)
  }
}
boot()
