-- Test pgTAP: promemoria settimanale del peso (opzionale, lunedì dalle 10:00 Roma, solo se non ha già segnato).
begin;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000a083', 'a83@test.local', '{"role":"alessia","display_name":"Ale"}'),
  ('00000000-0000-0000-0000-00000000a084', 'a84@test.local', '{"role":"alessia","display_name":"Ale Senza"}'),
  ('00000000-0000-0000-0000-00000000b083', 'b83@test.local', '{"role":"phill","display_name":"Phill"}');
insert into public.notification_preferences (user_id, weight_reminder) values
  ('00000000-0000-0000-0000-00000000a083', false),
  ('00000000-0000-0000-0000-00000000b083', true);
-- a084 non ha nessuna riga di preferenze

select is((select column_default from information_schema.columns where table_name = 'notification_preferences' and column_name = 'weight_reminder'), 'false', 'spento di default');
select is(public.generate_weight_reminders('2026-12-14 09:30+01'), 0, 'lunedì prima delle 10: niente');
select is(public.generate_weight_reminders('2026-12-14 10:30+01'), 0, 'preferenza spenta: niente');

update public.notification_preferences set weight_reminder = true where user_id = '00000000-0000-0000-0000-00000000a083';
select is(public.generate_weight_reminders('2026-12-15 10:30+01'), 0, 'martedì: niente');
select is(public.generate_weight_reminders('2026-12-14 10:30+01'), 1, 'lunedì dalle 10, preferenza accesa: una notifica (Phill e chi non ha preferenze esclusi)');
select is(public.generate_weight_reminders('2026-12-14 11:30+01'), 0, 'una sola volta a settimana');
select is((select count(*)::int from public.notifications where kind = 'weight'), 1, 'una notifica in tutto');
select ok((select title || ' ' || body from public.notifications where kind = 'weight') !~* 'peso|kg', 'testo neutro: niente "peso" sulla schermata di blocco');
select is((select link from public.notifications where kind = 'weight'), '#/profilo/peso', 'porta alla pagina giusta');
select is((select count(*)::int from public.notifications where user_id in ('00000000-0000-0000-0000-00000000a084', '00000000-0000-0000-0000-00000000b083')), 0, 'chi non ha acceso nulla e Phill non ricevono niente');

-- la settimana dopo: se ha già segnato il peso, niente
insert into public.weight_records (owner_id, measured_on, weight_kg) values ('00000000-0000-0000-0000-00000000a083', '2026-12-21', 58.0);
select is(public.generate_weight_reminders('2026-12-21 10:30+01'), 0, 'peso già segnato questa settimana: niente');
-- e la settimana ancora dopo, senza misura, torna
select is(public.generate_weight_reminders('2026-12-28 10:30+01'), 1, 'la settimana dopo, senza misura, il promemoria torna');

-- permessi
set local role authenticated;
select throws_ok($$select public.generate_weight_reminders()$$, '42501', null, 'non richiamabile dal client');
reset role;
select is(has_column_privilege('authenticated', 'public.notification_preferences', 'weight_reminder', 'UPDATE'), true, 'Alessia può accenderlo e spegnerlo');

select * from finish();
rollback;
