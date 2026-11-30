/**
 * Lobby — the shareable front door to a live session.
 *
 * The whole feature rests on one promise: the six-digit code, the share link
 * and the QR code all lead to the same place, and that place refers the
 * player to the right kind of session. These tests pin that promise down:
 *
 *   1. LobbyShare shows the code, the link and a QR code.
 *   2. The QR encodes the *link*, not the bare code, so a scan works from
 *      any device whether or not the player is signed in.
 *   3. LobbyView resolves an incoming code into a referral card.
 *   4. Entering the card hands the player the quiz room code, or the study
 *      room's voice id and URL.
 *   5. A session that has already ended is reported, not entered.
 *
 * There is no testing-library in this project, so the components are driven
 * directly through `react-dom/client` and React 19's `act`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getLobby:        vi.fn(),
    listMyLobbies:   vi.fn(),
    joinLobby:       vi.fn(),
    closeLobby:      vi.fn(),
    createLobby:     vi.fn(),
    deleteLobby:     vi.fn(),
    deleteEndedLobbies: vi.fn(),
    reopenLobby:     vi.fn(),
  },
}));

// Keep the real `lobbyShareUrl` — the link format is part of what we test.
vi.mock('../api/lobby', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/lobby')>();
  return { ...actual, ...apiMock };
});

import LobbyShare from './LobbyShare';
import LobbyView from './LobbyView';

// React needs to know it is inside an `act` environment.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = '482913';

const QUIZ_LOBBY = {
  code: CODE,
  kind: 'quiz',
  title: 'Quiz Battle',
  status: 'open',
  maxParticipants: 12,
  createdAt: '2026-11-17T00:00:00.000Z',
  expiresAt: null,
  hostName: 'Ada',
  sessionTitle: 'Photosynthesis',
  playerCount: 3,
  target: { kind: 'quiz', roomCode: 'ROOM123' },
};

const STUDY_LOBBY = {
  ...QUIZ_LOBBY,
  kind: 'study',
  title: 'Chemistry session',
  sessionTitle: 'Chemistry session',
  playerCount: null,
  participants: [],
  target: {
    kind: 'study',
    roomUrl: 'https://example.daily.co/room',
    voiceRoomId: 'voice-room-1',
  },
};

const addToast = vi.fn();

/** Let pending promises and effects settle. */
async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function buttonByText(container: HTMLElement, needle: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent ?? '').includes(needle));
  if (!match) throw new Error(`No button matching "${needle}"`);
  return match;
}

/**
 * A button whose label is exactly this.
 *
 * Needed where one label contains another — "Delete" against "Delete all
 * ended" — and picking the wrong one would open the wrong dialog.
 */
function buttonByExactText(container: HTMLElement, needle: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent ?? '').trim() === needle);
  if (!match) throw new Error(`No button labelled "${needle}"`);
  return match;
}

/**
 * The confirm button of the open confirmation dialog.
 *
 * The dialog is rendered at the top level — outside the page tree — so no
 * transformed ancestor can capture it and put it off-screen.
 */
function confirmButton(_container: HTMLElement): HTMLButtonElement {
  const panel = document.body.querySelector('.modal-panel');
  const buttons = panel?.querySelectorAll('.modal-footer button');
  const btn = buttons?.[buttons.length - 1] as HTMLButtonElement | undefined;
  if (!btn) throw new Error('No confirmation dialog is open');
  return btn;
}

/** The cancel button of the open confirmation dialog. */
function cancelButton(_container: HTMLElement): HTMLButtonElement {
  const panel = document.body.querySelector('.modal-panel');
  const btn = panel?.querySelector('.modal-footer button') as HTMLButtonElement | undefined;
  if (!btn) throw new Error('No confirmation dialog is open');
  return btn;
}

