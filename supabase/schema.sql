-- Last Runner: all game rules. Safe to run more than once.
-- Tables live in the private "app" schema; phones can only call the functions in "public".
create schema if not exists app;
revoke all on schema app from public, anon, authenticated;

create table if not exists app.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null
);
create table if not exists app.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  host uuid not null references auth.users(id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby','headstart','active','ended')),
  settings jsonb not null,
  lat double precision not null, lng double precision not null,
  final_lat double precision, final_lng double precision,
  created_at timestamptz not null,
  started_at timestamptz, release_at timestamptz, ends_at timestamptz, ended_at timestamptz,
  last_ping int not null default -1,
  first_runners int not null default 0,
  winner text, winners uuid[] not null default '{}'
);
-- The drawn play area in metres from lat/lng; null when the zone is a circle.
alter table app.games add column if not exists area polygon;
create table if not exists app.players (
  game_id uuid not null references app.games(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nickname text not null,
  role text not null default 'runner' check (role in ('runner','hunter','out')),
  picked text not null default 'runner' check (picked in ('runner','hunter')),
  has_left boolean not null default false,
  joined_at timestamptz not null, seen_at timestamptz,
  lat double precision, lng double precision, acc double precision, pos_at timestamptz,
  ping_lat double precision, ping_lng double precision, pinged_at timestamptz,
  outside_since timestamptz, caught_at timestamptz,
  catches int not null default 0, metres double precision not null default 0,
  catch_code text, code_fails int not null default 0, code_locked_until timestamptz,
  primary key (game_id, user_id)
);
create index if not exists players_user on app.players(user_id);
create table if not exists app.claims (
  id bigint generated always as identity primary key,
  game_id uuid not null references app.games(id) on delete cascade,
  hunter uuid not null, runner uuid not null,
  status text not null default 'pending' check (status in ('pending','accepted','denied','cancelled')),
  created_at timestamptz not null
);
create index if not exists claims_game on app.claims(game_id);
-- Who reported the catch. The other one has to confirm it.
alter table app.claims add column if not exists by_runner boolean not null default false;
alter table app.claims drop constraint if exists claims_status_check;
alter table app.claims add constraint claims_status_check check (status in ('pending','accepted','denied','cancelled','expired'));
create table if not exists app.events (
  id bigint generated always as identity primary key,
  game_id uuid not null references app.games(id) on delete cascade,
  at timestamptz not null, kind text not null, who text, by_who text
);
create index if not exists events_game on app.events(game_id);
alter table app.profiles enable row level security;
alter table app.games enable row level security;
alter table app.players enable row level security;
alter table app.claims enable row level security;
alter table app.events enable row level security;

-- ---------- helpers ----------
create or replace function app.clock() returns timestamptz language sql volatile as $$ select clock_timestamp() $$;

create or replace function app.dist(a_lat float8, a_lng float8, b_lat float8, b_lng float8) returns float8 language sql immutable as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

create or replace function app.num(s jsonb, k text, def int, lo int, hi int) returns int language sql immutable as $$
  select case when jsonb_typeof(s->k) = 'number' then least(hi::numeric, greatest(lo::numeric, round((s->>k)::numeric)))::int else def end
$$;
create or replace function app.pick(s jsonb, k text, opts text[]) returns text language sql immutable as $$
  select case when s->>k = any(opts) then s->>k else opts[1] end
$$;
create or replace function app.flag(s jsonb, k text, def boolean) returns boolean language sql immutable as $$
  select case when jsonb_typeof(s->k) = 'boolean' then (s->>k)::boolean else def end
$$;

create or replace function app.clean_settings(s jsonb) returns jsonb language plpgsql immutable as $$
declare radius int; dur int; s0 int; every int;
begin
  s := case when jsonb_typeof(s) = 'object' then s else '{}'::jsonb end;
  radius := app.num(s,'radius_m',500,50,10000);
  dur := app.num(s,'duration_min',60,5,480);
  s0 := least(app.num(s,'shrink_start_min',5,0,479), dur - 1);
  every := app.num(s,'ping_every_s',180,15,3600);
  return jsonb_build_object(
    'radius_m', radius,
    'final_radius_m', least(app.num(s,'final_radius_m',40,10,10000), radius),
    'shrink', app.pick(s,'shrink','{steps,smooth,off}'),
    'shrink_steps', app.num(s,'shrink_steps',4,1,12),
    'shrink_start_min', s0,
    'shrink_end_min', greatest(s0 + 1, least(app.num(s,'shrink_end_min',45,1,480), dur)),
    'move_centre', app.flag(s,'move_centre',true),
    'outside', app.pick(s,'outside','{reveal,caught,none}'),
    'outside_grace_s', app.num(s,'outside_grace_s',30,5,600),
    'max_players', case when app.num(s,'max_players',20,0,100000) = 0 then 0 else app.num(s,'max_players',20,2,100000) end, -- 0: no limit
    'hunters', app.pick(s,'hunters','{half,count}'),
    'hunter_count', app.num(s,'hunter_count',1,1,100000),
    'roles', app.pick(s,'roles','{random,pick}'),
    'head_start_s', app.num(s,'head_start_s',120,0,3600),
    'duration_min', dur,
    'ping_every_s', every,
    'ping_visible_s', least(app.num(s,'ping_visible_s',30,5,3600), every),
    'ping_hunters', app.flag(s,'ping_hunters',false),
    'runners_see_runners', app.flag(s,'runners_see_runners',false),
    'caught', app.pick(s,'caught','{hunter,out}'),
    'catch_check', app.pick(s,'catch_check','{confirm,code,instant}'),
    'win', app.pick(s,'win','{last_runner,survivors}'));
end $$;

-- A place in metres east and north of the game's centre.
create or replace function app.xy(c_lat float8, c_lng float8, lat float8, lng float8) returns point language sql immutable as $$
  select point(radians(lng - c_lng) * 6371000 * cos(radians(c_lat)), radians(lat - c_lat) * 6371000)
$$;

-- The middle of a drawn shape, as lng (x) and lat (y).
create or replace function app.middle(pts jsonb, out x float8, out y float8) language sql immutable as $$
  select (min((e->>0)::float8) + max((e->>0)::float8)) / 2, (min((e->>1)::float8) + max((e->>1)::float8)) / 2 from jsonb_array_elements(pts) e
$$;
-- A drawn shape: 3 to 200 corners as [lng, lat].
create or replace function app.is_shape(pts jsonb) returns boolean language plpgsql immutable as $$
begin
  if jsonb_typeof(pts) is distinct from 'array' then return false; end if;
  if jsonb_array_length(pts) not between 3 and 200 or exists (select 1 from jsonb_array_elements(pts) e
      where jsonb_typeof(e) <> 'array' or jsonb_typeof(e->0) is distinct from 'number' or jsonb_typeof(e->1) is distinct from 'number') then return false; end if;
  return not exists (select 1 from jsonb_array_elements(pts) e where abs((e->>0)::numeric) > 180 or abs((e->>1)::numeric) > 85);
end $$;
create or replace function app.tidy_shape(pts jsonb) returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_array(round((e->>0)::numeric, 6), round((e->>1)::numeric, 6)) order by i) from jsonb_array_elements(pts) with ordinality x(e, i)
$$;
-- The shape on the way from `a` (p = 0) to `b` (p = 1), in metres from the centre. Corner i of `a` travels to corner i of `b`.
create or replace function app.morph(a jsonb, b jsonb, p float8, c_lat float8, c_lng float8) returns polygon language sql immutable as $$
  select ('(' || string_agg(app.xy(c_lat, c_lng,
      (x.e->>1)::float8 + ((y.e->>1)::float8 - (x.e->>1)::float8) * p,
      (x.e->>0)::float8 + ((y.e->>0)::float8 - (x.e->>0)::float8) * p)::text, ',' order by x.i) || ')')::polygon
    from jsonb_array_elements(a) with ordinality x(e, i) join jsonb_array_elements(b) with ordinality y(e, i) on x.i = y.i
