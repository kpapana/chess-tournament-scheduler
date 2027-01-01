// All data lives in this browser's localStorage. Nothing is sent anywhere.
import { validateTournament } from './logic.js?v=20270101g';

const KEY = 'chess-tournament-scheduler.v1';

export function loadAll() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    const list = Array.isArray(data?.tournaments) ? data.tournaments : [];
    return list.filter(validateTournament);
  } catch (e) {
    console.error('Could not read saved tournaments', e);
    return [];
  }
}

export function saveAll(tournaments) {
  const payload = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), tournaments });
  try {
    localStorage.setItem(KEY, payload);
    return true;
  } catch (e) {
    console.error('Could not save', e);
    alert('Could not save to this browser (storage may be full or blocked). Export a backup now.');
    return false;
  }
}

// Ask the browser not to clear this site's storage under pressure (best effort).
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
    return navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  } catch {
    return false;
  }
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
