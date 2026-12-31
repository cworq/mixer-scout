# Миксер-скаут

Неофициальный помощник игрока Mixer Cup. Статический сайт без сборки, сервера и ключей.

- `public/`: сам сайт. `js/core.js` модель и расчёты, `js/data.js` загрузка, `js/app.js` страницы.
- Живые данные браузер берёт из `https://api.mixer-cup.gg` (GraphQL, без логина), драфты новых игр из OpenDota.
- `public/data/`: снимок для сайта (`hist.json` игры прошлых турниров, `wards/` варды по командам). `store/`: накопленные турниры, матчи и ход редукциона.
- `.github/workflows/update.yml` раз в 30 минут запускает сборщик в облаке и сохраняет новое, после чего Vercel сам выкладывает сайт.
- Супермиксеры: `prod-pari-api.cyberoracle.io` и `prod-winline-api.cyberoracle.io`, игроки сводятся по Steam.

Команды: `npm run dev` (http://localhost:4173), `npm test`,
`node tools/backtest.mjs` (точность прогноза матчей), `node tools/backtest-places.mjs` (честность шансов на топ-3).
- `api/avatar.js`: функция Vercel, отдаёт аватарку Mixer Cup для карточки игрока.

- `bot/`: Telegram-бот уведомлений о редукционе (Cloudflare Worker `mixer-bot`, база D1). Каждую минуту сам смотрит, сколько мест осталось. Выкладка: `npx wrangler deploy` в папке `bot`, ключ бота лежит только в секрете `BOT_TOKEN`.

## Итоги года

Страница `/2026` (`public/2026/`) спрашивает ник и показывает год игрока по экранам. Данные готовит `tools/year.mjs` после каждого сбора, до 15 января 2027 года, и кладёт в `public/data/y26/`. Арты героев года лежат в `public/2026/h/`.