$$;

-- Clean settings plus where to play. With a drawn area (settings.area, a list of [lng, lat]) the circle around it becomes the first zone.
-- settings.final_area, with as many corners, is the shape it shrinks to.
create or replace function app.place(s jsonb, lat float8, lng float8, out settings jsonb, out c_lat float8, out c_lng float8, out area polygon)
language plpgsql immutable as $$
declare pts jsonb; fin jsonb; r float8; shape polygon;
begin
  settings := app.clean_settings(s); c_lat := lat; c_lng := lng;
  if jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(s->'area') is distinct from 'array' then
    perform app.check_centre(lat, lng); return;
  end if;
  pts := s->'area';
  if not app.is_shape(pts) then raise exception 'Draw your area on the map again'; end if;
  pts := app.tidy_shape(pts);
  select (min((e->>1)::float8) + max((e->>1)::float8)) / 2, (min((e->>0)::float8) + max((e->>0)::float8)) / 2 into c_lat, c_lng from jsonb_array_elements(pts) e;
  select max(app.xy(c_lat, c_lng, (e->>1)::float8, (e->>0)::float8) <-> point(0, 0)),
      ('(' || string_agg(app.xy(c_lat, c_lng, (e->>1)::float8, (e->>0)::float8)::text, ',' order by i) || ')')::polygon
    into r, area from jsonb_array_elements(pts) with ordinality x(e, i);
  if r > 10000 then raise exception 'That area is too big. Draw a smaller one'; end if;
  if area(area::path) < 1000 then raise exception 'That area is too small. Draw a bigger one'; end if;
  settings := app.clean_settings(s || jsonb_build_object('radius_m', ceil(r) + 1))
    || jsonb_build_object('area', pts);
  fin := s->'final_area';
  if fin is null or fin = 'null' or settings->>'shrink' = 'off' then return; end if;
  if not app.is_shape(fin) or jsonb_array_length(fin) <> jsonb_array_length(pts) then raise exception 'Draw the final area again'; end if;
  fin := app.tidy_shape(fin);
  shape := app.morph(fin, fin, 0, c_lat, c_lng);
  if exists (select 1 from jsonb_array_elements(fin) e where app.xy(c_lat, c_lng, (e->>1)::float8, (e->>0)::float8) <-> area > 3) then
    raise exception 'Draw the final area inside the starting area';
  end if;
  if area(shape::path) < 300 then raise exception 'The final area is too small. Draw a bigger one'; end if;
  settings := settings || jsonb_build_object('final_area', fin, 'final_radius_m', (select ceil(max(app.xy(c.y, c.x, (e->>1)::float8, (e->>0)::float8) <-> point(0, 0))) + 1
    from jsonb_array_elements(fin) e, app.middle(fin) c));
