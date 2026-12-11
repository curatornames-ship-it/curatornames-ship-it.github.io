-- «Большой чек»: схема базы для Supabase.
-- Выполните целиком в Supabase → SQL Editor → New query → Run.
--
-- Доступ к таблицам закрыт полностью. Сайт работает только через функции
-- register, my_stats, submit_receipt и leaderboard: они проверяют PIN-код,
-- сами разбирают QR-строку и не отдают чужие номера телефонов.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- таблицы

create table if not exists public.players (
  id              bigint generated always as identity primary key,
  phone           text        not null unique check (phone ~ '^\+7[0-9]{10}$'),
  name            text        not null check (char_length(name) between 2 and 30),
  pin_hash        text        not null,
  failed_attempts int         not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now()
);

create table if not exists public.receipts (
  id           bigint generated always as identity primary key,
  player_id    bigint      not null references public.players(id) on delete cascade,
  amount_kop   int         not null check (amount_kop > 0),
  receipt_time timestamp   not null,          -- время на чеке, по часам магазина
  fn           text        not null,          -- фискальный накопитель
  fd           text        not null,          -- номер документа (параметр i)
  fp           text        not null,          -- фискальный признак
  raw          text        not null,          -- строка из QR как есть
  created_at   timestamptz not null default now(),
  unique (fn, fd, fp)                          -- один чек можно сдать только один раз
);

create index if not exists receipts_player_idx on public.receipts (player_id, amount_kop desc);

alter table public.players  enable row level security;
alter table public.receipts enable row level security;
-- Политик нет намеренно: напрямую из браузера таблицы не читаются и не пишутся.
revoke all on public.players, public.receipts from anon, authenticated;

-- ------------------------------------------------------- внутренние функции

create or replace function public.qr_param(p_raw text, p_key text)
returns text language sql immutable as $$
  select substring(p_raw from ('(?:^|[?&])' || p_key || '=([^&[:space:]]*)'))
$$;

-- Проверка телефона и PIN. После 5 неверных попыток подряд — блокировка на 10 минут.
-- Возвращает код ошибки, а не бросает исключение, иначе счётчик попыток откатился бы.
create or replace function public.auth_player(p_phone text, p_pin text, out pid bigint, out err text)
language plpgsql security definer set search_path = public, extensions as $$
declare r public.players%rowtype;
begin
  select * into r from public.players where phone = coalesce(p_phone, '');
  if not found then err := 'bad_credentials'; return; end if;

  if r.locked_until is not null and r.locked_until > now() then
    err := 'locked'; return;
  end if;

  if r.pin_hash = crypt(coalesce(p_pin, ''), r.pin_hash) then
    update public.players set failed_attempts = 0, locked_until = null where id = r.id;
    pid := r.id;
  else
    update public.players
       set failed_attempts = failed_attempts + 1,
           locked_until = case when failed_attempts + 1 >= 5 then now() + interval '10 minutes' end
     where id = r.id;
    err := 'bad_credentials';
  end if;
end $$;

revoke execute on function public.qr_param(text, text)          from public, anon, authenticated;
revoke execute on function public.auth_player(text, text)       from public, anon, authenticated;

-- --------------------------------------------------------- функции для сайта

create or replace function public.register(p_phone text, p_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
  if coalesce(p_phone, '') !~ '^\+7[0-9]{10}$'       then return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
  if coalesce(p_pin, '')   !~ '^[0-9]{4}$'           then return jsonb_build_object('ok', false, 'error', 'bad_pin');   end if;
  if char_length(v_name) not between 2 and 30        then return jsonb_build_object('ok', false, 'error', 'bad_name');  end if;

  insert into public.players (phone, name, pin_hash)
  values (p_phone, v_name, crypt(p_pin, gen_salt('bf')));

  return jsonb_build_object('ok', true, 'name', v_name);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'phone_taken');
end $$;

