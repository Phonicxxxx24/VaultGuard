import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'VaultGuard — Squads v4 Liquidity-Aware Treasury Policy Agent',
  description:
    'Autonomous Solana Squads v4 treasury policy operations console powered by live CoinGecko Analyst onchain market data and SHA-256 provenance receipts.',
};

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var saved = localStorage.getItem('vaultguard-theme');
    if (saved === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-[var(--vg-bg)] text-[var(--vg-ink)] antialiased selection:bg-[var(--vg-mint-accent)] selection:text-[var(--vg-mint-ink)]">
        {children}
      </body>
    </html>
  );
}
