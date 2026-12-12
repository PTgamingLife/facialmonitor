-- 計分改版 v5:總分改用換算曲線,一般人落在 75 左右
--
-- 單項分數(AI 給的 1-10)完全不變,只改「單項平均 → 0-100」的換算,
-- 細節與節點見 analyze/score.ts 檔頭 v5。
-- v4 實測 5 筆:63/67/68/68/69 → 70/76/77/77/78,平均 67 → 75.6。
--
-- ⚠️ 版本號一定要跟著跳(4 → 5),理由同 v4:
--    rpc_settle_score 只拿同版本的分數相減。不跳號的話,
--    舊的 v4 基準會對上新曲線的分數,每個人憑空「進步」7–9 分,獎勵誤發。
--    代價:既有 v4 紀錄不再是月結基準,要各自再做一次檢測才有東西可比。
create or replace function public.current_score_version()
returns integer
language sql
immutable
set search_path to 'public', 'pg_catalog'
as $function$ select 5 $function$;
