// Итоги 2026: сначала спрашиваем, кто ты, потом показываем год по экранам. Данные готовит tools/year.mjs.
const $ = q => document.querySelector(q), NB = '\u00a0', Q = '\u2212'
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c])
const num = n => String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+$)/g, NB), pct = (w, n) => Math.round(w / n * 100)
const pl = (n, a, b, c) => { const x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c }
const wins = n => `${n}${NB}${pl(n, 'победа', 'победы', 'побед')}`, games = n => `${n}${NB}${pl(n, 'игра', 'игры', 'игр')}`, loss = n => `${n}${NB}${pl(n, 'поражение', 'поражения', 'поражений')}`
const day = t => new Date(t).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'})
const get = async f => { const r = await fetch(f); if (!r.ok) throw Error(f); return r.json() }
const store = {get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }}
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches
let H = {}, C = {}, list = [], me = null, L = [], n = 0, tm, pub = null

// ---------- мелочи экрана ----------
const bg = (f, sh) => `<div class="bg" style="background-image:url(/2026/${f});--sh:${sh}"></div>`
const S = (b, h, x = '') => `<div class="in">${b}${x}<div class="c">${h}</div></div>`
const dark = (a, b) => `linear-gradient(#090d11${a},#090d11${b})`
// Картинка ложится поверх буквы: если фото нет, остаётся буква.
const letter = s => esc([...s.replace(/^[^\p{L}\p{N}]+/u, '')][0]?.toUpperCase() || '?')
const face = (id, name, w = '', mine = '') => `<u class="av ${mine}" style="${w}" data-av="${esc(id)}">${letter(name)}</u>`
const faces = root => root.querySelectorAll('[data-av]').forEach(u => { const i = new Image(); i.className = u.className; i.alt = ''; i.style.cssText = u.style.cssText; i.onload = () => u.isConnected && u.replaceWith(i); i.src = '/api/avatar?id=' + encodeURIComponent(u.dataset.av) })
// Длинный ник уменьшаем, чтобы он влез в строку.
const fit = (s, max, room) => Math.max(6, Math.min(max, room / ([...s].length * .43))).toFixed(1)
const name = (s, max, room, cls = '') => `<b class="nm ${cls}" style="font-size:${fit(s, max, room)}cqw">${esc(s)}</b>`
const team = l => `<div class="team">${l.slice(0, 5).map(([id, s]) => `<span>${face(id, s, '', id === me.id ? 'me' : '')}<span class="n2" style="font-size:${Math.max(3, Math.min(4.4, 14.4 / (Math.max(...s.split(/\s+/).map(w => [...w].length)) * .43))).toFixed(1)}cqw">${esc(s)}</span></span>`).join('')}</div>`
const hero = h => H[h]?.[0] || 'Герой', pic = h => `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/${H[h]?.[1]}.png`
const five = (l, m) => `<div class="ic">${l.map(h => `<img src="${pic(h)}" alt="${esc(hero(h))}" class="${h === m ? 'mine' : ''}">`).join('')}</div>`

