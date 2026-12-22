import * as C from './core.js'
import {db, store, loadBase, loadDrafts, topUpDrafts, fetchDraft, refreshAll, pulse, cutoffs} from './data.js'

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
const usd = (x, d = 2) => (x < 0 ? '−' : '') + '$' + Math.abs(x).toLocaleString('ru-RU', {minimumFractionDigits: d, maximumFractionDigits: d})
const time = t => new Date(t).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})
const clockSec = t => new Date(t).toLocaleTimeString('ru-RU')
const day = t => new Date(t).toLocaleDateString('ru-RU', {weekday: 'short', day: 'numeric', month: 'long'})
const when = t => new Date(t).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}) + ', ' + time(t)
const plural = (n, a, b, c) => n + ' ' + ({one: a, few: b}[new Intl.PluralRules('ru').select(n)] || c)
const wl = (w, l) => html`<span class="n"><span class="win">${w}</span>–<span class="loss">${l}</span></span>`
function left(ms) {
  const m = Math.max(0, Math.floor(ms / 6e4)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60)
  return d ? `${d} д ${h} ч` : h ? `${h} ч ${m % 60} мин` : `${m} мин`
}
const ROLE = {CARRY: 'керри', MIDLANER: 'мид', MID: 'мид', OFFLANER: 'оффлейн', SOFT_SUPPORT: 'четвёрка', HARD_SUPPORT: 'пятёрка'}
const roles = p => (p.roles || []).map(r => ROLE[r] || r.toLowerCase()).join(', ')

// ---------- сущности ----------
const P = id => db.players.get(id) || {id, n: 'Неизвестный игрок', r: 0, roles: []}
const nick = p => p.pro || p.n || 'Без имени'
const T = id => db.cur.teams.find(t => t.id === id)
const tname = id => (T(id)?.name || 'Неизвестная команда').replace(/^Team /, '')
const heroName = h => db.heroes[h]?.[0] || 'Герой ' + h
const hero = (h, s) => html`<img class="hero ${s ? 's' : ''}" loading="lazy" alt="${heroName(h)}" title="${heroName(h)}" src="https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/${db.heroes[h]?.[1] || 'none'}.png">`
const ava = (p, big) => db.avatars.has(p.id) ? html`<img class="ava ${big ? 'big' : ''}" alt="" loading="lazy" src="${db.avatars.get(p.id)}">` : html`<span class="ava ${big ? 'big' : ''}" aria-hidden="true">${nick(p).slice(0, 1).toUpperCase()}</span>`
const plink = p => html`<a href="#/player/${p.id}">${nick(p)}</a>`
const tlink = id => html`<a href="#/team/${id}">${tname(id)}</a>`
const allDrafts = () => [...db.drafts.values()]
const curDrafts = () => db.cur.games.map(g => g.m && db.drafts.get(String(g.m))).filter(Boolean)
const roster = t => t.players.map(P).sort((a, b) => (b.id === t.cap) - (a.id === t.cap) || b.r - a.r)
const gid = g => g.a + '_' + g.b
const isLive = g => g.s === 'ACTIVE'
const ahead = g => !g.w && g.s !== 'COMPLETE' && !isLive(g)
const byTime = (a, b) => Date.parse(a.t) - Date.parse(b.t)
const gamesOf = id => db.cur.games.filter(g => g.a === id || g.b === id).sort(byTime)
const me = () => store.get('me')
const myTeam = () => db.teamOf.get(me())
const nextGame = id => gamesOf(id).find(isLive) || gamesOf(id).filter(ahead).find(g => Date.parse(g.t) > Date.now() - 54e5)
const standings = () => db.cur.teams.slice().sort((a, b) => { const x = db.S.get(a.id), y = db.S.get(b.id); return y.w - x.w || (db.order.get(a.id) ?? 99) - (db.order.get(b.id) ?? 99) || y.s - x.s })
const form = r => html`<span class="form" role="img" aria-label="Последние игры: ${r.form.slice(-6).map(x => x ? 'победа' : 'поражение').join(', ') || 'нет'}">${r.form.slice(-6).map(x => html`<i class="${x ? 'w' : ''}"></i>`)}</span>`

const playerRow = (p, extra, note) => html`<a class="pl" href="#/player/${p.id}">${ava(p)}<span class="who"><b>${nick(p)}</b><span class="dim small">${note ?? (roles(p) || 'роль не указана')}</span></span><span class="n">${extra ?? num(p.r)}</span></a>`
function gameRow(g, mine) {
  const p = C.winProb(db.S, g.a, g.b)
  return html`<a class="game ${mine && (g.a === mine || g.b === mine) ? 'mine' : ''}" href="#/match/${gid(g)}"><span class="n ${isLive(g) ? 'live' : 'dim'}">${isLive(g) ? 'Идёт' : time(g.t)}</span>
    <span class="${g.w === 1 ? 'win' : g.w ? 'dim' : ''}">${tname(g.a)}</span><span class="mid n ${g.w ? 'dim' : 'gold'}">${g.w ? (g.w === 1 ? '1 : 0' : '0 : 1') : pct(p)}</span><span class="${g.w === 2 ? 'win' : g.w ? 'dim' : ''}">${tname(g.b)}</span></a>`
}
function byDays(games, mine) {
  let last = ''
  return games.map(g => { const d = day(g.t), h = d !== last ? html`<p class="day">${d}</p>` : ''; last = d; return html`${h}${gameRow(g, mine)}` })
}
function bansView(t, limit = 6) {
  const list = C.banPlan(roster(t), allDrafts(), limit, db.past)
  if (!list.length) return html`<p class="note">По этому составу пока мало сыгранных драфтов, советовать нечего.</p>`
  return html`${list.map((x, i) => html`<div class="ban"><span class="n">${i + 1}</span>${hero(x.h)}<span><b>${heroName(x.h)}</b><br><span class="small dim">${x.by.sort((a, b) => b.n - a.n).slice(0, 2).map((b, j) => html`${j ? '; ' : ''}${nick(b.p)}: ${plural(b.n, 'игра', 'игры', 'игр')}, побед ${pct(b.w / b.n)}`)}</span></span></div>`)}`
}
function oddsBar(a, b) {
  const p = C.winProb(db.S, a, b)
  return html`<div class="odds" role="img" aria-label="Шансы: ${tname(a)} ${pct(p)}, ${tname(b)} ${pct(1 - p)}"><span style="width:${(p * 100).toFixed(1)}%">${pct(p)}</span><span>${pct(1 - p)}</span></div>`
}
const clock = g => g.w ? html`<div class="clock"><b>${g.w === 1 ? '1 : 0' : '0 : 1'}</b><span class="dim">${when(g.t)}</span></div>`
  : isLive(g) ? html`<div class="clock"><b>Идёт</b><span class="dim">с ${time(g.t)}</span></div>`
  : html`<div class="clock"><b data-until="${Date.parse(g.t)}">${left(Date.parse(g.t) - Date.now())}</b><span class="dim">${when(g.t)}</span></div>`
