import { useState, useMemo, useEffect, useRef, type ReactNode } from 'react';
import { Flashcard, Folder, PracticeQuestion } from '../types';
import { matchesSmartFilter } from '../utils/smartFolders';
import { recordReview } from '../db/streaks';
import { deleteFlashcard as deleteFlashcardAPI, bulkDeleteFlashcards } from '../api/flashcards';
import Celebration from './Celebration';
import { useProgression } from '../game/ProgressionContext';
import { isLeech, LEECH_THRESHOLD } from '../game/rules';
import { renderCloze } from '../utils/cloze';
import { useStudyGoals } from '../hooks/useStudyGoals';
import { useDeckSettings } from '../hooks/useDeckSettings';
import DeckProgressPanel from './DeckProgressPanel';
import { serverFixCard, type CardFix } from '../api/ai';
import ImportPanel from './ImportPanel';
import { canOfferCardFix, applyCardFix } from '../utils/cardFix';
import { saveSession, getRecentSessions, computeAggregate } from '../db/flashcardStats';
import type { SessionStat } from '../types';

import { limitsFor, tierAtLeast, type Tier } from '../config/plans';
type StudyMode = 'browse' | 'review' | 'practice-review' | 'intensive';

interface FlashcardsViewProps {
  flashcards: Flashcard[];
  setFlashcards: (flashcards: Flashcard[]) => void;
  addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  tier: Tier;
  setCurrentView: (view: string) => void;
  totalItems: number;
  folders: Folder[];
  setFolders: (folders: Folder[]) => void;
  practiceQuestions: PracticeQuestion[];
  setPracticeQuestions: (questions: PracticeQuestion[]) => void;
  /**
   * An item picked in the Study Plan. When set, the view jumps straight into
   * a review of that specific card or question instead of making the student
   * find it again.
   */
  pendingItem?: { kind: 'card' | 'question'; id: string } | null;
  /** Called once the pending item has been opened, so the app can clear it. */
  onPendingItemHandled?: () => void;
}

// SM-2 lives in `utils/sm2` so the same algorithm drives both flashcards
// and practice questions. Earlier versions had a local copy that hard-coded
// ef to 2.5 and never updated it; the new shared version is correct.
import { sm2 as sm2Impl } from '../utils/sm2';

import { IconAlert, IconBrain, IconBulb, IconChart, IconCheck, IconClose, IconFlame, IconFolder, IconParty, IconPencil, IconQuestion, IconSearch, IconShield, IconSparkles, IconTarget, IconTrash } from '../components/icons';
// Local wrapper that adds the `difficulty` label on top of the SRS state.
function sm2(card: Flashcard, quality: 0 | 1 | 2 | 3): Partial<Flashcard> {
  const r = sm2Impl(card, quality);
  return {
    ...r,
    difficulty: quality <= 1 ? 'hard' : quality === 2 ? 'medium' : 'easy',
  };
}

const DIFF_COLOR: Record<string, string> = { easy: '#DDF3E6', medium: '#FFF3CC', hard: '#FFD9CC' };
/**
 * The four recall ratings.
 *
 * The label and the colour already carry the meaning, so the button needs
 * no third signal. A face would be a fourth thing to look at, and a
 * drawn face at 14px is a smudge.
 */
const RATE_BTNS = [
  { label: 'Again', quality: 0 as const, color: 'var(--danger)' },
  { label: 'Hard',  quality: 1 as const, color: '#f97316' },
  { label: 'Good',  quality: 2 as const, color: 'var(--info)' },
  { label: 'Easy',  quality: 3 as const, color: 'var(--success)' },
];