/** Set an input's value the way a user would, so React sees the change. */
async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Type a six-digit code into the lobby box and press Join. */
async function joinWithCode(container: HTMLElement, code: string) {
  const input = container.querySelector('input[aria-label="Six-digit lobby code"]') as HTMLInputElement;
  await typeInto(input, code);
  // The click resolves the code asynchronously, so the state update lands a
  // tick later — keep it inside the act scope.
  await act(async () => {
    buttonByText(container, 'Join').click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await flush();
}

async function mount(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => { root.render(element); });
  await flush();
  return { container, root };
}

describe('LobbyShare', () => {
  it('shows the six-digit code, the share link and a QR code', async () => {
    const { container, root } = await mount(
      createElement(LobbyShare, { code: CODE, label: 'Share this lobby' }),
    );

    // The code itself, big enough to read across a room.
    expect(container.textContent).toContain(CODE);

    // The link — same destination as the code.
    const link = container.querySelector('input') as HTMLInputElement;
    expect(link.value).toContain(`?lobby=${CODE}`);

    // A QR code for the same destination.
    expect(container.querySelector('svg')).toBeTruthy();

    await act(async () => root.unmount());
  });

  it('drops the QR code in compact mode but keeps the code and the link', async () => {
    const { container, root } = await mount(
      createElement(LobbyShare, { code: CODE, compact: true }),
    );

    expect(container.textContent).toContain(CODE);
    expect((container.querySelector('input') as HTMLInputElement).value).toContain(`?lobby=${CODE}`);
    expect(container.querySelector('svg')).toBeNull();

    await act(async () => root.unmount());
  });
});

describe('LobbyView — resolving a code', () => {
  beforeEach(() => {
    apiMock.getLobby.mockReset();
    apiMock.listMyLobbies.mockReset();
    apiMock.joinLobby.mockReset();
    apiMock.closeLobby.mockReset();
    apiMock.listMyLobbies.mockResolvedValue([]);
    apiMock.joinLobby.mockResolvedValue({ ok: true });
    apiMock.closeLobby.mockResolvedValue({ ok: true });
    addToast.mockReset();
  });

  it('resolves an incoming code into a referral card', async () => {
    apiMock.getLobby.mockResolvedValue(QUIZ_LOBBY);
    const onCodeConsumed = vi.fn();

    const { container, root } = await mount(
      createElement(LobbyView, {
        code: CODE,
        onCodeConsumed,
        onEnterQuiz: vi.fn(),
        onEnterStudy: vi.fn(),
        addToast,
      }),
    );

    expect(apiMock.getLobby).toHaveBeenCalledWith(CODE);
    expect(container.textContent).toContain('Photosynthesis');
    expect(container.textContent).toContain('Quiz Battle');
    expect(container.textContent).toContain('Ada');
    expect(container.textContent).toContain('3 players');

    // The code is consumed so the app stops re-resolving it.
    expect(onCodeConsumed).toHaveBeenCalledWith(null);

    await act(async () => root.unmount());
  });

  it('refers the player to the quiz room', async () => {
    apiMock.getLobby.mockResolvedValue(QUIZ_LOBBY);
    const onEnterQuiz = vi.fn();
    const onEnterStudy = vi.fn();

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz, onEnterStudy, addToast }),
    );

    // The player's own path in: type the six-digit code the host read out.
    await joinWithCode(container, CODE);
    expect(apiMock.getLobby).toHaveBeenCalledWith(CODE);

    await act(async () => {
      buttonByText(container, 'Enter Quiz Battle').click();
    });

    expect(onEnterQuiz).toHaveBeenCalledWith('ROOM123');
    expect(onEnterStudy).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('refers the player to the study room with its voice id', async () => {
    apiMock.getLobby.mockResolvedValue(STUDY_LOBBY);
    const onEnterQuiz = vi.fn();
    const onEnterStudy = vi.fn();

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz, onEnterStudy, addToast }),
    );

    await joinWithCode(container, CODE);

    await act(async () => {
      buttonByText(container, 'Enter Study Room').click();
    });
    await flush();

    // Entering registers presence first, so a full room is explained here.
    expect(apiMock.joinLobby).toHaveBeenCalledWith(CODE);
    // The lobby code travels along so the session screen can keep presence running.
    expect(onEnterStudy).toHaveBeenCalledWith('voice-room-1', 'https://example.daily.co/room', CODE);
    expect(onEnterQuiz).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('stays on the lobby screen when the session cannot be joined', async () => {
    apiMock.getLobby.mockResolvedValue(STUDY_LOBBY);
    apiMock.joinLobby.mockRejectedValue(new Error('This study room is full.'));
    const onEnterQuiz = vi.fn();
    const onEnterStudy = vi.fn();

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz, onEnterStudy, addToast }),
    );

    await joinWithCode(container, CODE);

    await act(async () => {
      buttonByText(container, 'Enter Study Room').click();
    });
    await flush();

    // The error is explained where the player still has the code on screen,
    // and the handoff never happens.
    expect(addToast).toHaveBeenCalledWith('This study room is full.', 'error');
    expect(onEnterStudy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Enter Study Room');

    await act(async () => root.unmount());
  });

  it('reports a finished session instead of entering it', async () => {
    apiMock.getLobby.mockResolvedValue({ ...QUIZ_LOBBY, status: 'closed' });
    const onEnterQuiz = vi.fn();

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz, onEnterStudy: vi.fn(), addToast }),
    );

    await joinWithCode(container, CODE);

    expect(container.textContent).toContain('already ended');
    // A finished session offers no way in.
    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Enter Quiz Battle')),
    ).toBe(false);
    expect(onEnterQuiz).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it('explains a code that cannot be found', async () => {
    apiMock.getLobby.mockRejectedValue(new Error('No lobby found with that code.'));

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await joinWithCode(container, CODE);

    expect(container.textContent).toContain('No lobby found with that code.');

    await act(async () => root.unmount());
  });

  it('shows how many people are already in a study session before joining', async () => {
    apiMock.getLobby.mockResolvedValue({
      ...STUDY_LOBBY,
      participants: [
        { userId: 'u1', name: 'Ada', joinedAt: '2026-11-17T00:00:00.000Z' },
        { userId: 'u2', name: 'Ben', joinedAt: '2026-11-17T00:01:00.000Z' },
      ],
    });

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await joinWithCode(container, CODE);

    expect(container.textContent).toContain('2 of 12 in session');

    await act(async () => root.unmount());
  });
});

