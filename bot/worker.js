// Бот уведомлений о редукционе. Живёт в Cloudflare: раз в минуту сам смотрит, сколько мест осталось.
import {leftOf, parseStart, due, alertText, savedText, HELP, SITE, OWNER, WHO, peopleText} from './logic.js'

// За один запуск бесплатный тариф даёт 50 запросов наружу. Кому не успели, напишем через минуту.
const BATCH = 40

async function mixer(env, query) {
  const r = await fetch(env.MIXER || 'https://api.mixer-cup.gg', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query}), signal: AbortSignal.timeout(20000)})
  const j = await r.json(); if (!r.ok || j.errors) throw Error('mixer ' + r.status); return j.data
}
async function state(env) {
  const {ongoingTournament: a, activeTournament: b} = await mixer(env, '{ongoingTournament{id name status} activeTournament{id name status}}')
  const t = [a, b].find(x => x?.status === 'REDUCTION'); if (!t) return null
  const d = await mixer(env, `{participantList(tournamentId:${Number(t.id)} first:2000){items{bidSize}} currentBid(tournamentId:${Number(t.id)}){currentBid}}`)
  return {...leftOf({...t, id: Number(t.id)}, d.participantList.items), price: Number(d.currentBid?.currentBid) || 0}
}
async function tg(env, method, body) {
  const r = await fetch(`${env.TG || 'https://api.telegram.org'}/bot${env.BOT_TOKEN}/${method}`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(10000)})
  const j = await r.json().catch(() => ({})); return {ok: !!j.ok, code: r.status, result: j.result, text: j.description || ''}
}
const say = (env, chat, text) => tg(env, 'sendMessage', {chat_id: chat, text, reply_markup: {inline_keyboard: [[{text: 'Открыть редукцион', url: SITE}]]}})
const nameOf = u => [u?.first_name, u?.last_name].filter(Boolean).join(' ')
// Хозяина узнаём по нику один раз и дальше помним по номеру: ник могут сменить и занять, номер нет.
async function isOwner(env, chat, username) {
  const a = await env.DB.prepare('SELECT chat FROM admin').first()
  if (a) return a.chat === chat
  if ((username || '').toLowerCase() !== OWNER) return false
  await env.DB.prepare('INSERT OR IGNORE INTO admin VALUES(1,?)').bind(chat).run()
  await tg(env, 'setMyCommands', {scope: {type: 'chat', chat_id: chat}, commands: [{command: 'users', description: 'Кто подключён'}, {command: 'status', description: 'Сколько мест осталось'}, {command: 'stop', description: 'Отключить уведомления'}]})
  await tg(env, 'sendMessage', {chat_id: chat, text: `Внизу появилась кнопка «${WHO}». Её видишь только ты: там все, кто подключил бота, и их настройки.`, reply_markup: {keyboard: [[{text: WHO}]], resize_keyboard: true, is_persistent: true}})
  return true
}
// Имена тех, кто подключился раньше, чем бот начал их записывать.
async function fillNames(env) {
  const {results} = await env.DB.prepare('SELECT chat FROM subs WHERE name IS NULL LIMIT 5').all()
  for (const {chat} of results) {
    const r = await tg(env, 'getChat', {chat_id: chat}); if (!r.ok && r.code !== 400 && r.code !== 403) continue
    await env.DB.prepare('UPDATE subs SET name=?,username=? WHERE chat=?').bind(nameOf(r.result), r.result?.username || null, chat).run()
    await isOwner(env, chat, r.result?.username)
  }
}
// Подпись, по которой узнаём, что запрос пришёл от Telegram.
async function hookKey(env) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hook:' + env.BOT_TOKEN))
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('')
}

