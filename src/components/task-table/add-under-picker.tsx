'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { addCandidates, taskNoun } from '@/lib/families';
import { shortenGitHubUrl, shortRef } from '@/lib/github';
import type { Task } from '@/types/database';

/** Picks the rows that go under `root`. Mount it only while it is open. */
export function AddUnderPicker({
  root,
  tasks,
  onAdd,
  onClose,
}: {
  root: Task;
  tasks: Task[];
  onAdd: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const all = useMemo(() => addCandidates(tasks, root), [tasks, root]);

  const q = query.trim().toLowerCase();
  const found = (list: Task[]) =>
    q
      ? list.filter((t) =>
          `${t.issue_title ?? ''} ${shortenGitHubUrl(t.issue_url)}`
            .toLowerCase()
            .includes(q)
        )
      : list;
  const similar = found(all.similar);
  const others = found(all.others);
  const picked = [...all.similar, ...all.others].filter((t) =>
    chosen.has(t.id)
  );
  const allSimilar = similar.every((t) => chosen.has(t.id));

  const set = (ids: string[], on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const option = (t: Task) => (
    <label
      key={t.id}
      className="flex cursor-pointer items-start gap-2.5 px-3.5 py-1.5 hover:bg-muted"
    >
      <Checkbox
        className="mt-0.5"
        checked={chosen.has(t.id)}
        onCheckedChange={(on) => set([t.id], on)}
      />
      <span className="min-w-0">
        <span className="block break-words">
          {t.issue_title || shortenGitHubUrl(t.issue_url)}
        </span>
        <span className="block text-xs text-muted-foreground">
          {shortRef(t.issue_url)}
        </span>
      </span>
    </label>
  );

  return (
    <>
      <div className="space-y-2.5 px-3.5 pt-3 pb-2.5">
        <p className="font-medium">Add under {shortRef(root.issue_url)}</p>
        <Input
          type="search"
          aria-label="Search your tasks"
          placeholder="Search by title or number"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 text-sm"
        />
      </div>

      <div className="max-h-[min(26rem,50vh)] overflow-y-auto border-t py-1.5">
        {similar.length > 0 && (
          <>
            <div className="flex items-center justify-between px-3.5 py-1 text-xs">
              <span className="font-medium text-muted-foreground">
                Similar titles
              </span>
              <button
                type="button"
                onClick={() =>
                  set(
                    similar.map((t) => t.id),
                    !allSimilar
                  )
                }
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {allSimilar ? 'Clear' : 'Select'} all {similar.length}
              </button>
            </div>
            {similar.map(option)}
          </>
        )}
        {others.length > 0 && (
          <>
            {similar.length > 0 && (
              <p className="mt-1.5 border-t px-3.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground">
                Other tasks
              </p>
            )}
            {others.map(option)}
          </>
        )}
        {similar.length + others.length === 0 && (
          <p className="px-3.5 py-4 text-center text-muted-foreground">
            {q ? 'No tasks match.' : 'No other tasks to add.'}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t px-3.5 py-2.5">
        <Button variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={picked.length === 0}
          onClick={() => {
            onAdd(picked.map((t) => t.id));
            onClose();
          }}
        >
          {picked.length > 0
            ? `Add ${picked.length} ${taskNoun(picked)}`
            : 'Add'}
        </Button>
      </div>
    </>
  );
}
