'use client';

import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleAlert } from 'lucide-react';
import {
  familySummary,
  isPrGroup,
  taskNoun,
  type FamilyView,
} from '@/lib/families';
import type { Task, UserStatus } from '@/types/database';

export function FamilyToggle({
  open,
  family,
  disabled,
  onToggle,
}: {
  open: boolean;
  family: FamilyView<Task>;
  disabled: boolean;
  onToggle: () => void;
}) {
  const Icon = open ? ChevronDown : ChevronRight;
  const { subs } = family;
  const noun = isPrGroup(family)
    ? taskNoun(subs)
    : `sub-issue${subs.length === 1 ? '' : 's'}`;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} ${subs.length} ${noun}`}
      disabled={disabled}
      onClick={onToggle}
      className="-ml-1 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-foreground transition-colors hover:bg-accent disabled:opacity-60"
    >
      <Icon className="size-4" />
    </button>
  );
}

export function FamilyMeta({
  family,
  statuses,
}: {
  family: FamilyView<Task>;
  statuses: UserStatus[];
}) {
  const { done, total, toReview, attention, rest } = familySummary(
    family,
    statuses
  );
  const matched =
    (family.matched?.length ?? 0) +
    (isPrGroup(family) && family.rootMatched ? 1 : 0);
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
      {family.matched ? (
        <span>
          {matched} of {total} match
        </span>
      ) : (
        <span className="font-semibold text-foreground">
          {done}/{total} done
        </span>
      )}
      {toReview > 0 && (
        <span className="inline-flex items-center gap-1.5 text-foreground">
          <span className="size-1.5 rounded-full bg-blue-500" />
          {toReview} to review
        </span>
      )}
      {attention.map((text) => (
        <span
          key={text}
          className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-700 dark:bg-red-900 dark:text-red-100"
        >
          <CircleAlert className="size-3" />
          {text}
        </span>
      ))}
      {rest.map((text) => (
        <span key={text}>{text}</span>
      ))}
    </div>
  );
}

/** Indents a sub-issue and draws its part of the line down from the parent. */
export function SubIssueLine({
  last,
  children,
}: {
  last: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <span
        aria-hidden
        className={`pointer-events-none absolute top-0 left-5 border-l border-muted-foreground/50 sm:left-6 ${last ? 'h-1/2' : 'h-full'}`}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-5 w-3 border-t border-muted-foreground/50 sm:left-6"
      />
      <div className="pl-7">{children}</div>
    </>
  );
}

export function HoldRow({
  count,
  open,
  last,
  linked,
  colSpan,
  onToggle,
}: {
  count: number;
  open: boolean;
  last: boolean;
  /** Carries the parent's link bracket past this row. */
  linked: boolean;
  colSpan: number;
  onToggle: () => void;
}) {
  return (
    <tr className="border-b bg-muted/50 last:border-b-0">
      <td className="relative">
        {linked && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-1 border-l-2 border-sky-400/70"
          />
        )}
      </td>
      <td colSpan={colSpan} className="relative px-3 py-2 sm:px-4">
        <SubIssueLine last={last}>
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="rounded-md border px-2.5 py-1 text-sm text-foreground transition-colors hover:bg-muted"
          >
            {open ? 'Hide' : 'Show'} {count} on HOLD
          </button>
        </SubIssueLine>
      </td>
    </tr>
  );
}
