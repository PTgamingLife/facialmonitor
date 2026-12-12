-- 兌換碼:支援英數活動碼 + 到期時間,並新增限時活動碼 ILOVEMONGA
--
-- 為什麼:原本兌換碼只能是 7 位數字、而且永不過期。
-- 活動碼要讓「所有人各用一次、只在指定時間內有效」:
--   · 每人一次 —— 本來就有 sb_code_usages 的 UNIQUE(user_id, code) 擋
--   · 限時    —— 新增 expires_at,NULL = 永不過期(既有的碼行為不變)
--   · 英數    —— 新增 6–20 碼英數字;一律轉大寫比對,使用者大小寫打錯也能用
--
-- 函式簽章不變(text, uuid),CREATE OR REPLACE 會保留既有權限。

alter table public.sb_health_codes
  add column if not exists expires_at timestamptz;

comment on column public.sb_health_codes.expires_at is
  '到期時間;NULL = 永不過期。過期後兌換會回 expired。';

create or replace function public.rpc_redeem_health_code(p_code text, p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_me uuid; v_row sb_health_codes%rowtype;
begin
  v_me := resolve_user_id(p_user_id);
  p_code := upper(trim(coalesce(p_code, '')));

  if p_code !~ '^[0-9]{7}$' and p_code !~ '^[A-Z0-9]{6,20}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_code',
                              'message', '兌換碼格式不對');
  end if;

  select * into v_row from sb_health_codes where code = p_code;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid',
                              'message', '兌換碼無效');
  end if;

  if v_row.expires_at is not null and now() >= v_row.expires_at then
    return jsonb_build_object('ok', false, 'error', 'expired',
                              'message', '這個兌換碼已經過期了');
  end if;

  -- 用唯一鍵擋重複，不用先查再寫，避免同時送兩次各加一次次數
  begin
    insert into sb_code_usages(user_id, code, credits)
    values (v_me, p_code, coalesce(v_row.credits, 0));
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'used',
                              'message', '這個兌換碼你已經用過了');
  end;

  update sb_users
     set credits = coalesce(credits, 0) + coalesce(v_row.credits, 0)
   where id = v_me;

  return jsonb_build_object('ok', true,
    'credits_added', coalesce(v_row.credits, 0),
    'credits', (select credits from sb_users where id = v_me));
end $function$;

-- 限時活動碼:台北時間 2026-12-12 當天有效,每人 +1 次面診
insert into public.sb_health_codes (code, credits, expires_at)
values ('ILOVEMONGA', 1, '2026-12-13 00:00:00+08')
on conflict (code) do update
  set credits = excluded.credits, expires_at = excluded.expires_at;
