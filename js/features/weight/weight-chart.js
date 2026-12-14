// Grafico a linea del peso settimanale, senza frecce rosse/verdi né giudizi: l'intervallo è ampio apposta per non ingigantire le oscillazioni.
import { h } from '../../core/ui.js';
import { sparkline } from '../../core/chart.js';
import { lastWeeks, alignWeekly, chartRange, formatKg } from '../../data/weight-util.js';
import { fmtDayMonth } from '../../core/format.js';

export function weightChart(records, today, weeks = 12) {
  const ws = lastWeeks(today, weeks);
  const values = alignWeekly(records, ws);
  const { min, max } = chartRange(values);
  const known = values.filter((v) => v != null);
  const label = `Peso settimanale delle ultime ${weeks} settimane: ${known.length ? `${known.length} misure, da ${formatKg(Math.min(...known))} a ${formatKg(Math.max(...known))}` : 'nessuna misura'}`;
  return h('div', { class: 'stack' },
    sparkline(values, { label, width: 320, height: 120, min, max }),
    h('p', { class: 'muted small' }, `Dal ${fmtDayMonth(`${ws[0]}T12:00:00`)} a oggi. Le settimane senza misura restano vuote: va bene così.`));
}