function why(a, b) {
  const x = db.S.get(a), y = db.S.get(b)
  return html`<div class="scroll"><table><thead><tr><th>${tname(a)}</th><th>Что сравниваем</th><th>${tname(b)}</th></tr></thead><tbody>
    ${[['Победы и поражения', wl(x.w, x.l), wl(y.w, y.l)], ['Сумма MMR', num(x.mmr), num(y.mmr)], ['Личный рейтинг в миксерах', signed(x.elo), signed(y.elo)], ['Последние игры', form(x), form(y)]].map(r => html`<tr><td class="n">${r[1]}</td><td class="dim" style="text-align:center">${r[0]}</td><td class="n">${r[2]}</td></tr>`)}</tbody></table></div>`
}
const signed = x => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(Math.round(x))
const accuracy = html`<p class="note small">Прогноз учитывает победы в турнире, личные результаты игроков во всех миксерах и MMR. На 2 051 прошлой игре он угадал победителя в 62% случаев, подсчёт только по MMR угадал в 54%.</p>`

// ---------- страницы ----------
const pages = {
  ''() {
    const t = myTeam(), id = me()
    const live = db.cur.games.filter(isLive), soon = db.cur.games.filter(ahead).sort(byTime).filter(g => Date.parse(g.t) > Date.now() - 54e5).slice(0, 7)
    const side = html`<div>
      <section><h2>${live.length ? 'Сейчас и дальше' : 'Ближайшие матчи'}</h2>${[...live, ...soon].map(g => gameRow(g, t?.id))}${!live.length && !soon.length && html`<p class="note">Матчей в расписании нет.</p>`}</section>
      ${db.price && html`<section><h2>Редукцион</h2><p>Цена <a href="#/reduction"><b class="gold n">${usd(db.price.v)}</b></a> за место в «${db.red?.name}», падает примерно на ${usd(db.perMin * 1440)} в сутки.</p></section>`}
      <section><h2>Последние замены</h2>${changes(db.changes.slice(0, 5))}</section></div>`
    if (!t) return html`<div class="board"><h1>${id ? `${nick(P(id))}, вас нет в составах «${db.cur.name}»` : 'Кто вы в этом миксере?'}</h1>
      <p class="note" style="margin-top:10px">${id ? 'Как только вас возьмут в команду, здесь появятся соперник и таймер. Можно выбрать другого игрока.' : 'Выберите свой ник. Здесь появятся таймер до игры, шансы на победу и список героев, которых стоит забанить. Входить никуда не нужно.'}</p>
      <label class="f" style="max-width:360px">Ник игрока или команда<input id="iam" type="search" autocomplete="off" placeholder="Начните вводить ник"></label><div id="iamlist" style="max-width:360px"></div></div>
      <div class="main-side"><section><h2>Шансы на топ-3</h2>${tableView(standings().sort((a, b) => db.sim.get(b.id).top3 - db.sim.get(a.id).top3).slice(0, 8), true)}</section>${side}</div>`
    const g = nextGame(t.id)
    const head = html`<div class="head"><div><p class="dim">${nick(P(id))}, команда ${tlink(t.id)}</p></div><div class="row"><button class="btn" data-act="ics">Мои матчи в календарь</button><button class="btn" data-act="notify" aria-pressed="${!!store.get('notify')}">Напоминать за 30 минут</button><button class="btn" data-act="forget">Сменить игрока</button></div></div>`
    if (!g) return html`${head}<div class="board"><h1>Все ваши матчи сыграны</h1></div><div class="main-side"><section><h2>Результаты</h2>${byDays(gamesOf(t.id).reverse(), t.id)}</section>${side}</div>`
    const o = g.a === t.id ? g.b : g.a, s = db.S.get(t.id), sim = db.sim.get(t.id), place = standings().findIndex(x => x.id === t.id) + 1
    return html`${head}<div class="board"><div class="duel"><div><h1><a href="#/team/${t.id}">${tname(t.id)}</a></h1><p class="dim">${wl(s.w, s.l)}</p></div>${clock(g)}<div><h1><a href="#/team/${o}">${tname(o)}</a></h1><p class="dim">${wl(db.S.get(o).w, db.S.get(o).l)}</p></div></div>${oddsBar(t.id, o)}<a href="#/match/${gid(g)}">Полный разбор матча</a></div>
      <dl class="facts"><div><dt>Место</dt><dd>${place}</dd></div><div><dt>Шанс на топ-3</dt><dd>${pct(sim.top3)}</dd></div><div><dt>Ждём побед к концу</dt><dd>${sim.wins.toFixed(1)}</dd></div><div><dt>Осталось игр</dt><dd>${gamesOf(t.id).filter(x => !x.w).length}</dd></div></dl>
      <div class="main-side"><div><section><h2>Что банить против ${tname(o)}</h2>${bansView(T(o))}</section><section><h2>Состав соперника</h2>${roster(T(o)).map(p => playerRow(p))}</section></div>${side}</div>`
  },
  matches(_, q) {
    const all = db.cur.games.slice().sort(byTime), past = q === 'past'
    const list = past ? all.filter(g => g.w).reverse() : all.filter(g => isLive(g) || ahead(g))
    return html`<div class="head"><div><h1>Матчи</h1><p class="dim">${db.cur.name}: сыграно ${db.cur.games.filter(g => g.w).length} из ${db.cur.games.length}</p></div><div class="row"><a class="btn" ${past ? '' : new Raw('aria-current="true"')} href="#/matches">Впереди</a><a class="btn" ${past ? new Raw('aria-current="true"') : ''} href="#/matches/past">Сыграны</a></div></div>
      ${!past && html`<p class="note small">Число посередине: шанс команды слева.</p>`}${byDays(list, myTeam()?.id)}${!list.length && html`<p class="note">Таких матчей нет.</p>`}`
  },
  match(key) {
    const [a, b] = key.split('_'), g = db.cur.games.find(g => (g.a === a && g.b === b) || (g.a === b && g.b === a))
    if (!g) return html`<h1>Матч не найден</h1><p class="note">Возможно, он из другого турнира. <a href="#/matches">Все матчи</a></p>`
    const d = g.m && C.linkDraft(g, db.drafts.get(String(g.m)))
    if (g.w && g.m && !d) setTimeout(() => fetchDraft(g.m).then(render).catch(() => { const x = $('#wait'); if (x) x.textContent = 'OpenDota пока не отдаёт этот матч. Попробуйте позже.' }))
    const top = html`<div class="board"><div class="duel"><div><h1><a href="#/team/${g.a}">${tname(g.a)}</a></h1></div>${clock(g)}<div><h1><a href="#/team/${g.b}">${tname(g.b)}</a></h1></div></div>${!g.w && oddsBar(g.a, g.b)}${isLive(g) && html`<a class="btn main" href="https://www.twitch.tv/pari_mixercup" target="_blank" rel="noopener">Смотреть на Twitch</a>`}</div>`
    if (g.w) return html`${top}${d ? playedView(g, d) : html`<p class="note" id="wait">${g.m ? 'Загружаю драфт из OpenDota…' : 'Для этой игры нет номера матча: вероятно, техническая победа.'}</p>`}`
    return html`${top}<section><h2>Почему такие шансы</h2>${why(g.a, g.b)}${accuracy}</section>
      <div class="cols">${[g.a, g.b].map(id => html`<div><section><h2>Банить против ${tname(id)}</h2>${bansView(T(id))}</section><section><h2>Состав ${tname(id)}</h2>${roster(T(id)).map(p => playerRow(p))}</section></div>`)}</div>`
  },
  table() {
    return html`<div class="head"><div><h1>Таблица</h1><p class="dim">${db.cur.name}. Шансы: остаток турнира сыгран на компьютере 4 000 раз</p></div></div>${tableView(standings())}<div style="margin-top:16px">${accuracy}</div>`
  },
  team(id) {
    const t = T(id)
    if (!t) return html`<h1>Команды нет в текущем турнире</h1><p><a href="#/table">Все команды</a></p>`
    const s = db.S.get(id), sim = db.sim.get(id), ds = C.teamDrafts(db.cur, db.drafts, id), g = nextGame(id)
    const count = (side, pick) => { const m = new Map(); for (const x of ds) for (const [k, p, h] of x.d.pb) if (p === pick && (k === x.side) === side) { const y = m.get(h) || [h, 0, 0]; y[1]++; y[2] += x.won; m.set(h, y) } return [...m.values()].sort((a, b) => b[1] - a[1]).slice(0, 8) }
    const heroes = (title, list, wins) => html`<section><h3 style="margin-bottom:8px">${title}</h3>${list.length ? html`<table><tbody>${list.map(([h, n, w]) => html`<tr><td style="width:58px">${hero(h, 1)}</td><td class="l">${heroName(h)}</td><td class="n">${n}${wins ? html` <span class="dim">(${w}–${n - w})</span>` : ''}</td></tr>`)}</tbody></table>` : html`<p class="note">Драфтов пока нет.</p>`}</section>`
    const ch = db.changes.filter(c => c.team.id === id)
    return html`<div class="head"><div><h1>${tname(id)}</h1><p class="dim">${standings().indexOf(t) + 1}-е место, ${form(s)}</p></div>${g && html`<a class="btn" href="#/match/${gid(g)}">${isLive(g) ? 'Играют сейчас' : 'Следующий матч ' + when(g.t)}</a>`}</div>
      <dl class="facts"><div><dt>Победы и поражения</dt><dd>${s.w}–${s.l}</dd></div><div><dt>Сумма MMR</dt><dd>${num(s.mmr)}</dd></div><div><dt>Шанс на топ-3</dt><dd>${pct(sim.top3)}</dd></div><div><dt>Шанс на первое</dt><dd>${pct(sim.top1)}</dd></div></dl>
      <div class="cols"><section><h2>Состав</h2>${roster(t).map(p => playerRow(p, null, (p.id === t.cap ? 'капитан' + (roles(p) ? ', ' : '') : '') + roles(p)))}</section><section><h2>Что банить против них</h2>${bansView(t)}</section></div>
      <h2 style="margin-bottom:12px">Драфты в этом турнире: ${ds.length} из ${s.w + s.l}</h2><div class="cols">${heroes('Чаще берут', count(true, 1), true)}${heroes('Чаще банят сами', count(true, 0))}</div>
      <div class="cols"><section><h2>Матчи</h2>${gamesOf(id).map(g => gameRow(g))}</section><section><h2>Замены</h2>${changes(ch)}</section></div>`
  },
  players(_, q) {
    const bench = q === 'bench'
    const tabs = html`<div class="row"><a class="btn" ${bench ? '' : new Raw('aria-current="true"')} href="#/players">В составах</a><a class="btn" ${bench ? new Raw('aria-current="true"') : ''} href="#/players/bench">Запасные</a></div>`
    if (bench) {
      const rows = db.cur.parts.filter(p => p.st === 'BID' && p.q > 0).sort((a, b) => a.q - b.q)
      return html`<div class="head"><div><h1>Запасные</h1><p class="dim">Очередь на замену в «${db.cur.name}»</p></div>${tabs}</div><div class="scroll"><table><thead><tr><th>Место</th><th class="l">Игрок</th><th>Ставка</th><th>MMR</th><th>Рейтинг в миксерах</th><th class="l opt">Роли</th></tr></thead><tbody>${rows.map(x => { const p = P(x.id); return html`<tr class="${x.id === me() ? 'me' : ''}"><td class="n">${x.q}</td><td class="l">${plink(p)}</td><td class="n">${usd(x.bid)}</td><td class="n">${num(p.r)}</td><td class="n">${db.count.get(x.id) ? signed(db.elo.get(x.id)) : 'новичок'}</td><td class="l opt dim">${roles(p)}</td></tr>` })}</tbody></table></div>`
    }
    const st = new Map(db.cur.parts.map(p => [p.id, p])), k = store.get('psort') || 'elo'
    const val = {elo: p => db.elo.get(p.id) || 0, mmr: p => p.r, wr: p => { const x = st.get(p.id); return x ? x.w - x.l : 0 }, earn: p => st.get(p.id)?.earn || 0}
    const rows = db.cur.teams.flatMap(t => t.players.map(P)).sort((a, b) => val[k](b) - val[k](a))
    const th = (key, label, c = '') => html`<th class="${c}"><button data-sort="${key}" aria-pressed="${k === key}">${label}</button></th>`
    return html`<div class="head"><div><h1>Игроки</h1><p class="dim">${plural(rows.length, 'игрок', 'игрока', 'игроков')} в составах</p></div>${tabs}</div>
      <p class="note small">Рейтинг в миксерах растёт за победы над сильными составами и считается по всем турнирам. Ноль: средний уровень.</p>
      <div class="scroll"><table><thead><tr><th>Игрок</th><th class="l opt">Команда</th>${th('elo', 'Рейтинг в миксерах')}${th('mmr', 'MMR')}${th('wr', 'В турнире')}${th('earn', 'Заработал', 'opt')}</tr></thead><tbody>${rows.map(p => { const x = st.get(p.id); return html`<tr class="${p.id === me() ? 'me' : ''}"><td>${plink(p)}</td><td class="l opt">${tlink(db.teamOf.get(p.id).id)}</td><td class="n">${signed(val.elo(p))}</td><td class="n">${num(p.r)}</td><td>${x ? wl(x.w, x.l) : '—'}</td><td class="n opt">${x ? usd(x.earn, 0) : '—'}</td></tr>` })}</tbody></table></div>`
  },
  player(id) {
    const p = db.players.get(id)
    if (!p) return html`<h1>Игрок не найден</h1><p><a href="#/players">Все игроки</a></p>`
    const t = db.teamOf.get(id), hist = db.tours.map(t => ({t, p: t.parts.find(x => x.id === id)})).filter(x => x.p && x.p.w + x.p.l > 0)
    const heroes = C.playerHeroes(allDrafts(), p.acc, db.past), ms = C.mates(db.tours, id), sum = (k, sup) => hist.filter(x => !!x.t.kind === sup).reduce((s, x) => s + x.p[k], 0), w = sum('w', false), l = sum('l', false), sw = sum('w', true), sl = sum('l', true)
    const best = ms.filter(x => x.with[0] + x.with[1] >= 8).sort((a, b) => rate(b.with) - rate(a.with))
    const vs = me() && me() !== id && ms.find(x => x.id === me()), refunded = x => x.p.st === 'REFUNDED'
    const profit = hist.filter(x => !refunded(x) && x.t.status === 'COMPLETE').reduce((s, x) => s + x.p.earn - x.p.bid, 0)
    return html`<div class="head"><div class="row" style="gap:18px">${ava(p, true)}<div><h1>${nick(p)}</h1><p class="dim">${p.pro && p.pro !== p.n ? p.n + '. ' : ''}${roles(p) || 'Роль не указана'}${t ? html`, команда ${tlink(t.id)}` : ''}</p></div></div>
      <div class="row"><a class="btn" href="#/draft/${id}">Драфт</a>${id === me() ? html`<button class="btn" data-act="forget">Это не я</button>` : html`<button class="btn main" data-me="${id}">Это я</button>`}${p.acc && html`<a class="btn" href="https://www.dotabuff.com/players/${p.acc}" target="_blank" rel="noopener">Dotabuff</a><a class="btn" href="https://www.opendota.com/players/${p.acc}" target="_blank" rel="noopener">OpenDota</a>`}</div></div>
      <dl class="facts"><div><dt>MMR</dt><dd>${num(p.r)}</dd></div><div><dt>Рейтинг в миксерах</dt><dd>${db.count.get(id) ? signed(db.elo.get(id)) : '—'}</dd></div><div><dt>Игры в миксерах</dt><dd>${w}–${l}</dd></div><div><dt>Игры в супермиксерах</dt><dd>${sw + sl ? sw + '–' + sl : '—'}</dd></div><div><dt>Побед всего</dt><dd>${w + l + sw + sl ? pct((w + sw) / (w + l + sw + sl)) : '—'}</dd></div><div><dt>Итог за турниры</dt><dd class="${profit < 0 ? 'loss' : 'win'}">${usd(profit, 0)}</dd></div></dl>
      ${vs && html`<p>Вы с ${nick(p)}: вместе ${wl(...vs.with)}, друг против друга ${wl(...vs.vs)} (сначала победы ${nick(p)}).</p>`}
      <div class="cols"><section><h2>Герои</h2><p class="note small">Миксеры и супермиксеры вместе, ${plural(heroes.reduce((s, x) => s + x.n, 0), 'разобранная игра', 'разобранные игры', 'разобранных игр')}.</p>${heroes.length ? html`<table><tbody>${heroes.slice(0, 12).map(x => html`<tr><td style="width:58px">${hero(x.h, 1)}</td><td class="l">${heroName(x.h)}${x.sn ? html`<br><span class="dim small">в супермиксерах ${x.sw}–${x.sn - x.sw}</span>` : ''}</td><td>${wl(x.w, x.n - x.w)}</td><td class="n dim">${((x.k + x.as) / Math.max(1, x.d)).toFixed(1)} KDA</td></tr>`)}</tbody></table>` : html`<p class="note">${p.acc ? 'В загруженных драфтах этого игрока нет.' : 'Mixer Cup не отдаёт Steam ID этого игрока.'}</p>`}</section>
      <section><h2>С кем лучше всего играет</h2>${best.length ? html`${best.slice(0, 5).map(x => playerRow(P(x.id), wl(...x.with), 'вместе ' + plural(x.with[0] + x.with[1], 'игра', 'игры', 'игр')))}${best.length > 5 ? html`<h3 style="margin:20px 0 6px">А с кем хуже</h3>${best.slice(5).slice(-3).reverse().map(x => playerRow(P(x.id), wl(...x.with), 'вместе ' + plural(x.with[0] + x.with[1], 'игра', 'игры', 'игр')))}` : ''}` : html`<p class="note">Нужно хотя бы 8 игр в одной команде.</p>`}</section></div>
      <section><h2>Турниры</h2><div class="scroll"><table><thead><tr><th>Турнир</th><th>Ставка</th><th>Игры</th><th>Заработал</th><th>Итог</th></tr></thead><tbody>${hist.map(x => html`<tr><td>${x.t.name}${x.t.kind ? html` <span class="gold small">супер</span>` : ''}</td><td class="n">${usd(x.p.bid)}</td><td>${wl(x.p.w, x.p.l)}</td><td class="n">${usd(x.p.earn, 0)}</td><td class="n">${refunded(x) ? html`<span class="dim">ставка возвращена</span>` : x.t.status !== 'COMPLETE' ? html`<span class="dim">идёт</span>` : html`<span class="${x.p.earn < x.p.bid ? 'loss' : 'win'}">${usd(x.p.earn - x.p.bid)}</span>`}</td></tr>`)}</tbody></table></div>${!hist.length && html`<p class="note">Ещё не играл в миксерах.</p>`}</section>`
  },
  heroes() {
    const m = C.heroMeta(curDrafts()), k = store.get('hsort') || 'all'
    const val = {all: x => x.pick + x.ban, pick: x => x.pick, ban: x => x.ban, wr: x => x.pick >= 5 ? x.win / x.pick : -1, ban1: x => x.ban1}
    const th = (key, label, c = '') => html`<th class="${c}"><button data-hsort="${key}" aria-pressed="${k === key}">${label}</button></th>`
    return html`<div class="head"><div><h1>Герои</h1><p class="dim">${db.cur.name}, ${plural(m.n, 'драфт', 'драфта', 'драфтов')}</p></div></div>
      <div class="scroll"><table><thead><tr><th colspan="2">Герой</th>${th('all', 'В драфтах')}${th('pick', 'Взяли')}${th('ban', 'Забанили')}${th('ban1', 'Бан в первой фазе', 'opt')}${th('wr', 'Победы')}</tr></thead><tbody>${m.list.sort((a, b) => val[k](b) - val[k](a)).map(x => html`<tr><td style="width:74px">${hero(x.h)}</td><td class="l">${heroName(x.h)}</td><td class="n">${pct((x.pick + x.ban) / m.n)}</td><td class="n">${x.pick}</td><td class="n">${x.ban}</td><td class="n opt">${x.ban1}</td><td class="n">${x.pick >= 5 ? pct(x.win / x.pick) : html`<span class="dim">${x.win}–${x.pick - x.win}</span>`}</td></tr>`)}</tbody></table></div>`
  },
  reduction() {
    const r = db.red, cs = cutoffs(), last = cs.slice(0, 3)
    const eta = v => db.price && v < db.price.v ? Date.now() + C.minutesTo(db.price.v, v, db.perMin) * 6e4 : null
    const max = Math.max(...cs.map(x => x.c)), bids = r ? r.parts.filter(p => p.bid > 1).length : 0, target = store.get('target') || Math.round(last[0]?.c || 40)
    return html`<div class="head"><div><h1>Редукцион</h1><p class="dim">${r ? r.name : 'Сейчас набора нет'}</p></div><a class="btn main" href="#/draft">К какому капитану я попаду</a></div>
      ${r && db.price ? html`<div class="main-side"><section><p class="price" id="price">${usd(db.price.v)}</p><p>Цена места сейчас. Падает на ${usd(db.perMin, 3)} в минуту, это ${usd(db.perMin * 1440)} в сутки.</p>
        <dl class="facts" style="margin-top:22px"><div><dt>Мест в составах</dt><dd>${C.SLOTS}</dd></div><div><dt>Куплено дороже $1</dt><dd>${bids}</dd></div><div><dt>Ставок по $1</dt><dd>${r.parts.length - bids}</dd></div><div><dt>Старт турнира</dt><dd>${new Date(r.startTime).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'})}</dd></div></dl></section>
      <section><h2>Когда заходить</h2><p class="note small">Первые 24 купивших становятся капитанами, первые 120 попадают в составы, остальные идут в запас.</p><table><thead><tr><th>Как в турнире</th><th>Капитаном</th><th>В состав</th></tr></thead><tbody>${last.map(x => html`<tr><td>${x.t.name}</td>${[x.k, x.c].map(v => html`<td class="n"><span class="gold">${usd(v)}</span><br><span class="small dim">${eta(v) ? when(eta(v)) : 'уже ниже'}</span></td>`)}</tr>`)}</tbody></table><p class="note small" style="margin-top:10px">Время посчитано по текущей скорости падения.</p></section></div>` : html`<p class="note">${r ? 'Mixer Cup сейчас не отдаёт цену.' : 'Набор на следующий турнир ещё не открыт. Ниже история прошлых порогов.'}</p>`}
      <section class="board"><h2>Окупится ли ставка</h2><div class="row" style="margin:14px 0;align-items:end;gap:16px"><label class="f">Моя ставка, $<input id="bid" type="number" min="0" max="230" step="0.5" value="${target}" style="width:130px"></label><label class="f">Побед из 23 <span><input id="wins" type="range" min="0" max="23" value="${store.get('wins') ?? 11}" style="width:220px;padding:0"></span></label><label class="f">Место команды<select id="place"><option value="0">ниже третьего</option><option value="1">первое</option><option value="2">второе</option><option value="3">третье</option></select></label></div><p id="calc" role="status"></p><p class="note small">За победу платят ${usd(+(r || db.cur).winPrize, 0)}, за поражение ${usd(+(r || db.cur).losePrize, 0)} каждому игроку. Приз за топ-3 делят поровну пятеро, кто сыграл последний, 23-й матч.</p></section>
      <div class="cols"><section><h2>Порог в прошлых турнирах</h2><table><tbody>${cs.map(x => html`<tr><td>${x.t.name}</td><td class="n">${usd(x.c)}</td><td style="width:40%"><span class="meter" style="width:100%;margin:0"><i style="width:${x.c / max * 100}%"></i></span></td></tr>`)}</tbody></table></section>
      ${r && html`<section><h2>Кто уже поставил: ${r.parts.length}</h2>${r.parts.slice().sort((a, b) => b.bid - a.bid || P(b.id).r - P(a.id).r).map(x => playerRow(P(x.id), usd(x.bid), num(P(x.id).r) + ' MMR' + (roles(P(x.id)) ? ', ' + roles(P(x.id)) : '') + (db.log?.id === r.id && db.log.seen[x.id] ? ', замечен ' + when(db.log.seen[x.id][0] * 6e4) : '')))}</section>`}</div>`
  }
}
// ---------- драфт капитанов ----------
const DRAFT_NOTE = html`<p class="note small">Правила драфта: первым выбирает капитан с самым низким MMR, дальше по возрастанию, потом очередь разворачивается. Капитан видит 8 сильнейших свободных игроков. Проверка на трёх прошлых драфтах: настоящий капитан был среди пяти самых вероятных в 44% случаев, наугад было бы 21%. Живой капитан может выбрать неожиданно, поэтому это подсказка, а не обещание.</p>`
function draftField(id, asCap) {
  // Сначала те, кто уже купил место. Недостающих берём из прошлого турнира и честно об этом пишем.
  const r = db.red, real = r ? r.parts.filter(p => !['REFUNDED', 'DISQUALIFIED', 'OFF'].includes(p.st)).sort((a, b) => b.bid - a.bid).slice(0, C.SLOTS) : []
  let caps = C.guessCaptains(real).map(p => p.id), pool = real.map(p => p.id).filter(x => !caps.includes(x))
  const old = db.cur.parts.filter(p => p.st === 'ACTIVE'), used = new Set([...caps, ...pool, id])
  if (id) { caps = caps.filter(x => x !== id); pool = pool.filter(x => x !== id) }
  const oldCaps = C.guessCaptains(old).map(p => p.id), fill = (list, n, from) => { for (const x of from) if (list.length < n && !used.has(x)) { list.push(x); used.add(x) } }
  const known = real.length
  if (id) (asCap ? caps : pool).push(id)
  fill(caps, 24, oldCaps); fill(caps, 24, old.map(p => p.id)); fill(pool, 96, old.map(p => p.id).filter(x => !oldCaps.includes(x))); fill(pool, 96, oldCaps)
  return {caps: caps.slice(0, 24).map(P), pool: pool.slice(0, 96).map(P), known}
}
let simKey = '', simVal = null
function draftFor(id, asCap) {
  const f = draftField(id, asCap), live = db.red?.status === 'SEED', done = live ? db.picks.filter(e => e.user && f.pool.some(p => p.id === e.user.id)).map(e => e.user.id) : []
  const key = [f.caps.map(c => c.id + c.r), f.pool.map(p => p.id + p.r), done].join('|')
  if (key !== simKey) { db.mates ??= C.matesIndex(db.tours); simVal = C.simulateDraft({captains: f.caps, pool: f.pool, done, mates: db.mates, runs: 800}); simKey = key }
  return {...f, sim: simVal, live, done, order: C.draftOrder(f.caps)}
}
pages.draft = (arg) => {
  const id = arg || me(), p = id && P(id), auto = db.red && C.guessCaptains(db.red.parts).some(x => x.id === id && (x.cap || db.red.parts.length >= 24)), asCap = store.get('ascap') ?? auto
  const pick = html`<label class="f" style="max-width:360px">${p ? 'Посмотреть другого игрока' : 'Ваш ник'}<input id="who" type="search" autocomplete="off" placeholder="Начните вводить ник"></label><div id="wholist" style="max-width:360px"></div>`
  const head = html`<div class="head"><div><h1>${p ? (asCap ? `Кого сможет взять ${nick(p)}` : `К кому попадёт ${nick(p)}`) : 'К какому капитану вы попадёте'}</h1><p class="dim">${db.red ? 'Драфт «' + db.red.name + '»' : 'Пример на составах «' + db.cur.name + '»'}</p></div>${p && html`<div class="row"><button class="btn" data-cap="0" aria-pressed="${!asCap}">Я игрок</button><button class="btn" data-cap="1" aria-pressed="${!!asCap}">Я капитан</button></div>`}</div>`
  if (!p) return html`${head}<div class="board">${pick}</div>${DRAFT_NOTE}`
  const d = draftFor(id, asCap), pos = new Map(d.order.slice(0, 24).map((c, i) => [c.id, i + 1]))
  const field = d.live ? html`<p class="live">Драфт идёт: выбрано ${d.done.length} из 96</p>` : html`<p class="note">${d.known >= 120 ? 'Все 120 мест известны.' : html`В наборе пока ${plural(d.known, 'человек', 'человека', 'человек')} из 120. Остальные места заполнены участниками «${db.cur.name}», поэтому сейчас это примерная картина. Она уточняется сама с каждой новой ставкой.`}</p>`
  const cards = d.live && db.choices.length > 0 && html`<section><h2>Сейчас в списке у капитана</h2>${db.choices.map(x => playerRow(P(x)))}</section>`
  if (asCap) {
    const turns = d.order.map((c, i) => c.id === id ? i + 1 : 0).filter(Boolean)
    const mine = d.pool.map(x => ({x, s: d.sim.get(x.id).by.find(b => b.id === id)})).filter(q => q.s?.seen > .05).sort((a, b) => b.s.seen - a.s.seen || b.x.r - a.x.r)
    return html`${head}${field}<dl class="facts"><div><dt>Ваш MMR</dt><dd>${num(p.r)}</dd></div><div><dt>Очередь в первом круге</dt><dd>${turns[0]}</dd></div><div><dt>Ваши пики</dt><dd>${turns.join(', ')}</dd></div></dl>${cards}
      <section><h2>Кто появится в вашем списке</h2><div class="scroll"><table><thead><tr><th>Игрок</th><th>MMR</th><th class="l opt">Роли</th><th>Рейтинг в миксерах</th><th>Увидите</th></tr></thead><tbody>${mine.slice(0, 40).map(({x, s}) => html`<tr><td>${plink(x)}</td><td class="n">${num(x.r)}</td><td class="l opt dim">${roles(x)}</td><td class="n">${db.count.get(x.id) ? signed(db.elo.get(x.id)) : 'новичок'}</td><td class="n">${pct(s.seen)}<span class="meter opt"><i style="width:${s.seen * 100}%"></i></span></td></tr>`)}</tbody></table></div></section>${DRAFT_NOTE}${pick}`
  }
  const s = d.sim.get(id), round = Math.min(4, Math.ceil((s.turn || 1) / 24)), took = d.live && db.picks.find(e => e.user?.id === id)
  return html`${head}${took ? html`<div class="board"><h2>${nick(p)} уже в команде ${took.team.name.replace(/^Team /, '')}</h2></div>` : field}
    <dl class="facts"><div><dt>MMR</dt><dd>${num(p.r)}</dd></div><div><dt>По силе среди игроков</dt><dd>${s.rank} из ${d.pool.length}</dd></div><div><dt>Заберут примерно</dt><dd>${Math.round(s.turn)}-м пиком</dd></div><div><dt>Круг</dt><dd>${round}</dd></div></dl>${took ? '' : html`${cards}
    <section><h2>Самые вероятные капитаны</h2><div class="scroll"><table><thead><tr><th>Капитан</th><th>MMR</th><th class="opt">Очередь</th><th>Увидит в списке</th><th>Возьмёт</th></tr></thead><tbody>${s.by.slice(0, 10).map(b => html`<tr><td>${plink(P(b.id))}${db.mates(b.id, id) && html`<br><span class="small dim">уже играли вместе</span>`}</td><td class="n">${num(P(b.id).r)}</td><td class="n opt">${pos.get(b.id)}</td><td class="n">${pct(b.seen)}</td><td class="n gold">${pct(b.p)}</td></tr>`)}</tbody></table></div></section>`}${DRAFT_NOTE}${pick}`
}
const rate = ([w, l]) => (w + 2) / (w + l + 4)
function tableView(teams, short) {
  const order = standings(), mine = myTeam()?.id
  return html`<div class="scroll"><table><thead><tr><th>Место</th><th class="l">Команда</th><th>Игры</th>${!short && html`<th class="opt">Форма</th><th class="opt">Сумма MMR</th><th>Ждём побед</th>`}<th>Топ-3</th><th>Первое</th></tr></thead><tbody>${teams.map(t => { const s = db.S.get(t.id), m = db.sim.get(t.id); return html`<tr class="${t.id === mine ? 'me' : ''}"><td class="n">${order.indexOf(t) + 1}</td><td class="l">${tlink(t.id)}</td><td>${wl(s.w, s.l)}</td>${!short && html`<td class="opt">${form(s)}</td><td class="n opt">${num(s.mmr)}</td><td class="n">${m.wins.toFixed(1)}</td>`}<td class="n">${pct(m.top3)}<span class="meter opt"><i style="width:${m.top3 * 100}%"></i></span></td><td class="n">${pct(m.top1)}</td></tr>` })}</tbody></table></div>`
}
const changes = list => list.length ? list.map(c => html`<div class="change">${T(c.team.id) ? tlink(c.team.id) : c.team.name} <span class="dim small">${when(c.at)}${c.role === 'CAPTAIN' ? ', капитан' : ''}</span><br>${c.off.length > 0 && html`<span class="loss">${c.off.map(x => x.n).join(', ')}</span>`}${c.off.length > 0 && c.in.length > 0 && ' → '}${c.in.map((x, i) => html`${i ? ', ' : ''}<a class="win" href="#/player/${x.id}">${x.n}</a>`)}</div>`) : html`<p class="note">Замен не было.</p>`
function playedView(g, d) {
  const byAcc = new Map([...db.players.values()].filter(p => p.acc).map(p => [p.acc, p])), first = d.pb.find(x => x[1])?.[0]
  const teamCol = id => { const s = d.sideOf[id]; return html`<section><h2 class="${(g.w === 1) === (g.a === id) ? 'win' : ''}">${tname(id)}: ${d.s[s]}</h2><p class="dim small">${s ? 'Dire' : 'Radiant'}${first === s ? ', первый пик' : ''}</p>
    <div class="draft">${d.pb.map(([k, p, h], i) => k === s && html`<figure class="${p ? '' : 'b'}">${hero(h, !p)}<figcaption>${i + 1}</figcaption></figure>`)}</div>
    <div class="scroll" style="margin-top:14px"><table><thead><tr><th colspan="2">Игрок</th><th>У / С / П</th><th>Нетворс</th></tr></thead><tbody>${d.p.filter(p => p.s === s).sort((x, y) => (y.nw || 0) - (x.nw || 0)).map(p => html`<tr><td style="width:52px">${hero(p.h, 1)}</td><td class="l">${byAcc.has(p.a) ? plink(byAcc.get(p.a)) : 'Аноним'}</td><td class="n">${p.k} / ${p.d} / ${p.as}</td><td class="n">${p.nw == null ? '—' : num(p.nw)}</td></tr>`)}</tbody></table></div></section>` }
  return html`<div class="cols">${teamCol(g.a)}${teamCol(g.b)}</div>${d.ga?.length > 2 && html`<section><h2>Преимущество по золоту</h2>${goldChart(d, g)}</section>`}
    <p class="dim small">Цветные герои взяты, серые забанены, число: очередь в драфте. Игра шла ${Math.floor(d.d / 60)} мин. <a href="https://www.opendota.com/matches/${d.id}" target="_blank" rel="noopener">Матч на OpenDota</a></p>`
}
function goldChart(d, g) {
  const sign = d.sideOf[g.a] === 0 ? 1 : -1, v = d.ga.map(x => x * sign), m = Math.max(1000, ...v.map(Math.abs)), X = i => 46 + i / (v.length - 1) * 844, Y = x => 110 - x / m * 92
  const area = `M${X(0)},110 ` + v.map((x, i) => `L${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(' ') + ` L${X(v.length - 1)},110Z`, k = '+' + (m / 1000).toFixed(m < 1e4 ? 1 : 0) + 'к'
  return html`<svg class="chart" viewBox="0 0 900 222" role="img" aria-label="Максимальное преимущество ${k}"><defs><clipPath id="up"><rect width="900" height="110"/></clipPath><clipPath id="dn"><rect y="110" width="900" height="112"/></clipPath></defs>
    <path d="${area}" fill="var(--win)" clip-path="url(#up)"/><path d="${area}" fill="var(--loss)" clip-path="url(#dn)"/><path d="M46,110H890" stroke="var(--dim)"/>
    <g fill="var(--dim)" font-size="14"><text x="0" y="24">${k}</text><text x="0" y="206">${k}</text><text x="52" y="16" fill="var(--ink)">впереди ${tname(g.a)}</text><text x="52" y="216" fill="var(--ink)">впереди ${tname(g.b)}</text><text x="890" y="216" text-anchor="end">${(v.length - 1) * 2} мин</text></g></svg>`
}

// ---------- показ и события ----------
let shown = null
function render() {
  const [name = '', ...args] = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/')
  const page = pages[name] || (() => html`<h1>Такой страницы нет</h1><p><a href="#/">На главную</a></p>`)
  app.innerHTML = page(args[0], args[0]).s
  document.querySelectorAll('nav a').forEach(a => { const s = a.getAttribute('href').slice(2); s === name || (s === 'matches' && name === 'match') || (s === 'table' && name === 'team') || (s === 'players' && name === 'player') ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current') })
  document.title = (app.querySelector('h1')?.textContent || '') + ' · Миксер-скаут'
  if (shown !== location.hash) { if (shown !== null) scrollTo(0, 0); shown = location.hash }
  calc(); stamp()
}
// Фоновое обновление не должно сбивать человека, который печатает.
const soft = () => { if (!app.contains(document.activeElement) || !/INPUT|SELECT/.test(document.activeElement.tagName)) render() }
function stamp() { $('#stamp').textContent = db.error || (db.liveAt ? 'Обновлено в ' + clockSec(db.liveAt) : 'Показан снимок от ' + when(db.baseAt) + ', загружаю свежее…') }
function calc() {
  if (!$('#calc')) return
  const bid = +$('#bid').value || 0, wins = +$('#wins').value, pl = +$('#place').value, t = db.red || db.cur, x = C.payout(wins, 23, bid, pl, t)
  $('#calc').innerHTML = html`${plural(wins, 'победа', 'победы', 'побед')} из 23: заработаете ${usd(x + bid, 0)}, за вычетом ставки <b class="n ${x < 0 ? 'loss' : 'win'}">${usd(x)}</b>`.s
  store.set('target', bid); store.set('wins', wins)
}
function search(q, onlyPlayers) {
  q = q.trim().toLowerCase(); if (!q) return []
  const hit = s => (s || '').toLowerCase().includes(q), pl = [...db.players.values()].filter(p => hit(p.n) || hit(p.pro))
  pl.sort((a, b) => db.teamOf.has(b.id) - db.teamOf.has(a.id) || nick(b).toLowerCase().startsWith(q) - nick(a).toLowerCase().startsWith(q) || b.r - a.r)
  if (onlyPlayers) return [...new Set([...pl.filter(p => db.teamOf.has(p.id)), ...db.cur.teams.filter(t => hit(t.name)).flatMap(t => t.players.map(P)), ...pl])].slice(0, 7)
  return [...db.cur.teams.filter(t => hit(t.name)).slice(0, 3).map(t => ({href: '#/team/' + t.id, a: tname(t.id), b: 'команда'})), ...pl.slice(0, 7).map(p => ({href: '#/player/' + p.id, a: nick(p), b: db.teamOf.has(p.id) ? tname(db.teamOf.get(p.id).id) : num(p.r) + ' MMR'}))]
}
$('#find').oninput = e => { const r = search(e.target.value), box = $('#found'); box.hidden = !e.target.value.trim(); box.innerHTML = r.length ? html`${r.map(x => html`<a href="${x.href}"><span>${x.a}</span><span class="dim small">${x.b}</span></a>`)}`.s : 'Никого не нашли' }
$('#find').onkeydown = e => { if (e.key === 'Enter') $('#found a')?.click(); if (e.key === 'Escape') { e.target.value = ''; $('#found').hidden = true } }
app.addEventListener('input', e => {
  if (e.target.id === 'who') $('#wholist').innerHTML = html`${search(e.target.value, true).map(p => html`<a class="btn" style="width:100%;margin-top:6px" href="#/draft/${p.id}">${nick(p)}</a>`)}`.s
  else if (e.target.id === 'iam') $('#iamlist').innerHTML = html`${search(e.target.value, true).map(p => html`<button class="btn" style="width:100%;margin-top:6px;justify-content:space-between" data-me="${p.id}"><span>${nick(p)}</span><span class="dim small">${db.teamOf.has(p.id) ? tname(db.teamOf.get(p.id).id) : 'не в составе'}</span></button>`)}`.s
  else calc()
})
app.addEventListener('change', calc)
// Аватар не загрузился: показываем первую букву ника.
app.addEventListener('error', e => { if (e.target.matches?.('img.ava')) { const s = document.createElement('span'); s.className = e.target.className; s.textContent = '•'; e.target.replaceWith(s) } }, true)
document.addEventListener('click', e => {
  if (!e.target.closest('.find') || e.target.closest('#found a')) { $('#found').hidden = true; if (e.target.closest('#found a')) $('#find').value = '' }
  const b = e.target.closest('button'); if (!b) return
  if (b.dataset.me) { store.set('me', b.dataset.me); location.hash = '#/'; render(); scrollTo(0, 0) }
  if (b.dataset.cap) { store.set('ascap', b.dataset.cap === '1'); render() }
  if (b.dataset.sort) { store.set('psort', b.dataset.sort); render() }
  if (b.dataset.hsort) { store.set('hsort', b.dataset.hsort); render() }
  if (b.dataset.act === 'forget') { store.set('me', null); location.hash = '#/'; render() }
  if (b.dataset.act === 'ics') calendar()
  if (b.dataset.act === 'notify') toggleNotify()
})
// Календарь напомнит и при закрытом сайте.
function calendar() {
  const t = myTeam(), z = d => new Date(d).toISOString().replace(/[-:]|\.\d+/g, ''), clean = s => s.replace(/[\\;,]/g, '\\$&').replace(/[\r\n]/g, ' ')
  const ev = gamesOf(t.id).filter(ahead).map(g => ['BEGIN:VEVENT', `UID:${gid(g)}@mixer-scout`, 'DTSTAMP:' + z(Date.now()), 'DTSTART:' + z(g.t), 'DTEND:' + z(Date.parse(g.t) + 36e5), `SUMMARY:${clean(tname(g.a) + ' vs ' + tname(g.b))}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Mixer Cup', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT'].join('\r\n'))
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//mixer-scout//RU', ...ev, 'END:VCALENDAR'].join('\r\n')], {type: 'text/calendar'})); a.download = 'mixer-cup.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
async function toggleNotify() {
  if (store.get('notify')) store.set('notify', false)
  else if ('Notification' in window && await Notification.requestPermission() === 'granted') store.set('notify', true)
  else return alert('Браузер не разрешил уведомления. Добавьте матчи в календарь, он напомнит сам.')
  render()
}
function tick() {
  document.querySelectorAll('[data-until]').forEach(x => { x.textContent = left(x.dataset.until - Date.now()) })
  const t = store.get('notify') && myTeam(), g = t && nextGame(t.id)
  if (g && ahead(g)) { const m = (Date.parse(g.t) - Date.now()) / 6e4; if (m > 0 && m <= 30 && store.get('told') !== gid(g)) { store.set('told', gid(g)); new Notification('Игра через ' + Math.ceil(m) + ' мин', {body: tname(g.a) + ' vs ' + tname(g.b)}) } }
}
const failed = () => { db.error = 'Mixer Cup не отвечает. Показаны последние загруженные данные.'; stamp() }
async function boot() {
  try { await loadBase() } catch { app.innerHTML = '<h1>Не удалось загрузить данные</h1><p class="note">Проверьте интернет и обновите страницу.</p>'; return }
  render(); addEventListener('hashchange', render)
  await Promise.all([loadDrafts().then(soft), refreshAll().then(soft, failed)])
  topUpDrafts().then(n => { if (n) soft() })
  setInterval(tick, 15000)
  // Следующая проверка ставится только после ответа на прошлую, поэтому запросы не копятся.
  const beat = async () => {
    if (!document.hidden) try {
      if (await pulse()) { soft(); if (await topUpDrafts()) soft() }
      else { const x = $('#price'); if (x && db.price) x.textContent = usd(db.price.v); stamp() }
    } catch { failed() }
    setTimeout(beat, 10000)
  }
  beat(); document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse().then(ch => ch ? soft() : stamp(), failed) })
  setInterval(() => { if (!document.hidden) refreshAll().then(soft, failed) }, 300000)
}
boot()
