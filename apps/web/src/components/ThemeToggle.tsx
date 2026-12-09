'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export function ThemeToggle() {
  const [isDark, setIsDark] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setIsDark(document.documentElement.classList.contains('dark'));
  }, []);

  const handleToggle = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('vaultguard-theme', nextDark ? 'dark' : 'light');
    } catch {
      // Storage unavailable
    }
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={isDark ? 'Switch to light cream mode' : 'Switch to dark mode'}
      className="vg-btn-cream inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs font-semibold"
    >
      {mounted && isDark ? (
        <>
          <Sun className="h-3.5 w-3.5 text-[#7ee3b2]" />
          <span>Light</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5" />
          <span>Dark</span>
        </>
      )}
    </button>
  );
}
