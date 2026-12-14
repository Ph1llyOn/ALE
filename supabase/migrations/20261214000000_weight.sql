-- Peso settimanale di Alessia (privato di default). Nuova categoria di condivisione: 'weight'.
-- Regole: una sola misura per settimana (si corregge, non si duplica); solo Alessia scrive; Phill legge SOLO se lei condivide
-- la categoria 'weight' (revoca = effetto immediato). Il peso non viene mai inviato all'AI (nessuna funzione lo legge).

create table public.weight_records (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  measured_on date not null,
  weight_kg   numeric(5, 1) not null check (weight_kg between 25 and 300),
  -- lunedì della settimana ISO: serve a garantire una sola misura a settimana
  week_start  date generated always as (measured_on - (extract(isodow from measured_on)::int - 1)) stored,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, week_start)
);
create index weight_records_owner_time on public.weight_records (owner_id, measured_on desc);

alter table public.weight_records enable row level security;
alter table public.weight_records force row level security;
create trigger weight_records_owner_immutable before update on public.weight_records for each row execute function public.prevent_owner_change('owner_id');
create trigger weight_records_touch before update on public.weight_records for each row execute function public.touch_updated_at();

create policy weight_records_select on public.weight_records for select to authenticated
  using (owner_id = (select auth.uid()) or public.can_view(owner_id, 'weight'));
create policy weight_records_insert on public.weight_records for insert to authenticated with check (owner_id = (select auth.uid()));
create policy weight_records_update on public.weight_records for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy weight_records_delete on public.weight_records for delete to authenticated using (owner_id = (select auth.uid()));
grant select, delete on public.weight_records to authenticated;
grant insert (owner_id, measured_on, weight_kg) on public.weight_records to authenticated;
grant update (measured_on, weight_kg) on public.weight_records to authenticated;

-- nuova categoria di condivisione
alter table public.sharing_permissions drop constraint sharing_permissions_category_check;
alter table public.sharing_permissions add constraint sharing_permissions_category_check check (category in
  ('activities', 'habits', 'calendar', 'progress', 'equipment', 'wellbeing', 'journal', 'weight'));

create or replace function public.set_sharing(p_category text, p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  partner uuid;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'unauthenticated'); end if;
  if p_category is null or p_category not in
     ('activities', 'habits', 'calendar', 'progress', 'equipment', 'wellbeing', 'journal', 'weight') then
    return jsonb_build_object('ok', false, 'error', 'invalid_category');
  end if;
  if p_enabled is null then return jsonb_build_object('ok', false, 'error', 'invalid_value'); end if;

  select case when alessia_id = uid then phill_id else alessia_id end into partner
    from public.partnerships
   where status = 'active' and (alessia_id = uid or phill_id = uid);
  if partner is null then return jsonb_build_object('ok', false, 'error', 'not_linked'); end if;

  if p_enabled then
    insert into public.sharing_permissions (owner_id, grantee_id, category)
    select uid, partner, p_category
     where not exists (select 1 from public.sharing_permissions
                        where owner_id = uid and grantee_id = partner and category = p_category and revoked_at is null);
  else
    update public.sharing_permissions set revoked_at = now()
     where owner_id = uid and grantee_id = partner and category = p_category and revoked_at is null;
  end if;
  return jsonb_build_object('ok', true, 'category', p_category, 'enabled', p_enabled);
end $$;

-- l'esportazione dei dati personali include anche il peso
create or replace function public.export_my_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  result jsonb := '{}'::jsonb;
  t text; w text; proj text; j jsonb;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'unauthenticated'); end if;
  for t, w, proj in
    select * from (values
      ('profiles',                  'id = $1',                              'to_jsonb(x)'),
      ('partnerships',              'alessia_id = $1 or phill_id = $1',     'to_jsonb(x)'),
      ('invitations',               'inviter_id = $1',                      $p$to_jsonb(x) - 'code_hash'$p$),
      ('sharing_permissions',       'owner_id = $1 or grantee_id = $1',     'to_jsonb(x)'),
      ('equipment',                 'owner_id = $1',                        'to_jsonb(x)'),
      ('workouts',                  'owner_id = $1',                        'to_jsonb(x)'),
      ('workout_exercises',         'owner_id = $1',                        'to_jsonb(x)'),
      ('workout_sessions',          'owner_id = $1',                        'to_jsonb(x)'),
      ('session_exercise_progress', 'owner_id = $1',                        'to_jsonb(x)'),
      ('exercise_feedback',         'owner_id = $1',                        'to_jsonb(x)'),
      ('workout_proposals',         'owner_id = $1 or proposer_id = $1',    'to_jsonb(x)'),
      ('habits',                    'owner_id = $1',                        'to_jsonb(x)'),
      ('habit_logs',                'owner_id = $1',                        'to_jsonb(x)'),
      ('goals',                     'owner_id = $1',                        'to_jsonb(x)'),
      ('calendar_events',           'owner_id = $1 or created_by = $1',     'to_jsonb(x)'),
      ('journal_entries',           'owner_id = $1',                        'to_jsonb(x)'),
      ('wellbeing_logs',            'owner_id = $1',                        'to_jsonb(x)'),
      ('wellbeing_notes',           'owner_id = $1',                        'to_jsonb(x)'),
      ('weight_records',            'owner_id = $1',                        'to_jsonb(x)'),
      ('progress_records',          'owner_id = $1',                        'to_jsonb(x)'),
      ('messages',                  'sender_id = $1 or recipient_id = $1',  'to_jsonb(x)'),
      ('message_receipts',          'recipient_id = $1',                    'to_jsonb(x)'),
      ('scheduled_messages',        'sender_id = $1',                       'to_jsonb(x)'),
      ('notifications',             'user_id = $1',                         'to_jsonb(x)'),
      ('notification_preferences',  'user_id = $1',                         'to_jsonb(x)'),
      ('user_settings',             'user_id = $1',                         'to_jsonb(x)'),
      ('push_subscriptions',        'user_id = $1',                         $p$to_jsonb(x) - 'auth' - 'p256dh'$p$),
      ('ai_preferences',            'user_id = $1',                         'to_jsonb(x)'),
      ('ai_generations',            'user_id = $1',                         'to_jsonb(x)')
    ) v(tbl, cond, expr)
  loop
    execute format('select coalesce(jsonb_agg(%s), ''[]''::jsonb) from public.%I x where %s', proj, t, w) into j using uid;
    result := result || jsonb_build_object(t, j);
  end loop;
  return jsonb_build_object('ok', true, 'exported_at', now(), 'data', result);
end $$;
