// Аватарка для карточки. Хранилище Mixer Cup не разрешает чужим сайтам вставлять фото в картинку,
// поэтому карточка берёт его через нас. Пропускаем только аватарки Mixer Cup, другие адреса нельзя.
const OK = /^https:\/\/s3\.eu-central-1\.amazonaws\.com\/avulus-mixercup-media-prod\/images\/avatars\/\d{17}\.(jpg|jpeg|png|webp)\?/
export async function GET(request) {
  const u = new URL(request.url).searchParams.get('u') || ''
  if (!OK.test(u)) return new Response('Нельзя', {status: 400})
  try {
    const r = await fetch(u, {redirect: 'error', signal: AbortSignal.timeout(8000)}), type = r.headers.get('content-type') || ''
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type) || +r.headers.get('content-length') > 2e6) return new Response('Нет фото', {status: 404})
    return new Response(await r.arrayBuffer(), {headers: {'content-type': type, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff'}})
  } catch { return new Response('Нет фото', {status: 502}) }
}
