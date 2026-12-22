// Аватарка для карточки. Хранилище Mixer Cup не разрешает чужим сайтам вставлять фото в картинку,
// поэтому карточка берёт его через нас. Ссылки живут около часа, так что каждый раз спрашиваем свежую по id игрока.
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const no = (status, text) => new Response(text, {status, headers: {'cache-control': 'no-store'}})
export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id') || ''
  if (!ID.test(id) || [...new URL(request.url).searchParams].length !== 1) return no(400, 'Нужен id игрока')
  try {
    const q = await fetch('https://api.mixer-cup.gg', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query: `{player(id:"${id}"){steamAvatar}}`}), signal: AbortSignal.timeout(6000)})
    const u = (await q.json()).data?.player?.steamAvatar
    if (!u || !/^https:\/\/[a-z0-9.-]+\.amazonaws\.com\//.test(u)) return no(404, 'Нет фото')
    const r = await fetch(u, {signal: AbortSignal.timeout(6000)}), type = r.headers.get('content-type') || ''
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return no(404, 'Нет фото')
    const body = await r.arrayBuffer(); if (body.byteLength > 2e6) return no(404, 'Нет фото')
    return new Response(body, {headers: {'content-type': type, 'cache-control': 'public, max-age=3600, s-maxage=86400', 'x-content-type-options': 'nosniff'}})
  } catch { return no(502, 'Нет фото') }
}
