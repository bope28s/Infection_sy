-- 005_infection_rooms.sql
-- 온라인 대전 구조를 단일 방 테이블(infection_rooms)로 정리한다.
--   * 방 상태/참가자/게임 상태를 한 행에서 관리하고 Realtime(REPLICA IDENTITY FULL)으로 동기화
--   * 방은 지우지 않고 status='closed'로 닫는다 (옛 보드 재사용·전적 삭제 방지)
--   * 게임 상태는 지금 차례인 기기만 서버 검증(seq/current)을 통과해야 쓸 수 있다
--   * 경기 결과는 finish_infection_room() 한 번만 성공하도록(멱등) 저장한다
-- 기존 players / pvp_matches / ai_matches 데이터는 건드리지 않는다.

-- 1) 단일 방 테이블 -----------------------------------------------------------

create table if not exists public.infection_rooms (
  code text primary key,
  status text not null default 'waiting'
    check (status in ('waiting', 'playing', 'finished', 'closed')),
  host_id uuid references public.players(id) on delete set null,
  players jsonb not null default '[]'::jsonb,
  state jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_infection_rooms_status on public.infection_rooms(status);
create index if not exists idx_infection_rooms_updated_at on public.infection_rooms(updated_at desc);

-- Realtime: 필터(code=eq.…) 구독에 전체 행 정보가 실리도록
alter table public.infection_rooms replica identity full;

alter table public.infection_rooms enable row level security;

-- 읽기/쓰기는 익명 클라이언트에 허용하되, 삭제 정책은 만들지 않는다(방은 닫기만).
drop policy if exists infection_rooms_select on public.infection_rooms;
create policy infection_rooms_select on public.infection_rooms
  for select using (true);

drop policy if exists infection_rooms_insert on public.infection_rooms;
create policy infection_rooms_insert on public.infection_rooms
  for insert with check (true);

drop policy if exists infection_rooms_update on public.infection_rooms;
create policy infection_rooms_update on public.infection_rooms
  for update using (true) with check (true);

grant select, insert, update on public.infection_rooms to anon, authenticated;

-- Realtime publication (이미 들어가 있으면 무시)
do $$
begin
  begin
    alter publication supabase_realtime add table public.infection_rooms;
  exception when duplicate_object then null;
  end;
end $$;

-- 2) 전적(pvp_matches): 방 코드 기록 + 방당 1행 보장 ------------------------

alter table public.pvp_matches add column if not exists room_code text;
create unique index if not exists pvp_matches_room_code_key
  on public.pvp_matches(room_code) where room_code is not null;

-- 3) 게임 상태 쓰기: 지금 차례인 기기 + seq 연속성까지 서버에서 검증 -----------

create or replace function public.publish_infection_state(
  p_code text,
  p_mover integer,
  p_expected_seq integer,
  p_state jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if p_state is null or p_state->>'board' is null then
    return jsonb_build_object('ok', false, 'reason', 'bad-state');
  end if;

  update public.infection_rooms
     set state = p_state,
         updated_at = now()
   where code = p_code
     and status = 'playing'
     and coalesce((state->>'seq')::int, 0) = p_expected_seq
     and coalesce((state->>'current')::int, 0) = p_mover
     and coalesce((p_state->>'seq')::int, -1) = p_expected_seq + 1
  returning code into v_code;

  if v_code is null then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  return jsonb_build_object('ok', true, 'seq', (p_state->>'seq')::int);
end;
$$;

-- 4) 경기 종료: 상태 전이(playing→finished)에 성공한 호출만 전적을 남긴다 ------

create or replace function public.finish_infection_room(
  p_code text,
  p_state jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room public.infection_rooms;
  v_state jsonb;
  v_draw boolean;
  v_winner_seat integer;
  v_winner_id uuid;
  v_loser_id uuid;
  v_inserted boolean := false;
begin
  update public.infection_rooms
     set status = 'finished',
         state = coalesce(p_state, state),
         updated_at = now()
   where code = p_code
     and status = 'playing'
  returning * into v_room;

  if v_room.code is null then
    return jsonb_build_object('ok', true, 'saved', false, 'reason', 'already-finished');
  end if;

  v_state := coalesce(v_room.state, '{}'::jsonb);
  v_draw := coalesce((v_state->>'draw')::boolean, false);

  if v_draw or v_state->>'winner' is null then
    return jsonb_build_object('ok', true, 'saved', false, 'draw', true);
  end if;

  v_winner_seat := (v_state->>'winner')::int;

  select (p->>'id')::uuid into v_winner_id
    from jsonb_array_elements(v_room.players) p
   where (p->>'seat')::int = v_winner_seat
   limit 1;

  select (p->>'id')::uuid into v_loser_id
    from jsonb_array_elements(v_room.players) p
   where (p->>'seat')::int <> v_winner_seat
   limit 1;

  if v_winner_id is null or v_loser_id is null then
    return jsonb_build_object('ok', true, 'saved', false, 'reason', 'no-players');
  end if;

  insert into public.pvp_matches (room_id, room_code, winner_id, loser_id)
  values (null, p_code, v_winner_id, v_loser_id)
  on conflict do nothing;

  if found then
    v_inserted := true;
    update public.players
       set pvp_wins = coalesce(pvp_wins, 0) + 1,
           updated_at = now()
     where id = v_winner_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'saved', v_inserted,
    'winner_seat', v_winner_seat,
    'winner_id', v_winner_id,
    'loser_id', v_loser_id
  );
end;
$$;

grant execute on function public.publish_infection_state(text, integer, integer, jsonb) to anon, authenticated;
grant execute on function public.finish_infection_room(text, jsonb) to anon, authenticated;

-- 5) 12-05 라이브에 적용했던 DELETE 차단을 마이그레이션에 반영 -------------------
--    (players / ai_matches 는 지우지 않는다. 재실행해도 안전하도록 drop 후 생성)

drop policy if exists "Allow all operations on players" on public.players;
drop policy if exists players_select on public.players;
drop policy if exists players_insert on public.players;
drop policy if exists players_update on public.players;
create policy players_select on public.players for select using (true);
create policy players_insert on public.players for insert with check (true);
create policy players_update on public.players for update using (true) with check (true);

drop policy if exists "Allow all operations on ai_matches" on public.ai_matches;
drop policy if exists ai_matches_select on public.ai_matches;
drop policy if exists ai_matches_insert on public.ai_matches;
create policy ai_matches_select on public.ai_matches for select using (true);
create policy ai_matches_insert on public.ai_matches for insert with check (true);