export default function FlashcardsView({
  flashcards, setFlashcards, addToast, tier, setCurrentView,
  totalItems, folders, setFolders, practiceQuestions, setPracticeQuestions,
  pendingItem, onPendingItemHandled,
}: FlashcardsViewProps) {
  const isPro = tierAtLeast(tier, 'pro');
  const isMax = tierAtLeast(tier, 'max');
  const itemLimit = limitsFor(tier).items;
  const atItemLimit = itemLimit !== null && totalItems >= itemLimit;
  const nearItemLimit = itemLimit !== null && totalItems >= itemLimit - 10;

  // ── Form state ────────────────────────────────────────────────────────────
  const { award, syncStats } = useProgression();
  const { goals } = useStudyGoals();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer]     = useState('');
  const [tags, setTags]         = useState('');
  const [cardTopic, setCardTopic] = useState('');
  const [cardType, setCardType] = useState<'standard' | 'fill-in' | 'cloze'>('standard');
  const [selectedFolder, setSelectedFolder] = useState('default');
  const [newFolderName, setNewFolderName]   = useState('');
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const [formOpen, setFormOpen]       = useState(false);
  // The import panel — a student with cards somewhere else opens this
  // instead of retyping a deck they already have.
  const [showImport, setShowImport]   = useState(false);

  // ── AI leech fixer ────────────────────────────────────────────────────────
  // The card being fixed is tracked by id and looked up fresh from the array,
  // so the dialog can never apply a rewrite to a stale copy of the card.
  const [fixCardId, setFixCardId]       = useState<string | null>(null);
  const [fixLoading, setFixLoading]     = useState(false);
  const [fixError, setFixError]         = useState<string | null>(null);
  const [fixProposal, setFixProposal]   = useState<CardFix | null>(null);
  // The proposed wording is editable — the student reviews it and can tweak
  // it before anything is saved. Nothing overwrites the card silently.
  const [fixQuestion, setFixQuestion]   = useState('');
  const [fixAnswer, setFixAnswer]       = useState('');

  // ── Browse ────────────────────────────────────────────────────────────────
  const [currentCard, setCurrentCard] = useState(0);
  const [isFlipped, setIsFlipped]     = useState(false);
  const [filterFolder, setFilterFolder] = useState('all');
  const [filterDiff, setFilterDiff]     = useState<'all' | 'easy' | 'medium' | 'hard'>('all');
  const [filterLeech, setFilterLeech]   = useState(false);
  const [bulkMode, setBulkMode]         = useState(false);
  const [selected, setSelected]         = useState<Set<string>>(new Set());
  const [showStats, setShowStats]       = useState(false);
  // The persisted session history, loaded when the statistics panel opens.
  const [sessionHistory, setSessionHistory] = useState<SessionStat[]>([]);
  const [celebrate, setCelebrate]         = useState<{ icon: ReactNode; title: string; subtitle?: string } | null>(null);

  // ── Review ────────────────────────────────────────────────────────────────
  const [studyMode, setStudyMode]         = useState<StudyMode>('browse');
  const [reviewIndex, setReviewIndex]     = useState(0);
  const [reviewFlipped, setReviewFlipped] = useState(false);
  const [sessionStats, setSessionStats]   = useState({ again: 0, hard: 0, good: 0, easy: 0 });
  // When the Study Plan hands over a specific card or question, it is shown
  // first regardless of where it sits in the due queue. The focus is cleared
  // once it has been rated, and the session continues with the normal queue.
  const [reviewFocusId, setReviewFocusId]     = useState<string | null>(null);
  const [practiceFocusId, setPracticeFocusId] = useState<string | null>(null);

  // ── Session timing ─────────────────────────────────────────────────────────
  // Every finished session is written to the `flashcard_sessions` store, so
  // the statistics view can show how the student has actually been doing
  // over time rather than only what is on screen right now. The store and
  // the aggregate helpers already existed; nothing was ever writing to them.
  const sessionStartedAtRef = useRef<number | null>(null);
  // How long each card was on screen, in milliseconds. Averaged at the end.
  const responseTimesRef   = useRef<number[]>([]);
  const cardShownAtRef     = useRef<number | null>(null);

  // Fire-and-forget: every review contributes to the daily streak. We don't
  // await — IDB writes shouldn't block the UI. The streak widget on the
  // dashboard polls `getStreakData()` on view change and on focus, so it
  // picks up the new value within a beat.
  const bumpStreak = () => { recordReview().catch(() => {}); };

  // ── Practice questions ────────────────────────────────────────────────────
  const [showPractice, setShowPractice] = useState(false);
  const [qIdx, setQIdx]                 = useState(0);
  const [showAnswer, setShowAnswer]     = useState(false);

  // ── Due cards ─────────────────────────────────────────────────────────────
  // The daily limits apply here too. A backlog of eight hundred due cards
  // means a session of eight hundred, unless the limit caps it — and a
  // session of eight hundred is how a student stops studying.
  const { limits } = useDeckSettings();

  const dueCards = useMemo(() => {
    const now = new Date();
    return flashcards.filter(c => !c.nextReview || new Date(c.nextReview) <= now);
  }, [flashcards]);

  /** The due cards that fit within today's limits. */
  const todayCards = useMemo(() => {
    const reviews = dueCards.filter(c => (c.repetitions ?? 0) > 0 || (c.reviewHistory?.length ?? 0) > 0);
    const fresh = dueCards.filter(c => (c.repetitions ?? 0) === 0 && !(c.reviewHistory?.length ?? 0));
    if (reviews.length <= limits.reviewsPerDay && fresh.length <= limits.newPerDay) return dueCards;
    // Reviews first (they are already seen and due again), then new cards up
    // to the limit.
    return [...reviews.slice(0, limits.reviewsPerDay), ...fresh.slice(0, limits.newPerDay)];
  }, [dueCards, limits]);

  // Due practice questions — same SRS scheduler as flashcards. Practice
  // questions that have never been answered are treated as due.
  const duePracticeQuestions = useMemo(() => {
    const now = new Date();
    return practiceQuestions
      .filter(q => !q.nextReview || new Date(q.nextReview) <= now)
      .sort((a, b) => {
        // Most-overdue first; never-reviewed at the top.
        if (!a.nextReview && !b.nextReview) return 0;
        if (!a.nextReview) return -1;
        if (!b.nextReview) return 1;
        return new Date(a.nextReview).getTime() - new Date(b.nextReview).getTime();
      });
  }, [practiceQuestions]);
  const [practiceReviewIdx, setPracticeReviewIdx] = useState(0);
  const [practiceReveal, setPracticeReveal]       = useState(false);
  const [practiceChosen, setPracticeChosen]       = useState<string | null>(null);
  const focusedPracticeQuestion = practiceFocusId
    ? practiceQuestions.find(q => q.id === practiceFocusId)
    : undefined;
  const currentPracticeQuestion = focusedPracticeQuestion
    ?? duePracticeQuestions[practiceReviewIdx % Math.max(duePracticeQuestions.length, 1)];

  const reviewCards       = todayCards.length > 0 ? todayCards : (dueCards.length > 0 ? dueCards : flashcards);
  const focusedReviewCard = reviewFocusId ? flashcards.find(c => c.id === reviewFocusId) : undefined;
  const currentReviewCard = focusedReviewCard
    ?? reviewCards[reviewIndex % Math.max(reviewCards.length, 1)];
  const [fillInput, setFillInput] = useState('');
  const [fillSubmitted, setFillSubmitted] = useState(false);

  // ── Intensive study mode ───────────────────────────────────────────────────
  // Picks a subset of cards (the current filtered set), shuffles them, and
  // re-queues anything rated < Good at the end of each pass. The session
  // ends when every card has been rated Good or Easy at least once.
  const [intensiveQueue, setIntensiveQueue]     = useState<string[]>([]);
  const [intensiveIdx, setIntensiveIdx]         = useState(0);
  const [intensiveMastered, setIntensiveMastered] = useState(0);
  const [intensiveRounds, setIntensiveRounds]   = useState<Map<string, number>>(new Map());

  // The card at the head of the queue, looked up in the live flashcards list
  // so updates from rateCard() are reflected immediately.
  const currentIntensiveCard = intensiveQueue[intensiveIdx]
    ? flashcards.find(c => c.id === intensiveQueue[intensiveIdx])
    : undefined;

  // ── Filtered cards ────────────────────────────────────────────────────────
  const leechCards = useMemo(() => flashcards.filter(isLeech), [flashcards]);

  const filteredCards = flashcards.filter(c => {
    if (filterLeech && !isLeech(c)) return false;
    if (filterFolder !== 'all') {
      const folder = folders.find(f => f.id === filterFolder);
      if (folder?.isSmart && folder.smartFilter) {
        const asNote = { tags: c.tags, type: 'note', highlights: [], files: [] } as any;
        if (!matchesSmartFilter(asNote, folder.smartFilter)) return false;
      } else if (c.folderId !== filterFolder) return false;
    }
    if (filterDiff !== 'all' && c.difficulty !== filterDiff) return false;
    return true;
  });

  const card = filteredCards[Math.min(currentCard, Math.max(filteredCards.length - 1, 0))];

  // ── Stats ─────────────────────────────────────────────────────────────────
  const stats = {
    total:    flashcards.length,
    reviewed: flashcards.filter(c => (c.repetitions ?? 0) > 0).length,
    easy:     flashcards.filter(c => c.difficulty === 'easy').length,
    medium:   flashcards.filter(c => c.difficulty === 'medium').length,
    hard:     flashcards.filter(c => c.difficulty === 'hard').length,
    due:      dueCards.length,
    avgInterval: flashcards.length
      ? Math.round(flashcards.reduce((s, c) => s + (c.interval ?? 0), 0) / flashcards.length)
      : 0,
  };

  // Load the persisted session history when the statistics panel is opened.
  // The store has been written on every finished session since sessions were
  // first recorded; this is the first time anything read it back.
  useEffect(() => {
    if (!showStats) return;
    let alive = true;
    getRecentSessions(50)
      .then(sessions => { if (alive) setSessionHistory(sessions); })
      .catch(() => {});
    return () => { alive = false; };
  }, [showStats]);

  // ── Actions ───────────────────────────────────────────────────────────────
  /**
   * Write the finished session to the history store.
   *
   * The ratings are already counted in `sessionStats`; this adds the timing
   * that cannot be recovered later: how long the session took and how long
   * the student spent on each card. A session with no cards is not worth
   * recording.
   */
  const recordSession = (mode: SessionStat['mode']) => {
    const startedAt = sessionStartedAtRef.current;
    const cardsReviewed = sessionStats.again + sessionStats.hard + sessionStats.good + sessionStats.easy;
    if (!startedAt || cardsReviewed === 0) {
      sessionStartedAtRef.current = null;
      responseTimesRef.current = [];
      cardShownAtRef.current = null;
      return;
    }

    const duration = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const times = responseTimesRef.current;
    const avgResponseTime = times.length
      ? Math.round(times.reduce((a, b) => a + b, 0) / times.length / 1000)
      : 0;
    // "Correct" means the student did not have to say "Again".
    const correct = sessionStats.good + sessionStats.easy;

    const stat: SessionStat = {
      id: `${mode}-${startedAt}`,
      date: new Date().toISOString().slice(0, 10),
      mode,
      duration,
      cardsReviewed,
      again: sessionStats.again,
      hard: sessionStats.hard,
      good: sessionStats.good,
      easy: sessionStats.easy,
      accuracy: cardsReviewed > 0 ? correct / cardsReviewed : 0,
      avgResponseTime,
    };

    // Fire-and-forget — a failed history write must never interrupt a review.
    saveSession(stat).catch(err =>
      console.warn('[StudyWorks] Could not save session history:', err));

    sessionStartedAtRef.current = null;
    responseTimesRef.current = [];
    cardShownAtRef.current = null;
  };

  const startReview = () => {
    if (!isPro) { addToast('Spaced repetition is a Pro feature!', 'info'); setCurrentView('pricing'); return; }
    if (!flashcards.length) { addToast('Add some flashcards first!', 'info'); return; }
    setReviewIndex(0); setReviewFlipped(false);
    setSessionStats({ again: 0, hard: 0, good: 0, easy: 0 });
    sessionStartedAtRef.current = Date.now();
    responseTimesRef.current = [];
    cardShownAtRef.current = Date.now();
    setStudyMode('review');
  };

  const rateCard = (quality: 0 | 1 | 2 | 3) => {
    if (!currentReviewCard) return;
    const today = new Date().toISOString().slice(0, 10);
    setFlashcards(flashcards.map(c => {
      if (c.id !== currentReviewCard.id) return c;
      const srs = sm2(currentReviewCard, quality);
      // The review trail feeds the mastery map and the accuracy number, and
      // repeated "Again" ratings mark the card as a leech: the card is
      // broken, not the student.
      const history = [...(c.reviewHistory ?? []), { date: today, quality }].slice(-50);
      const leechCount = quality === 0 ? (c.leechCount ?? 0) + 1 : (c.leechCount ?? 0);
      return { ...c, ...srs, reviewHistory: history, leechCount };
    }));
    const key = RATE_BTNS[quality].label.toLowerCase() as keyof typeof sessionStats;
    setSessionStats(prev => ({ ...prev, [key]: prev[key] + 1 }));
    bumpStreak();
    award('flashcard_review');
    setReviewFlipped(false);
    // The hand-off card has been done — carry on with the normal queue.
    setReviewFocusId(null);
    // How long this card was on screen, for the session history.
    if (cardShownAtRef.current) {
      responseTimesRef.current.push(Date.now() - cardShownAtRef.current);
      cardShownAtRef.current = Date.now();
    }
    if (reviewIndex + 1 >= reviewCards.length) {
      setCelebrate({ icon: <IconParty size={22} />, title: 'Session complete', subtitle: `${reviewCards.length} card${reviewCards.length > 1 ? 's' : ''} reviewed.` });
      recordSession('review');
      setStudyMode('browse'); setReviewIndex(0);
      award('flashcard_session');
      // Absolute totals — the store keeps the larger value, so this is safe
      // to repeat.
      const totalReviewed = flashcards.reduce((n, c) => n + (c.reviewHistory?.length ?? 0), 0) + reviewCards.length;
      const cardsCreated = flashcards.length;
      syncStats({ flashcardsReviewed: totalReviewed, cardsCreated });
    } else {
      setReviewIndex(p => p + 1);
    }
  };

  // ── Practice question review (SRS) ────────────────────────────────────────
  // User rates their answer correct/incorrect. We run the same SM-2
  // algorithm (q=3 for correct, q=0 for wrong) and persist nextReview on
  // the question itself. The question is removed from the due queue when
  // its nextReview is in the future.
  const ratePractice = (correct: boolean) => {
    if (!currentPracticeQuestion) return;
    const srs = sm2Impl(currentPracticeQuestion, correct ? 3 : 0);
    setPracticeQuestions(practiceQuestions.map(q =>
      q.id === currentPracticeQuestion.id
        ? { ...q, ...srs, lastAnsweredCorrect: correct, updatedAt: new Date() }
        : q
    ));
    bumpStreak();
    award('practice_answered');
    setPracticeReveal(false);
    setPracticeChosen(null);
    // The hand-off question has been done — carry on with the normal queue.
    setPracticeFocusId(null);
    if (practiceReviewIdx + 1 >= duePracticeQuestions.length) {
      setCelebrate({ icon: <IconBrain size={22} />, title: 'Practice complete', subtitle: `${duePracticeQuestions.length} question${duePracticeQuestions.length > 1 ? 's' : ''} reviewed.` });
      setStudyMode('browse');
      setPracticeReviewIdx(0);
    } else {
      setPracticeReviewIdx(p => p + 1);
    }
  };

  const startPracticeReview = () => {
    if (!isPro) { addToast('Practice review is a Pro feature!', 'info'); setCurrentView('pricing'); return; }
    if (duePracticeQuestions.length === 0) { addToast('No practice questions due for review.', 'info'); return; }
    setShowPractice(false);
    setStudyMode('practice-review');
    setPracticeReviewIdx(0);
    setPracticeReveal(false);
    setPracticeChosen(null);
  };

  // ── Intensive mode actions ─────────────────────────────────────────────────
  // Fisher-Yates shuffle — used to randomise the queue so the user doesn't
  // see cards in the same order every pass.
  const shuffle = <T,>(arr: T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const startIntensive = () => {
    if (!isPro) { addToast('Intensive study is a Pro feature!', 'info'); setCurrentView('pricing'); return; }
    if (filteredCards.length === 0) { addToast('No cards match the current filters.', 'info'); return; }
    // Cap at 50 cards per session so a 5000-card library doesn't take
    // forever. The user can re-enter intensive to do the next 50.
    const subset = shuffle(filteredCards.slice(0, 50).map(c => c.id));
    setIntensiveQueue(subset);
    setIntensiveIdx(0);
    setIntensiveMastered(0);
    setIntensiveRounds(new Map());
    setReviewFlipped(false);
    sessionStartedAtRef.current = Date.now();
    responseTimesRef.current = [];
    cardShownAtRef.current = Date.now();
    setStudyMode('intensive');
  };

  const exitIntensive = () => {
    setStudyMode('browse');
    setIntensiveQueue([]);
    setIntensiveIdx(0);
  };

  // Called after the user rates a card in intensive mode. The rating is
  // applied to the card via sm2 (same as review mode) but we additionally
  // decide whether to re-queue the card or move on.
  //   - quality 0 (Again) or 1 (Hard): re-queue at the back of the current pass.
  //   - quality 2 (Good) or 3 (Easy): card is mastered for this session; advance.
  const rateIntensive = (quality: 0 | 1 | 2 | 3) => {
    if (!currentIntensiveCard) return;
    // Apply SRS to the card itself, with the review trail and leech counter.
    const today = new Date().toISOString().slice(0, 10);
    setFlashcards(flashcards.map(c => {
      if (c.id !== currentIntensiveCard.id) return c;
      const srs = sm2(currentIntensiveCard, quality);
      const history = [...(c.reviewHistory ?? []), { date: today, quality }].slice(-50);
      const leechCount = quality === 0 ? (c.leechCount ?? 0) + 1 : (c.leechCount ?? 0);
      return { ...c, ...srs, reviewHistory: history, leechCount };
    }));
    const key = RATE_BTNS[quality].label.toLowerCase() as keyof typeof sessionStats;
    setSessionStats(prev => ({ ...prev, [key]: prev[key] + 1 }));
    award('flashcard_review');
    if (cardShownAtRef.current) {
      responseTimesRef.current.push(Date.now() - cardShownAtRef.current);
      cardShownAtRef.current = Date.now();
    }

    const cardId = currentIntensiveCard.id;
    setIntensiveRounds(prev => {
      const next = new Map(prev);
      next.set(cardId, (next.get(cardId) ?? 0) + 1);
      return next;
    });

    setReviewFlipped(false);
    setIntensiveIdx(i => i + 1);
    bumpStreak();

    if (quality <= 1) {
      // Re-queue at the back of the current pass.
      setIntensiveQueue(q => [...q, cardId]);
    } else {
      // Mastered. Increment counter; will trigger end-of-session below.
      setIntensiveMastered(m => m + 1);
    }
  };

  // End the intensive session when every original card has been mastered.
  // We store the original queue length in a ref the first time intensive
  // mode is entered so we can detect "all original cards have a Good/Easy".
  const intensiveOriginalLenRef = useRef(0);
  useEffect(() => {
    if (studyMode === 'intensive' && intensiveQueue.length > 0 && intensiveOriginalLenRef.current === 0) {
      intensiveOriginalLenRef.current = intensiveQueue.length;
    }
    if (studyMode !== 'intensive') intensiveOriginalLenRef.current = 0;
  }, [studyMode, intensiveQueue]);

  // Reset fill-in state when moving to the next review card.
  useEffect(() => {
    setFillInput('');
    setFillSubmitted(false);
  }, [currentReviewCard?.id]);

  // ── Study plan hand-off ───────────────────────────────────────────────────
  // The Study Plan can hand over a specific card or question. Open it
  // directly rather than making the student hunt for it in the queue.
  useEffect(() => {
    if (!pendingItem) return;
    if (pendingItem.kind === 'card') {
      setReviewFocusId(pendingItem.id);
      setReviewFlipped(false);
      setSessionStats({ again: 0, hard: 0, good: 0, easy: 0 });
      sessionStartedAtRef.current = Date.now();
      responseTimesRef.current = [];
      cardShownAtRef.current = Date.now();
      setStudyMode('review');
    } else {
      setPracticeFocusId(pendingItem.id);
      setPracticeReveal(false);
      setPracticeChosen(null);
      setShowPractice(false);
      setStudyMode('practice-review');
    }
    onPendingItemHandled?.();
  }, [pendingItem]); // eslint-disable-line react-hooks/exhaustive-deps

  // End the session when every original card has been mastered at least once.
  const intensiveAllDone = intensiveOriginalLenRef.current > 0 && intensiveMastered >= intensiveOriginalLenRef.current;
  useEffect(() => {
    if (studyMode === 'intensive' && intensiveAllDone) {
      setCelebrate({ icon: <IconFlame size={22} />, title: 'Intensive complete', subtitle: `${intensiveOriginalLenRef.current} cards mastered.` });
      recordSession('intensive');
      exitIntensive();
    }
  }, [intensiveAllDone]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTags = tags.split(',').map(t => t.trim()).filter(Boolean);
    const topic = cardTopic.trim();
    const nextType = cardType;
    if (editingCard) {
      setFlashcards(flashcards.map(c => c.id === editingCard.id
        ? { ...c, question, answer, tags: parsedTags, folderId: selectedFolder, topic, type: nextType }
        : c));
      setEditingCard(null); setFormOpen(false);
      addToast('Flashcard updated!', 'success');
    } else {
      if (atItemLimit) { addToast(`${itemLimit} item limit reached.`, 'info'); setCurrentView('pricing'); return; }
      setFlashcards([{
        id: Date.now().toString(),
        question,
        answer,
        tags: parsedTags,
        createdAt: new Date(),
        folderId: selectedFolder,
        topic: topic || undefined,
        type: nextType,
        source: 'manual',
        repetitions: 0,
        interval: 0,
        ef: 2.5,
        leechCount: 0,
      }, ...flashcards]);
      setFormOpen(false); addToast('Flashcard added!', 'success');
      award(nextType === 'cloze' ? 'cloze_created' : 'card_created');
      syncStats({ cardsCreated: flashcards.length + 1 });
    }
    setQuestion(''); setAnswer(''); setTags(''); setCardTopic(''); setCardType('standard');
  };

  const startEdit = (c: Flashcard) => { setEditingCard(c); setQuestion(c.question); setAnswer(c.answer); setTags(c.tags.join(', ')); setSelectedFolder(c.folderId || 'default'); setCardTopic(c.topic ?? ''); setCardType(c.type ?? 'standard'); setFormOpen(true); };
  const cancelEdit = () => { setEditingCard(null); setQuestion(''); setAnswer(''); setTags(''); setCardTopic(''); setCardType('standard'); setFormOpen(false); };

  // ── AI leech fixer ────────────────────────────────────────────────────────
  // The card being fixed is looked up fresh from the array at every step, so
  // the dialog can never apply a rewrite to a stale copy of the card.
  const fixingCard = fixCardId ? flashcards.find(c => c.id === fixCardId) ?? null : null;

  const openFix = async (c: Flashcard) => {
    if (!isMax) { addToast('The AI leech fixer is a Max feature!', 'info'); setCurrentView('pricing'); return; }
    setFixCardId(c.id);
    setFixError(null);
    setFixProposal(null);
    setFixQuestion('');
    setFixAnswer('');
    setFixLoading(true);
    try {
      const proposal = await serverFixCard(c.question, c.answer, { topic: c.topic, leechCount: c.leechCount });
      setFixProposal(proposal);
      setFixQuestion(proposal.question);
      setFixAnswer(proposal.answer);
    } catch (e) {
      setFixError((e as Error).message || 'The rewrite failed. Try again in a moment.');
    } finally {
      setFixLoading(false);
    }
  };

  const retryFix = () => {
    if (fixingCard) openFix(fixingCard);
  };

  const closeFix = () => {
    setFixCardId(null);
    setFixProposal(null);
    setFixError(null);
    setFixLoading(false);
  };

  const acceptFix = () => {
    if (!fixingCard || !fixQuestion.trim() || !fixAnswer.trim()) return;
    setFlashcards(flashcards.map(c => c.id === fixingCard.id
      ? applyCardFix(c, { question: fixQuestion.trim(), answer: fixAnswer.trim(), whatChanged: fixProposal?.whatChanged ?? '' })
      : c));
    award('leech_fixed');
    addToast('Card rewritten — tough card fixed!', 'success');
    closeFix();
  };

  const deleteFlashcard = async (id: string) => {
    if (!confirm('Delete this flashcard?')) return;
    try {
      await deleteFlashcardAPI(id);
    } catch (e) {
      console.warn('[StudyWorks] Server flashcard delete failed, keeping local removal:', e);
    } finally {
      const updated = flashcards.filter(c => c.id !== id);
      setFlashcards(updated);
      if (currentCard >= updated.length && updated.length > 0) setCurrentCard(updated.length - 1);
      addToast('Flashcard deleted.', 'success');
    }
  };

  const addFolder = () => {
    if (!isPro) { addToast('Folders are a Pro feature!', 'info'); setCurrentView('pricing'); return; }
    if (newFolderName.trim()) { setFolders([...folders, { id: Date.now().toString(), name: newFolderName.trim(), createdAt: new Date() }]); setNewFolderName(''); addToast('Folder added!', 'success'); }
  };

  const nextCard = () => { setCurrentCard(p => (p + 1) % filteredCards.length); setIsFlipped(false); };
  const prevCard = () => { setCurrentCard(p => (p - 1 + filteredCards.length) % filteredCards.length); setIsFlipped(false); };

  const toggleSelect = (id: string) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const bulkDelete = async () => {
    if (!selected.size) return;
    if (!confirm(`Delete ${selected.size} flashcard${selected.size > 1 ? 's' : ''}?`)) return;
    try {
      await bulkDeleteFlashcards(Array.from(selected));
    } catch (e) {
      console.warn('[StudyWorks] Server bulk flashcard delete failed, keeping local removal:', e);
    } finally {
      setFlashcards(flashcards.filter(c => !selected.has(c.id)));
      setSelected(new Set()); setBulkMode(false); setCurrentCard(0);
      addToast(`Deleted ${selected.size} flashcard${selected.size > 1 ? 's' : ''}.`, 'success');
    }
  };

  const deletePQ = (id: string) => {
    if (!confirm('Delete this practice question?')) return;
    const updated = practiceQuestions.filter(q => q.id !== id);
    setPracticeQuestions(updated);
    if (qIdx >= updated.length && updated.length > 0) setQIdx(updated.length - 1);
    addToast('Practice question deleted.', 'success');
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div>
      {/* Header */}
      <div className="page-header">
        <div>
          <span className="sw-label">Study</span>
          <h2>Flashcards</h2>
          <p className="text-sm text-muted">
            {flashcards.length} card{flashcards.length === 1 ? '' : 's'}
            {dueCards.length > 0 && ` · ${dueCards.length} due for review`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {isPro && (
            <button
              className="btn btn-secondary"
              onClick={() => setShowImport(v => !v)}
              title="Bring cards in from Quizlet, Notion or Google Docs"
            >
              {showImport ? 'Close import' : 'Import cards'}
            </button>
          )}
          {isPro && practiceQuestions.length > 0 && (
            <button className="btn btn-secondary" onClick={() => { setShowPractice(o => !o); setStudyMode('browse'); }}>
              {showPractice ? 'Hide Practice' : 'Practice Qs'}
            </button>
          )}
          {isPro && flashcards.length > 0 && studyMode === 'browse' && (
            <button className="btn btn-secondary" data-copilot="start-review" onClick={startReview}>
             <IconBrain size={15} /> Spaced Review
              {dueCards.length > 0 && <span className="badge badge-danger" style={{ marginLeft: 4 }}>{dueCards.length}</span>}
            </button>
          )}
          {isPro && practiceQuestions.length > 0 && studyMode === 'browse' && (
            <button className="btn btn-secondary" onClick={startPracticeReview}>
             <IconQuestion size={15} /> Practice Review
              {duePracticeQuestions.length > 0 && <span className="badge badge-danger" style={{ marginLeft: 4 }}>{duePracticeQuestions.length}</span>}
            </button>
          )}
          {isPro && studyMode === 'browse' && filteredCards.length > 0 && (
            <button className="btn btn-secondary" onClick={startIntensive}>
              <IconTarget size={15} />Intensive
            </button>
          )}
          {flashcards.length > 0 && <button className="btn btn-secondary" onClick={() => setShowStats(s => !s)} title="Statistics"><IconChart size={15} /></button>}
          {studyMode === 'review' && <button className="btn btn-secondary" onClick={() => setStudyMode('browse')}>Exit Review</button>}
          {studyMode === 'practice-review' && <button className="btn btn-secondary" onClick={() => setStudyMode('browse')}>Exit Practice Review</button>}
          {studyMode === 'intensive' && <button className="btn btn-secondary" onClick={exitIntensive}>Exit Intensive</button>}
          <button className="btn btn-primary" onClick={() => { if (!editingCard) setFormOpen(o => !o); }}>
            {formOpen ? 'Close' : 'New card'}
          </button>
        </div>
      </div>

      {/* Stats */}
      {showStats && flashcards.length > 0 && (
        <div className="card animate-in" style={{ marginBottom: '1.5rem' }}>
          <div className="card-header">
            <span className="card-title"><IconChart size={15} />Statistics</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowStats(false)} aria-label="Close statistics" title="Close statistics"><IconClose size={15} /></button>
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            {[
              { label: 'Total',      value: stats.total,       color: 'var(--accent)'   },
              { label: 'Reviewed',   value: stats.reviewed,    color: 'var(--accent-2)' },
              { label: 'Due today',  value: stats.due,         color: stats.due > 0 ? 'var(--danger)' : 'var(--success)' },
              { label: 'Easy',       value: stats.easy,        color: 'var(--success)' },
              { label: 'Medium',     value: stats.medium,      color: 'var(--warning)' },
              { label: 'Hard',       value: stats.hard,        color: 'var(--danger)' },
              { label: 'Avg interval', value: `${stats.avgInterval}d`, color: 'var(--text-2)' },
            ].map(s => (
              <div key={s.label} className="stat-card" style={{ flexDirection: 'column', alignItems: 'center', gap: '0.35rem', padding: '0.875rem' }}>
                <p style={{ fontSize: '1.5rem', fontWeight: 800, color: s.color }}>{s.value}</p>
                <p className="text-xs text-muted">{s.label}</p>
              </div>
            ))}
          </div>
          {/* Session history — the persisted record of past sessions. */}
          {sessionHistory.length > 0 && (
            <div style={{ marginTop: '1.25rem' }}>
              <p className="text-xs text-muted" style={{ marginBottom: '0.5rem' }}>
                Session history · last {sessionHistory.length}
              </p>
              {(() => {
                const agg = computeAggregate(sessionHistory);
                return (
                  <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.6rem', marginBottom: '0.75rem' }}>
                    {[
                      { label: 'Sessions',  value: agg.sessions,      color: 'var(--accent)' },
                      { label: 'Cards',     value: agg.totalReviews, color: 'var(--accent-2)' },
                      { label: 'Accuracy',  value: `${Math.round(agg.accuracy * 100)}%`, color: 'var(--success)' },
                      { label: 'Avg time',  value: `${agg.avgResponseTime}s`, color: 'var(--text-2)' },
                      { label: 'Study time', value: `${agg.totalMinutes}m`, color: 'var(--text-2)' },
                    ].map(s => (
                      <div key={s.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.2rem', padding: '0.6rem', borderRadius: 'var(--radius)', background: 'var(--surface-2)' }}>
                        <span style={{ fontSize: '1.05rem', fontWeight: 800, color: s.color, fontVariantNumeric: 'tabular-nums' }}>{s.value}</span>
                        <span className="text-xs text-muted">{s.label}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {sessionHistory.slice(0, 8).map(s => (
                  <div key={s.id} style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-2)' }}>
                    <span style={{ minWidth: '4.5rem', color: 'var(--text-3)' }}>{s.date.slice(5)}</span>
                    <span className="tag" style={{ fontSize: '0.68rem' }}>{s.mode}</span>
                    <span>{s.cardsReviewed} cards</span>
                    <span>· {Math.round(s.accuracy * 100)}% right</span>
                    <span>· {Math.max(1, Math.round(s.duration / 60))}m</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {stats.total > 0 && (
            <div>
              <p className="text-xs text-muted" style={{ marginBottom: '0.375rem' }}>Difficulty distribution</p>
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${(stats.easy / stats.total) * 100}%`, background: 'linear-gradient(90deg, var(--success), #34d399)' }} />
                <div className="progress-fill" style={{ width: `${(stats.medium / stats.total) * 100}%`, background: 'linear-gradient(90deg, var(--warning), #fbbf24)', marginLeft: 2 }} />
                <div className="progress-fill" style={{ width: `${(stats.hard / stats.total) * 100}%`, background: 'linear-gradient(90deg, var(--danger), #fb7185)', marginLeft: 2 }} />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                <span className="text-xs text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--success)', display: 'inline-block' }} /> Easy {stats.easy}</span>
                <span className="text-xs text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--warning)', display: 'inline-block' }} /> Medium {stats.medium}</span>
                <span className="text-xs text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--danger)', display: 'inline-block' }} /> Hard {stats.hard}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Limit warning */}
      {nearItemLimit && (
        <div className="limit-warning">
          <span style={{ fontSize: '1.25rem' }}><IconAlert size={16} /></span>
          <p>Approaching your {itemLimit} item limit!</p>
          <button className="btn btn-secondary btn-sm" onClick={() => setCurrentView('pricing')}>Upgrade</button>
        </div>
      )}

      {/* Import panel */}
      {showImport && (
        <div className="animate-in" style={{ marginBottom: '1.25rem' }}>
          <ImportPanel
            flashcards={flashcards}
            setFlashcards={setFlashcards}
            folders={folders}
            onToast={addToast}
            onImported={count => award('card_created', count)}
          />
        </div>
      )}

      {/* Add/Edit form */}
      {(formOpen || editingCard) && (
        <div className="card animate-in" style={{ marginBottom: '1.75rem' }}>
          <div className="card-header">
            <span className="card-title">{editingCard ? 'Edit Flashcard' : 'New Flashcard'}</span>
            {itemLimit !== null && <span className="tag accent">{totalItems}/{itemLimit} items</span>}
          </div>
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
            <div className="sw-two-col">
              <select className="select" value={selectedFolder} onChange={e => setSelectedFolder(e.target.value)}>
                {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              {isPro && (
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input type="text" className="input" placeholder="New folder name" value={newFolderName} onChange={e => setNewFolderName(e.target.value)} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={addFolder}>+ Folder</button>
                </div>
              )}
            </div>
            <input type="text" className="input" placeholder="Question" value={question} onChange={e => setQuestion(e.target.value)} required />
            <textarea className="textarea" placeholder="Answer" rows={3} value={answer} onChange={e => setAnswer(e.target.value)} required />
            <input type="text" className="input" placeholder="Tags (comma separated)" value={tags} onChange={e => setTags(e.target.value)} />
            <div className="sw-two-col">
              <input
                type="text"
                className="input"
                placeholder="Topic (e.g. Biology) — builds your mastery map"
                value={cardTopic}
                onChange={e => setCardTopic(e.target.value)}
              />
              <select
                className="select"
                value={cardType}
                onChange={e => setCardType(e.target.value as 'standard' | 'fill-in' | 'cloze')}
                title="Cloze cards hide {{c1}} inside the question"
              >
                <option value="standard">Standard (Q → A)</option>
                <option value="fill-in">Fill-in (type the answer)</option>
                <option value="cloze">Cloze (hide part of the question)</option>
              </select>
            </div>
            {cardType === 'cloze' && (
              <p className="text-xs text-muted">
                Write the question with <code>{'{{c1}}'}</code> where the missing word goes — for example:{' '}
                <em>The powerhouse of the cell is the {'{{c1}}'}</em> with answer <em>mitochondria</em>.
              </p>
            )}
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" disabled={!editingCard && atItemLimit}>
                {!editingCard && atItemLimit ? 'Upgrade to Add More' : editingCard ? 'Update' : 'Add Flashcard'}
              </button>
              {editingCard && <button type="button" className="btn btn-secondary" onClick={cancelEdit}>Cancel</button>}
            </div>
          </form>
        </div>
      )}

      {/* Spaced Review */}
      {studyMode === 'review' && isPro && (
        <div className="animate-in" style={{ maxWidth: '580px', margin: '0 auto', marginBottom: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 style={{ fontWeight: 700 }}><IconBrain size={15} />Review Session</h3>
            <div style={{ display: 'flex', gap: '0.75rem', fontSize: '0.8125rem', fontWeight: 600 }}>
              {RATE_BTNS.map(b => (
                <span key={b.label} style={{ color: b.color, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <span aria-hidden="true" style={{ width: '7px', height: '7px', borderRadius: '50%', background: b.color }} />
                  {sessionStats[b.label.toLowerCase() as keyof typeof sessionStats]}
                </span>
              ))}
            </div>
          </div>
          <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>Card {reviewIndex + 1} of {reviewCards.length} · {dueCards.length} due today</p>
          <div className={`flip-card${reviewFlipped ? ' flipped' : ''}`} onClick={() => setReviewFlipped(f => !f)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && setReviewFlipped(f => !f)}>
            <div className="flip-inner">
              <div className="flip-face front" style={{ minHeight: '240px' }}>
                {currentReviewCard?.difficulty && (
                  <span style={{ position: 'absolute', top: '1rem', left: '1rem', background: DIFF_COLOR[currentReviewCard.difficulty] || '#e5e7eb', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.75rem', fontWeight: 600 }}>
                    {currentReviewCard.difficulty} · {currentReviewCard.interval ?? 0}d
                  </span>
                )}
                <p className="text-xs text-muted" style={{ marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Question</p>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{currentReviewCard?.question}</h3>
                <p className="text-xs text-muted" style={{ marginTop: '1.25rem' }}>Click or press Enter to flip</p>
              </div>
              <div className="flip-face back" style={{ minHeight: '240px' }}>
                <p className="text-xs" style={{ marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent)' }}>Answer</p>
                {currentReviewCard?.type === 'fill-in' ? (
                  <div>
                    <p className="text-sm text-muted" style={{ marginBottom: '0.75rem' }}>Type the missing answer from memory.</p>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        className="input"
                        placeholder="Type your answer…"
                        value={fillInput}
                        onChange={e => setFillInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && !fillSubmitted && setFillSubmitted(true)}
                        disabled={fillSubmitted}
                      />
                      <button className="btn btn-primary btn-sm" onClick={() => setFillSubmitted(true)} disabled={fillSubmitted || !fillInput.trim()}>Check</button>
                    </div>
                    {fillSubmitted && (
                      <div className="animate-in" style={{ marginTop: '0.75rem', background: 'var(--surface-2)', borderRadius: 'var(--radius)', padding: '0.75rem', border: '1px solid var(--border)' }}>
                        <p className="text-xs" style={{ color: 'var(--accent)', marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Expected answer</p>
                        <p style={{ fontWeight: 700 }}>{currentReviewCard?.answer}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{currentReviewCard?.answer}</h3>
                )}
              </div>
            </div>
          </div>
          <div style={{ marginTop: '1.25rem', minHeight: '52px' }}>
            {reviewFlipped ? (
              <div style={{ display: 'flex', justifyContent: 'center', gap: '0.625rem', flexWrap: 'wrap' }}>
                {RATE_BTNS.map(b => (
                  <button key={b.label} className={`rate-btn ${b.label.toLowerCase()}`} onClick={() => rateCard(b.quality)}>
                    {b.label}
                  </button>
                ))}
              </div>
            ) : <p className="text-sm text-muted" style={{ textAlign: 'center' }}>Flip the card first, then rate it</p>}
          </div>
        </div>
      )}

      {/* Practice Review — SRS-driven review of due practice questions */}
      {studyMode === 'practice-review' && isPro && currentPracticeQuestion && (
        <div className="animate-in" style={{ maxWidth: '580px', margin: '0 auto', marginBottom: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 style={{ fontWeight: 700 }}><IconQuestion size={15} /> Practice Review</h3>
            <span className="tag">{duePracticeQuestions.length} due</span>
          </div>
          <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>
            Question {practiceReviewIdx + 1} of {duePracticeQuestions.length}
            {currentPracticeQuestion.repetitions ? ` · rep ${currentPracticeQuestion.repetitions} · ${currentPracticeQuestion.interval ?? 0}d` : ''}
          </p>
          <div className="card" style={{ padding: '1.75rem', minHeight: '200px', position: 'relative' }}>
            <span className="tag primary" style={{ marginBottom: '0.75rem', display: 'inline-flex' }}>{currentPracticeQuestion.type}</span>
            <h3 style={{ fontSize: '1.125rem', fontWeight: 700, marginBottom: '1rem' }}>{currentPracticeQuestion.question}</h3>

            {currentPracticeQuestion.type === 'multiple-choice' && currentPracticeQuestion.options?.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {currentPracticeQuestion.options.map((opt) => {
                  const isChosen   = practiceChosen === opt;
                  const isCorrect  = opt === currentPracticeQuestion.answer;
                  const showResult = practiceReveal;
                  return (
                    <button
                      key={opt}
                      onClick={() => { setPracticeChosen(opt); setPracticeReveal(true); }}
                      className="btn btn-secondary"
                      style={{
                        justifyContent: 'flex-start', textAlign: 'left',
                        borderColor: showResult && isCorrect ? 'var(--success)' : (showResult && isChosen && !isCorrect ? 'var(--danger)' : undefined),
                        background:  showResult && isCorrect ? '#d1fae5' : (showResult && isChosen && !isCorrect ? '#fee2e2' : undefined),
                      }}
                    >
                      {opt}
                      {showResult && isCorrect && <span style={{ marginLeft: 'auto' }}></span>}
                      {showResult && isChosen && !isCorrect && <span style={{ marginLeft: 'auto' }}></span>}
                    </button>
                  );
                })}
              </div>
            ) : currentPracticeQuestion.type === 'true-false' ? (
              <div style={{ display: 'flex', gap: '0.75rem' }} onClick={e => e.stopPropagation()}>
                {['True', 'False'].map(opt => {
                  const isChosen  = practiceChosen === opt;
                  const isCorrect = opt === currentPracticeQuestion.answer;
                  const showResult = practiceReveal;
                  return (
                    <button key={opt}
                      onClick={() => { setPracticeChosen(opt); setPracticeReveal(true); }}
                      className="btn btn-secondary"
                      style={{
                        flex: 1,
                        borderColor: showResult && isCorrect ? 'var(--success)' : (showResult && isChosen && !isCorrect ? 'var(--danger)' : undefined),
                        background:  showResult && isCorrect ? '#d1fae5' : (showResult && isChosen && !isCorrect ? '#fee2e2' : undefined),
                      }}
                    >{opt}</button>
                  );
                })}
              </div>
            ) : (
              <div>
                <p className="text-xs text-muted" style={{ marginBottom: '0.5rem' }}>Open answer — recall it in your head, then reveal.</p>
                {!practiceReveal
                  ? <button className="btn btn-secondary w-full" onClick={() => setPracticeReveal(true)}>Reveal answer</button>
                  : <div className="animate-in" style={{ background: 'var(--surface-2)', borderRadius: 'var(--radius)', padding: '1rem', border: '1px solid var(--border)' }}>
                      <p className="text-xs" style={{ color: 'var(--accent)', marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Answer</p>
                      <p style={{ fontWeight: 700 }}>{currentPracticeQuestion.answer}</p>
                    </div>
                }
              </div>
            )}
          </div>

          {practiceReveal && (
            <div style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'center', gap: '0.75rem' }}>
              <button className="btn btn-secondary" onClick={() => ratePractice(false)}
                style={{ borderColor: 'var(--danger)', color: 'var(--danger)', minWidth: '140px' }}>
                <IconClose size={15} /> I got it wrong
              </button>
              <button className="btn btn-primary" onClick={() => ratePractice(true)}
                style={{ minWidth: '140px' }}>
                I got it right
              </button>
            </div>
          )}
          {!practiceReveal && currentPracticeQuestion.type !== 'open' && (
            <p className="text-sm text-muted" style={{ marginTop: '1rem', textAlign: 'center' }}>Pick an option to see the answer, then rate yourself.</p>
          )}
        </div>
      )}

      {/* Intensive study mode — shuffle + re-queue Until-Mastered */}
      {studyMode === 'intensive' && isPro && currentIntensiveCard && (
        <div className="animate-in" style={{ maxWidth: '580px', margin: '0 auto', marginBottom: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 style={{ fontWeight: 700 }}><IconTarget size={15} />Intensive</h3>
            <div style={{ display: 'flex', gap: '0.75rem', fontSize: '0.8125rem', fontWeight: 600 }}>
              {RATE_BTNS.map(b => (
                <span key={b.label} style={{ color: b.color, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <span aria-hidden="true" style={{ width: '7px', height: '7px', borderRadius: '50%', background: b.color }} />
                  {sessionStats[b.label.toLowerCase() as keyof typeof sessionStats]}
                </span>
              ))}
            </div>
          </div>
          <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>
            Card {Math.min(intensiveIdx + 1, intensiveQueue.length)} of {intensiveQueue.length} in queue
            {' · '}
            <span style={{ color: 'var(--success)', fontWeight: 600 }}>{intensiveMastered}</span> mastered
            {intensiveOriginalLenRef.current > 0 && <> / {intensiveOriginalLenRef.current}</>}
            {' · '}
            <span style={{ color: 'var(--danger)', fontWeight: 600 }}>
              {Math.max(intensiveQueue.length - intensiveOriginalLenRef.current, 0)}
            </span> re-queued
          </p>
          <div className={`flip-card${reviewFlipped ? ' flipped' : ''}`} onClick={() => setReviewFlipped(f => !f)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && setReviewFlipped(f => !f)}>
            <div className="flip-inner">
              <div className="flip-face front" style={{ minHeight: '240px' }}>
                {currentIntensiveCard.difficulty && (
                  <span style={{ position: 'absolute', top: '1rem', left: '1rem', background: DIFF_COLOR[currentIntensiveCard.difficulty] || '#e5e7eb', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.75rem', fontWeight: 600 }}>
                    {currentIntensiveCard.difficulty} · {currentIntensiveCard.interval ?? 0}d
                  </span>
                )}
                {(intensiveRounds.get(currentIntensiveCard.id) ?? 0) > 1 && (
                  <span style={{ position: 'absolute', top: '1rem', right: '1rem', background: 'var(--danger)', color: '#fff', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.7rem', fontWeight: 700 }}>
                    Seen {intensiveRounds.get(currentIntensiveCard.id)}×
                  </span>
                )}
                <p className="text-xs text-muted" style={{ marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Question</p>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{currentIntensiveCard.question}</h3>
                <p className="text-xs text-muted" style={{ marginTop: '1.25rem' }}>Click or press Enter to flip</p>
              </div>
              <div className="flip-face back" style={{ minHeight: '240px' }}>
                <p className="text-xs" style={{ marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent)' }}>Answer</p>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{currentIntensiveCard.answer}</h3>
              </div>
            </div>
          </div>
          <div style={{ marginTop: '1.25rem', minHeight: '52px' }}>
            {reviewFlipped ? (
              <div style={{ display: 'flex', justifyContent: 'center', gap: '0.625rem', flexWrap: 'wrap' }}>
                {RATE_BTNS.map(b => (
                  <button key={b.label} className="btn btn-secondary" onClick={() => rateIntensive(b.quality)} style={{ borderColor: b.color, color: b.color, minWidth: '90px' }}>
                    {b.label}
                  </button>
                ))}
              </div>
            ) : <p className="text-sm text-muted" style={{ textAlign: 'center' }}>Flip the card first, then rate it</p>}
          </div>
        </div>
      )}

      {/* Practice Questions */}
      {showPractice && isPro && practiceQuestions.length > 0 && studyMode === 'browse' && (
        <div className="animate-in" style={{ maxWidth: '580px', margin: '0 auto', marginBottom: '2rem' }}>
          <div className="card-header" style={{ marginBottom: '0.75rem' }}>
            <span className="card-title"><IconQuestion size={15} />Practice Questions</span>
            <span className="tag">{qIdx + 1} / {practiceQuestions.length}</span>
          </div>
          {practiceQuestions[qIdx].type === 'multiple-choice' && practiceQuestions[qIdx].options?.length ? (
            <div className="card" style={{ padding: '1.75rem', position: 'relative' }}>
              <button className="btn btn-danger btn-xs" onClick={() => deletePQ(practiceQuestions[qIdx].id)} style={{ position: 'absolute', top: '1rem', right: '1rem' }}><IconTrash size={15} /></button>
              <span className="tag primary" style={{ marginBottom: '1rem', display: 'inline-flex' }}>multiple-choice</span>
              <h3 style={{ fontSize: '1.0625rem', fontWeight: 700, marginBottom: '1.25rem' }}>{practiceQuestions[qIdx].question}</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {practiceQuestions[qIdx].options!.map((opt, i) => {
                  const isCorrect = showAnswer && opt === practiceQuestions[qIdx].answer;
                  return (
                    <button key={i} onClick={() => setShowAnswer(true)} className="btn btn-secondary" style={{ justifyContent: 'flex-start', textAlign: 'left', borderColor: isCorrect ? 'var(--success)' : undefined, background: isCorrect ? '#d1fae5' : undefined, color: isCorrect ? '#065f46' : undefined }}>
                      <span style={{ fontWeight: 700, marginRight: '0.5rem' }}>{String.fromCharCode(65 + i)}.</span>{opt}
                      {isCorrect && <span style={{ marginLeft: 'auto' }}><IconCheck size={15} /></span>}
                    </button>
                  );
                })}
              </div>
              {!showAnswer && <p className="text-xs text-muted" style={{ marginTop: '1rem', textAlign: 'center' }}>Click an option to reveal</p>}
            </div>
          ) : (
            <div className={`flip-card${showAnswer ? ' flipped' : ''}`} onClick={() => setShowAnswer(a => !a)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && setShowAnswer(a => !a)}>
              <div className="flip-inner">
                <div className="flip-face front" style={{ minHeight: '200px', position: 'relative' }}>
                  <button className="btn btn-danger btn-xs" onClick={e => { e.stopPropagation(); deletePQ(practiceQuestions[qIdx].id); }} style={{ position: 'absolute', top: '1rem', right: '1rem' }}><IconTrash size={15} /></button>
                  <span className="tag primary" style={{ marginBottom: '0.75rem' }}>{practiceQuestions[qIdx].type}</span>
                  <h3 style={{ fontSize: '1.125rem', fontWeight: 700 }}>{practiceQuestions[qIdx].question}</h3>
                  {practiceQuestions[qIdx].type === 'true-false' && (
                    <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }} onClick={e => e.stopPropagation()}>
                      <button className="btn btn-secondary" onClick={() => setShowAnswer(true)} style={{ flex: 1 }}>True</button>
                      <button className="btn btn-secondary" onClick={() => setShowAnswer(true)} style={{ flex: 1 }}>False</button>
                    </div>
                  )}
                  {practiceQuestions[qIdx].type === 'open' && <p className="text-xs text-muted" style={{ marginTop: '1rem' }}>Click to reveal</p>}
                </div>
                <div className="flip-face back" style={{ minHeight: '200px' }}>
                  <p className="text-xs" style={{ color: 'var(--accent)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Answer</p>
                  <p style={{ fontWeight: 700, fontSize: '1.125rem' }}>{practiceQuestions[qIdx].answer}</p>
                </div>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button className="btn btn-secondary" onClick={() => { setQIdx(p => (p - 1 + practiceQuestions.length) % practiceQuestions.length); setShowAnswer(false); }}>← Prev</button>
            <button className="btn btn-primary" onClick={() => { setQIdx(p => (p + 1) % practiceQuestions.length); setShowAnswer(false); }}>Next →</button>
          </div>
        </div>
      )}

      {/* Filter toolbar */}
      {studyMode === 'browse' && flashcards.length > 0 && (
        <div className="toolbar" style={{ marginBottom: '1rem' }}>
          <select className="select" value={filterFolder} onChange={e => { setFilterFolder(e.target.value); setCurrentCard(0); }} style={{ minWidth: '130px' }}>
            <option value="all">All Folders</option>
            {folders.filter(f => f.id !== 'default').map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select className="select" value={filterDiff} onChange={e => { setFilterDiff(e.target.value as typeof filterDiff); setCurrentCard(0); }} style={{ minWidth: '130px' }}>
            <option value="all">All Difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
          <button
            className={`btn btn-sm ${filterLeech ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setFilterLeech(v => !v); setCurrentCard(0); }}
            title={`Cards rated "Again" ${LEECH_THRESHOLD}+ times — usually a sign the wording needs fixing, not you`}
          >
           <IconShield size={15} /> Tough cards {leechCards.length > 0 && `(${leechCards.length})`}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => { setBulkMode(m => !m); setSelected(new Set()); }}>
            {bulkMode ? 'Cancel' : 'Select'}
          </button>
          {bulkMode && selected.size > 0 && <button className="btn btn-danger btn-sm" onClick={bulkDelete}><IconTrash size={15} />Delete {selected.size}</button>}
          <span className="text-sm text-muted" style={{ marginLeft: 'auto' }}>
            {dueCards.length > 0
              ? `${dueCards.length} due today${goals.dailyFlashcards ? ` · goal ${goals.dailyFlashcards}` : ''}`
              : 'All caught up'}
          </span>
        </div>
      )}

      {/* Bulk select grid */}
      {bulkMode && studyMode === 'browse' && (
        <div className="grid animate-in" style={{ marginBottom: '1.5rem' }}>
          {filteredCards.map(c => (
            <div key={c.id} className="card" onClick={() => toggleSelect(c.id)} style={{ cursor: 'pointer', border: selected.has(c.id) ? '2px solid var(--accent)' : '1px solid var(--border)', background: selected.has(c.id) ? 'var(--accent-soft)' : undefined }}>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
                <div style={{ width: '18px', height: '18px', borderRadius: '4px', border: `2px solid ${selected.has(c.id) ? 'var(--accent)' : 'var(--border)'}`, background: selected.has(c.id) ? 'var(--accent)' : undefined, flexShrink: 0, marginTop: '2px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {selected.has(c.id) && <span style={{ color: '#fff', fontSize: '0.7rem' }}><IconCheck size={14} /></span>}
                </div>
                <div style={{ minWidth: 0 }}>
                  <p className="text-sm" style={{ fontWeight: 600 }}>{c.question}</p>
                  {c.difficulty && <span style={{ background: DIFF_COLOR[c.difficulty] || '#e5e7eb', padding: '0.1rem 0.4rem', borderRadius: 'var(--radius-full)', fontSize: '0.7rem', fontWeight: 600 }}>{c.difficulty}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Deck progress — how far through each folder of cards the student is. */}
      {studyMode === 'browse' && flashcards.length > 0 && (
        <div style={{ marginBottom: '1.25rem' }}>
          <DeckProgressPanel
            flashcards={flashcards}
            folders={folders}
            selectedFolder={selectedFolder}
            onSelectFolder={folderId => setSelectedFolder(folderId === selectedFolder ? 'all' : folderId)}
          />
        </div>
      )}

      {/* Browse flipper */}
      {studyMode === 'browse' && filteredCards.length > 0 && !bulkMode && card && (
        <div className="animate-in" style={{ maxWidth: '580px', margin: '0 auto' }}>
          <div className={`flip-card${isFlipped ? ' flipped' : ''}`} onClick={() => setIsFlipped(f => !f)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && setIsFlipped(f => !f)}>
            <div className="flip-inner">
              <div className="flip-face front" style={{ minHeight: '280px', position: 'relative' }}>
                <div style={{ position: 'absolute', top: '0.875rem', right: '0.875rem', display: 'flex', gap: '0.375rem' }} onClick={e => e.stopPropagation()}>
                  {canOfferCardFix(card) && (
                    <button
                      className="btn btn-ghost btn-xs"
                      title="Rewrite this card with AI — it keeps failing, so the wording is probably the problem"
                      onClick={() => openFix(card)}
                    ><IconSparkles size={15} /></button>
                  )}
                  <button className="btn btn-ghost btn-xs" onClick={() => startEdit(card)}><IconPencil size={14} /></button>
                  <button className="btn btn-danger btn-xs" onClick={() => deleteFlashcard(card.id)}><IconTrash size={15} /></button>
                </div>
                {card.difficulty && (
                  <span style={{ position: 'absolute', top: '0.875rem', left: '0.875rem', background: DIFF_COLOR[card.difficulty] || '#e5e7eb', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.72rem', fontWeight: 600 }}>
                    {card.difficulty}{card.nextReview ? ` · ${new Date(card.nextReview).toLocaleDateString()}` : ''}
                  </span>
                )}
                {card.fixedAt ? (
                  <span
                    title={`This card was rewritten with AI on ${new Date(card.fixedAt).toLocaleDateString()}. If it still keeps failing, edit it by hand.`}
                    style={{ position: 'absolute', bottom: '0.875rem', right: '0.875rem', background: 'rgba(113,128,150,.15)', color: 'var(--muted-foreground)', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.72rem', fontWeight: 700 }}
                  >
                    <IconShield size={14} /> fixed
                  </span>
                ) : isLeech(card) && (
                  <span
                    title={`This card has been rated "Again" ${card.leechCount ?? 0} times — the wording may be the problem, not you. Click to rewrite it with AI.`}
                    onClick={e => { e.stopPropagation(); openFix(card); }}
                    style={{ position: 'absolute', bottom: '0.875rem', right: '0.875rem', background: 'rgba(251,113,133,.15)', color: 'var(--danger)', padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <IconShield size={15} />tough card
                  </span>
                )}
                <div style={{ marginTop: '2rem', display: 'flex', flexWrap: 'wrap', gap: '0.25rem', justifyContent: 'center', marginBottom: '0.75rem' }}>
                  {card.topic && <span className="tag accent">{card.topic}</span>}
                  {card.tags.map(t => <span key={t} className="tag">{t}</span>)}
                  {card.folderId && card.folderId !== 'default' && <span className="tag"><IconFolder size={15} />{folders.find(f => f.id === card.folderId)?.name}</span>}
                </div>
                <p className="text-xs text-muted" style={{ marginBottom: '0.75rem' }}>
                  Card {currentCard + 1} of {filteredCards.length}{filteredCards.length !== flashcards.length && ' (filtered)'} · click to flip
                </p>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>
                  {card.type === 'cloze'
                    ? renderCloze(card.question, card.answer, isFlipped)
                    : card.question}
                </h3>
                <p className="text-xs text-muted" style={{ marginTop: '1rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {card.type === 'cloze' ? 'Fill the gap' : 'Question'}
                </p>
              </div>
              <div className="flip-face back" style={{ minHeight: '280px' }}>
                <p className="text-xs" style={{ color: 'var(--accent)', marginBottom: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Answer</p>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{card.answer}</h3>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button className="btn btn-secondary" onClick={prevCard}>← Prev</button>
            <span className="text-sm text-muted" style={{ alignSelf: 'center', minWidth: '80px', textAlign: 'center' }}>{currentCard + 1} / {filteredCards.length}</span>
            <button className="btn btn-primary" onClick={nextCard}>Next →</button>
          </div>
        </div>
      )}

      {/* Empty states */}
      {flashcards.length === 0 && studyMode === 'browse' && (
        <div className="empty-state">
          <div className="empty-state-icon"><IconBulb size={26} /></div>
          <h3>No flashcards yet</h3>
          <p>Create your first card with the "+ New Card" button above.</p>
        </div>
      )}
      {flashcards.length > 0 && filteredCards.length === 0 && !bulkMode && studyMode === 'browse' && (
        <div className="empty-state">
          <div className="empty-state-icon"><IconSearch size={26} /></div>
          <h3>No cards match the filters</h3>
          <p>Try changing the folder or difficulty filter above.</p>
        </div>
      )}

      {celebrate && (
        <Celebration
          icon={celebrate.icon}
          title={celebrate.title}
          subtitle={celebrate.subtitle}
          onClose={() => setCelebrate(null)}
        />
      )}

      {/* AI leech fixer — review and accept. Nothing is saved until the
          student applies the rewrite, and the suggestion is editable, so the
          card is never overwritten silently. */}
      {fixCardId && fixingCard && (
        <div className="modal-backdrop" onClick={closeFix}>
          <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Fix this card with AI" onClick={e => e.stopPropagation()} style={{ maxWidth: '680px', width: '94%' }}>
            <div className="modal-header">
              <span className="modal-title"><IconSparkles size={15} />Fix this card with AI</span>
              <button className="btn btn-ghost btn-xs" onClick={closeFix} aria-label="Close" title="Close"><IconClose size={15} /></button>
            </div>
            <div className="modal-body">
              {fixLoading && (
                <p className="text-sm text-muted" style={{ padding: '2rem 0', textAlign: 'center' }}>
                  Rewriting the card… a moment.
                </p>
              )}
              {fixError && (
                <div>
                  <p className="text-sm" style={{ color: 'var(--danger)' }}>{fixError}</p>
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                    <button className="btn btn-secondary btn-sm" onClick={closeFix}>Close</button>
                    <button className="btn btn-primary btn-sm" onClick={retryFix}>Try again</button>
                  </div>
                </div>
              )}
              {fixProposal && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {fixProposal.whatChanged && (
                    <p className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
                      <strong>What was wrong:</strong> {fixProposal.whatChanged}
                    </p>
                  )}
                  <div className="sw-two-col">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      <div>
                        <p className="text-xs text-muted" style={{ marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Current question</p>
                        <p className="text-sm">{fixingCard.question}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted" style={{ marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Current answer</p>
                        <p className="text-sm">{fixingCard.answer}</p>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <label className="text-xs text-muted" htmlFor="fix-question" style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>Suggested question — edit freely</label>
                      <textarea id="fix-question" className="textarea" rows={3} value={fixQuestion} onChange={e => setFixQuestion(e.target.value)} />
                      <label className="text-xs text-muted" htmlFor="fix-answer" style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}>Suggested answer</label>
                      <textarea id="fix-answer" className="textarea" rows={2} value={fixAnswer} onChange={e => setFixAnswer(e.target.value)} />
                    </div>
                  </div>
                  <p className="text-xs text-muted">
                    Your review history on this card is kept. Once applied, this card is not offered the fixer again — if it still keeps failing, edit it by hand.
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                    <button className="btn btn-secondary btn-sm" onClick={closeFix}>Keep as is</button>
                    <button className="btn btn-primary btn-sm" onClick={acceptFix} disabled={!fixQuestion.trim() || !fixAnswer.trim()}>
                      <IconCheck size={15} /> Apply rewrite
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
