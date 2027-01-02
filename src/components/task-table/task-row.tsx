'use client';

import { shortenGitHubUrl, normalizeUrl } from '@/lib/github';
import {
  getStatusByKey,
  getStatusColor,
  getStaleRowBg,
  isPaymentOverdue,
  PAYMENT_OVERDUE_ROW_BG,
} from '@/lib/status';
import type { UserStatus } from '@/types/database';
import { PrCell } from './cells/pr-cell';
import { IssueCell, IssueNumber } from './cells/issue-cell';
import { StatusCell } from './cells/status-cell';
import { DateCell } from './cells/date-cell';
import { AmountCell } from './cells/amount-cell';
import { TextCell } from './cells/text-cell';
import { NoteCell } from './cells/note-cell';
import { TurnCell } from './cells/turn-cell';
import { HighlightText } from './highlight-text';
import { isPrTask, prList } from '@/lib/prs';
import { taskOwedPosts, taskRole, whoseTurn } from '@/lib/role';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { AddUnderPicker } from './add-under-picker';
import { TaskRowActions } from './task-row-actions';
import { FamilyMeta, FamilyToggle, SubIssueLine } from './family-parts';
import { Checkbox } from '@/components/ui/checkbox';
import { Link2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  familyTurn,
  groupAmount,
  isPrGroup,
  taskNoun,
  type FamilyRow,
} from '@/lib/families';
import type { BracketPart } from '@/lib/link-groups';
import type { Task } from '@/types/database';
import type { ColumnKey } from './column-config';
import type { TaskTableContext } from './use-task-table';

const BRACKET_CLASS: Record<BracketPart, string> = {
  first: 'top-1/2 bottom-0 rounded-tl-md border-t-2',
  middle: 'inset-y-0',
  last: 'top-0 bottom-1/2 rounded-bl-md border-b-2',
};

interface TaskRowProps {
  task: Task;
  /** Where the row sits: a parent or plain task, or a sub-issue under one. */
  place: Exclude<FamilyRow<Task>, { kind: 'hold' }>;
  bracket: BracketPart | null;
  /** Linked tasks hidden by the current tab, filter or search. */
  hiddenPartners: number;
  isSyncing: boolean;
  search: string;
  visibleColumnKeys: ColumnKey[];
  /** Reviewer tab only: render the computed Whose turn cell. */
  showTurn: boolean;
  ctx: Pick<
    TaskTableContext,
    | 'tasks'
    | 'statuses'
    | 'columns'
    | 'getFieldValue'
    | 'setFieldValue'
    | 'handleUpdateTask'
    | 'handleMoveRole'
    | 'handleDeleteTask'
    | 'handleSyncTask'
    | 'handleArchiveTask'
    | 'handleResetStaleTimer'
    | 'handleAddUnder'
    | 'handleDetach'
    | 'toggleFamily'
    | 'isSelected'
    | 'toggleSelected'
    | 'deleteConfirmId'
    | 'setDeleteConfirmId'
    | 'addStatus'
    | 'updateStatus'
    | 'deleteStatus'
  >;
}

