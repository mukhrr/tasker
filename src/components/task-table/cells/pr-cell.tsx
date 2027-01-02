'use client';

import { useState } from 'react';
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  parsePrUrl,
  normalizeUrl,
  shortenGitHubUrl,
  shortRef,
} from '@/lib/github';
import { addPr, prList, removePr } from '@/lib/prs';
import { cn } from '@/lib/utils';
import type { Task, TaskPr } from '@/types/database';
import { HighlightText } from '../highlight-text';

const STATES = {
  open: {
    label: 'Open',
    icon: GitPullRequest,
    color: 'text-green-700 dark:text-green-300',
  },
  merged: {
    label: 'Merged',
    icon: GitMerge,
    color: 'text-purple-700 dark:text-purple-300',
  },
  closed: {
    label: 'Closed',
    icon: GitPullRequestClosed,
    color: 'text-red-700 dark:text-red-300',
  },
} as const;

function StateIcon({ state }: { state: TaskPr['state'] }) {
  if (!state) return null;
  const { icon: Icon, label, color } = STATES[state];
  return (
    <Icon
      role="img"
      aria-label={label}
      className={cn('size-4 shrink-0', color)}
    />
  );
}

function PrLink({
  url,
  children,
  muted = false,
}: {
  url: string;
  children: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <a
      href={normalizeUrl(url)}
      target="_blank"
      rel="noopener noreferrer"
      title={shortenGitHubUrl(url)}
      className={cn(
        'truncate text-sm hover:underline',
        muted ? 'text-muted-foreground' : 'text-blue-600 dark:text-blue-400'
      )}
    >
      {children}
    </a>
  );
}

export function PrCell({
  task,
  onChange,
  highlight = '',
  emptyLabel = '—',
  readOnly = false,
  groupedCount = 0,
}: {
  task: Pick<Task, 'pr_url' | 'prs' | 'issue_number' | 'issue_url'>;
  onChange?: (updates: Pick<Task, 'pr_url' | 'prs'>) => void;
  highlight?: string;
  emptyLabel?: string;
  readOnly?: boolean;
  /** Rows folded under this one while its PR group is closed. */
  groupedCount?: number;
}) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState('');
  const [invalid, setInvalid] = useState(false);
  const prs = prList(task);
  const [current] = prs;
  const more = prs.length - 1;

  const submit = () => {
    const next = addPr(task, link.trim());
    if (!next) {
      setInvalid(true);
      return;
    }
    onChange?.(next);
    setLink('');
    // The first PR needs no list to look at.
    if (!current) setOpen(false);
  };

  const trigger = !current ? (
    <button
      type="button"
      aria-label="Add a PR"
      className="cursor-pointer text-sm text-muted-foreground"
    >
      {emptyLabel}
    </button>
  ) : more > 0 ? (
    <button
      type="button"
      aria-label={`Show all ${prs.length} PRs`}
      className="shrink-0 rounded-md border px-1.5 text-xs leading-5 font-medium text-foreground transition-colors hover:bg-muted data-popup-open:border-blue-500 data-popup-open:bg-blue-500/10"
    >
      +{more}
    </button>
  ) : (
    <button
      type="button"
      className="shrink-0 text-sm text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100 data-popup-open:opacity-100"
    >
      Edit
    </button>
  );

  return (
    <div className="flex items-center gap-1.5">
      {current && (
        <>
          <StateIcon state={current.state} />
          <PrLink url={current.url} muted={readOnly}>
            <HighlightText
              text={shortRef(current.url, task.issue_url)}
              query={highlight}
            />
          </PrLink>
          {groupedCount > 0 && more < 1 && (
            <span
              title={`${groupedCount} more in this group`}
              className="shrink-0 text-xs text-muted-foreground"
            >
              +{groupedCount}
            </span>
          )}
        </>
      )}
      {readOnly && more < 1 ? (
        !current && (
          <span className="text-sm text-muted-foreground">{emptyLabel}</span>
        )
      ) : (
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            setLink('');
            setInvalid(false);
          }}
        >
          <PopoverTrigger render={trigger} />
          <PopoverContent align="start" className="w-96 gap-0 p-0">
            {current && (
              <p className="px-3.5 py-2.5 font-medium">
                {prs.length} PR{more > 0 ? 's' : ''}
                {task.issue_number ? ` on #${task.issue_number}` : ''}
              </p>
            )}
            <ul className="max-h-80 overflow-y-auto">
              {prs.map((pr) => (
                <li
                  key={pr.url}
                  className="flex items-start gap-2.5 border-t px-3.5 py-2"
                >
                  {pr.state && (
                    <span className="pt-0.5">
                      <StateIcon state={pr.state} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <PrLink url={pr.url}>
                        {shortRef(pr.url, task.issue_url)}
                      </PrLink>
                      {pr.state && (
                        <span className={cn('text-xs', STATES[pr.state].color)}>
                          {STATES[pr.state].label}
                        </span>
                      )}
                    </div>
                    {pr.title && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {pr.title}
                      </p>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={`Remove #${parsePrUrl(pr.url)?.number ?? ''}`}
                      onClick={() => onChange?.(removePr(task, pr.url))}
                      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!readOnly && (
              <form
                className={cn('px-3.5 py-2.5', current && 'border-t')}
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <div className="flex gap-2">
                  <Input
                    aria-label="PR link"
                    aria-invalid={invalid}
                    placeholder="Paste a PR link"
                    value={link}
                    onChange={(e) => {
                      setLink(e.target.value);
                      setInvalid(false);
                    }}
                    className="h-8 text-sm"
                  />
                  <Button type="submit" size="sm" disabled={!link.trim()}>
                    Add PR
                  </Button>
                </div>
                {invalid && (
                  <p role="alert" className="mt-1.5 text-xs text-destructive">
                    That is not a GitHub PR link.
                  </p>
                )}
              </form>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
