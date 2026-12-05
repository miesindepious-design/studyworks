import { useState } from 'react';

import { IconMenu } from '../components/icons';
interface HeaderProps {
  currentTab: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenMenu?: () => void;
}

const TABS: Record<string, string> = {
  dashboard: 'Dashboard',
  notes: 'Notes',
  contacts: 'People',
  flashcards: 'Flashcards',
  pricing: 'Pricing',
  multiplayer: 'Quiz Battle',
  settings: 'Settings',
};

export function Header({ currentTab, searchQuery, onSearchChange, onOpenMenu }: HeaderProps) {
  const [_u] = useState(0);
  const title = TABS[currentTab] || 'StudyWorks';
  // Anti-autofill guard: browsers type the saved email into the first
  // text-like field right after login. Lock the field (readonly) until the
  // user actually interacts with it, so nothing can be injected on load.
  const [searchLocked, setSearchLocked] = useState(true);
  const [, bumpSearchRender] = useState(0);

  return (
    <header className="sticky top-0 z-20 bg-[#111115]/80 backdrop-blur border-b border-[#2A2A2E] px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto w-full flex items-center justify-between gap-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          {onOpenMenu && (
            <button
              onClick={onOpenMenu}
              className="lg:hidden p-2 -ml-2 rounded-xl hover:bg-[#16161A] text-zinc-300"
              aria-label="Open menu"
            >
              <IconMenu size={20} />
            </button>
          )}
          <h1 className="text-base sm:text-lg font-bold text-white truncate heading-font tracking-wide">
            {title}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <label className="relative">
            <input
              type="search"
              name="sw-global-search"
              value={searchQuery}
              onChange={(e) => {
                if (searchLocked) {
                  e.target.value = '';
                  bumpSearchRender(t => t + 1);
                  return;
                }
                onSearchChange(e.target.value);
              }}
              onFocus={() => setSearchLocked(false)}
              onKeyDown={() => setSearchLocked(false)}
              readOnly={searchLocked}
              placeholder="Search…"
              autoComplete="sw-global-search"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              className="w-40 sm:w-56 rounded-xl bg-[#16161A] border border-[#2A2A2E] px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#2DD4BF]/50 focus:ring-1 focus:ring-[#2DD4BF]/20"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 text-xs pointer-events-none">
              ⌘K
            </span>
          </label>
        </div>
      </div>
    </header>
  );
}