create or replace function public.my_stats(p_phone text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_pid bigint; v_err text; v_name text;
  v_best int; v_count int; v_rank int; v_total int; v_recent jsonb;
begin
  select pid, err into v_pid, v_err from public.auth_player(p_phone, p_pin);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;

  select name into v_name from public.players where id = v_pid;
  select max(amount_kop), count(*) into v_best, v_count from public.receipts where player_id = v_pid;

  if v_best is not null then
    select count(*) + 1 into v_rank
      from (select max(amount_kop) m from public.receipts group by player_id) x
     where x.m > v_best;
  end if;
  select count(distinct player_id) into v_total from public.receipts;

  select coalesce(jsonb_agg(jsonb_build_object('amount_kop', amount_kop, 'receipt_time', receipt_time)
                            order by created_at desc), '[]'::jsonb)
    into v_recent
    from (select * from public.receipts where player_id = v_pid order by created_at desc limit 10) t;

  return jsonb_build_object('ok', true, 'name', v_name, 'best_kop', v_best, 'receipts_count', v_count,
                            'rank', v_rank, 'total_players', v_total, 'recent', v_recent);
end $$;

-- Принимает строку из QR и сама достаёт из неё сумму, время и реквизиты чека.
-- Правила (сумма до 50 000 ₽, чек не старше 24 часов) можно поменять здесь.
create or replace function public.submit_receipt(p_phone text, p_pin text, p_raw text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_pid bigint; v_err text;
  v_raw text := left(btrim(coalesce(p_raw, '')), 1000);
  v_s text; v_t text; v_n text; v_fn text; v_fd text; v_fp text;
  v_kop int; v_time timestamp;
  v_now timestamp := (now() at time zone 'Europe/Moscow');
  v_new_id bigint; v_prev int; v_best int; v_rank int;
begin
  select pid, err into v_pid, v_err from public.auth_player(p_phone, p_pin);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;

  v_s  := public.qr_param(v_raw, 's');
  v_t  := regexp_replace(coalesce(public.qr_param(v_raw, 't'), ''), '[-:]|%3[Aa]', '', 'g');
  v_n  := public.qr_param(v_raw, 'n');
  v_fn := public.qr_param(v_raw, 'fn');
  v_fd := public.qr_param(v_raw, 'i');
  v_fp := public.qr_param(v_raw, 'fp');

  if coalesce(v_s,  '') !~ '^[0-9]{1,7}([.,][0-9]{1,2})?$'
     or v_t !~ '^[0-9]{8}T[0-9]{4}([0-9]{2})?$'
     or coalesce(v_fn, '') !~ '^[0-9]{16}$'
     or coalesce(v_fd, '') !~ '^[0-9]{1,10}$'
     or coalesce(v_fp, '') !~ '^[0-9]{1,10}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_receipt');
  end if;

  v_kop := round(replace(v_s, ',', '.')::numeric * 100)::int;
  if v_kop <= 0       then return jsonb_build_object('ok', false, 'error', 'bad_receipt'); end if;
  if v_kop > 5000000  then return jsonb_build_object('ok', false, 'error', 'too_big');     end if;
  if v_n is not null and v_n <> '1' then return jsonb_build_object('ok', false, 'error', 'not_a_sale'); end if;

  begin
    v_time := make_timestamp(substr(v_t, 1, 4)::int, substr(v_t, 5, 2)::int, substr(v_t, 7, 2)::int,
                             substr(v_t, 10, 2)::int, substr(v_t, 12, 2)::int, 0);
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_receipt');
  end;

  if v_time < v_now - interval '24 hours'  then return jsonb_build_object('ok', false, 'error', 'too_old');     end if;
  if v_time > v_now + interval '5 minutes' then return jsonb_build_object('ok', false, 'error', 'from_future'); end if;

  begin
    insert into public.receipts (player_id, amount_kop, receipt_time, fn, fd, fp, raw)
    values (v_pid, v_kop, v_time, v_fn, v_fd, v_fp, v_raw)
    returning id into v_new_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end;

  select max(amount_kop) into v_prev from public.receipts where player_id = v_pid and id <> v_new_id;
  select max(amount_kop) into v_best from public.receipts where player_id = v_pid;
  select count(*) + 1 into v_rank
    from (select max(amount_kop) m from public.receipts group by player_id) x
   where x.m > v_best;

  return jsonb_build_object('ok', true, 'amount_kop', v_kop, 'best_kop', v_best, 'rank', v_rank,
                            'is_record', v_prev is null or v_kop > v_prev);
end $$;

-- Рейтинг: один лучший чек на игрока, телефон показывается только последними четырьмя цифрами.
create or replace function public.leaderboard(p_limit int default 50)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.rank), '[]'::jsonb)
  from (
    select row_number() over (order by b.amount_kop desc, b.created_at asc) as rank,
           p.name,
           right(p.phone, 4)  as phone_tail,
           b.amount_kop,
           c.n                as receipts_count
      from (select distinct on (player_id) player_id, amount_kop, created_at
              from public.receipts
             order by player_id, amount_kop desc, created_at asc) b
      join public.players p on p.id = b.player_id
      join (select player_id, count(*) n from public.receipts group by player_id) c on c.player_id = b.player_id
     order by b.amount_kop desc, b.created_at asc
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ) t
$$;

grant execute on function public.register(text, text, text)       to anon, authenticated;
grant execute on function public.my_stats(text, text)             to anon, authenticated;
grant execute on function public.submit_receipt(text, text, text) to anon, authenticated;
grant execute on function public.leaderboard(int)                 to anon, authenticated;
