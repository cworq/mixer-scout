// Разовая дозагрузка истории: один запрос на игрока вместо запроса на каждый матч.
// node tools/backfill.mjs load   скачать истории игроков в tools/cache/players
// node tools/backfill.mjs merge  собрать из них составы и дописать в store/matches-*.json
import fs from 'fs'
const S = 'store/', dir = 'tools/cache/players/', read = f => JSON.parse(fs.readFileSync(f)), sleep = ms => new Promise(r => setTimeout(r, ms))
const tours = fs.readdirSync(S).filter(f => f.startsWith('tour-')).map(f => read(S + f))
const accs = [...new Set(tours.flatMap(t => t.parts.filter(p => p.acc && (p.earn > 0 || p.w + p.l > 0)).map(p => p.acc)))]
fs.mkdirSync(dir, {recursive: true})
if (process.argv[2] === 'load') {
  const known = new Set(tours.flatMap(t => t.games.map(g => String(g.m)))), queue = accs.filter(a => !fs.existsSync(dir + a + '.json'))
  let slot = 0, ok = 0; const bad = []
  const worker = async () => {
    while (queue.length) {
      const a = queue.shift(); slot = Math.max(slot + 1250, Date.now()); await sleep(slot - Date.now())
      try {
        const r = await fetch(`https://api.opendota.com/api/players/${a}/matches?date=480&significant=0`, {signal: AbortSignal.timeout(40000)})
        if (r.status === 429) { if (Number(r.headers.get('x-rate-limit-remaining-day') ?? 1) <= 0) { console.log('дневной лимит'); return } queue.unshift(a); slot = Date.now() + 61000 - Date.now() % 60000; continue }
        if (!r.ok) throw Error(r.status)
        const rows = (await r.json()).filter(x => known.has(String(x.match_id))).map(x => [String(x.match_id), x.player_slot < 128 ? 0 : 1, x.hero_id, x.kills, x.deaths, x.assists, x.radiant_win ? 1 : 0, x.start_time, x.duration])
        fs.writeFileSync(dir + a + '.json', JSON.stringify(rows)); if (++ok % 50 === 0) console.log(ok, 'готово, осталось', queue.length)
      } catch (e) { bad.push([a, e.message]) }
    }
  }
  await Promise.all(Array.from({length: 10}, worker)); console.log('Игроки: +' + ok, 'не удалось:', bad.length, JSON.stringify(bad.slice(0, 5)))
} else {
  const M = new Map()
  for (const f of fs.readdirSync(dir)) for (const [m, s, h, k, d, as, rw, t, dur] of read(dir + f)) { if (!h) continue; const x = M.get(m) || {id: m, t, d: dur, rw, s: [null, null], pb: [], p: [], ga: null}; x.p.push({a: +f.slice(0, -5), s, h, k, d, as, nw: null, gpm: null, lane: null, g10: null}); M.set(m, x) }
  let full = 0, part = 0, none = 0
  for (const t of tours) {
    const file = S + `matches-${t.id}.json`, have = new Map(fs.existsSync(file) ? read(file).map(m => [m.id, m]) : [])
    for (const g of t.games) { if (!g.m || !g.w || have.get(String(g.m))?.p.length === 10) continue; const x = M.get(String(g.m)); if (!x) { none++; continue } x.p.sort((a, b) => a.s - b.s); have.set(x.id, x); x.p.length === 10 ? full++ : part++ }
    fs.writeFileSync(file, JSON.stringify([...have.values()].sort((a, b) => a.t - b.t)))
  }
  console.log('целиком', full, 'частично', part, 'нет совсем', none)
}