// ---------- экраны ----------
function intro(r) {
  return S(bg('bg-radiant.jpg', 'linear-gradient(#090d11e6,#090d1177 26%,#090d1100 38%,#090d1100 46%,#090d11e6 70%,#090d11)'),
    `<div class="row">${face(r.id, r.n, '--w:14cqw', 'me')}${name(r.n, 10, 66)}</div><div class="g"></div><h1 style="font-size:55cqw;margin-left:-1cqw;letter-spacing:-.02em">2026</h1><p style="font-size:5.6cqw;margin:3cqw 0 7cqw">Твой год в Mixer Cup</p><div class="tag go">Смотреть итоги</div>`)
}
function year(r) {
  const all = r.w + r.l, p = pct(r.w, all)
  return S(bg('bg-map.jpg', 'linear-gradient(#090d11d9,#090d11b8 45%,#090d11ee)'),
    `<h2>Ты сыграл</h2><div class="row" style="align-items:end;margin-top:3cqw"><b class="a" style="font-size:41cqw">${all}</b><p style="padding-bottom:3cqw">${pl(all, 'игру', 'игры', 'игр')}<br>в ${r.tc} ${r.tc % 10 === 1 && r.tc !== 11 ? 'турнире' : 'турнирах'}</p></div><div class="g"></div><div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="none" stroke="#ff5a47" stroke-width="9"/><circle cx="50" cy="50" r="42" fill="none" stroke="#2bffe8" stroke-width="9" stroke-dasharray="${263.9 * r.w / all} 264" transform="rotate(-90 50 50)"/></svg><div><b style="font-size:21cqw">${p}%</b><p style="margin-top:1cqw">винрейт</p></div></div><div class="g"></div><div class="row sp"><p><b class="a" style="font-size:13cqw">${r.w}</b> ${pl(r.w, 'победа', 'победы', 'побед')}</p><p><b class="d" style="font-size:13cqw">${r.l}</b> ${pl(r.l, 'поражение', 'поражения', 'поражений')}</p></div>`)
}
function best(r) {
  const b = r.best, top = b.place > 0 && b.place <= 3, f = b.final && b.final[2]
  const head = top ? `<img src="/2026/cup.webp" alt="Кубок" style="width:58cqw;aspect-ratio:1;align-self:center${b.place > 1 ? ';filter:saturate(.25)' : ''}"><div class="g"></div><h1 class="a" style="font-size:${b.place === 1 ? 26.5 : 24}cqw;text-transform:uppercase;margin-left:-.5cqw">${b.place === 1 ? 'Чемпион' : b.place + '-е место'}</h1>` : `<h2>Твой лучший турнир</h2><div class="g"></div><h1 class="a" style="font-size:${b.earn > 999 ? 34 : 46}cqw;margin-left:-1cqw">$${num(b.earn)}</h1><p style="margin-top:2cqw">${b.place > 0 ? `заработал, ${b.place}-е место` : 'заработал'}</p><div class="g"></div>`
  return S(bg('bg-stone.jpg', 'radial-gradient(circle at 50% 36%,#0f7a6fcc,#090d1100 42%),linear-gradient(#090d1100,#090d11cc)'),
    `${head}<p style="font-size:5.4cqw;margin-top:2cqw">${esc(b.name)}</p><p class="dim" style="margin-top:1cqw">${f ? `Финал ${b.final[0]}:${b.final[1]} против ${esc(f.replace(/^Final /, ''))}. ` : ''}${wins(b.w)} и ${loss(b.l)}${top ? `, заработал $${num(b.earn)}` : ''}.${b.wins > 1 ? ` Всего титулов за год: ${b.wins}.` : ''}</p><div class="g"></div>${b.five.length > 1 ? `<div class="panel">${b.team ? `<p style="margin-bottom:3cqw">${name(b.team, 8, 70)}</p>` : ''}${team(b.five)}</div>` : ''}`)
}
function cash(r) {
  const p = r.pay, sum = l => l.reduce((s, [n, usd]) => s + n * usd, 0), how = (l, f) => l.map(([n, usd]) => `${f(n)} по $${usd}`).join(', ')
  const rows = [...(p.win ? [[sum(p.win), 'Победы', how(p.win, n => n), '#2bffe8'], [sum(p.lose), 'Поражения', how(p.lose, n => n), '#ff5a47']] : [[p.games, 'Сыгранные матчи', p.big === 2 ? 'победа $20, поражение $10' : 'победа $10, поражение $5' + (p.big ? ', в супермиксерах вдвое больше' : ''), '#2bffe8']]), [p.prize, 'Призовые', 'за места в топ-3', '#ffc64a'], [p.night, 'Ночные серии', 'за ночные игры подряд', '#8f9bff']].filter(x => x[0] > 0)
  const top = Math.max(...p.by.map(x => x[1])), best = p.by.find(x => x[1] === top)
  return S(bg('bg-stone.jpg', 'radial-gradient(circle at 50% 8%,#0f7a6faa,#090d1100 48%),linear-gradient(#090d1100,#090d11aa)'),
    `<h2>Ты заработал</h2><b class="a" id="sum" style="font-size:33cqw;margin:2cqw 0 0 -1cqw">$${num(r.earn)}</b><div class="g"></div><div class="split">${rows.map(x => `<i style="flex:${x[0]};background:${x[3]}"></i>`).join('')}</div><div class="pay">${rows.map(x => `<div><i style="background:${x[3]}"></i><p>${x[1]}<br><span class="dim sm">${x[2]}</span></p><b>$${num(x[0])}</b></div>`).join('')}</div><div class="g"></div>${p.by.length > 1 ? `<div class="cols">${p.by.map((x, i) => `<i style="--i:${i};height:${Math.max(3, x[1] / top * 100)}%${x === best ? ';background:var(--a)' : ''}"></i>`).join('')}</div><p class="sm dim" style="margin-top:2cqw">По турнирам. Больше всего: ${esc(best[0])}, $${num(top)}</p><div class="g"></div>` : ''}<p class="sm panel" style="padding:3cqw 4cqw">Хайлайты мы не считали. Розыгрыши и бонусы за друзей тоже.${p.sub ? ` И ещё ${games(p.sub)} на замене в супермиксере: кому за них заплатили, неизвестно.` : ''}</p>`)
}
function heroes(r) {
  const l = r.heroes, few = r.hg < r.w + r.l
  return S(bg('bg-dire.jpg', dark('b0', 'f5')),
    `<h2>${l.length === 5 ? 'Твоя пятёрка' : 'Твои герои'}</h2><p class="dim" style="margin:2cqw 0 5cqw">Кого брал чаще всего и сколько выигрывал</p><div style="display:grid;gap:2.4cqw">${l.map(([h, g, w], i) => `<div class="hero" style="--k:${i}"><img src="${pic(h)}" alt=""><span>${name(hero(h), 7.4, 33)}<small class="dim" style="font-size:3.8cqw">${games(g)}</small></span><b class="${w / g < .5 ? 'd' : 'a'}">${pct(w, g)}%</b><i style="width:${w / g * 100}%;${w / g < .5 ? 'background:var(--d)' : ''}"></i></div>`).join('')}</div><div class="g"></div><p class="sm dim">Всего ${r.hn} ${pl(r.hn, 'герой', 'героя', 'героев')}.${few ? ' Считаем с июля: раньше герои не записывались.' : ''}</p>`)
}
function main1(r) {
  const [h, g, w, k, d, a, tie] = r.hero, s = hero(h), key = H[h]?.[1], av = x => (x / g).toFixed(1), pn = pub ? pub.win + pub.lose : 0
  const box = (w, l, t) => `<div class="panel"><b class="${w < l ? 'd' : 'a'}" style="font-size:19cqw">${pct(w, w + l)}%</b><p class="sm">${t}<br><span class="dim">${wins(w)}, ${loss(l)}</span></p></div>`
  return S(bg('bg-stone.jpg', `radial-gradient(circle at 72% 32%,${C[key] || '#0f7a6f'}cc,#090d1100 52%),linear-gradient(#090d1100 40%,#090d11e6 66%)`),
    `<h2>Герой<br>года</h2><div class="g"></div>${`<h1 class="nm" style="font-size:${fit(s, 35, 88)}cqw;margin-left:-1cqw">${esc(s)}</h1>`}<p style="margin:1.6cqw 0 4cqw">Принёс ${wins(w)}${tie ? '' : ', больше любого другого героя'}</p><div class="cmp"${pn < 10 ? ' style="grid-template-columns:1fr"' : ''}>${box(w, g - w, 'в Mixer Cup')}${pn < 10 ? '' : box(pub.win, pub.lose, 'в рейтинге за год')}</div><div class="kda" style="margin-top:4cqw"><p class="sm"><b>${av(k)}</b>убийства</p><p class="sm"><b>${av(d)}</b>смерти</p><p class="sm"><b class="a">${av(a)}</b>помощи</p></div>`, `<img class="rub" src="/2026/h/${key}.webp" alt="">`)
}
function back(r) {
  const b = r.back, ga = b.ga, e = ga.length - 1, hi = Math.max(2500, ...ga), lo = Math.min(...ga), i = ga.indexOf(lo), X = i => i / e * 100, Y = v => 12 + (hi - v) / (hi - lo) * 76, zero = Y(0), line = ga.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L'), right = X(i) > 50
  return S(bg('bg-dire.jpg', dark('99', 'f5')),
    `<h2>Камбэк года</h2><p style="margin-top:2.4cqw">${esc(b.tour)}, ${day(b.t)}</p><div class="g"></div><div class="row sp">${name(b.team, 8.4, 58, 'a')}<p class="sm dim" style="flex:none">твоя команда</p></div><div style="margin:1.4cqw 0 4cqw">${five(b.us, b.h)}</div><div class="gr"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 ${zero}H100" stroke="#fff8" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/><path d="M0 ${zero}L${line}V${zero}Z" fill="#ff5a4740"/><path d="M${line}" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="M${X(i)} ${Y(lo)}h.01" stroke="#ff5a47" stroke-width="14" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg><em style="${right ? 'left' : 'right'}:0;bottom:${101 - zero}%" class="a pill">впереди вы</em><em style="${right ? 'left' : 'right'}:0;top:${zero + 1}%" class="d pill">впереди они</em><em class="late pill" style="${right ? `right:${104 - X(i)}%;text-align:right` : `left:${X(i) + 4}%`};bottom:0"><b class="d" style="font-size:11cqw">${Q}${num(lo)}</b><br>золота на ${i * 2}-й минуте</em></div><div class="row sp" style="margin-top:3cqw">${name(b.vs, 8.4, 64, 'd')}<p class="sm dim" style="flex:none">соперник</p></div><div style="margin-top:1.4cqw">${five(b.them)}</div><div class="g"></div><div class="tag" style="font-size:9cqw">Победа на ${b.min}-й минуте</div><p class="dim" style="margin-top:2.4cqw">Твой ${esc(hero(b.h))}: ${b.kda.join('/')}</p>`)
}
function run(r) {
  const x = r.run, rows = x.rows, cut = rows.length > 7 ? [...rows.slice(0, 3), null, ...rows.slice(-3)] : rows, hid = rows.slice(3, -3); let k = 0
  const cells = c => c > 6 ? (k += c, `<span class="a">${wins(c)}</span>`) : Array.from({length: c}, () => `<i style="--i:${k}">${++k}</i>`).join('')
  return S(bg('bg-radiant.jpg', dark('b8', 'f2')),
    `<div class="row" style="align-items:end;gap:4cqw"><b class="a" style="font-size:40cqw">${x.n}</b><h2 style="padding-bottom:3cqw">${pl(x.n, 'победа', 'победы', 'побед')}<br>подряд</h2></div><p style="margin-top:2cqw">${day(x.from) === day(x.to) ? `Всё за один день, ${day(x.from)}` : `С ${day(x.from)} по ${day(x.to)}`}</p><div class="g"></div><div class="run">${cut.map(y => { if (!y) { const c = hid.reduce((s, z) => s + z[1], 0); k += c; return `<div class="dim"><span>и ещё ${hid.length} ${pl(hid.length, 'соперник', 'соперника', 'соперников')}</span><span>${wins(c)}</span></div>` } return `<div><span class="nm">${esc(y[0])}</span><span style="white-space:nowrap;flex:none">${cells(y[1])}</span></div>` }).join('')}</div><div class="g"></div><div class="panel"><div class="row sp" style="margin-bottom:3cqw">${name(x.team, 8, 44)}<span class="dim sm" style="flex:none">${x.tn === x.n ? 'вся серия' : `${wins(x.tn)} из ${x.n}`}</span></div>${team(x.five)}</div>`)
}
function mate(r) {
  const m = r.mate, a = [...m.s], N = a.length; let h = 0, lo = 0, hi = 0
  const c = a.map(x => { h += x === 'W' ? 1 : -1; lo = Math.min(lo, h); hi = Math.max(hi, h); return h }), step = 81 / (N - 1), up = Math.min(step, 58 / (hi - lo || 1)), rad = Math.max(.7, Math.min(2.2, step * .62)), hh = (hi - lo) * up + 6
  const p = c.map((v, i) => [2.5 + i * step, hh - 3 - (v - lo) * up, a[i]]), w = a.filter(x => x === 'W').length, tail = m.s.match(/W*$/)[0].length, bestRun = Math.max(...m.s.split('L').map(x => x.length))
  const end = tail >= 4 ? `Последние ${tail} вы выиграли все.` : bestRun >= 4 ? `Самая длинная серия вместе: ${wins(bestRun)}.` : ''
  return S(bg('bg-stone.jpg', 'radial-gradient(circle at 50% 14%,#0f7a6f99,#090d1100 50%),linear-gradient(#090d1100,#090d11aa)'),
    `<h2 style="font-size:11.6cqw;white-space:nowrap">Лучший напарник</h2><div class="row" style="margin-top:4cqw;gap:0">${face(r.id, r.n, '--w:19cqw', 'me')}<div style="margin-left:-4cqw;flex:none">${face(m.id, m.n, '--w:19cqw;border:1cqw solid #090d11')}</div><div style="margin-left:4cqw">${name(m.n, 15, 46)}<p class="dim sm">${games(N)} вместе</p></div></div><div class="g"></div><div class="row sp" style="align-items:end"><p><b class="a" style="font-size:25cqw" id="w">${w}</b><br>${pl(w, 'победа', 'победы', 'побед')}</p><p style="text-align:right"><b class="d" style="font-size:25cqw" id="l">${N - w}</b><br>${pl(N - w, 'поражение', 'поражения', 'поражений')}</p></div><div class="g"></div><svg class="st" style="--n:${(3700 / N).toFixed(1)}ms;width:76cqw;flex:none;align-self:center;overflow:visible" viewBox="0 0 86 ${hh.toFixed(1)}"><path d="M${p.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L')}" fill="none" stroke="#ffffff40" stroke-width=".7"/>${p.map((q, i) => `<circle style="--i:${i}" cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${(q[2] === 'W' ? rad : rad * 1.25).toFixed(2)}" fill="${q[2] === 'W' ? '#2bffe8' : '#ff5a47'}"/>`).join('')}</svg><div class="row sp sm dim" style="margin-top:3cqw"><span>${day(m.from)}</span><span>${day(m.to)}</span></div><div class="g"></div><p class="sm">Одна точка, одна игра. ${end}</p>`)
}
const title = r => r.best.place === 1 ? 'Чемпион ' + r.best.name : r.best.place === 2 || r.best.place === 3 ? `${r.best.place}-е место, ${r.best.name}` : ''
const facts = r => [r.earn > 0 && ['$' + num(r.earn), 'заработал'], r.earn > 0 && [r.rank + '-й', 'по деньгам из ' + r.of], [String(r.w + r.l), pl(r.w + r.l, 'игра', 'игры', 'игр')], [pct(r.w, r.w + r.l) + '%', 'винрейт'], r.run && [String(r.run.n), pl(r.run.n, 'победа', 'победы', 'побед') + ' подряд'], r.hero && [pct(r.hero[2], r.hero[1]) + '%', 'на ' + hero(r.hero[0])]].filter(Boolean)
const duo = r => r.mate && `С ${r.mate.n} ${wins([...r.mate.s].filter(x => x === 'W').length)} из ${r.mate.s.length}`
function last(r) {
  const t = title(r)
  return S(bg('bg-radiant.jpg', 'linear-gradient(#090d1199,#090d11d9 40%,#090d11)'),
    `<div class="row" style="gap:4cqw">${face(r.id, r.n, '--w:22cqw', 'me')}<div>${name(r.n, 17, 58)}<p class="dim">Mixer Cup 2026</p></div></div>${t ? `<div class="tag" style="margin-top:6cqw;font-size:${fit(t, 8, 72)}cqw">${esc(t)}</div>` : ''}<div class="g"></div><div class="stat">${facts(r).map(([a, b], i) => `<p><b class="${i < 2 ? 'a' : ''}">${a}</b>${esc(b)}</p>`).join('')}</div><div class="g"></div>${r.mate ? `<div class="row" style="border-top:1px solid var(--l);padding-top:3cqw">${face(r.mate.id, r.mate.n, '--w:10cqw')}<p>${esc(duo(r))}</p></div>` : ''}<div style="flex:none;height:23.5cqw"></div>`)
}

// ---------- показ ----------
const main = $('main'), V = $('#v'), end = $('.end')
function show() {
  clearInterval(tm); V.innerHTML = `<div class="s">${L[n](me)}</div>`; faces(V)
  V.querySelectorAll('.c>*').forEach((e, i) => e.style.setProperty('--k', i))
  V.querySelectorAll('.rub').forEach(i => i.onerror = () => i.remove())
  $('.pr').innerHTML = L.map((_, i) => `<u class="${i <= n ? 'on' : ''}"></u>`).join(''); end.hidden = n < L.length - 1
  const w = $('#w'), l = $('#l'), sum = $('#sum')
  if (sum && !calm) { const t0 = performance.now(); sum.textContent = '$0'; tm = setInterval(() => { const k = Math.min(1, Math.max(0, (performance.now() - t0 - 200) / 1300)); sum.textContent = '$' + num(me.earn * (1 - (1 - k) ** 3)); if (k === 1) clearInterval(tm) }, 40) }
  if (w && !calm) { const s = me.mate.s, t0 = performance.now(), N = s.length; w.textContent = l.textContent = 0; tm = setInterval(() => { const i = Math.min(N, Math.max(0, Math.floor((performance.now() - t0 - 500) / (3700 / N)) + 1)), q = [...s.slice(0, i)].filter(x => x === 'W').length; w.textContent = q; l.textContent = i - q; if (i === N) clearInterval(tm) }, 50) }
}
const go = d => { const x = Math.min(L.length - 1, Math.max(0, n + d)); if (x !== n) { n = x; show() } }
async function open(id) {
  const b = document.activeElement; b?.blur?.(); $('#hint').textContent = 'Собираю твой год…'
  try {
    const [d] = await Promise.all([get(`/data/y26/${id[0]}.json`), ready()]); me = d[id]; if (!me) throw Error('нет игрока')
  } catch { $('#hint').textContent = 'Не получилось загрузить. Проверь интернет и нажми ещё раз.'; return }
  if (!store.get('me')) store.set('me', id)
  pub = null; const mine = me
  if (me.acc && me.hero) fetch(`https://api.opendota.com/api/players/${me.acc}/wl?hero_id=${me.hero[0]}&date=365&lobby_type=7`).then(r => r.ok ? r.json() : null).then(x => { if (x?.win >= 0 && me === mine) pub = x }).catch(() => {})
  L = [intro, year, best, me.pay && cash, me.heroes.length >= 3 && heroes, me.hero && main1, me.back && back, me.run && run, me.mate && mate, last].filter(Boolean); n = 0
  $('#ask').hidden = true; main.hidden = false; show(); main.focus({preventScroll: true})
  for (const f of ['bg-map.jpg', 'bg-stone.jpg', 'bg-dire.jpg', 'cup.webp', ...(me.hero ? [`h/${H[me.hero[0]]?.[1]}.webp`] : [])]) new Image().src = '/2026/' + f
}
main.onclick = e => {
  const a = e.target.closest('[data-a]')?.dataset.a
  if (a === 'share') return share(e.target); if (a === 'again') { n = 0; return show() } if (a === 'other') return ask(true)
  if (e.target.closest('.end')) return
  const r = main.getBoundingClientRect(); go(n && e.clientX - r.left < r.width * .25 ? -1 : 1)
}
addEventListener('keydown', e => { if (main.hidden || e.target.closest?.('button')) return; if (['ArrowRight', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1) } if (e.key === 'ArrowLeft') go(-1) })

// ---------- картинка для чата ----------
const load = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src })
async function draw(r) {
  const F = '"Sofia Sans Extra Condensed","Arial Narrow",sans-serif', G = '"Golos Text",system-ui,sans-serif', W = 1080, HH = 1350
  const [back, av] = await Promise.all([load('/2026/bg-radiant.jpg'), load('/api/avatar?id=' + encodeURIComponent(r.id)), document.fonts.load('italic 900 80px "Sofia Sans Extra Condensed"', 'Чемпион 2026'), document.fonts.load('500 30px "Golos Text"', 'игр')].map(p => p.catch?.(() => null) ?? p))
  const cv = Object.assign(document.createElement('canvas'), {width: W, height: HH}), x = cv.getContext('2d')
  x.fillStyle = '#090d11'; x.fillRect(0, 0, W, HH); if (back) x.drawImage(back, 0, 0, 720, 900, 0, 0, W, HH)
  const g = x.createLinearGradient(0, 0, 0, HH); g.addColorStop(0, '#090d1199'); g.addColorStop(.4, '#090d11d9'); g.addColorStop(1, '#090d11'); x.fillStyle = g; x.fillRect(0, 0, W, HH)
  const put = (t, X, Y, size, max, color = '#fff', font = 'italic 900', fam = F) => { x.fillStyle = color; do x.font = `${font} ${size}px ${fam}`; while (x.measureText(t).width > max && (size -= 2) > 20); x.fillText(t, X, Y); return x.measureText(t).width }
  x.save(); x.beginPath(); x.arc(185, 185, 105, 0, 7); x.fillStyle = '#1f3037'; x.fill(); x.lineWidth = 12; x.strokeStyle = '#2bffe8'; x.stroke(); x.clip()
  if (av) x.drawImage(av, 80, 80, 210, 210); else { x.textAlign = 'center'; put([...r.n.replace(/^[^\p{L}\p{N}]+/u, '')][0]?.toUpperCase() || '?', 185, 225, 130, 200, '#2bffe8') } x.restore()
  put(r.n, 330, 200, 150, 680); put('Mixer Cup 2026', 332, 262, 36, 600, '#c3d2d6', '500', G)
  const t = title(r); if (t) { x.font = `italic 900 76px ${F}`; let s = 76; while (x.measureText(t.toUpperCase()).width > 820) x.font = `italic 900 ${--s}px ${F}`; const w = x.measureText(t.toUpperCase()).width; x.fillStyle = '#2bffe8'; x.beginPath(); x.moveTo(104, 345); x.lineTo(80 + w + 90, 345); x.lineTo(80 + w + 66, 445); x.lineTo(80, 445); x.fill(); put(t.toUpperCase(), 124, 420, s, 860, '#06201d') }
  facts(r).forEach(([a, b], i) => { const X = i % 2 ? 580 : 80, Y = 610 + (i >> 1) * 200; put(a, X, Y, 150, 430, i < 2 ? '#2bffe8' : '#fff'); put(b, X, Y + 48, 36, 430, '#fff', '500', G) })
  if (r.mate) put(duo(r), 80, 1175, 40, 920, '#fff', '500', G)
  x.fillStyle = '#ffffff30'; x.fillRect(80, 1220, 920, 2); put('Узнай свой год: mixer.jauap.fun/2026', 80, 1285, 40, 920, '#2bffe8', '600', G)
  return cv
}
async function share(b) {
  const was = b.textContent; b.disabled = true; b.textContent = 'Рисую…'
  try {
    const cv = await draw(me), blob = await new Promise((ok, no) => cv.toBlob(x => x ? ok(x) : no(Error('blob')), 'image/png')), file = new File([blob], 'mixer-2026.png', {type: 'image/png'})
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({files: [file]})) try { await navigator.share({files: [file]}); return } catch (e) { if (e.name === 'AbortError') return }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mixer-2026.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  } catch { b.textContent = 'Не вышло, попробуй ещё раз'; setTimeout(() => b.textContent = was, 2500); return } finally { b.disabled = false; if (b.textContent === 'Рисую…') b.textContent = was }
}

