// Pedal reports: how a researched tone sounded on the real pedal. Kept in this
// browser under "<pedal id>.toneReports" as { <tone id>: report } and copied as
// text to hand back to whoever maintains the tones. Pure (no DOM); functions
// take a Storage-like object so they can be tested.
//
// A report: { tone, name, at (ISO time), verdict, issues: [id], version, notes,
//             rev, slots: [{ effect, values, off? }] }
// slots = the settings that were played; rev = which library settings they were
// judged against (toneRev), so a tone that is changed later asks for a new try.
// A removed report stays as { tone, at, verdict: null }, so a backup from
// another device can't bring it back (the newest entry wins).

import { VERSIONS } from './tone-browse.js';

export const VERDICTS = { good: 'Sounds right', tweak: 'Close, needs work', bad: 'Doesn’t work' };
export const ISSUES = {
  muddy: 'Too muddy', thin: 'Too thin', bright: 'Too bright', dull: 'Too dull', dirty: 'Too dirty', clean: 'Too clean',
  noisy: 'Noisy', quiet: 'Too quiet', loud: 'Too loud', overflow: 'PROCESS OVERFLOW',
};
export const REPORT_NOTES_LENGTH = 500;

export function reportsKey(pedalId) {
  return `${pedalId}.toneReports`;
}

function isPlainObject(x) {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

// Like cleanNotes in recipe.js, but a report has room for more words.
function cleanText(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, REPORT_NOTES_LENGTH).trim();
}

// A short mark of a tone's library settings; it changes when any effect, knob or tweak does.
export function toneRev(tone) {
  const text = JSON.stringify([tone.slots.map((s) => [s.effect, s.values]), ['tooMuddy', 'tooThin'].map((k) => [tone[k].slot, tone[k].knob, tone[k].value])]);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

function cleanSlots(slots) {
  if (!Array.isArray(slots)) return [];
  return slots.filter((s) => isPlainObject(s) && typeof s.effect === 'string' && isPlainObject(s.values)).slice(0, 5)
    .map((s) => ({
      effect: s.effect,
      values: Object.fromEntries(Object.entries(s.values).filter(([, v]) => ['string', 'number'].includes(typeof v))),
      ...(s.off ? { off: true } : {}),
    }));
}

// A well-formed copy of a report, or null.
export function cleanReport(raw) {
  if (!isPlainObject(raw) || typeof raw.tone !== 'string' || !/^[a-z0-9-]{1,60}$/.test(raw.tone)) return null;
  const at = new Date(typeof raw.at === 'string' ? raw.at : NaN);
  if (Number.isNaN(at.getTime())) return null;
  if (raw.verdict === null) return { tone: raw.tone, at: at.toISOString(), verdict: null };
  if (!Object.hasOwn(VERDICTS, raw.verdict)) return null;
  return {
    tone: raw.tone,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : raw.tone,
    at: at.toISOString(),
    verdict: raw.verdict,
    issues: Object.keys(ISSUES).filter((id) => Array.isArray(raw.issues) && raw.issues.includes(id)),
    version: Object.hasOwn(VERSIONS, raw.version) ? raw.version : 'base',
    notes: cleanText(raw.notes),
    rev: typeof raw.rev === 'string' ? raw.rev.slice(0, 12) : '',
    slots: cleanSlots(raw.slots),
  };
}

export function cleanReports(raw) {
  const reports = {};
  for (const item of Object.values(isPlainObject(raw) ? raw : {})) {
    const report = cleanReport(item);
    if (report) reports[report.tone] = report;
  }
  return reports;
}

export function loadReports(storage, pedalId) {
  try {
    return cleanReports(JSON.parse(storage.getItem(reportsKey(pedalId)) ?? '{}'));
  } catch {
    return {};
  }
}

// Returns true if saved. Never throws.
export function saveReports(storage, reports, pedalId) {
  try {
    storage.setItem(reportsKey(pedalId), JSON.stringify(reports));
    return true;
  } catch {
    return false;
  }
}

// The report of a tone, or null when there is none (or it was removed).
export function reportFor(reports, toneId) {
  const report = Object.hasOwn(reports, toneId) ? reports[toneId] : null;
  return report?.verdict ? report : null;
}

// Was the report made with the settings the library has now?
export function isCurrent(report, tone) {
  return Boolean(report?.verdict) && report.rev === toneRev(tone);
}

// Both sets together: the newer report of a tone wins. changed = how many came from incoming.
export function mergeReports(local, incoming) {
  const reports = { ...local };
  let changed = 0;
  for (const [id, report] of Object.entries(incoming)) {
    if (reports[id] && reports[id].at >= report.at) continue;
    if (!reports[id] && !report.verdict) continue;
    reports[id] = report;
    changed++;
  }
  return { reports, changed };
}

// The slots of a recipe on the card, as a report keeps them.
export function playedSlots(recipe) {
  return cleanSlots(recipe.slots.map((s) => ({ effect: s.effectId, values: s.values, off: s.off })));
}

// What was played against the tone's own settings, one line per difference.
export function changedSettings(toneSlots, played, nameOf = (id) => id) {
  const order = (slots) => slots.map((s) => s.effect).join();
  if (order(toneSlots) !== order(played)) return [`Chain played: ${played.map((s) => nameOf(s.effect)).join(' > ')}`];
  const lines = [];
  played.forEach((slot, i) => {
    const where = `${i + 1} ${nameOf(slot.effect)}`;
    if (slot.off) lines.push(`${where}: switched off`);
    for (const [knob, value] of Object.entries(slot.values)) {
      const was = toneSlots[i].values[knob];
      if (was !== value) lines.push(`${where}: ${knob} ${was} > ${value}`);
    }
  });
  return lines;
}

// One report as text. The first line always reads "Tone report: <name> (<id>)";
// the settings played are written out in full, so the text stands on its own.
export function reportText(report, { tone = null, nameOf = (id) => id, pedalName = 'B2 Four' } = {}) {
  const lines = [
    `Tone report: ${report.name} (${report.tone})`,
    `Pedal: ${pedalName}, ${report.at.slice(0, 10)}`,
    `Verdict: ${VERDICTS[report.verdict]}`,
  ];
  if (report.issues.length) lines.push(`Heard: ${report.issues.map((id) => ISSUES[id]).join(', ')}`);
  if (report.version !== 'base') lines.push(`Version: with the "${VERSIONS[report.version]}" fix`);
  if (tone && !isCurrent(report, tone)) {
    lines.push('Settings: the library tone has changed since this report');
  } else if (tone) {
    const changes = changedSettings(tone.slots, report.slots, nameOf);
    lines.push(changes.length ? 'Changed from the library:' : 'Settings: as in the library');
    lines.push(...changes.map((c) => `- ${c}`));
  }
  if (report.notes) lines.push(`Notes: ${report.notes}`);
  lines.push('Played:');
  report.slots.forEach((s, i) => {
    lines.push(`${i + 1}. ${nameOf(s.effect)}${s.off ? ' (off)' : ''}: ${Object.entries(s.values).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  });
  return lines.join('\n');
}

// All reports, newest first, with a blank line between them.
export function allReportsText(reports, tones, options = {}) {
  return Object.values(reports).filter((r) => r.verdict)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map((r) => reportText(r, { ...options, tone: tones.find((t) => t.id === r.tone) ?? null }))
    .join('\n\n');
}
