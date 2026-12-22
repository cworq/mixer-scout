// Дозагрузка вардов для матчей, скачанных до появления карты. node tools/wards.mjs [сколько]
import fs from 'fs'
import {wardsOf} from '../public/js/core.js'
const PATCH = Date.parse('2026-11-18T21:28:00Z') / 1000, LIMIT = +process.argv[2] || 3000, sleep = ms => new Promise(r => setTimeout(r, ms))
const files = fs.readdirSync('store').filter(f => f.startsWith('matches-')), data = new Map(files.map(f => [f, JSON.parse(fs.readFileSync('store/' + f))]))
const queue = [...data].flatMap(([f, l]) => l.filter(m => m.t > PATCH && m.w === undefined).map(m => ({f, m, n: 0}))).sort((a, b) => b.m.t - a.m.t).slice(0, LIMIT), dirty = new Set()
console.log('матчей с новой картой без вардов:', queue.length, JSON.stringify(Object.entries(queue.reduce((s, x) => (s[x.f] = (s[x.f] || 0) + 1, s), {}))))
const save = () => { for (const f of dirty) fs.writeFileSync('store/' + f, JSON.stringify(data.get(f))); dirty.clear() }
let slot = 0, ok = 0, empty = 0, bad = 0
const worker = async () => { while (queue.length) { const j = queue.shift(); slot = Math.max(slot + 1150, Date.now()); await sleep(slot - Date.now())
  try { const r = await fetch('https://api.opendota.com/api/matches/' + j.m.id, {signal: AbortSignal.timeout(40000)})
    if (r.status === 429) { if (+(r.headers.get('x-rate-limit-remaining-day') ?? 1) <= 0) { queue.length = 0; console.log('дневной лимит'); break } queue.unshift(j); slot = Date.now() + 61000 - Date.now() % 60000; continue }
    if (!r.ok) throw Error(r.status)
    j.m.w = wardsOf(await r.json()); j.m.w ? ok++ : empty++; dirty.add(j.f); if ((ok + empty) % 40 === 0) { save(); console.log(ok, 'готово, без разбора', empty, 'осталось', queue.length) }
  } catch (e) { if (++j.n < 3) queue.push(j); else bad++ } } }
await Promise.all(Array.from({length: 8}, worker)); save(); console.log('Варды:', ok, 'без разбора', empty, 'ошибок', bad)
