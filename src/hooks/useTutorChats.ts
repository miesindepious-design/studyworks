/**
 * The tutor's conversation list, as a component sees it.
 *
 * The store in `db/tutorChats.ts` is synchronous and knows nothing about React.
 * This keeps the list in state so the history panel re-renders when a
 * conversation is saved or deleted, without every caller having to remember to
 * reload.
 */
import { useCallback, useState } from 'react';

import {
  deleteThread, loadThreads, saveThread,
  type ChatThread,
} from '../db/tutorChats';

export function useTutorChats() {
  const [threads, setThreads] = useState<ChatThread[]>(() => loadThreads());

  const save = useCallback((thread: ChatThread) => {
    setThreads(saveThread(thread));
  }, []);

  const remove = useCallback((id: string) => {
    setThreads(deleteThread(id));
  }, []);

  return { threads, save, remove };
}
