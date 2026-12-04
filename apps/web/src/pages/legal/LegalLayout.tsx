import type { ReactNode } from 'react';
import { LEGAL } from './legal';

export function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl">
      <h1 className="font-mono text-3xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-muted-fg">Last updated: {LEGAL.updated}</p>
      <div className="mt-8 flex flex-col gap-8 leading-relaxed [&_h2]:mb-2 [&_h2]:font-mono [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-fg/90">
        {children}
      </div>
    </article>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}
