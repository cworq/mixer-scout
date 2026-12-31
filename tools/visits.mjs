// Сколько людей заходило на сайт и когда. Запуск: node tools/visits.mjs [часов, по умолчанию 3]
// Берёт журнал запросов Vercel (нужен вход: vercel login). Один адрес считаем одним человеком.
import {exec} from 'node:child_process'
const hours = Math.min(12, Math.max(1, Number(process.argv[2]) || 3)), step = hours <= 3 ? 15 : 60
const ask = path => new Promise((ok, no) => exec(`vercel metrics vercel.request.count --since ${hours}h --granularity 5m --limit 500 --group-by clientIp --group-by clientUserAgent --group-by asnName -q "requestPath:\\"${path}\\"" -q "requestHostname:\\"mixer.jauap.fun\\"" --json`, {maxBuffer: 1e9, timeout: 55000, cwd: new URL("..", import.meta.url)}, (e, out, err) => { try { const j = JSON.parse(out); if (!j.data) throw 0; ok(j) } catch { no(Error('Vercel не ответил: ' + (out + err).slice(0, 400))) } }))
const [main, year] = await Promise.all([ask('/'), ask('/2026')])
const bot = r => /rv:24\.0|bot|curl|headless|spider|crawl|preview|python|node|vercel/i.test(r.clientUserAgent) || /amazon|google|microsoft|digitalocean|fdcservers/i.test(r.asnName)
// Адрес, с которого шли проверки через curl, это этот компьютер.
const mine = new Set([...main.data, ...year.data].filter(r => /^curl/.test(r.clientUserAgent) && r.vercel_request_count_count).map(r => r.clientIp))
const slots = new Map(), all = {m: new Set(), y: new Set()}
for (const [k, d] of [['m', main], ['y', year]]) for (const r of d.data) {
  const at = Math.floor(Date.parse(r.timestamp) / 6e4 / step) * step * 6e4, s = slots.get(at) || slots.set(at, {m: new Set(), y: new Set()}).get(at)
  if (r.vercel_request_count_count && !bot(r) && !mine.has(r.clientIp)) { s[k].add(r.clientIp); all[k].add(r.clientIp) }
}
const time = t => new Date(t).toLocaleTimeString('ru', {hour: '2-digit', minute: '2-digit'})
console.log('Время   Главная  Итоги года')
for (const [t, s] of [...slots].sort((a, b) => a[0] - b[0])) console.log(time(t).padEnd(8) + String(s.m.size).padEnd(9) + String(s.y.size).padEnd(5) + '█'.repeat(Math.min(60, new Set([...s.m, ...s.y]).size)))
console.log(`Всего людей за ${hours} ч: ${new Set([...all.m, ...all.y]).size}, на главной ${all.m.size}, на итогах ${all.y.size}. Боты и этот компьютер не считаются.`)
