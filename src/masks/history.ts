import type { Edit } from './edits';

export interface History { done: readonly Edit[]; undone: readonly Edit[] }

export const emptyHistory: History = { done: [], undone: [] };

export const add = (h: History, edit: Edit): History => ({ done: [...h.done, edit], undone: [] });

export const undo = (h: History): History =>
  h.done.length ? { done: h.done.slice(0, -1), undone: [...h.undone, h.done[h.done.length - 1]] } : h;

export const redo = (h: History): History =>
  h.undone.length ? { done: [...h.done, h.undone[h.undone.length - 1]], undone: h.undone.slice(0, -1) } : h;
