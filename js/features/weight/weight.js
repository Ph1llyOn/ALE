// #/profilo/peso — peso settimanale di Alessia con grafico. Privato di default; condividerlo con Phill è una scelta sua (Privacy e dati).
import { h, errorBox, emptyState, withBusy, toast, spinner } from '../../core/ui.js';
import { getState } from '../../core/store.js';
import { listWeights, saveWeight, deleteWeight } from '../../core/api-weight.js';
import { pageHeader } from '../../components/controls.js';
import { profileErrorView } from '../../components/profile-error.js';
import { localDay, fmtDayMonth } from '../../core/format.js';
import { weightChart } from './weight-chart.js';
import { parseKg, formatKg, weekStart } from '../../data/weight-util.js';

export default async function weightView() {
  const { profile } = getState();
  if (!profile) return profileErrorView(getState().loadError);
  const today = localDay();
  let records = [];
  let editing = null;

  const formHost = h('section', { class: 'card stack' });
  const chartHost = h('section', { class: 'card stack' });
  const listHost = h('section', { class: 'card stack' });
  const root = h('main', { class: 'shell with-tabs stack' },
    pageHeader({ title: 'Il tuo peso', back: { href: '#/profilo', label: 'Profilo' } }),
    h('p', { class: 'muted' }, 'Una misura a settimana, se e quando ti va. Resta solo tua: lo condividi con Phill soltanto se lo decidi tu, da Privacy e dati.'),
    formHost, chartHost, listHost);

  function paintForm() {
    const thisWeek = records.find((r) => r.week_start === weekStart(today));
    const input = h('input', { id: 'w-kg', class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: 6, placeholder: 'es. 58,4',
      value: editing ? String(editing.weight_kg).replace('.', ',') : '', 'aria-label': 'Peso in chilogrammi' });
    const dateInput = h('input', { id: 'w-day', class: 'input', type: 'date', max: today, value: editing?.measured_on ?? today, 'aria-label': 'Giorno della misura' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const save = h('button', { class: 'btn', type: 'submit' }, editing ? 'Aggiorna' : 'Salva');
    const cancel = editing ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { editing = null; paintForm(); } }, 'Annulla') : null;
    formHost.replaceChildren(...[
      h('h2', { class: 'card-title' }, editing ? 'Correggi la misura' : 'Segna il peso'),
      !editing && thisWeek ? h('p', { class: 'muted small' }, `Questa settimana hai già segnato ${formatKg(thisWeek.weight_kg)}: salvando la aggiorni.`) : null,
      h('form', { class: 'stack', novalidate: true, onsubmit: (ev) => {
        ev.preventDefault(); error.textContent = '';
        withBusy(save, async () => {
          try {
            const { updated } = await saveWeight(profile.id, { kg: parseKg(input.value), day: dateInput.value }, today);
            toast(updated ? 'Misura aggiornata.' : 'Misura salvata.', 'success');
            editing = null; await refresh();
          } catch (err) { error.textContent = err.message; }
        });
      } },
      h('label', { class: 'field', for: 'w-kg' }, h('span', { class: 'label' }, 'Peso (kg)'), input),
      h('label', { class: 'field', for: 'w-day' }, h('span', { class: 'label' }, 'Giorno'), dateInput),
      error, h('div', { class: 'row' }, save, cancel))].filter(Boolean));
  }

  function paintChart() {
    chartHost.replaceChildren(h('h2', { class: 'card-title' }, 'Le ultime settimane'),
      records.length ? weightChart(records, today) : emptyState('Ancora nessuna misura', 'Quando vorrai, segna il primo valore: nessuna fretta.'));
  }

  function paintList() {
    listHost.replaceChildren(h('h2', { class: 'card-title' }, 'Le tue misure'),
      records.length ? h('ul', { class: 'plain-list' }, records.map((r) => h('li', { class: 'row' },
        h('span', { class: 'grow' }, h('span', { class: 'list-title' }, formatKg(r.weight_kg)), h('span', { class: 'muted block small' }, fmtDayMonth(`${r.measured_on}T12:00:00`))),
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Correggi la misura del ${r.measured_on}`, onclick: () => { editing = r; paintForm(); formHost.scrollIntoView?.({ block: 'center' }); } }, 'Correggi'),
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Elimina la misura del ${r.measured_on}`, onclick: (ev) => {
          if (!window.confirm('Eliminare questa misura?')) return;
          withBusy(ev.currentTarget, async () => { try { await deleteWeight(r.id); toast('Misura eliminata.'); await refresh(); } catch (err) { toast(err.message, 'error'); } });
        } }, 'Elimina')))) : h('p', { class: 'muted' }, 'Non c’è ancora nulla.'));
  }

  async function refresh() { records = await listWeights(profile.id); paintForm(); paintChart(); paintList(); }

  formHost.append(spinner());
  try { await refresh(); } catch (err) { formHost.replaceChildren(errorBox(err.message)); }
  return root;
}
