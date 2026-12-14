# Decisioni approvate e verifica di rispetto

Fonte: specifica di progetto (documento "ALE. — Specifica funzionale e tecnica" v1.0) e istruzioni successive.
Questa lista è il riferimento per non violare decisioni già prese. Aggiornata all'inizio della Fase 2 (26/11/2026).

## Prodotto
| Decisione | Stato |
|---|---|
| Nessuna pressione: niente classifiche, niente calorie/peso come obiettivo, niente giudizi sul corpo | `progress_records.kind` non ammette peso/misure; nessuna classifica nel modello dati |
| Abitudini sia predefinite sia personalizzate | `habits.preset_key` (predefinita) o libera |
| Logo tipografico "ALE." con punto rosa | fatto (Fase 0/1) |
| Push solo per messaggi di Phill, proposte, motivazione mattutina | tabelle `push_subscriptions`, `notifications`; invio in fase successiva |
| Onboarding saltabile e riprendibile dal Profilo | `ai_preferences` e inventario sono opzionali, nessun vincolo di completamento |
| Collegamento 1:1, un solo attivo per account | vincoli nel database (Fase 1), esteso alla Fase 2 (revoca di tutto alla fine) |
| Le proposte di Phill non sono obbligatorie; Alessia accetta/modifica/rifiuta | `workout_proposals` e `calendar_events.status = 'proposed'`: solo Alessia le decide |
| Il calendario non è uno strumento di controllo | Phill vede solo eventi *confermati* e solo se Alessia condivide `calendar` |

## Privacy e sicurezza
| Decisione | Stato |
|---|---|
| Il collegamento non dà accesso automatico ai dati | `can_view()` richiede un permesso esplicito per categoria; default: nessun permesso |
| Diario privato per impostazione predefinita | categoria `journal` + flag per singola voce (due chiavi) |
| Benessere privato per impostazione predefinita | categoria `wellbeing`; la nota libera è in una tabella separata, mai condivisibile |
| Condivisione revocabile in qualsiasi momento, effetto immediato | `revoked_at`; `can_view()` controlla anche che il collegamento sia attivo |
| RLS su ogni tabella; il database nega l'accesso, non solo l'interfaccia | RLS forzata su tutte le tabelle, verificata da test di sistema |
| Nessuna chiave segreta nel frontend | test automatici sui file tracciati |
| Consenso esplicito per l'AI; AI disattivabile; revocabile | `ai_preferences` (tutto disattivato di default) |
| Possibilità di eliminare l'account, senza dati orfani | `delete_my_account()` + test sul catalogo del database |
| Piano gratuito, nessun servizio a pagamento | invariato |
| SMTP rimandato (Mailpit in locale); prima dell'onboarding reale di Alessia: Resend gratuito con dominio verificato | rimandato; nessuna modifica alle impostazioni email remote |

## Fase 3 — ambito e interpretazioni (27/11/2026)
Richiesto e fatto: Home di Alessia (saluto dinamico, biglietti di Phill), navigazione a cinque sezioni, Profilo con
impostazioni/benessere/progressi/attrezzatura/privacy, Home e dashboard di Phill, biglietti (crea/modifica/elimina/storico),
messaggi immediati e programmati con invio server-side, temi chiaro/scuro/sistema.