end $$;

-- The signed-in player; creates the profile the first time.
create or replace function app.me() returns app.profiles language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Please log in first'; end if;
  select * into p from profiles where id = uid;
  if not found then
    insert into profiles(id, nickname)
      select uid, coalesce(nullif(left(trim(u.raw_user_meta_data->>'nickname'), 20), ''), 'Player') from auth.users u where u.id = uid
      on conflict (id) do nothing;
    select * into p from profiles where id = uid;
    if not found then raise exception 'Please log in again'; end if;
  end if;
  return p;
end $$;

-- How far the shrink has got, 0..1. In steps, each step waits for half its time and then closes in.
create or replace function app.progress(g app.games, t timestamptz, ahead boolean) returns float8 language plpgsql immutable as $$
declare s jsonb := g.settings; x float8; n int; k int;
begin
  if s->>'shrink' = 'off' or g.release_at is null then return 0; end if;
  if ahead and s->>'shrink' = 'smooth' then return 1; end if;
  x := (extract(epoch from t - g.release_at) / 60 - (s->>'shrink_start_min')::int)
       / ((s->>'shrink_end_min')::int - (s->>'shrink_start_min')::int);
  x := least(1, greatest(0, x));
  if s->>'shrink' = 'smooth' then return x; end if;
  n := (s->>'shrink_steps')::int;
  k := least(n - 1, floor(x * n)::int);
  if ahead then return (k + 1)::float8 / n; end if;
  if x >= 1 then return 1; end if;
  return (k + greatest(0, (x * n - k - 0.5) * 2)) / n;
end $$;

create or replace function app.zone(g app.games, p float8) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'p', p,
    'lat', g.lat + (coalesce(g.final_lat, g.lat) - g.lat) * p,
    'lng', g.lng + (coalesce(g.final_lng, g.lng) - g.lng) * p,
    'r', (g.settings->>'radius_m')::float8 + ((g.settings->>'final_radius_m')::float8 - (g.settings->>'radius_m')::float8) * p)
$$;

create or replace function app.log(gid uuid, k text, a text default null, b text default null) returns void language sql as $$
  insert into app.events(game_id, at, kind, who, by_who) values (gid, app.clock(), k, a, b)
$$;

create or replace function app.catch_runner(g app.games, runner_id uuid, hunter_id uuid, why text) returns void language plpgsql as $$
declare r app.players; h text;
begin
  update app.players set
      role = g.settings->>'caught', caught_at = app.clock(), outside_since = null,
      ping_lat = null, ping_lng = null, pinged_at = null
    where game_id = g.id and user_id = runner_id and role = 'runner' returning * into r;
  if not found then return; end if;
  update app.players set catches = catches + 1 where game_id = g.id and user_id = hunter_id returning nickname into h;
  update app.claims set status = case when hunter = hunter_id then 'accepted' else 'cancelled' end
    where game_id = g.id and runner = runner_id and status = 'pending';
  perform app.log(g.id, why, r.nickname, h);
end $$;

create or replace function app.finish(gid uuid, who text) returns void language plpgsql as $$
begin
  update app.games set status = 'ended', ended_at = app.clock(), winner = who,
    winners = coalesce((select array_agg(user_id) from app.players
      where game_id = gid and not has_left and who = case when role = 'runner' then 'runners' when role = 'hunter' then 'hunters' end), '{}')
    where id = gid and status in ('headstart','active');
  if not found then return; end if;
  update app.claims set status = 'cancelled' where game_id = gid and status = 'pending';
  -- nobody needs to know where people were once the game is over
  update app.players set lat = null, lng = null, acc = null, pos_at = null, ping_lat = null, ping_lng = null, pinged_at = null, outside_since = null
    where game_id = gid;
  perform app.log(gid, 'ended', who);
end $$;

