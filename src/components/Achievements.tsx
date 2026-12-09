import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAchievements, getRarityStyle } from '../hooks/useAchievements';

import { IconBook, IconBot, IconCheck, IconClose, IconComponent, IconFlame, IconHandshake, IconTag, IconTrophy } from '../components/icons';
const CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'streaks', label: 'Streaks' },
  { key: 'study', label: 'Study' },
  { key: 'social', label: 'Social' },
  { key: 'ai', label: 'AI' },
];

const CATEGORY_ICON: Record<string, IconComponent> = {
  streaks: IconFlame,
  study: IconBook,
  social: IconHandshake,
  ai: IconBot,
  mastery: IconTrophy,
};

/**
 * The mark for an achievement.
 *
 * The server sends the mark as an emoji. An emoji here would be the only
 * one left in the app, and it would not match the rest of the icon
 * family, so the mark is drawn from the achievement's category instead —
 * one icon per kind of achievement, the way the filter tabs are marked.
 */
const achievementIcon = (achievement: { category?: string }): IconComponent =>
  CATEGORY_ICON[achievement.category ?? ''] ?? IconTrophy;

export default function Achievements() {
  const { allAchievements, unlocked, progress, isUnlocked, newlyUnlocked, dismissCelebration } = useAchievements();
  const [filter, setFilter] = useState('all');
  // The mark for the active category, drawn beside its label.
  const CategoryIcon = CATEGORY_ICON[filter] ?? IconTag;
  const [open, setOpen] = useState(false);

  const filtered = filter === 'all' ? allAchievements : allAchievements.filter(a => a.category === filter);

  // Auto-close celebration after 4 seconds
  useEffect(() => {
    if (newlyUnlocked) {
      const timer = setTimeout(dismissCelebration, 4000);
      return () => clearTimeout(timer);
    }
  }, [newlyUnlocked, dismissCelebration]);

  return (
    <>
      {/* Trigger button */}
      <button
        className="icon-btn"
        onClick={() => setOpen(true)}
        title="Achievements"
        aria-label="Achievements"
        style={{ position: 'relative' }}
      >
        <IconTrophy size={18} />
        {unlocked.length > 0 && (
          <span
            style={{
              position: 'absolute',
              top: '-4px',
              right: '-4px',
              background: 'var(--danger)',
              color: '#fff',
              fontSize: '0.65rem',
              fontWeight: 700,
              width: '18px',
              height: '18px',
              borderRadius: 'var(--r-full)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '2px solid var(--surface-0)',
            }}
          >
            {unlocked.length}
          </span>
        )}
      </button>

      {/* Modal — portalled to the body, see the comment on the overlay. */}
      {open && createPortal(
        <div
          className="achievements-overlay"
          onClick={() => setOpen(false)}
        >
          <div
            className="achievements-modal"
            onClick={e => e.stopPropagation()}
          >
            <div className="achievements-header">
              <div>
                <h2 className="achievements-title"><IconTrophy size={15} />Achievements</h2>
                <p className="achievements-subtitle">
                  {unlocked.length} / {allAchievements.length} unlocked
                </p>
              </div>
              <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close achievements" title="Close achievements"><IconClose size={17} /></button>
            </div>

            <div className="achievements-filters">
              {CATEGORIES.map(c => (
                <button
                  key={c.key}
                  className={`achievements-filter-btn ${filter === c.key ? 'active' : ''}`}
                  onClick={() => setFilter(c.key)}
                >
                  {c.key === 'all' ? <IconTag size={14} /> : <CategoryIcon size={14} />}
                  {c.label}
                </button>
              ))}
            </div>

            <div className="achievements-grid">
              {filtered.map(achievement => {
                const unlockedStatus = isUnlocked(achievement.id);
                const prog = progress(achievement);
                const rarity = getRarityStyle(achievement.rarity);

                return (
                  <div
                    key={achievement.id}
                    className={`achievement-card ${unlockedStatus ? 'unlocked' : 'locked'}`}
                    style={{
                      borderColor: unlockedStatus ? rarity.border : 'var(--border)',
                      background: unlockedStatus ? rarity.bg : 'var(--surface-1)',
                    }}
                  >
                    <div className="achievement-icon" style={{
                      filter: unlockedStatus ? 'none' : 'grayscale(1) opacity(0.5)',
                    }}>
                      {(() => {
                        const Icon = achievementIcon(achievement);
                        return <Icon size={22} />;
                      })()}
                    </div>
                    <div className="achievement-info">
                      <h3 className="achievement-name" style={{
                        color: unlockedStatus ? rarity.text : 'var(--text-2)',
                      }}>
                        {achievement.title}
                      </h3>
                      <p className="achievement-desc">{achievement.description}</p>

                      {/* Progress bar */}
                      {!unlockedStatus && (
                        <div className="achievement-progress">
                          <div
                            className="achievement-progress-fill"
                            style={{
                              width: `${prog * 100}%`,
                              background: rarity.text,
                            }}
                          />
                        </div>
                      )}
                      <span className="achievement-rarity" style={{ color: rarity.text }}>
                        {achievement.rarity.toUpperCase()}
                      </span>
                    </div>
                    {unlockedStatus && (
                      <div className="achievement-badge" style={{ background: rarity.text }}>
                        <IconCheck size={13} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Celebration overlay */}
          {newlyUnlocked && (
            <div className="achievement-celebrate-overlay">
              <div className="achievement-celebrate-card">
                <div className="achievement-celebrate-mark">
                  {(() => {
                    const Icon = achievementIcon(newlyUnlocked);
                    return <Icon size={56} />;
                  })()}
                </div>
                <h2 className="achievement-celebrate-title">Achievement earned</h2>
                <p className="achievement-celebrate-name">{newlyUnlocked.title}</p>
                <p className="achievement-celebrate-desc">{newlyUnlocked.description}</p>
                <div className="confetti-container">
                  {Array.from({ length: 40 }).map((_, i) => (
                    <div
                      key={i}
                      className="confetti-piece"
                      style={{
                        left: `${Math.random() * 100}%`,
                        background: ['#FF5136', '#FFC531', '#1FA97A', '#4F8CFF', '#FFD9CC'][Math.floor(Math.random() * 5)],
                        animationDelay: `${Math.random() * 0.5}s`,
                        animationDuration: `${1.5 + Math.random() * 1.5}s`,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
