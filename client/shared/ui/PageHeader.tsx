import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  /** One line under the title. Says what the page is for, not what it contains. */
  subtitle?: string;
  /** Actions, right-aligned on the title's baseline. */
  children?: ReactNode;
}

/**
 * The top of every page, so they share one measure and one rhythm.
 *
 * The title is the only thing on the page at this size: a page with two 24px headings has no entry
 * point. Actions sit on the title's line rather than above it, which keeps the first row of real
 * content at the same height on every page — that constancy is most of what makes switching pages
 * feel like one app.
 */
export function PageHeader({ title, subtitle, children }: PageHeaderProps) {
  return (
    <header className="flex items-start justify-between gap-6 px-10 pt-9 pb-6">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-text-primary">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-[65ch] text-[13px] text-text-muted">{subtitle}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 items-center gap-2">{children}</div> : null}
    </header>
  );
}