-- Brings a game up to date. Any player's sync does this, so no background job is needed.
create or replace function app.advance(gid uuid) returns app.games language plpgsql as $$
declare g app.games; t timestamptz := app.clock(); n int; z jsonb; edge polygon; p app.players; runners int; hunters int;
begin
  select * into g from app.games where id = gid for update;
  if g.status not in ('headstart','active') then return g; end if;

  if g.status = 'headstart' and t >= g.release_at then
    update app.games set status = 'active' where id = gid returning * into g;
    perform app.log(gid, 'released');
  end if;

  if g.status = 'active' then
    n := floor(extract(epoch from least(t, g.ends_at) - g.release_at) / (g.settings->>'ping_every_s')::int);
    if n > g.last_ping then
      update app.games set last_ping = n where id = gid returning * into g;
      update app.players set ping_lat = lat, ping_lng = lng, pinged_at = t
        where game_id = gid and lat is not null and not has_left
          and (role = 'runner' or (role = 'hunter' and (g.settings->>'ping_hunters')::boolean));
      perform app.log(gid, 'ping');
    end if;

    z := app.zone(g, app.progress(g, t, false));
    edge := case when g.settings ? 'final_area' then app.morph(g.settings->'area', g.settings->'final_area', (z->>'p')::float8, g.lat, g.lng) end;
    for p in select * from app.players where game_id = gid and role <> 'out' and not has_left and lat is not null loop
      if greatest(app.dist(p.lat, p.lng, (z->>'lat')::float8, (z->>'lng')::float8) - (z->>'r')::float8,
                  coalesce(app.xy(g.lat, g.lng, p.lat, p.lng) <-> g.area, 0),
                  coalesce(app.xy(g.lat, g.lng, p.lat, p.lng) <-> edge, 0)) > least(coalesce(p.acc, 0), 30) then
        if p.outside_since is null then
          update app.players set outside_since = t where game_id = gid and user_id = p.user_id;
        elsif p.role = 'runner' and g.settings->>'outside' = 'caught'
              and t - p.outside_since >= make_interval(secs => (g.settings->>'outside_grace_s')::int) then
          perform app.catch_runner(g, p.user_id, null, 'zone');
        end if;
      elsif p.outside_since is not null then
        update app.players set outside_since = null where game_id = gid and user_id = p.user_id;
      end if;
    end loop;
  end if;

  -- A catch counts only when both confirm it, so silence never does. After two minutes it can be reported again.
  update app.claims set status = 'expired' where game_id = gid and status = 'pending' and t - created_at >= interval '2 minutes';

  select count(*) filter (where role = 'runner'), count(*) filter (where role = 'hunter') into runners, hunters
    from app.players where game_id = gid and not has_left;
  if runners = 0 then perform app.finish(gid, 'hunters');
  elsif hunters = 0 then perform app.finish(gid, 'runners');
  elsif g.settings->>'win' = 'last_runner' and g.first_runners > 1 and runners = 1 then perform app.finish(gid, 'runners');
  elsif t >= g.ends_at then perform app.finish(gid, 'runners');
  end if;
  select * into g from app.games where id = gid;
  return g;
end $$;