// ---------- кто ты ----------
const low = s => String(s || '').toLowerCase().replace(/ё/g, 'е')
const row = ([id, s, , g], cls = '') => `<button class="${cls}" data-id="${esc(id)}">${face(id, s)}<span>${esc(s)}</span><small>${games(g)}</small></button>`
let wait
function find() {
  const q = low($('#nick').value.trim()), out = $('#list'); clearTimeout(wait)
  if (!q) { out.innerHTML = ''; return }
  const hit = list.map(x => { const a = low(x[1]), b = low(x[2]), i = a.indexOf(q), j = b ? b.indexOf(q) : -1; return i < 0 && j < 0 ? null : [a === q || b === q ? 0 : i === 0 || j === 0 ? 1 : 2, x] }).filter(Boolean).sort((a, b) => a[0] - b[0] || b[1][3] - a[1][3]).slice(0, 8)
  out.innerHTML = hit.length ? hit.map(x => row(x[1])).join('') : list.length ? '<p>Такого ника нет. Попробуй другую часть ника, как он написан в Mixer Cup. Здесь только те, кто сыграл хотя бы одну игру в 2026 году.</p>' : '<p>Загружаю игроков…</p>'
  wait = setTimeout(() => faces(out), 350)
}
function ask(fresh) {
  clearInterval(tm); main.hidden = true; $('#ask').hidden = false; $('#nick').value = ''; $('#list').innerHTML = ''; $('#hint').textContent = 'Найди свой ник, и покажу твой год в Mixer Cup.'
  const x = !fresh && list.find(x => x[0] === store.get('me')), k = $('#known'); k.hidden = !x; $('#seek').hidden = !!x
  if (x) { $('#hint').textContent = 'Это ты?'; k.innerHTML = row(x, 'big') + '<button class="lnk" data-no>Нет, я другой игрок</button>'; faces(k) } else if (matchMedia('(pointer:fine)').matches) $('#nick').focus()
}
$('#ask').onclick = e => { const b = e.target.closest('button'); if (b?.dataset.id) open(b.dataset.id); else if (b && 'no' in b.dataset) ask(true) }
$('#nick').oninput = find
$('#nick').onkeydown = e => { if (e.key === 'Enter') $('#list button')?.click() }
let job
const ready = () => job ??= Promise.all([get('/data/y26/heroes.json').then(x => H = x), get('/2026/h/colors.json').then(x => C = x, () => {})]).catch(e => { job = null; throw e })
ready().catch(() => {})
get('/data/y26/list.json').then(x => { list = x; if ($('#nick').value) find(); else ask() }, () => $('#hint').textContent = 'Не получилось загрузить список игроков. Обнови страницу.')

// Шрифты догружаются сами и не держат страницу, если Google недоступен.
document.head.append(Object.assign(document.createElement('link'), {rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:ital,wght@1,800;1,900&family=Golos+Text:wght@400;500;600&display=swap'}))
