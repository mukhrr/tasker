'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { HighlightText } from '../highlight-text';
import { shortenGitHubUrl, shortRef, normalizeUrl } from '@/lib/github';
import { cn } from '@/lib/utils';
import { ExternalLink, Pencil } from 'lucide-react';

/** The issue number as a link; the full repo name is in the tooltip. */
export function IssueNumber({
  url,
  highlight,
  className,
}: {
  url: string;
  highlight?: string;
  className?: string;
}) {
  return (
    <a
      href={normalizeUrl(url)}
      target="_blank"
      rel="noopener noreferrer"
      title={shortenGitHubUrl(url)}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'text-xs text-muted-foreground hover:text-foreground hover:underline',
        className
      )}
    >
      <HighlightText text={shortRef(url)} query={highlight ?? ''} />
    </a>
  );
}

export function IssueCell({
  issueUrl,
  issueTitle,
  onChange,
  highlight,
  compact = false,
}: {
  issueUrl: string;
  issueTitle: string | null;
  onChange: (title: string | null) => void;
  highlight?: string;
  /** One line with the bare number, for a sub-issue under its parent. */
  compact?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(issueTitle ?? '');
  const [titleExpanded, setTitleExpanded] = useState(false);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    onChange(trimmed || null);
  };

  const TRUNCATE_LENGTH = 80;
  const titleText = issueTitle || shortenGitHubUrl(issueUrl);
  const isTitleTruncatable = titleText.length > TRUNCATE_LENGTH;
  const displayTitle =
    !titleExpanded && isTitleTruncatable
      ? titleText.slice(0, TRUNCATE_LENGTH) + '\u2026'
      : titleText;

  if (editing) {
    return (
      <div>
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setDraft(issueTitle ?? '');
              setEditing(false);
            }
          }}
          className="h-8 text-sm"
          placeholder="Issue title"
        />
        <div className="mt-1 line-clamp-1 text-xs text-muted-foreground">
          {shortRef(issueUrl)}
        </div>
      </div>
    );
  }

  return (
    <div className="group/issue-cell">
      <div className="flex items-start gap-1">
        <span
          onClick={() => {
            setDraft(issueTitle ?? '');
            setEditing(true);
          }}
          className={`cursor-pointer text-sm text-foreground hover:text-primary ${compact ? '' : 'font-medium'}`}
        >
          <HighlightText text={displayTitle} query={highlight ?? ''} />
          {compact && issueTitle && (
            <IssueNumber
              url={issueUrl}
              highlight={highlight}
              className="ml-1.5"
            />
          )}
        </span>
        <a
          href={normalizeUrl(issueUrl)}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-0.5 flex-shrink-0 text-muted-foreground opacity-100 transition-opacity hover:text-foreground sm:opacity-0 sm:group-hover/issue-cell:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <ExternalLink className="h-3 w-3" />
        </a>
        <button
          onClick={() => {
            setDraft(issueTitle ?? '');
            setEditing(true);
          }}
          className="mt-0.5 flex-shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/issue-cell:opacity-100"
        >
          <Pencil className="h-3 w-3" />
        </button>
      </div>
      {isTitleTruncatable && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setTitleExpanded(!titleExpanded);
          }}
          className="ml-1 text-sm text-muted-foreground hover:text-foreground"
        >
          {titleExpanded ? 'show less' : 'more'}
        </button>
      )}
      {issueTitle && !compact && (
        <div className="mt-0.5 leading-4">
          <IssueNumber url={issueUrl} highlight={highlight} />
        </div>
      )}
    </div>
  );
}
