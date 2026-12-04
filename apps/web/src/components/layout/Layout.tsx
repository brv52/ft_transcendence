import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { FirstBloodCelebration } from '@/components/gamification/FirstBloodCelebration';
import { PageSpinner } from '@/components/ui/spinner';
import { Footer } from './Footer';
import { Navbar } from './Navbar';
import { ReconnectBanner } from './ReconnectBanner';

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-fg"
      >
        Skip to content
      </a>
      <Navbar />
      <ReconnectBanner />
      <FirstBloodCelebration />
      <main id="main" className="container flex-1 py-8">
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}
