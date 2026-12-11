// Настройки сайта.
// Пока SUPABASE_URL и SUPABASE_ANON_KEY пустые, сайт работает в демо-режиме:
// данные лежат только в браузере и общего рейтинга нет.
// Anon-ключ публичный по замыслу Supabase: таблицы закрыты, доступ идёт только через функции из supabase/schema.sql.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://ekviyymtuyynwdbicccb.supabase.co',       // например: https://abcdefgh.supabase.co
  SUPABASE_ANON_KEY: 'sb_publishable_DhuZKlXkkWXse37ZtymnoQ_dA_9gUl7',  // Project Settings → API → anon / publishable key
  SHOP_NAME: 'ГАСТРОКОФЕЙНЯ СЕЙЧАСТЬЕ'
};
