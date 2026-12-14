-- Test pgTAP: peso settimanale (weight_records) e categoria di condivisione 'weight'.
-- Attori: a1 (Alessia), b1 (Phill collegato), b2 (Phill estraneo), anonimo.
begin;
select no_plan();

create function pg_temp.login(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- esegue un comando come utente: 'ok:<righe>' | 'denied' | 'error:<sqlstate>'
create function pg_temp.try_sql(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare n int;
begin
  perform pg_temp.login(p_user);
  begin
    execute p_sql;
    get diagnostics n = row_count;
    reset role;
    return 'ok:' || n;
  exception
    when insufficient_privilege then reset role; return 'denied';
    when others then reset role; return 'error:' || sqlstate;
  end;
end $$;

create function pg_temp.scalar_as(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare r text;
begin
  perform pg_temp.login(p_user);
  begin execute p_sql into r; exception when others then r := 'error:' || sqlstate; end;
  reset role;
  return r;
end $$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000a082', 'a82@test.local', '{"role":"alessia","display_name":"Ale Peso"}'),
  ('00000000-0000-0000-0000-00000000b082', 'b82@test.local', '{"role":"phill","display_name":"Phill Peso"}'),
  ('00000000-0000-0000-0000-00000000b083', 'b83@test.local', '{"role":"phill","display_name":"Phill Estraneo"}');
insert into public.partnerships (alessia_id, phill_id) values ('00000000-0000-0000-0000-00000000a082', '00000000-0000-0000-0000-00000000b082');

-- ---------------------------------------------------------------- struttura
select has_table('public', 'weight_records', 'la tabella del peso esiste');
select is((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.weight_records'::regclass), true, 'RLS attiva e forzata');
select is(has_table_privilege('anon', 'public.weight_records', 'SELECT'), false, 'anon non legge il peso');
select is(has_column_privilege('authenticated', 'public.weight_records', 'owner_id', 'UPDATE'), false, 'il proprietario di una riga non si cambia');
select is(has_column_privilege('authenticated', 'public.weight_records', 'weight_kg', 'UPDATE'), true, 'il valore si può correggere');

-- ---------------------------------------------------------------- Alessia scrive i propri dati
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-12-07', 58.4)$$), 'ok:1', 'Alessia inserisce il peso della settimana');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-12-10', 58.6)$$), 'error:23505', 'una sola misura per settimana: nessun duplicato (anche in un altro giorno)');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-12-14', 58.9)$$), 'ok:1', 'la settimana dopo si può inserire');
select is((select week_start::text from public.weight_records where measured_on = '2026-12-10' or measured_on = '2026-12-07' limit 1), '2026-12-07', 'la settimana parte dal lunedì');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$update public.weight_records set weight_kg = 58.2 where measured_on = '2026-12-07'$$), 'ok:1', 'Alessia corregge un valore');
select is((select weight_kg::text from public.weight_records where measured_on = '2026-12-07'), '58.2', 'la correzione è salvata, senza duplicati');
select is((select count(*)::int from public.weight_records where owner_id = '00000000-0000-0000-0000-00000000a082'), 2, 'due settimane, due righe');

-- valori non validi
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-11-30', 10)$$), 'error:23514', 'peso troppo basso rifiutato');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-11-30', 500)$$), 'error:23514', 'peso troppo alto rifiutato');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-11-30', null)$$), 'error:23502', 'il valore è obbligatorio');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$insert into public.weight_records (owner_id, measured_on, weight_kg, week_start) values ('00000000-0000-0000-0000-00000000a082', '2026-11-30', 60, '2020-01-01')$$), 'error:428C9', 'la settimana non si imposta a mano (colonna generata)');

-- ---------------------------------------------------------------- privato di default
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000b082', 'select count(*)::text from public.weight_records'), '0', 'DEFAULT: Phill collegato non vede il peso');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000b083', 'select count(*)::text from public.weight_records'), '0', 'DEFAULT: un Phill estraneo non vede il peso');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000b082', $$insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a082', '2026-11-30', 60)$$), 'denied', 'Phill non può scrivere il peso di Alessia');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000b082', $$update public.weight_records set weight_kg = 1$$), 'ok:0', 'Phill non modifica nessuna riga');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000b082', $$delete from public.weight_records$$), 'ok:0', 'Phill non cancella nessuna riga');

-- ---------------------------------------------------------------- condivisione: solo se la categoria è attiva
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', $$select (public.set_sharing('weight', true))->>'ok'$$), 'true', 'Alessia condivide il peso');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000b082', 'select count(*)::text from public.weight_records'), '2', 'CONDIVISO: Phill vede le due misure');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000b083', 'select count(*)::text from public.weight_records'), '0', 'CONDIVISO: l''estraneo continua a non vedere nulla');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', $$select (public.set_sharing('wellbeing', true))->>'ok'$$), 'true', 'condividere un''altra categoria non cambia il resto');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', $$select (public.set_sharing('weight', false))->>'ok'$$), 'true', 'Alessia revoca il peso');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000b082', 'select count(*)::text from public.weight_records'), '0', 'REVOCA: Phill non vede più nulla, subito');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', $$select (public.set_sharing('peso', true))->>'error'$$), 'invalid_category', 'una categoria inventata è rifiutata');

-- ---------------------------------------------------------------- esportazione e cancellazione
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', $$select jsonb_array_length(public.export_my_data()->'data'->'weight_records')::text$$), '2', 'l''esportazione dei dati include il peso');
select is(pg_temp.try_sql('00000000-0000-0000-0000-00000000a082', $$delete from public.weight_records where measured_on = '2026-12-14'$$), 'ok:1', 'Alessia cancella una misura');
select is(pg_temp.scalar_as('00000000-0000-0000-0000-00000000a082', 'select count(*)::text from public.weight_records'), '1', 'ne resta una');

delete from auth.users where id = '00000000-0000-0000-0000-00000000a082';
select is((select count(*)::int from public.weight_records where owner_id = '00000000-0000-0000-0000-00000000a082'), 0, 'eliminando l''account non resta nessun peso');

select * from finish();
rollback;
