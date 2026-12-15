-- 使用人數上限改成「只算 LINE 的人」
--
-- 20261214020000_account_cap 原本算全部有效帳號(LINE 44 + 舊網頁 / Google 12 = 56)。
-- 營運決定只算 LINE:有綁 LINE 的有效帳號(line_user_id 有值、未合併)才計入,
-- 2026-12-15 時是 44 個,剩 56 個名額。
--
-- 連帶的行為:
--   · 沒有綁 LINE 的帳號(網頁 / Google 註冊)不計入,也不受上限限制
--   · 擋人只擋「要建的是 LINE 帳號」—— trigger 只在新帳號帶 line_user_id 時檢查
--   · 舊網頁帳號之後若合併 / 綁上 LINE,是 UPDATE 不是 INSERT,trigger 不擋;
--     它從那一刻起開始計入
-- rpc_account_capacity 與 Edge Function 都不用改:它們只問「滿了沒」,
-- 「怎麼算滿」全部在 account_capacity_full_message() 裡。

create or replace function public.account_capacity_full_message()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when (select count(*) from sb_users
           where merged_into is null and line_user_id is not null)
         >= coalesce((select max_accounts from sb_service_limit where id), 100)
    then coalesce((select full_message from sb_service_limit where id),
                  '已超出使用人數，請接洽服務人員')
  end
$function$;

create or replace function public.tg_sb_users_capacity_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_msg text;
begin
  -- 只算 LINE 的人:不帶 line_user_id 的新帳號不計入、不擋
  if new.merged_into is not null or new.line_user_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('sb_users_capacity', 0));
  v_msg := account_capacity_full_message();
  if v_msg is not null then
    raise exception '%', v_msg using errcode = 'P0001', hint = 'capacity_full';
  end if;
  return new;
end $function$;

-- create or replace 會保留原本的權限,這裡再寫一次只是讓檔案自己說清楚
revoke all on function public.account_capacity_full_message() from public, anon, authenticated;