Interpretazioni da confermare (la specifica non le dice esplicitamente):
| Tema | Scelta fatta | Perché |
|---|---|---|
| Stato di lettura | privato di Alessia; Phill non lo vede mai | "motivare senza mettere pressione" |
| Firma del biglietto | «Da <nome visualizzato>» (spec: «Da Phill») | coerente con il nome scelto da Phill |
| Modifica/eliminazione | Phill può modificare/eliminare anche biglietti già inviati | richiesto "modifica, eliminazione, storico" |
| Alessia può nascondere un biglietto | sì, dalla propria vista; non cancella la cronologia di Phill | "Ale deve poter controllare i propri dati" |
| Navigazione di Phill | Home, Messaggi, Profilo (dashboard separata, non le 5 sezioni) | spec §16: dashboard dedicata |
| Sezioni Attività/Calendario/Diario | presenti in navigazione come pagine "sta arrivando", senza dati finti | spec §4: cinque sezioni; funzioni non in questa fase |
| Progressi | andamento di umore/energia e conquiste (vuote finché non esistono le fonti) | nessun peso/misure, nessuna classifica |
| Attrezzatura | elenco con nome, note e "preferisco non usarlo" (l'onboarding guidato da Claude è Fase 4) | spec §7 |
| AI nelle impostazioni | non mostrata (non esiste ancora la funzione da consentire) | il consenso va chiesto quando serve |
| Proposte di Phill (schede/eventi) | non in questa fase | non nelle priorità |

## Tappe 1–4 (29/11/2026) — versione completa
| Tema | Decisione |
|---|---|
| Accesso | ALE/PHILL con PIN, niente email/password/registrazione/inviti (`docs/ACCESSO.md`); le tabelle di inviti restano nel database ma l'interfaccia non le usa |
| Biglietti consegnati | **immutabili e non eliminabili**; solo i programmati ancora in attesa si modificano, annullano, eliminano (sostituisce la regola della Fase 3) |
| Sezioni | Attività, Calendario, Diario, Benessere, Progressi/abitudini/obiettivi, Attrezzatura: complete, nessun segnaposto |
| Proposte di Phill | allenamenti (dal catalogo) ed eventi; Alessia accetta/modifica/rifiuta; Phill segue lo stato e può ritirare |
| Area di Phill | Home, Messaggi, Proposte, Condiviso con te (solo ciò che Alessia condivide, deciso dalla RLS), Profilo |
| AI | solo lato server, con consenso, controllo semantico fail-closed, ripiego onesto senza chiave (`docs/AI.md`) |
| Push | Web Push con VAPID; senza chiave privata sul server non parte e lo dichiara (`docs/NOTIFICHE.md`) |
| Eliminazione account | elimina l'intera conversazione per entrambi (confermato); richiede il PIN |
| Costi | nessun servizio a pagamento attivato |

## Non attivo per scelta (costi)
Anthropic API reale (serve una chiave finanziata), SMTP/email (non necessarie: accesso senza email), dominio personalizzato.

## Attrezzatura e linguaggio (26/11/2026)
- Gli attrezzi si scelgono da un elenco per categorie (`EQUIPMENT_CATALOG` in `js/data/exercises-core.js`, 31 voci) e si salvano come righe di `equipment`: restano modificabili ed eliminabili dal profilo di Alessia. Le voci scritte a mano continuano a funzionare.
- Il catalogo esercizi ha 9 esercizi in più (kettlebell, palla, palla medica, corda, cavigliere, tapis roulant, cyclette); l'AI e le schede propongono solo esercizi compatibili con l'inventario.
- Tutti i testi dell'app riscritti in italiano più semplice e naturale; solo i testi delle notifiche sulle proposte hanno richiesto una migrazione (`20261130000000_testi_notifiche.sql`), senza toccare permessi o logica.

## Allenamento intelligente (26/11/2026) — vedi `docs/ALLENAMENTO.md`
| Tema | Decisione |
|---|---|
| Motore | regole deterministiche condivise frontend/server; l'AI sceglie solo dentro i limiti e il server ricontrolla |
| Feedback sugli esercizi | tabella privata `exercise_feedback`, mai condivisibile con Phill; progressione prudente (servono più segnali) |
| Dolore o fastidio | l'esercizio non si ripropone per 14 giorni e non si aumenta mai |
| Sessione guidata | nulla parte da solo; una sola pressione per serie; il timer scaduto non conferma; tempo da timestamp |
| Piano settimanale | generato all'apertura dell'app; sessioni nuove automatiche, rimozioni solo con conferma; impegni personali sempre prioritari |
| Obiettivo dimagrimento | considerato nell'organizzazione (continuità, cardio sostenibile, forza, recupero) senza pesi, calorie o diete (decisione precedente confermata) |
| Tappetino | non conta come "attrezzo" per la preferenza «senza attrezzi» |
| Addominali e tapis roulant | preferenze di Alessia (modificabili), non obblighi quotidiani |
| Notifiche | controllo di integrità a ogni apertura con ripristino automatico (vedi `docs/NOTIFICHE.md`) |

## Chiusura (27/11/2026)
- Personalizzazione AI per umore solo con consenso; senza dati: tono neutro. Nessuna chiamata in più.
- `ai_generations` conservate 90 giorni, cancellazione notturna automatica.
- Interruttore «Suggerisci promemoria» rimosso (nessun effetto). Nessun nuovo sviluppo dopo la chiusura.

## Tutorial iniziale (27/11/2026) — vedi `docs/TUTORIAL.md`
- Solo Alessia; stato sull'account (non sul dispositivo), così vale su tutti i dispositivi.
- Alla prima Home di Alessia: il tutorial parte da solo una volta. «Esci» lascia l'avviso per riprendere, «Salta» e «Iniziamo» non riappaiono da soli.
- Gli account già esistenti senza stato vedono il tutorial una volta alla prossima Home.

## Peso settimanale e pensiero del giorno (14/12/2026)
- Peso: una misura a settimana (ISO, lunedì), correggibile; nessun obiettivo, BMI, frecce o giudizi; grafico con intervallo ampio per non ingigantire le oscillazioni. Privato di default; condivisibile con Phill solo dalla categoria «Peso» (`weight`). Mai inviato all'AI. Esportato con i dati; eliminato con l'account.
- Phill, in «Condiviso con te → Attività», vede anche i nomi degli esercizi delle sessioni finite (solo se Alessia condivide Attività).
- Pensiero del giorno: niente saluti/momento della giornata (il testo resta visibile tutto il giorno); con il consenso al diario il tono segue il diario con cautela (nessun riferimento a corpo/peso/aspetto se emerge sofferenza); una voce nuova riscrive il pensiero una sola volta al giorno.
- Diario: se il titolo è vuoto si ricava dalle prime parole, sul dispositivo (nessun invio a Gemini).
- Diario, titolo con Gemini (14/12/2026): se il titolo è vuoto, il titolo locale è salvato subito; poi, SOLO con AI attiva + «Usa le mie voci di diario», la funzione `ai` (azione `journal_title`) legge la voce dal database e propone 3-4 parole, che sostituiscono quello locale solo se non è stato cambiato nel frattempo. Una sola richiesta al modello, nessun secondo controllo, titolo validato (niente saluti, numeri, peso, markup); in caso di errore resta il locale. Limite 30 titoli/24 h; nello storico non resta nessun testo.

## Rifiniture (14/12/2026)
- Avvio graduale: senza storico si propongono fino a 3 sessioni a settimana (non più 2), sempre entro il numero scelto da lei; poi media recente + 1.
- Invito settimanale per la misura (preferenza `weight_reminder`, SPENTA di default, accendibile da Impostazioni → Notifiche): lunedì dalle 10:00 (ora di Roma), una sola volta a settimana, solo se non ha già segnato nulla. Testo neutro, senza la parola «peso», perché compare sulla schermata di blocco. Generato dal database (pg_cron), nessuna chiamata esterna.
- Avviso all'avvio dell'app (`render()` prima che la pagina fosse pronta) eliminato.
- CI: azioni GitHub aggiornate alle versioni che non usano più Node 20; Supabase CLI 3.6.
