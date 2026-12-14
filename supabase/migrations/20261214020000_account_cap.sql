-- 使用人數上限:100 人,超過的人不提供任何服務
--
-- 算法:有效帳號數 = sb_users 中沒有被合併(merged_into is null)的帳號,
--       LINE 與舊的網頁 / Google 註冊一起算 —— 只算 LINE 的話,
--       網頁用 Google 註冊就繞過了上限。
--       2026-12-14 套用時:56 個(LINE 44 + 舊網頁 12),還剩 44 個名額。
--
-- 擋在「建帳號」這一關:超過上限的人永遠拿不到帳號,
-- 也就沒有檢測(analyze 要帳號的 JWT)、沒有推播、沒有免費次數。
--   · Edge Function(LINE webhook、liff-auth)先問 rpc_account_capacity,
--     滿了就只回 full_message,不建帳號
--   · 下面的 trigger 是最後一道:任何路徑(包括網頁 Google 註冊)
--     在滿額時新增 sb_users 都會失敗,錯誤訊息就是 full_message
--   · 已經有帳號的人不受影響
--
-- 調整上限(不用部署):
--   update public.sb_service_limit set max_accounts = 200, updated_at = now();
--   之後超額的人下一次互動就會自動拿到帳號。

create table if not exists public.sb_service_limit (
  id           boolean primary key default true check (id),  -- 只會有一列
  max_accounts integer not null default 100 check (max_accounts > 0),
  full_message text    not null default '已超出使用人數，請接洽服務人員',
  updated_at   timestamptz not null default now()
);

alter table public.sb_service_limit enable row level security;
revoke all on public.sb_service_limit from anon, authenticated;

insert into public.sb_service_limit (id) values (true) on conflict (id) do nothing;

-- 已滿?回傳 full_message,沒滿回 null
create or replace function public.account_capacity_full_message()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when (select count(*) from sb_users where merged_into is null)
         >= coalesce((select max_accounts from sb_service_limit where id), 100)
    then coalesce((select full_message from sb_service_limit where id),
                  '已超出使用人數，請接洽服務人員')
  end
$function$;

-- 給 Edge Function 用:這個 LINE 身分能不能使用服務
--   已經有帳號 → ok
--   沒帳號、名額未滿 → ok(呼叫端會接著建帳號)
--   沒帳號、名額已滿 → ok=false + message
create or replace function public.rpc_account_capacity(p_line_user_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_msg text;
begin
  if p_line_user_id is not null
     and exists (select 1 from sb_users where line_user_id = p_line_user_id) then
    return jsonb_build_object('ok', true);
  end if;
  v_msg := account_capacity_full_message();
  if v_msg is not null then
    return jsonb_build_object('ok', false, 'error', 'capacity_full', 'message', v_msg);
  end if;
  return jsonb_build_object('ok', true);
end $function$;

revoke all on function public.account_capacity_full_message() from public, anon, authenticated;
revoke all on function public.rpc_account_capacity(text) from public, anon, authenticated;
grant execute on function public.rpc_account_capacity(text) to service_role;

-- 最後一道:滿額時任何路徑都建不了新帳號。
-- advisory lock 讓同時註冊的人排隊,不會兩個人同時看到 99 而一起進來。
create or replace function public.tg_sb_users_capacity_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_msg text;
begin
  if new.merged_into is not null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('sb_users_capacity', 0));
  v_msg := account_capacity_full_message();
  if v_msg is not null then
    raise exception '%', v_msg using errcode = 'P0001', hint = 'capacity_full';
  end if;
  return new;
end $function$;

drop trigger if exists trg_sb_users_capacity_guard on public.sb_users;
create trigger trg_sb_users_capacity_guard
  before insert on public.sb_users
  for each row execute function public.tg_sb_users_capacity_guard();