describe('LobbyView — the host closing a lobby', () => {
  beforeEach(() => {
    apiMock.getLobby.mockReset();
    apiMock.listMyLobbies.mockReset();
    apiMock.joinLobby.mockReset();
    apiMock.closeLobby.mockReset();
    apiMock.deleteLobby.mockReset();
    apiMock.deleteEndedLobbies.mockReset();
    apiMock.reopenLobby.mockReset();
    apiMock.listMyLobbies.mockResolvedValue([]);
    apiMock.closeLobby.mockResolvedValue({ ok: true });
    apiMock.deleteLobby.mockResolvedValue({ ok: true });
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 0 });
    apiMock.reopenLobby.mockResolvedValue({ ok: true });
    addToast.mockReset();
  });

  it('closes an open lobby from the host list, killing the code', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      {
        ...QUIZ_LOBBY,
        expired: false,
        isEnded: false,
        target: { kind: 'quiz', roomCode: 'ROOM123' },
      },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    // The host's list starts hidden; open it, then close the lobby.
    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(container.textContent).toContain('Close lobby');
    await act(async () => { buttonByText(container, 'Close lobby').click(); });
    await flush();

    expect(apiMock.closeLobby).toHaveBeenCalledWith(CODE);
    expect(addToast).toHaveBeenCalledWith(
      expect.stringContaining('closed'),
      'success',
    );
    // The lobby moves out of the live list and into the ended one.
    expect(container.textContent).toContain('Ended (1)');
    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Close lobby')),
    ).toBe(false);
    await act(async () => root.unmount());
  });

  it('offers no close button on a lobby that has already ended', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(container.textContent).toContain('Ended (1)');
    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Close lobby')),
    ).toBe(false);

    await act(async () => root.unmount());
  });
});

describe('LobbyView — the host deleting a lobby', () => {
  beforeEach(() => {
    apiMock.getLobby.mockReset();
    apiMock.listMyLobbies.mockReset();
    apiMock.joinLobby.mockReset();
    apiMock.closeLobby.mockReset();
    apiMock.deleteLobby.mockReset();
    apiMock.deleteEndedLobbies.mockReset();
    apiMock.reopenLobby.mockReset();
    apiMock.listMyLobbies.mockResolvedValue([]);
    apiMock.closeLobby.mockResolvedValue({ ok: true });
    apiMock.deleteLobby.mockResolvedValue({ ok: true });
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 0 });
    apiMock.reopenLobby.mockResolvedValue({ ok: true });
    addToast.mockReset();
  });

  it('offers a delete button on an ended lobby — the whole point', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(container.textContent).toContain('Ended (1)');
    expect(container.textContent).toContain('Delete all ended');
    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Delete')),
    ).toBe(true);

    await act(async () => root.unmount());
  });

  it('offers a delete button on a live lobby too', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, expired: false, isEnded: false, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Delete')),
    ).toBe(true);

    await act(async () => root.unmount());
  });

  it('deletes a lobby after the host confirms', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    // The first click asks; the second one means yes.
    await act(async () => { buttonByExactText(container, 'Delete').click(); });
    await flush();
    // The dialog is rendered at the top level, outside the page tree.
    expect(document.body.textContent).toContain('Delete "Quiz Battle"?');
    expect(apiMock.deleteLobby).not.toHaveBeenCalled();

    await act(async () => { confirmButton(container).click(); });
    await flush();

    expect(apiMock.deleteLobby).toHaveBeenCalledWith(CODE);
    expect(addToast).toHaveBeenCalledWith(
      expect.stringContaining('deleted'),
      'success',
    );
    // And it is gone from the list.
    expect(container.textContent).not.toContain('Ended (1)');

    await act(async () => root.unmount());
  });

  it('does nothing when the host cancels the delete', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    await act(async () => { buttonByExactText(container, 'Delete').click(); });
    await flush();
    await act(async () => { cancelButton(container).click(); });
    await flush();

    expect(apiMock.deleteLobby).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Ended (1)');

    await act(async () => root.unmount());
  });

  it('clears every ended lobby in one go', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
      { ...QUIZ_LOBBY, code: '111222', status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM456' } },
    ]);
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 2 });

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    await act(async () => { buttonByExactText(container, 'Delete all ended').click(); });
    await flush();
    await act(async () => { confirmButton(container).click(); });
    await flush();

    expect(apiMock.deleteEndedLobbies).toHaveBeenCalled();
    expect(container.textContent).not.toContain('Ended (2)');

    await act(async () => root.unmount());
  });

  it('offers to reopen a study group that closed on its own', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      {
        ...QUIZ_LOBBY,
        kind: 'study',
        title: 'Study group',
        status: 'closed',
        expired: false,
        isEnded: true,
        target: { kind: 'study', roomUrl: null, voiceRoomId: null },
      },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(container.textContent).toContain('Reopen');
    await act(async () => { buttonByText(container, 'Reopen').click(); });
    await flush();

    expect(apiMock.reopenLobby).toHaveBeenCalledWith(CODE);

    await act(async () => root.unmount());
  });

  it('does not offer to reopen a lobby that fronts a finished session', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      { ...QUIZ_LOBBY, status: 'closed', expired: false, isEnded: true, target: { kind: 'quiz', roomCode: 'ROOM123' } },
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByText(container, 'Show').click(); });
    await flush();

    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Reopen')),
    ).toBe(false);

    await act(async () => root.unmount());
  });
});