export function TaskRow({
  task,
  place,
  bracket,
  hiddenPartners,
  isSyncing,
  search,
  visibleColumnKeys,
  showTurn,
  ctx,
}: TaskRowProps) {
  const role = taskRole(task);
  const owed = taskOwedPosts(task);
  const turn = whoseTurn(task.status, role, owed);
  const markPosted = async (which: 'bz' | 'price') => {
    const col = which === 'bz' ? 'bz_posted_at' : 'price_comment_posted_at';
    const ok = await ctx.handleUpdateTask(task.id, {
      [col]: new Date().toISOString(),
    });
    if (!ok) return;
    toast(
      which === 'bz' ? 'BZ marked posted' : 'Price increase marked posted',
      {
        action: {
          label: 'Undo',
          onClick: () => void ctx.handleUpdateTask(task.id, { [col]: null }),
        },
      }
    );
  };
  const isConfirmingDelete = ctx.deleteConfirmId === task.id;

  const isSub = place.kind === 'sub';
  const family =
    place.kind === 'task' && place.family.subs.length > 0 ? place.family : null;
  const inPrGroup = isSub && isPrTask(place.root);
  const closedGroup =
    family && place.kind === 'task' && !place.open && isPrGroup(family)
      ? family
      : null;
  const groupTurn = closedGroup && familyTurn(closedGroup);
  // The first PR speaks for itself when it is the only one with that turn.
  const shownTurn =
    groupTurn && (groupTurn.tasks.length > 1 || groupTurn.turn !== turn)
      ? groupTurn
      : null;
  const turnCell = shownTurn?.turn ? (
    <TurnCell
      turn={shownTurn.turn}
      scope={`${shownTurn.tasks.length} ${taskNoun(shownTurn.tasks)}`}
    />
  ) : (
    <TurnCell turn={turn} owed={owed} onMarkPosted={markPosted} />
  );
  const subPrCount = family
    ? new Set(family.subs.flatMap((t) => prList(t).map((p) => p.url))).size
    : 0;

  // A parent issue carries the reminder for its sub-issues; grouped PRs each
  // keep their own.
  const staleRowBg =
    isSub && !inPrGroup
      ? ''
      : getStaleRowBg(ctx.statuses, task.status, task.status_changed_at);

  const rowBg =
    (!task.archived && isPaymentOverdue(task.payment_date, task.status_group)
      ? PAYMENT_OVERDUE_ROW_BG
      : staleRowBg) ||
    ((shownTurn?.turn ?? turn) === 'me' && !task.archived
      ? 'bg-blue-500/5'
      : isSub || family
        ? 'bg-muted/50'
        : '');

  const selected = ctx.isSelected(task.id);

  const issueContent =
    isSyncing && !task.issue_title ? (
      <Skeleton className="h-4 w-36" />
    ) : task.archived ? (
      <div>
        <a
          href={normalizeUrl(task.issue_url)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-foreground hover:underline"
        >
          <HighlightText
            text={task.issue_title || shortenGitHubUrl(task.issue_url)}
            query={search}
          />
        </a>
        {task.issue_title && (
          <div className="mt-0.5 leading-4">
            <IssueNumber url={task.issue_url} highlight={search} />
          </div>
        )}
      </div>
    ) : (
      <IssueCell
        issueUrl={task.issue_url}
        issueTitle={task.issue_title}
        onChange={(title) =>
          ctx.handleUpdateTask(task.id, { issue_title: title })
        }
        highlight={search}
        compact={isSub}
      />
    );

  return (
    <tr
      className={`group/row border-b last:border-b-0 hover:bg-muted/30 ${selected ? 'bg-primary/5' : ''} ${rowBg} ${task.archived ? 'opacity-50' : ''}`}
    >
      <td className="relative w-10 px-3 py-2 sm:px-4">
        {bracket && (
          <span
            aria-hidden
            className={`pointer-events-none absolute left-1 w-1.5 border-l-2 border-sky-400/70 ${BRACKET_CLASS[bracket]}`}
          />
        )}
        {!bracket && hiddenPartners > 0 && (
          <span
            title={`Linked with ${hiddenPartners} task${hiddenPartners === 1 ? '' : 's'} not shown here`}
            className="absolute top-1/2 left-0.5 -translate-y-1/2 text-sky-400/80"
          >
            <Link2 className="size-3" />
          </span>
        )}
        <Checkbox
          checked={selected}
          onCheckedChange={() => ctx.toggleSelected(task.id)}
          aria-label={`Select ${task.issue_title || task.issue_url}`}
        />
      </td>

      {/* Issue column (always first) */}
      <td className="relative min-w-[300px] max-w-[450px] px-3 py-2 sm:px-4">
        {isSub ? (
          <SubIssueLine last={place.last}>{issueContent}</SubIssueLine>
        ) : family && place.kind === 'task' ? (
          <div className="flex items-start gap-2.5">
            <FamilyToggle
              open={place.open}
              family={family}
              disabled={family.matched !== null}
              onToggle={() => ctx.toggleFamily(task.id)}
            />
            <div className="min-w-0">
              {issueContent}
              <FamilyMeta family={family} statuses={ctx.statuses} />
            </div>
          </div>
        ) : (
          issueContent
        )}
      </td>

      {showTurn && !visibleColumnKeys.includes('status') && (
        <td className="whitespace-nowrap px-3 py-2 sm:px-4">{turnCell}</td>
      )}

      {/* Dynamic built-in columns */}
      {visibleColumnKeys
        .filter((k) => k !== 'issue')
        .flatMap((key) => {
          // The parent holds the money, so a dash on every sub-issue is noise.
          const blankUntilHover =
            isSub &&
            !inPrGroup &&
            ((key === 'amount' && task.amount == null) ||
              (key === 'payment' && !task.payment_date));
          const cell = (
            <td
              key={key}
              className={cn(
                getCellClassName(key),
                blankUntilHover &&
                  '[&>*]:opacity-0 group-hover/row:[&>*]:opacity-100 focus-within:[&>*]:opacity-100'
              )}
            >
              <CellContent
                columnKey={key}
                task={task}
                isSyncing={isSyncing}
                search={search}
                readOnly={task.archived}
                subPrCount={subPrCount}
                groupedCount={closedGroup?.subs.length ?? 0}
                groupTotal={family && groupAmount(family)}
                ctx={ctx}
              />
            </td>
          );
          return showTurn && key === 'status'
            ? [
                cell,
                <td key="turn" className="whitespace-nowrap px-3 py-2 sm:px-4">
                  {turnCell}
                </td>,
              ]
            : [cell];
        })}

      {/* Custom columns (disabled for now)
      {ctx.columns.map((col) => (
        <td key={col.id} className="px-3 py-2 sm:px-4">
          <TextCell
            value={ctx.getFieldValue(task.id, col.id)}
            onChange={(value) => ctx.setFieldValue(task.id, col.id, value)}
            highlight={search}
          />
        </td>
      ))} */}

      {/* Actions */}
      <td className="sticky right-0 bg-muted/50 px-2 py-2 backdrop-blur-xs">
        <TaskRowActions
          taskId={task.id}
          isSyncing={isSyncing}
          isConfirmingDelete={isConfirmingDelete}
          isArchived={task.archived}
          isStale={Boolean(staleRowBg)}
          isReviewer={role === 'reviewer'}
          onMoveRole={() => ctx.handleMoveRole(task, role !== 'reviewer')}
          addUnder={
            isSub || task.archived
              ? undefined
              : (close) => (
                  <AddUnderPicker
                    root={task}
                    tasks={ctx.tasks}
                    onAdd={(ids) => void ctx.handleAddUnder(task, ids)}
                    onClose={close}
                  />
                )
          }
          onDetach={isSub ? () => void ctx.handleDetach(task) : undefined}
          onSync={() => ctx.handleSyncTask(task.id)}
          onDelete={() => {
            ctx.handleDeleteTask(task.id);
            ctx.setDeleteConfirmId(null);
          }}
          onRequestDelete={() => ctx.setDeleteConfirmId(task.id)}
          onCancelDelete={() => ctx.setDeleteConfirmId(null)}
          onArchive={() => ctx.handleArchiveTask(task.id, !task.archived)}
          onClearHighlight={() => ctx.handleResetStaleTimer(task.id)}
        />
      </td>
    </tr>
  );
}

function getCellClassName(key: ColumnKey): string {
  switch (key) {
    case 'amount':
    case 'assigned':
    case 'payment':
      return 'whitespace-nowrap px-3 py-2 sm:px-4';
    case 'note':
      return 'min-w-[150px] max-w-[250px] px-3 py-2 sm:px-4';
    default:
      return 'px-3 py-2 sm:px-4';
  }
}

function CellContent({
  columnKey,
  task,
  isSyncing,
  search,
  readOnly,
  subPrCount,
  groupedCount,
  groupTotal,
  ctx,
}: {
  columnKey: ColumnKey;
  task: Task;
  isSyncing: boolean;
  search: string;
  readOnly?: boolean;
  /** PRs across a parent's sub-issues, shown while it has none itself. */
  subPrCount: number;
  /** Rows folded under this one while its PR group is closed. */
  groupedCount: number;
  /** What the whole PR group pays, shown under the first PR's amount. */
  groupTotal: number | null;
  ctx: Pick<
    TaskTableContext,
    | 'statuses'
    | 'handleUpdateTask'
    | 'addStatus'
    | 'updateStatus'
    | 'deleteStatus'
  >;
}) {
  if (readOnly) {
    return (
      <ReadOnlyCell
        columnKey={columnKey}
        task={task}
        search={search}
        statuses={ctx.statuses}
      />
    );
  }
  switch (columnKey) {
    case 'pr':
      return isSyncing && !task.pr_url ? (
        <Skeleton className="h-4 w-28" />
      ) : (
        <PrCell
          task={task}
          onChange={(updates) => ctx.handleUpdateTask(task.id, updates)}
          highlight={search}
          groupedCount={groupedCount}
          emptyLabel={
            subPrCount > 0
              ? `${subPrCount} PR${subPrCount === 1 ? '' : 's'}`
              : undefined
          }
        />
      );

    case 'status':
      return isSyncing && !task.last_synced_at ? (
        <Skeleton className="h-5 w-20 rounded-full" />
      ) : (
        <StatusCell
          value={task.status}
          role={taskRole(task)}
          additionalBugsFixed={task.additional_bugs_fixed ?? 0}
          onAdditionalBugsChange={async (count) => {
            await ctx.handleUpdateTask(task.id, {
              additional_bugs_fixed: count,
            });
          }}
          statuses={ctx.statuses}
          onChange={(status) => {
            const matched = ctx.statuses.find((s) => s.key === status);
            ctx.handleUpdateTask(task.id, {
              status,
              status_group: matched?.group_name ?? 'todo',
            });
          }}
          onAddStatus={ctx.addStatus}
          onUpdateStatus={ctx.updateStatus}
          onDeleteStatus={ctx.deleteStatus}
        />
      );

    case 'amount':
      return isSyncing && !task.amount ? (
        <Skeleton className="h-4 w-14" />
      ) : (
        <>
          <AmountCell
            value={task.amount}
            onChange={(amount) => ctx.handleUpdateTask(task.id, { amount })}
          />
          {groupTotal !== null && (
            <div className="mt-0.5 text-xs text-muted-foreground">
              ${groupTotal.toLocaleString('en-US')} in all
            </div>
          )}
        </>
      );

    case 'assigned':
      return isSyncing && !task.assigned_date ? (
        <Skeleton className="h-4 w-20" />
      ) : (
        <DateCell
          value={task.assigned_date}
          onChange={(assigned_date) =>
            ctx.handleUpdateTask(task.id, { assigned_date })
          }
        />
      );

    case 'payment':
      return isSyncing && !task.payment_date ? (
        <Skeleton className="h-4 w-20" />
      ) : (
        <DateCell
          value={task.payment_date}
          onChange={(payment_date) =>
            ctx.handleUpdateTask(task.id, { payment_date })
          }
          allowFuture
        />
      );

    case 'note':
      return isSyncing && !task.note ? (
        <Skeleton className="h-4 w-36" />
      ) : (
        <NoteCell
          value={task.note}
          onChange={(note) => ctx.handleUpdateTask(task.id, { note })}
          highlight={search}
        />
      );

    default:
      return null;
  }
}

function ReadOnlyCell({
  columnKey,
  task,
  search,
  statuses,
}: {
  columnKey: ColumnKey;
  task: Task;
  search: string;
  statuses: UserStatus[];
}) {
  switch (columnKey) {
    case 'pr':
      return <PrCell task={task} highlight={search} readOnly />;

    case 'status': {
      const s = getStatusByKey(statuses, task.status);
      if (!s) return <span className="text-sm text-muted-foreground">—</span>;
      const color = getStatusColor(s.color);
      return (
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${color.badge}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${color.dot}`} />
          {s.label}
        </span>
      );
    }

    case 'amount':
      return (
        <span className="text-sm text-muted-foreground">
          {task.amount != null ? `$${task.amount.toLocaleString()}` : '—'}
        </span>
      );

    case 'assigned':
    case 'payment': {
      const date =
        columnKey === 'assigned' ? task.assigned_date : task.payment_date;
      return (
        <span className="text-sm text-muted-foreground">
          {date ? new Date(date).toLocaleDateString() : '—'}
        </span>
      );
    }

    case 'note':
      return task.note ? (
        <span className="line-clamp-2 text-sm text-muted-foreground">
          <HighlightText text={task.note} query={search} />
        </span>
      ) : (
        <span className="text-sm text-muted-foreground">—</span>
      );

    default:
      return null;
  }
}
