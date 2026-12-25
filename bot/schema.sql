-- told_*: номер турнира, о котором уже написали. Новый турнир сам включает уведомления снова.
CREATE TABLE IF NOT EXISTS subs (chat INTEGER PRIMARY KEY, caps INTEGER NOT NULL, places INTEGER NOT NULL, told_caps INTEGER NOT NULL DEFAULT 0, told_places INTEGER NOT NULL DEFAULT 0);
-- Последняя проверка: по ней видно, что бот жив.
CREATE TABLE IF NOT EXISTS beat (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, note TEXT NOT NULL);
