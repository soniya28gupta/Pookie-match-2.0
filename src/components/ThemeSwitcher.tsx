import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { ThemeMode } from '../types';

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { mode, setMode } = useTheme();

  const options: Array<{ id: ThemeMode; label: string; icon: typeof Sun }> = [
    { id: 'bright', label: 'Bright', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  return (
    <div
      role="group"
      aria-label="Appearance theme"
      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-1"
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = mode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => setMode(opt.id)}
            aria-pressed={active}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              compact ? 'px-2.5 py-1.5 text-xs min-h-[34px]' : 'px-3 py-2 text-sm min-h-[40px]'
            } ${
              active
                ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white shadow-sm'
                : 'text-[var(--pm-text-muted)] hover:text-[var(--pm-text)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