-- What one player is allowed to see. Hidden positions are never included.
create or replace function app.view(g app.games, uid uuid) returns jsonb language plpgsql as $$
declare me app.players; t timestamptz := app.clock(); playing boolean := g.status in ('headstart','active'); s jsonb := g.settings;
begin
  select * into me from app.players where game_id = g.id and user_id = uid;
  return jsonb_build_object(
    'now', t, 'id', g.id, 'code', g.code, 'name', g.name, 'host', g.host, 'status', g.status, 'settings', s,
    'lat', g.lat, 'lng', g.lng, 'started_at', g.started_at, 'release_at', g.release_at, 'ends_at', g.ends_at, 'ended_at', g.ended_at,
    'winner', g.winner, 'winners', g.winners,
    'zone', app.zone(g, app.progress(g, case when g.status = 'ended' then g.ended_at else t end, false)),
    'next_zone', case when playing and s->>'shrink' <> 'off' then app.zone(g, app.progress(g, t, true)) end,
    'next_ping_at', case when g.status = 'headstart' then g.release_at
      when g.status = 'active' then g.release_at + make_interval(secs => (g.last_ping + 1) * (s->>'ping_every_s')::int) end,
    'me', jsonb_build_object('id', uid, 'role', me.role, 'outside_since', me.outside_since,
      'catch_code', case when playing and me.role = 'runner' and s->>'catch_check' = 'code' then me.catch_code end,
      'code_locked_until', case when me.code_locked_until > t then me.code_locked_until end),
    'claim_on_me', (select jsonb_build_object('id', c.id, 'by', p.nickname, 'at', c.created_at, 'by_runner', c.by_runner) from app.claims c
      join app.players p on p.game_id = c.game_id and p.user_id = case when c.by_runner then c.runner else c.hunter end
      where c.game_id = g.id and uid = case when c.by_runner then c.hunter else c.runner end and c.status = 'pending' order by c.id limit 1),
    'my_claim', (select jsonb_build_object('id', c.id, 'who', p.nickname, 'status', c.status) from app.claims c
      join app.players p on p.game_id = c.game_id and p.user_id = case when c.by_runner then c.hunter else c.runner end
      where c.game_id = g.id and uid = case when c.by_runner then c.runner else c.hunter end order by c.id desc limit 1),
    'players', (select jsonb_agg(jsonb_build_object(
        'id', p.user_id, 'nickname', p.nickname, 'role', p.role, 'picked', p.picked, 'left', p.has_left,
        'online', coalesce(t - p.seen_at < interval '30 seconds', false),
        'gps', coalesce(t - p.pos_at < interval '60 seconds', false),
        'catches', p.catches, 'metres', round(p.metres), 'caught_at', p.caught_at) || v.pos order by p.joined_at, p.user_id)
      from app.players p
      cross join lateral (select case
        when not playing or p.has_left or p.role = 'out' then '{}'::jsonb
        when p.user_id = uid then '{}'::jsonb
        when (p.role = 'hunter' and me.role in ('hunter','out')) or (p.role = 'runner' and me.role = 'runner' and (s->>'runners_see_runners')::boolean)
          then case when p.lat is null then '{}'::jsonb else jsonb_build_object('lat', p.lat, 'lng', p.lng, 'at', p.pos_at, 'seen', 'live') end
        when p.role = 'runner' and s->>'outside' = 'reveal' and p.outside_since is not null and p.lat is not null
             and t - p.outside_since >= make_interval(secs => (s->>'outside_grace_s')::int)
          then jsonb_build_object('lat', p.lat, 'lng', p.lng, 'at', p.pos_at, 'seen', 'outside')
        when p.pinged_at is not null and t - p.pinged_at < make_interval(secs => (s->>'ping_visible_s')::int)
             and (p.role = 'hunter' or me.role in ('hunter','out'))
          then jsonb_build_object('lat', p.ping_lat, 'lng', p.ping_lng, 'at', p.pinged_at, 'seen', 'ping')
        else '{}'::jsonb end as pos) v
      where p.game_id = g.id and (g.status <> 'lobby' or not p.has_left)),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'kind', e.kind, 'who', e.who, 'by', e.by_who) order by e.id), '[]')
      from (select * from app.events where game_id = g.id order by id desc limit 25) e));
end $$;

-- Locks the game, brings it up to date and checks the caller is in it.
create or replace function app.enter(gid uuid, host_only boolean default false) returns app.games language plpgsql as $$
declare g app.games; me app.profiles := app.me();
begin
  g := app.advance(gid);
  if g.id is null or not exists (select 1 from app.players where game_id = gid and user_id = me.id and not has_left) then
    raise exception 'You are not in this game';
  end if;
  if host_only and g.host <> me.id then raise exception 'Only the host can do that'; end if;
  return g;
end $$;

create or replace function app.check_centre(lat float8, lng float8) returns void language plpgsql immutable as $$
begin
  if lat is null or lng is null or not (lat between -85 and 85) or not (lng between -180 and 180) then
    raise exception 'Choose where to play on the map';
  end if;
end $$;

-- ---------- functions the phones can call ----------
create or replace function public.my_profile() returns jsonb language sql security definer set search_path = app, pg_temp as $$
  select jsonb_build_object('id', m.id, 'nickname', m.nickname) from app.me() m
$$;

create or replace function public.set_nickname(p_nickname text) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare me profiles := app.me(); n text := left(trim(coalesce(p_nickname, '')), 20);
begin
  if n = '' then raise exception 'Choose a nickname'; end if;
  update profiles set nickname = n where id = me.id;
  update players p set nickname = n from games g where g.id = p.game_id and g.status = 'lobby' and p.user_id = me.id;
  return jsonb_build_object('id', me.id, 'nickname', n);
end $$;

create or replace function public.my_games() returns jsonb language sql security definer set search_path = app, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'code', g.code, 'name', g.name, 'status', g.status, 'host', g.host = m.id,
      'players', (select count(*) from players where game_id = g.id and not has_left), 'winner', g.winner, 'won', m.id = any(g.winners),
      'created_at', g.created_at) order by g.created_at desc), '[]')
  from app.me() m join players p on p.user_id = m.id and not p.has_left join games g on g.id = p.game_id
$$;

