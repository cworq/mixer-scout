// Всё, что можно проверить без Telegram и базы.
import {SLOTS, isReserve} from '../public/js/core.js'
export const CAPS = 24, SITE = 'https://mixer.jauap.fun/#/reduction'

// Сколько мест осталось. Считаем так же, как страница «Редукцион»: ставка $1 это резерв, места она не занимает.
export function leftOf(tour, parts) {
  const n = parts.filter(p => !isReserve({bid: Number(p.bidSize)})).length
  return {id: tour.id, name: tour.name, caps: Math.max(0, CAPS - n), places: Math.max(0, SLOTS - n)}
}
// Настройки приходят с сайта внутри ссылки: c5p50 значит «5 капитанов и 50 мест», 0 выключает.
export function parseStart(text) {
  const m = /^\/start(?:@\w+)?\s+c(\d{1,3})p(\d{1,3})\s*$/.exec(text || '')
  if (!m) return null
  const caps = Math.min(CAPS - 1, +m[1]), places = Math.min(SLOTS - 1, +m[2])
  return caps || places ? {caps, places} : null
}
export const due = (sub, left) => ({
  caps: sub.caps > 0 && sub.told_caps !== left.id && left.caps <= sub.caps,
  places: sub.places > 0 && sub.told_places !== left.id && left.places <= sub.places,
})
const lines = (left, d) => [
  d.caps && (left.caps ? `Мест капитанов осталось: ${left.caps} из ${CAPS}.` : 'Места капитанов закончились.'),
  d.places && (left.places ? `Мест в составе осталось: ${left.places} из ${SLOTS}.` : 'Места в составе закончились.'),
].filter(Boolean)
export const alertText = (left, d, price) => [`${left.name}, редукцион`, ...lines(left, d), price && `Цена сейчас: $${price.toFixed(2)}.`].filter(Boolean).join('\n')
export function savedText(sub, left) {
  const want = [sub.caps && `мест капитанов останется ${sub.caps}`, sub.places && `мест в составе останется ${sub.places}`].filter(Boolean).join(' и когда ')
  const now = left ? `${left.name}, сейчас осталось:\nкапитанов ${left.caps} из ${CAPS}, всего мест ${left.places} из ${SLOTS}.` : 'Сейчас набора нет. Начну следить, как только он откроется.'
  return `Готово. Напишу, когда ${want}.\n\n${now}\n\nНа следующих турнирах уведомления придут сами.\nПоменять числа можно на сайте. Отключить: /stop`
}
export const HELP = 'Я пишу, когда в редукционе Mixer Cup остаётся мало мест.\n\nВыбери числа на сайте и нажми там «Подключить Telegram».\n\n/status покажет, сколько мест осталось\n/stop отключит уведомления'

// ---------- только для хозяина бота ----------
export const OWNER = 'takcoma', WHO = '👥 Кто подключён'
const date = at => new Date(at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', timeZone: 'Asia/Almaty'})
// Список людей и их настроек. Telegram не принимает больше 4096 знаков, поэтому длинный список режем на части.
export function peopleText(subs) {
  if (!subs.length) return ['Пока никто не подключён.']
  const rows = subs.map((x, i) => `${i + 1}. ${(x.name || 'Без имени').slice(0, 60)}${x.username ? ' @' + x.username : ''}\nКапитаны: ${x.caps || 'выкл'}, места: ${x.places || 'выкл'}${x.at ? '. Настроил ' + date(x.at) : ''}`)
  const out = [`Подключено: ${subs.length}\nЧисла: при скольких оставшихся местах написать.`]
  for (const r of rows) if ((out.at(-1) + '\n\n' + r).length > 3900) out.push(r); else out[out.length - 1] += '\n\n' + r
  return out
}