async function onMessage(env, m) {
  const chat = m?.chat?.id, text = m?.text || ''
  if (!chat || m.chat.type !== 'private') return
  const owner = await isOwner(env, chat, m.from?.username)
  if (owner && (text === WHO || /^\/users\b/.test(text))) {
    const {results} = await env.DB.prepare('SELECT * FROM subs ORDER BY at IS NULL, at DESC').all()
    for (const t of peopleText(results)) await tg(env, 'sendMessage', {chat_id: chat, text: t, link_preview_options: {is_disabled: true}, reply_markup: {keyboard: [[{text: WHO}]], resize_keyboard: true, is_persistent: true}})
    return
  }
  if (/^\/stop\b/.test(text)) { await env.DB.prepare('DELETE FROM subs WHERE chat=?').bind(chat).run(); return say(env, chat, 'Отключил. Включить снова можно на сайте.') }
  const want = parseStart(text)
  if (want) {
    const left = await state(env).catch(() => undefined)
    // Порог уже пройден: скажем об этом в ответе, второй раз писать не будем.
    const d = left ? due({...want, told_caps: 0, told_places: 0}, left) : {}
    await env.DB.prepare('INSERT INTO subs(chat,caps,places,told_caps,told_places,name,username,at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(chat) DO UPDATE SET caps=excluded.caps,places=excluded.places,told_caps=excluded.told_caps,told_places=excluded.told_places,name=excluded.name,username=excluded.username,at=excluded.at')
      .bind(chat, want.caps, want.places, d.caps ? left.id : 0, d.places ? left.id : 0, nameOf(m.from), m.from?.username || null, Date.now()).run()
    const note = left === undefined ? savedText(want, null).replace('Сейчас набора нет. Начну следить, как только он откроется.', 'Mixer Cup сейчас не отвечает, проверю ещё раз через минуту.') : savedText(want, left)
    return say(env, chat, d.caps || d.places ? note + '\n\nЭто число уже достигнуто:\n' + alertText(left, d).split('\n').slice(1).join('\n') : note)
  }
  if (/^\/status\b/.test(text)) {
    const left = await state(env).catch(() => undefined)
    return say(env, chat, left === undefined ? 'Mixer Cup сейчас не отвечает. Попробуй через минуту.' : left ? alertText(left, {caps: true, places: true}, left.price) : 'Сейчас набора нет.')
  }
  return say(env, chat, HELP)
}

export async function check(env) {
  const left = await state(env).catch(() => undefined)
  await env.DB.prepare('INSERT INTO beat VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,note=excluded.note').bind(Date.now(), left === undefined ? 'Mixer Cup не ответил' : left ? `${left.name}: капитанов ${left.caps}, мест ${left.places}, цена ${left.price}` : 'набора нет').run()
  if (!left) return 0
  const {results} = await env.DB.prepare('SELECT * FROM subs WHERE (caps>0 AND told_caps<>?1 AND caps>=?2) OR (places>0 AND told_places<>?1 AND places>=?3) LIMIT ?4').bind(left.id, left.caps, left.places, BATCH).all()
  let sent = 0
  for (const s of results) {
    const d = due(s, left), r = await say(env, s.chat, alertText(left, d, left.price)).catch(() => ({ok: false, code: 0, text: ''}))
    if (r.ok) { sent++; await env.DB.prepare('UPDATE subs SET told_caps=?,told_places=? WHERE chat=?').bind(d.caps ? left.id : s.told_caps, d.places ? left.id : s.told_places, s.chat).run() }
    // Человек заблокировал бота или удалил аккаунт.
    else if (r.code === 403 || /chat not found/i.test(r.text)) await env.DB.prepare('DELETE FROM subs WHERE chat=?').bind(s.chat).run()
    else if (r.code === 429) break
  }
  return sent
}

export default {
  async scheduled(_, env) { await check(env); await fillNames(env) },
  async fetch(req, env) {
    const url = new URL(req.url)
    if (!env.BOT_TOKEN) return new Response('Нет ключа бота', {status: 503})
    if (url.pathname === '/hook' && req.method === 'POST') {
      if (req.headers.get('x-telegram-bot-api-secret-token') !== await hookKey(env)) return new Response('', {status: 403})
      // Telegram повторяет сообщение, пока не получит 200, поэтому на сбой тоже отвечаем 200.
      try { await onMessage(env, (await req.json()).message) } catch (e) { console.error(e.message) }
      return new Response('ok')
    }
    // Подключает бота к этому адресу. Вызывать можно сколько угодно раз: результат всегда один и тот же.
    if (url.pathname === '/setup' && req.method === 'POST') {
      const hook = await tg(env, 'setWebhook', {url: url.origin + '/hook', secret_token: await hookKey(env), allowed_updates: ['message']})
      await tg(env, 'setMyCommands', {commands: [{command: 'status', description: 'Сколько мест осталось'}, {command: 'stop', description: 'Отключить уведомления'}]})
      const bot = await tg(env, 'getMe', {})
      return Response.json({ok: hook.ok, bot: bot.result?.username, why: hook.ok ? undefined : hook.text})
    }
    const b = await env.DB.prepare('SELECT * FROM beat WHERE id=1').first().catch(() => null)
    return new Response(b ? `Последняя проверка ${Math.round((Date.now() - b.at) / 1000)} с назад. ${b.note}` : 'Проверок ещё не было', {headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'}})
  },
}
