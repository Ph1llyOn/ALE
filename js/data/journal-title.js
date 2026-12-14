/** Titolo automatico quando lo lascia vuoto: le prime 4 parole significative della voce, calcolate qui (il testo non esce dal dispositivo). */
export function autoTitle(body) {
  const words = String(body ?? '').replace(/https?:\/\/\S+/g, ' ').split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  if (!words.length) return null;
  const t = words.slice(0, 4).join(' ');
  const cut = t.length > 40 ? t.slice(0, 40).replace(/\s+\S*$/, '') : t;
  return (cut.charAt(0).toUpperCase() + cut.slice(1)) + (words.length > 4 ? '…' : '');
}
