-- どこまで遊ばれたか（D-262・prd/15 §5.7）。直近 30 日。読むだけ。
--   段階 1〜2 は訪問の数、3 より後はプレイの数。届かない記録があるので、実数ではなく段階ごとの減り方を見る。
with e as (
  select * from events where created_at >= now() - interval '30 days'
),
plays as (
  select play_id,
         -- 始めると 1 か月目の報告が出るので、進めていなければ 1
         coalesce(max(month), 1) as reached
  from e
  where play_id in (select play_id from e where type = 'play_started')
  group by play_id
),
finished as (
  select distinct split_part(play_id, '.', 1) as nonce
  from results
  where created_at >= now() - interval '30 days'
)
select 1 as step, '始める画面を開いた' as stage, count(distinct visit_id)::int as n from e where type = 'setup_viewed'
union all
select 2, '構成を選び終えた', count(distinct visit_id)::int from e where type = 'setup_completed'
union all
select 3, '運営を始めた', count(*)::int from plays
union all
select 3 + m, (m + 1) || ' か月目まで進んだ', (select count(*)::int from plays where reached > m)
from generate_series(1, 11) as m
union all
select 15, '終わった（完走・途中終了）', (select count(*)::int from plays join finished on finished.nonce = plays.play_id::text)
order by step;