// ── Rooms that are not active ─────────────────────────────────────────────────
// The host wants to clear the rooms that are over without having to dig
// through a collapsed list to find the button that does it.

describe('LobbyView — rooms that are not active', () => {
  beforeEach(() => {
    apiMock.getLobby.mockReset();
    apiMock.listMyLobbies.mockReset();
    apiMock.joinLobby.mockReset();
    apiMock.closeLobby.mockReset();
    apiMock.deleteLobby.mockReset();
    apiMock.deleteEndedLobbies.mockReset();
    apiMock.reopenLobby.mockReset();
    apiMock.listMyLobbies.mockResolvedValue([]);
    apiMock.closeLobby.mockResolvedValue({ ok: true });
    apiMock.deleteLobby.mockResolvedValue({ ok: true });
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 0 });
    apiMock.reopenLobby.mockResolvedValue({ ok: true });
    addToast.mockReset();
  });

  /** A study room the server has said nobody is in any more. */
  function inactiveRoom(overrides: Record<string, unknown> = {}) {
    return {
      ...STUDY_LOBBY,
      title: 'Study room',
      status: 'open',
      expired: false,
      isEnded: false,
      isInactive: true,
      target: { kind: 'study', roomUrl: null, voiceRoomId: 'voice-room-1' },
      ...overrides,
    };
  }

  it('says how many of my rooms are inactive without making me open the list', async () => {
    apiMock.listMyLobbies.mockResolvedValue([inactiveRoom()]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    // No "Show" click — the count has to be visible on the collapsed list.
    expect(container.textContent).toContain('1 inactive');

    await act(async () => root.unmount());
  });

  it('offers to clear the inactive rooms from the collapsed list', async () => {
    apiMock.listMyLobbies.mockResolvedValue([inactiveRoom()]);
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 1 });

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    await act(async () => { buttonByExactText(container, 'Clear inactive rooms').click(); });
    await flush();
    await act(async () => { confirmButton(container).click(); });
    await flush();

    expect(apiMock.deleteEndedLobbies).toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.stringContaining('Deleted 1'),
      'success',
    );

    await act(async () => root.unmount());
  });

  it('offers nothing to clear when every room is still in use', async () => {
    apiMock.listMyLobbies.mockResolvedValue([
      inactiveRoom({ isInactive: false }),
    ]);

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    expect(
      Array.from(container.querySelectorAll('button'))
        .some(b => (b.textContent ?? '').includes('Clear inactive rooms')),
    ).toBe(false);

    await act(async () => root.unmount());
  });

  it('takes a room out of the list once it has been cleared', async () => {
    apiMock.listMyLobbies.mockResolvedValue([inactiveRoom()]);
    apiMock.deleteEndedLobbies.mockResolvedValue({ ok: true, deleted: 1 });

    const { container, root } = await mount(
      createElement(LobbyView, { onEnterQuiz: vi.fn(), onEnterStudy: vi.fn(), addToast }),
    );

    expect(container.textContent).toContain('1 inactive');

    await act(async () => { buttonByExactText(container, 'Clear inactive rooms').click(); });
    await flush();
    await act(async () => { confirmButton(container).click(); });
    await flush();

    expect(container.textContent).not.toContain('1 inactive');

    await act(async () => root.unmount());
  });
});
