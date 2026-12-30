import test from 'node:test'
import assert from 'node:assert/strict'
import {leftOf, parseStart, due, alertText, savedText, peopleText} from '../bot/logic.js'
const parts = (n, res = 15) => [...Array(n).fill({bidSize: '80.5'}), ...Array(res).fill({bidSize: '1.00'})]
const T = {id: 37, name: 'Mixer Cup #7'}
test('бот: резерв за $1 места не занимает', () => {
  assert.deepEqual(leftOf(T, parts(0)), {id: 37, name: T.name, caps: 24, places: 120})
  assert.deepEqual(leftOf(T, parts(19)), {id: 37, name: T.name, caps: 5, places: 101})
  assert.deepEqual(leftOf(T, parts(130)), {id: 37, name: T.name, caps: 0, places: 0})
})
test('бот: числа из ссылки', () => {
  assert.deepEqual(parseStart('/start c5p50'), {caps: 5, places: 50})
  assert.deepEqual(parseStart('/start@bot c0p50'), {caps: 0, places: 50})
  assert.deepEqual(parseStart('/start c999p999'), {caps: 23, places: 119})
  for (const x of ['/start', '/start c0p0', '/start c-1p5', 'c5p50', '/start c5p50; DROP', undefined]) assert.equal(parseStart(x), null)
})
test('бот: пишет один раз за турнир и снова на следующем', () => {
  const s = {caps: 5, places: 50, told_caps: 0, told_places: 0}
  assert.deepEqual(due(s, leftOf(T, parts(18))), {caps: false, places: false})
  assert.deepEqual(due(s, leftOf(T, parts(19))), {caps: true, places: false})
  assert.deepEqual(due({...s, told_caps: 37}, leftOf(T, parts(20))), {caps: false, places: false})
  assert.deepEqual(due({...s, told_caps: 37}, leftOf(T, parts(70))), {caps: false, places: true})
  assert.deepEqual(due({...s, told_caps: 37, told_places: 37}, leftOf({...T, id: 38}, parts(75))), {caps: true, places: true})
  assert.deepEqual(due({...s, caps: 0}, leftOf(T, parts(30))), {caps: false, places: false})
})
test('бот: тексты', () => {
  assert.equal(alertText(leftOf(T, parts(21)), {caps: true}, 61.234), 'Mixer Cup #7, редукцион\nМест капитанов осталось: 3 из 24.\nЦена сейчас: $61.23.')
  assert.match(savedText({caps: 0, places: 50}, null), /когда мест в составе останется 50\.\n\nСейчас набора нет/)
})
test('бот: список людей для хозяина', () => {
  assert.deepEqual(peopleText([]), ['Пока никто не подключён.'])
  const [t] = peopleText([{name: 'Иван', username: 'ivan', caps: 5, places: 0, at: Date.UTC(2026, 11, 25, 12)}, {name: '', caps: 0, places: 50}])
  assert.match(t, /Подключено: 2/); assert.match(t, /1\. Иван @ivan\nКапитаны: 5, места: выкл\. Настроил 25 декабря/); assert.match(t, /2\. Без имени\nКапитаны: выкл, места: 50$/)
})
