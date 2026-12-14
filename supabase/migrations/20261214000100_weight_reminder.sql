-- Promemoria settimanale del peso: opzionale (spento di default), solo per Alessia, una volta a settimana (lunedì dalle 10:00, ora di Roma)
-- e solo se in quella settimana non ha già segnato nulla. Il testo della notifica è neutro: compare anche sulla schermata di blocco.

alter table public.notification_preferences add column weight_reminder boolean not null default false;
grant insert (weight_reminder) on public.notification_preferences to authenticated;
grant update (weight_reminder) on public.notification_preferences to authenticated;

-- notify(): stessa logica di prima + il tipo 'weight' rispetta la nuova preferenza (mai attivo se non esplicitamente acceso)
create or replace function public.notify(p_user uuid, p_kind text, p_title text, p_body text default null, p_link text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  allowed boolean := true;
  nid uuid;
begin
  select case p_kind
           when 'message' then messages
           when 'proposal' then proposals
           when 'daily' then daily_motivation
           when 'reminder' then reminders
           when 'weight' then weight_reminder
           else true end
    into allowed from public.notification_preferences where user_id = p_user;
  if p_kind = 'weight' and not found then allowed := false; end if;
  if coalesce(allowed, true) is false then return null; end if;
  insert into public.notifications (user_id, kind, title, body, link)
  values (p_user, p_kind, left(p_title, 120), left(p_body, 500), p_link) returning id into nid;
  return nid;
end $$;
revoke all on function public.notify(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.generate_weight_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  rome timestamp := p_now at time zone 'Europe/Rome';
  wk date := (rome::date - (extract(isodow from rome)::int - 1));
  r record; n integer := 0;
begin
  if extract(isodow from rome)::int <> 1 or rome::time < time '10:00' then return 0; end if;
  for r in
    select p.id from public.profiles p
      join public.notification_preferences np on np.user_id = p.id
     where p.role = 'alessia' and np.weight_reminder
       and not exists (select 1 from public.weight_records w where w.owner_id = p.id and w.week_start = wk)
       and not exists (select 1 from public.notifications x where x.user_id = p.id and x.kind = 'weight' and x.created_at >= (wk::timestamp at time zone 'Europe/Rome'))
  loop
    if public.notify(r.id, 'weight', 'Un momento per te', 'Se ti va, apri ALE. per il tuo appuntamento della settimana.', '#/profilo/peso') is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.generate_weight_reminders(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'ale-weight-reminders';
    perform cron.schedule('ale-weight-reminders', '5 * * * *', 'select public.generate_weight_reminders()');
  end if;
end $$;
