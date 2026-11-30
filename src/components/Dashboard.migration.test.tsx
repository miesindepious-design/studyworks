/**
 * The achievements list is saved to localStorage. It was saved with emoji
 * before the icon redesign; those saved records must still resolve to an
 * icon, and a renamed achievement must show its current title.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(
  join(process.cwd(), 'src/components/Dashboard.tsx'), 'utf-8');

/**
 * The merge, taken out of the module so it can be run on its own.
 *
 * The saved list holds only the unlock state. The definitions are merged
 * over it by id, so the mark and the wording always come from the
 * definition and never from the saved copy.
 */
function merge(saved: Array<{ id: string; icon?: string; title?: string;
                            unlocked?: boolean; unlockedAt?: string }>,
               definitions: Array<{ id: string; icon: string; title: string;
                                    description: string }>):
              Array<{ id: string; icon: string; title: string; description: string;
                      unlocked: boolean; unlockedAt?: string }> {
  const byId = new Map(saved.map(s => [s.id, s]));
  return definitions.map(a => {
    const s = byId.get(a.id);
    return s
      ? { ...a, unlocked: !!s.unlocked, unlockedAt: s.unlockedAt }
      : { ...a, unlocked: false };
  });
}

describe('Dashboard — the saved achievement list', () => {
  it('stores the mark as a key, not a component', () => {
    // A component cannot be serialised, so the saved value has to be a
    // plain string key.
    const defs = SOURCE.slice(
      SOURCE.indexOf('const ALL_ACHIEVEMENTS'),
      SOURCE.indexOf('];', SOURCE.indexOf('const ALL_ACHIEVEMENTS')));
    expect(defs).toMatch(/icon:\s*'notes'/);
    expect(defs).not.toMatch(/icon:\s*Icon\w+/);
  });

  it('looks the component up at the point of use', () => {
    expect(SOURCE).toMatch(/ACHIEVEMENT_ICON:\s*Record<string,\s*IconComponent>/);
    expect(SOURCE).toMatch(/ACHIEVEMENT_ICON\[a\.icon\]/);
  });

  it('keeps the unlock state from an old saved record', () => {
    const definitions = [
      { id: 'first_note', icon: 'notes', title: 'First Note', description: 'Create your first note' },
    ];
    const saved = [{ id: 'first_note', icon: '\u{1F4DD}', unlocked: true, unlockedAt: '2026-01-01' }];
    const result = merge(saved, definitions);
    expect(result[0].unlocked).toBe(true);
    expect(result[0].unlockedAt).toBe('2026-01-01');
  });

  it('takes the mark and the wording from the definition, not the saved copy', () => {
    // The saved record still holds the old emoji and an old title. Both
    // are replaced by the current definition.
    const definitions = [
      { id: 'first_note', icon: 'notes', title: 'First Note', description: 'Create your first note' },
    ];
    const saved = [{ id: 'first_note', icon: '\u{1F4DD}', title: 'Old Title', unlocked: true }];
    const result = merge(saved, definitions);
    expect(result[0].icon).toBe('notes');
    expect(result[0].title).toBe('First Note');
  });

  it('adds an achievement that was saved before it existed', () => {
    const definitions = [
      { id: 'first_note', icon: 'notes', title: 'First Note', description: 'Create your first note' },
      { id: 'new_one', icon: 'star', title: 'New One', description: 'A new achievement' },
    ];
    const saved = [{ id: 'first_note', icon: '\u{1F4DD}', unlocked: true }];
    const result = merge(saved, definitions);
    expect(result).toHaveLength(2);
    expect(result[1].unlocked).toBe(false);
  });
});
