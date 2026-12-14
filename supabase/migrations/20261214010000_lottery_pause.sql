-- 抽獎暫停開關
--
-- 營運要暫停所有抽獎(增加獎項期間),但已抽中的獎品照常可以兌換。
--
-- 為什麼放在資料庫,不只改畫面:
--   抽獎入口有四個(轉盤 game.html、主 App 轉盤、LINE「兌換/抽獎」卡片、
--   首檢送的免費抽獎提示),只藏按鈕的話,舊頁面快取或 LINE 裡舊的確認卡
--   照樣按得下去。由 rpc_draw_lottery 第一行擋掉,所有入口一次關閉。
--
-- 恢復抽獎(不用部署):
--   update public.sb_lottery_control set paused = false;
--
-- 免費抽獎券(首檢送的)暫停期間照發照留,恢復後可以用,不會消失。

create table if not exists public.sb_lottery_control (
  id             boolean primary key default true check (id),  -- 只會有一列
  paused         boolean not null default false,
  paused_message text    not null default '增加獎項中⋯',
  updated_at     timestamptz not null default now()
);

-- 只給 security definer 的函式讀,前端不直接碰這張表
alter table public.sb_lottery_control enable row level security;
revoke all on public.sb_lottery_control from anon, authenticated;

insert into public.sb_lottery_control (id, paused) values (true, true)
on conflict (id) do update set paused = true, updated_at = now();

-- ① 狀態多回 paused / paused_message,前端據此改顯示
create or replace function public.rpc_my_lottery_status(p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_me uuid; v_ctl sb_lottery_control%rowtype;
begin
  v_me := resolve_user_id(p_user_id);
  select * into v_ctl from sb_lottery_control where id;
  return jsonb_build_object(
    'paused', coalesce(v_ctl.paused, false),
    'paused_message', coalesce(v_ctl.paused_message, '增加獎項中⋯'),
    'free_tickets', (select count(*) from sb_lottery_tickets
                      where user_id = v_me and used_at is null),
    'cost', rule_points('lottery_draw'),
    'points', (select coalesce(points, 0) from sb_users where id = v_me),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'name', name, 'description', description,
               'stock', stock, 'weight', weight) order by sort, id)
        from sb_lottery_prizes where active and stock > 0), '[]'::jsonb)
  );
end $function$;

-- ② 抽獎第一行就擋:暫停中不扣點、不用券、不動庫存
create or replace function public.rpc_draw_lottery(p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid; v_cost integer; v_bal integer; v_ticket uuid;
  v_total bigint; v_roll bigint; v_acc bigint := 0;
  v_prize sb_lottery_prizes%rowtype; v_draw_id uuid; v_free boolean := false;
  v_ctl sb_lottery_control%rowtype;
begin
  v_me   := resolve_user_id(p_user_id);

  select * into v_ctl from sb_lottery_control where id;
  if coalesce(v_ctl.paused, false) then
    return jsonb_build_object('ok', false, 'error', 'paused',
                              'message', coalesce(v_ctl.paused_message, '增加獎項中⋯'));
  end if;

  v_cost := rule_points('lottery_draw');

  select points into v_bal from sb_users where id = v_me for update;

  select id into v_ticket
    from sb_lottery_tickets
   where user_id = v_me and used_at is null
   order by granted_at
   for update skip locked
   limit 1;

  if v_ticket is not null then
    v_free := true;
    v_cost := 0;
  elsif coalesce(v_bal, 0) < v_cost then
    return jsonb_build_object('ok', false, 'error', 'insufficient',
      'balance', coalesce(v_bal, 0), 'need', v_cost,
      'message', format('積點不足,抽一次要 %s 點', v_cost));
  end if;

  select coalesce(sum(stock), 0) into v_total
    from sb_lottery_prizes where active and stock > 0;
  if v_total = 0 then
    return jsonb_build_object('ok', false, 'error', 'no_prize',
                              'message', '獎品都被抽完了,晚點再來');
  end if;

  v_roll := floor(random() * v_total)::bigint;

  for v_prize in
    select * from sb_lottery_prizes
     where active and stock > 0 order by sort, id
  loop
    v_acc := v_acc + v_prize.stock;
    if v_roll < v_acc then exit; end if;
  end loop;

  update sb_lottery_prizes set stock = stock - 1
   where id = v_prize.id and stock > 0;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'race_lost',
                              'message', '手速差一點,再抽一次');
  end if;

  if not v_free then
    insert into sb_point_ledger(user_id, delta, reason, ref_type, month_key, note)
    values (v_me, -v_cost, 'lottery_draw', 'lottery', month_key_of(now()),
            format('抽中 %s', v_prize.name));
    update sb_users set points = points - v_cost where id = v_me;
  end if;

  insert into sb_lottery_draws(user_id, prize_id, prize_name, cost_points)
  values (v_me, v_prize.id, v_prize.name, v_cost)
  returning id into v_draw_id;

  if v_free then
    update sb_lottery_tickets
       set used_at = now(), draw_id = v_draw_id
     where id = v_ticket;
  end if;

  return jsonb_build_object('ok', true, 'draw_id', v_draw_id,
    'prize_name', v_prize.name, 'prize_image', v_prize.image_url,
    'won', v_prize.is_win,
    'points_spent', v_cost, 'used_free_ticket', v_free,
    'free_tickets', (select count(*) from sb_lottery_tickets
                      where user_id = v_me and used_at is null),
    'balance', (select points from sb_users where id = v_me));
end $function$;