create or replace function public.create_game(p_name text, p_settings jsonb, p_lat float8, p_lng float8) returns jsonb
language plpgsql security definer set search_path = app, pg_temp as $$
declare me profiles := app.me(); g games; c text; i int; abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; w record;
begin
  w := app.place(p_settings, p_lat, p_lng);
  delete from games where created_at < app.clock() - interval '7 days';
  update players set lat = null, lng = null, acc = null, pos_at = null, ping_lat = null, ping_lng = null, pinged_at = null
    where lat is not null and game_id in (select id from games where ends_at < app.clock() - interval '1 hour');
  if (select count(*) from games where host = me.id and created_at > app.clock() - interval '1 hour') >= 30 then
    raise exception 'Too many new games. Try again later';
  end if;
  loop
    c := '';
    for i in 1..5 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from games where code = c);
  end loop;
  insert into games(code, name, host, settings, lat, lng, area, created_at)
    values (c, coalesce(nullif(left(trim(p_name), 40), ''), left(me.nickname || '''s game', 40)), me.id, w.settings, w.c_lat, w.c_lng, w.area, app.clock())
    returning * into g;
  insert into players(game_id, user_id, nickname, joined_at, seen_at) values (g.id, me.id, me.nickname, app.clock(), app.clock());
  return app.view(g, me.id);
end $$;

create or replace function public.update_game(p_game uuid, p_name text, p_settings jsonb, p_lat float8, p_lng float8) returns jsonb
language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true); w record;
begin
  w := app.place(p_settings, p_lat, p_lng);
  if g.status <> 'lobby' then raise exception 'The game has already started'; end if;
  update games set name = coalesce(nullif(left(trim(p_name), 40), ''), name), settings = w.settings, lat = w.c_lat, lng = w.c_lng, area = w.area
    where id = p_game returning * into g;
  return app.view(g, auth.uid());
end $$;

create or replace function public.join_game(p_code text) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare me profiles := app.me(); g games; old players;
begin
  select * into g from games where code = upper(trim(p_code)) for update;
  if not found then raise exception 'No game has that code'; end if;
  select * into old from players where game_id = g.id and user_id = me.id;
  if found and not old.has_left then return app.view(app.advance(g.id), me.id); end if;
  if g.status <> 'lobby' then raise exception 'That game has already started'; end if;
  if (g.settings->>'max_players')::int > 0 and (select count(*) from players where game_id = g.id and not has_left) >= (g.settings->>'max_players')::int then raise exception 'That game is full'; end if;
  insert into players(game_id, user_id, nickname, joined_at, seen_at) values (g.id, me.id, me.nickname, app.clock(), app.clock())
    on conflict (game_id, user_id) do update set has_left = false, nickname = excluded.nickname, joined_at = excluded.joined_at, seen_at = excluded.seen_at;
  return app.view(g, me.id);
end $$;

create or replace function public.sync(p_game uuid, p_lat float8 default null, p_lng float8 default null, p_acc float8 default null) returns jsonb
language plpgsql security definer set search_path = app, pg_temp as $$
declare uid uuid := auth.uid(); g games; t timestamptz := app.clock(); ok boolean;
begin
  ok := p_lat between -90 and 90 and p_lng between -180 and 180 and coalesce(p_acc, 0) between 0 and 5000;
  perform 1 from games where id = p_game for update;
  update players p set seen_at = t,
      metres = metres + case when ok and p.lat is not null and coalesce(p_acc, 0) <= 40 and app.dist(p.lat, p.lng, p_lat, p_lng) between 4 and 300
        then app.dist(p.lat, p.lng, p_lat, p_lng) else 0 end,
      lat = case when ok then p_lat else p.lat end, lng = case when ok then p_lng else p.lng end,
      acc = case when ok then p_acc else p.acc end, pos_at = case when ok then t else p.pos_at end
    from games gg where gg.id = p.game_id and p.game_id = p_game and p.user_id = uid and not p.has_left and gg.status in ('headstart','active');
  if not found then update players set seen_at = t where game_id = p_game and user_id = uid and not has_left; end if;
  g := app.enter(p_game);
  return app.view(g, uid);
end $$;

create or replace function public.pick_role(p_game uuid, p_player uuid, p_role text) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true); n text;
begin
  if g.status = 'lobby' then
    if p_role not in ('runner','hunter') then raise exception 'Unknown role'; end if;
    update players set picked = p_role where game_id = p_game and user_id = p_player and not has_left;
  elsif g.status in ('headstart','active') then
    if p_role not in ('runner','hunter','out') then raise exception 'Unknown role'; end if;
    update players set role = p_role, outside_since = null, ping_lat = null, ping_lng = null, pinged_at = null,
        caught_at = case when p_role = 'runner' then null else coalesce(caught_at, app.clock()) end
      where game_id = p_game and user_id = p_player and not has_left and role <> p_role returning nickname into n;
    if found then
      update claims set status = 'cancelled' where game_id = p_game and p_player in (runner, hunter) and status = 'pending';
      perform app.log(p_game, 'host_' || p_role, n);
    end if;
    g := app.advance(p_game);
  end if;
  return app.view(g, auth.uid());
end $$;

create or replace function public.start_game(p_game uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true); s jsonb := g.settings; t timestamptz := app.clock(); n int; h int; far float8; ang float8; goal point; try point; room float8; best float8 := -1; small float8 := (g.settings->>'final_radius_m')::float8;
begin
  if g.status <> 'lobby' then raise exception 'The game has already started'; end if;
  select count(*) into n from players where game_id = p_game and not has_left;
  if n < 2 then raise exception 'You need at least 2 players'; end if;
  delete from players where game_id = p_game and has_left;
  if s->>'roles' = 'pick' then
    update players set role = picked where game_id = p_game;
    select count(*) into h from players where game_id = p_game and role = 'hunter';
    if h = 0 or h = n then raise exception 'Pick at least one hunter and one runner'; end if;
  else
    h := case when s->>'hunters' = 'half' then n / 2 else least((s->>'hunter_count')::int, n - 1) end;
    update players p set role = case when r.k <= h then 'hunter' else 'runner' end
      from (select user_id, row_number() over (order by random()) k from players where game_id = p_game) r
      where p.game_id = p_game and p.user_id = r.user_id;
  end if;
  update players set catch_code = lpad(floor(random() * 10000)::int::text, 4, '0'), code_fails = 0, code_locked_until = null where game_id = p_game;
  far := case when (s->>'move_centre')::boolean and s->>'shrink' <> 'off'
    then ((s->>'radius_m')::float8 - (s->>'final_radius_m')::float8) * 0.8 * sqrt(random()) else 0 end;
  ang := random() * 2 * pi();
  goal := point(far * sin(ang), far * cos(ang));
  if s ? 'final_area' then
    select app.xy(g.lat, g.lng, c.y, c.x) into goal from app.middle(s->'final_area') c;
  elsif g.area is not null then
    -- End somewhere inside the drawn area with room for the last circle, or as much room as there is.
    for i in 0..400 loop
      try := case when i = 0 and not (s->>'move_centre')::boolean then point(0, 0)
        else point((random() * 2 - 1) * (s->>'radius_m')::float8, (random() * 2 - 1) * (s->>'radius_m')::float8) end;
      continue when not g.area @> try;
      room := try <-> g.area::path;
      if room > best then goal := try; best := room; end if;
      exit when room >= small;
    end loop;
  end if;
  update games set status = 'headstart', started_at = t,
      release_at = t + make_interval(secs => (s->>'head_start_s')::int),
      ends_at = t + make_interval(secs => (s->>'head_start_s')::int, mins => (s->>'duration_min')::int),
      last_ping = -1, first_runners = n - h, winner = null, winners = '{}', ended_at = null,
      final_lat = g.lat + degrees(goal[1] / 6371000),
      final_lng = g.lng + degrees(goal[0] / (6371000 * cos(radians(g.lat))))
    where id = p_game;
  perform app.log(p_game, 'started');
  return app.view(app.advance(p_game), auth.uid());
end $$;

create or replace function public.claim_catch(p_game uuid, p_runner uuid, p_code text default null) returns jsonb
language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game); uid uuid := auth.uid(); me players; r players; t timestamptz := app.clock(); err text;
begin
  select * into me from players where game_id = p_game and user_id = uid;
  if g.status <> 'active' then raise exception 'The hunt is not on right now'; end if;
  if me.role <> 'hunter' then raise exception 'Only hunters can catch'; end if;
  select * into r from players where game_id = p_game and user_id = p_runner and role = 'runner' and not has_left;
  if not found then raise exception 'That player is not a runner any more'; end if;
  if g.settings->>'catch_check' = 'instant' then
    perform app.catch_runner(g, r.user_id, uid, 'caught');
  elsif g.settings->>'catch_check' = 'code' then
    if me.code_locked_until > t then err := 'Too many wrong codes. Wait a minute';
    elsif trim(coalesce(p_code, '')) = r.catch_code then
      update players set code_fails = 0 where game_id = p_game and user_id = uid;
      perform app.catch_runner(g, r.user_id, uid, 'caught');
    else
      -- returned, not raised, so the failed try is remembered
      update players set code_fails = case when code_fails >= 2 then 0 else code_fails + 1 end,
        code_locked_until = case when code_fails >= 2 then t + interval '60 seconds' end where game_id = p_game and user_id = uid;
      err := 'Wrong code';
    end if;
  else
    if exists (select 1 from claims where game_id = p_game and hunter = uid and runner = p_runner and by_runner and status = 'pending') then
      perform app.catch_runner(g, p_runner, uid, 'caught'); -- the runner had reported it already
      return app.view(app.advance(p_game), uid);
    end if;
    if exists (select 1 from claims where game_id = p_game and hunter = uid and not by_runner and status = 'pending') then raise exception 'Wait for the answer to your last catch'; end if;
    if exists (select 1 from claims where game_id = p_game and hunter = uid and runner = p_runner and not by_runner and status = 'denied' and created_at > t - interval '30 seconds') then
      raise exception 'They said no. Wait a moment before trying again';
    end if;
    insert into claims(game_id, hunter, runner, created_at) values (p_game, uid, p_runner, t);
  end if;
  return app.view(app.advance(p_game), uid) || case when err is null then '{}'::jsonb else jsonb_build_object('error', err) end;
end $$;

create or replace function public.answer_catch(p_game uuid, p_claim bigint, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game); c claims; uid uuid := auth.uid();
begin
  select * into c from claims where id = p_claim and game_id = p_game and uid = case when by_runner then hunter else runner end and status = 'pending';
  if found then
    if p_yes then perform app.catch_runner(g, c.runner, c.hunter, 'caught');
    else update claims set status = 'denied' where id = c.id; end if;
  end if;
  return app.view(app.advance(p_game), uid);
end $$;

-- "I've been caught": reported by the runner. When catches need confirming, the hunter they name has to agree.
drop function if exists public.give_up(uuid);
create or replace function public.give_up(p_game uuid, p_hunter uuid default null) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game); uid uuid := auth.uid();
begin
  if g.settings->>'catch_check' <> 'confirm' then
    if g.status in ('headstart','active') then perform app.catch_runner(g, uid, null, 'gave_up'); end if;
    return app.view(app.advance(p_game), uid);
  end if;
  if g.status <> 'active' then raise exception 'The hunt is not on right now'; end if;
  if not exists (select 1 from players where game_id = p_game and user_id = uid and role = 'runner') then raise exception 'You are not a runner any more'; end if;
  if p_hunter is null or not exists (select 1 from players where game_id = p_game and user_id = p_hunter and role = 'hunter' and not has_left) then
    raise exception 'Choose the hunter who caught you';
  end if;
  if exists (select 1 from claims where game_id = p_game and runner = uid and hunter = p_hunter and not by_runner and status = 'pending') then
    perform app.catch_runner(g, uid, p_hunter, 'caught'); -- the hunter had reported it already
  else
    update claims set status = 'cancelled' where game_id = p_game and runner = uid and by_runner and status = 'pending';
    insert into claims(game_id, hunter, runner, by_runner, created_at) values (p_game, p_hunter, uid, true, app.clock());
  end if;
  return app.view(app.advance(p_game), uid);
end $$;

create or replace function app.remove_player(g app.games, uid uuid) returns void language plpgsql as $$
declare n text; h uuid;
begin
  update app.players set has_left = true, lat = null, lng = null, pos_at = null, ping_lat = null, ping_lng = null, pinged_at = null, outside_since = null
    where game_id = g.id and user_id = uid and not has_left returning nickname into n;
  if not found then return; end if;
  update app.claims set status = 'cancelled' where game_id = g.id and uid in (runner, hunter) and status = 'pending';
  perform app.log(g.id, 'left', n);
  if g.host = uid then
    select user_id into h from app.players where game_id = g.id and not has_left order by joined_at limit 1;
    if h is null then delete from app.games where id = g.id; else update app.games set host = h where id = g.id; end if;
  end if;
  perform app.advance(g.id);
end $$;

create or replace function public.leave_game(p_game uuid) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game);
begin perform app.remove_player(g, auth.uid()); end $$;

create or replace function public.kick_player(p_game uuid, p_player uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true);
begin
  if p_player = auth.uid() then raise exception 'Use Leave game instead'; end if;
  perform app.remove_player(g, p_player);
  return app.view(app.advance(p_game), auth.uid());
end $$;

create or replace function public.end_game(p_game uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true);
begin
  perform app.finish(p_game, 'nobody');
  return app.view(app.advance(p_game), auth.uid());
end $$;

create or replace function public.rematch(p_game uuid) returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare g games := app.enter(p_game, true);
begin
  if g.status <> 'ended' then raise exception 'The game is still going'; end if;
  delete from players where game_id = p_game and has_left;
  delete from claims where game_id = p_game;
  delete from events where game_id = p_game;
  update players set role = 'runner', caught_at = null, catches = 0, metres = 0, catch_code = null where game_id = p_game;
  update games set status = 'lobby', created_at = app.clock(), started_at = null, release_at = null, ends_at = null, ended_at = null,
    final_lat = null, final_lng = null, winner = null, winners = '{}', last_ping = -1 where id = p_game returning * into g;
  return app.view(g, auth.uid());
end $$;

create or replace function public.delete_account() returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare me profiles := app.me(); g games;
begin
  for g in select gg.* from games gg join players p on p.game_id = gg.id where p.user_id = me.id and not p.has_left loop
    perform app.remove_player(g, me.id);
  end loop;
  delete from auth.users where id = me.id;
end $$;

-- ---------- who may call what ----------
revoke all on all tables in schema app from public, anon, authenticated;
revoke all on all functions in schema app from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['my_profile()','set_nickname(text)','my_games()','create_game(text,jsonb,float8,float8)',
    'update_game(uuid,text,jsonb,float8,float8)','join_game(text)','sync(uuid,float8,float8,float8)','pick_role(uuid,uuid,text)',
    'start_game(uuid)','claim_catch(uuid,uuid,text)','answer_catch(uuid,bigint,boolean)','give_up(uuid,uuid)','leave_game(uuid)',
    'kick_player(uuid,uuid)','end_game(uuid)','rematch(uuid)','delete_account()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
