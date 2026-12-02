import { parseTaskDocument } from './task-document.js';

/**
 * Save one browser-preview task snapshot and its generated text view.
 * @param {Storage} storage Preview-local storage; tests supply an isolated fake.
 * @param {{json: string, view: string, expected: string|null}} snapshot Task snapshot, generated text and expected prior data.
 * @returns {void} Writes the snapshot or throws on stale data/storage failure.
 */
export function writePreviewTasks(storage, { json, view, expected }) {
  if (storage.getItem('file:todos.json') !== expected) throw new Error('data_conflict');
  if (expected != null) parseTaskDocument(expected);
  storage.setItem('file:todos.json', json);
  storage.setItem('file:TodoBall.txt', view);
  // Cleanup is repeatable if an older app writes the former generated view.
  // A cleanup failure must not report an already-saved task as unsaved.
  try { storage.removeItem('file:待办.txt'); } catch {}
}
