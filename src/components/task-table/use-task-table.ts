'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useDashboardData } from '@/components/dashboard-data-provider';
import { waitForQueuedSync } from '@/lib/sync-poll';
import {
  getAttentionScore,
  getStatusGroup,
  getStaleDays,
  getTabCounts,
} from '@/lib/status';
import { prList } from '@/lib/prs';
import { taskRole, turnOf } from '@/lib/role';
import type { TaskRole } from '@/lib/role';
import { useRoleParam } from '@/hooks/use-role-param';
import {
  familyRows,
  familyTab,
  familyTurn,
  filterFamilies,
  groupFamilies,
  isPrGroup,
  matchedTasks,
  nestPlan,
  taskNoun,
  withSubIssues,
} from '@/lib/families';
import { shortRef } from '@/lib/github';
import {
  bracketPart,
  groupAdjacent,
  hiddenPartners,
  linkPlan,
  unlinkPlan,
} from '@/lib/link-groups';
import type { Task } from '@/types/database';
import type { ColumnKey, SortConfig, TaskFilters } from './column-config';
import {
  loadVisibleColumns,
  saveVisibleColumns,
  loadColumnOrder,
  saveColumnOrder,
  loadSortConfig,
  saveSortConfig,
  hasStoredSortConfig,
  loadFilters,
  saveFilters,
  loadActiveTab,
  saveActiveTab,
  loadOpenFamilies,
  saveOpenFamilies,
} from './column-config';

const ROLES: readonly TaskRole[] = ['contributor', 'reviewer'];

const TURN_RANK: Record<string, number> = { me: 0, author: 1, merge: 2 };

export function useTaskTable() {
  const {
    tasks: tasksCrud,
    customColumns,
    statuses: statusesCrud,
    snapshots,
  } = useDashboardData();

  const [activeTab, setActiveTabState] = useState(() => loadActiveTab());
  const [role, setRole] = useRoleParam<TaskRole>(ROLES, 'contributor');
  const [yourTurnOnly, setYourTurnOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<{
    failed: boolean;
    error?: string;
  } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  // Optimistic until known; the last answer is kept across page switches.
  const [syncReady, setSyncReady] = useState(
    () => (snapshots.current.syncReady as boolean | undefined) ?? true
  );

  useEffect(() => {
    fetch('/api/settings', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        snapshots.current.syncReady = !!data.sync_ready;
        setSyncReady(!!data.sync_ready);
      })
      .catch(() => {});
  }, [snapshots]);

  // A run started elsewhere (dashboard card, worker auto-sync, another tab)
  // should spin this button too: attach to any queued/running row on mount.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/sync/status', { cache: 'no-store' })
      .then((res) => res.json())
      .then(async (log) => {
        if (!log || (log.status !== 'queued' && log.status !== 'running'))
          return;
        setSyncing(true);
        try {
          const data = await waitForQueuedSync(log.id);
          if (cancelled) return;
          setLastSyncResult(
            data.errors.length
              ? { failed: true, error: `${data.errors.length} tasks failed` }
              : { failed: false }
          );
        } catch (err) {
          if (cancelled) return;
          setLastSyncResult({
            failed: true,
            error: err instanceof Error ? err.message : 'Sync failed',
          });
        } finally {
          if (!cancelled) setSyncing(false);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [visibleColumns, setVisibleColumns] = useState<Set<ColumnKey>>(() =>
    loadVisibleColumns()
  );
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(() =>
    loadColumnOrder()
  );
  const [sortConfig, setSortConfig] = useState<SortConfig>(() =>
    loadSortConfig()
  );
  const [sortChosen, setSortChosen] = useState(() => hasStoredSortConfig());
  const [filters, setFiltersState] = useState<TaskFilters>(() => loadFilters());

  // Column visibility
  const toggleColumn = useCallback((key: ColumnKey) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveVisibleColumns(next);
      return next;
    });
  }, []);

  const reorderColumns = useCallback((order: ColumnKey[]) => {
    setColumnOrder(order);
    saveColumnOrder(order);
  }, []);

  const isColumnVisible = useCallback(
    (key: ColumnKey) => visibleColumns.has(key),
    [visibleColumns]
  );

  const setActiveTab = useCallback((tab: string) => {
    setActiveTabState(tab);
    saveActiveTab(tab);
  }, []);

  // Filters
  const setFilters = useCallback((next: TaskFilters) => {
    setFiltersState(next);
    saveFilters(next);
  }, []);

  const activeFilterCount = filters.statuses.length;

  // Sorting
  const handleSortChange = useCallback((config: SortConfig) => {
    setSortConfig(config);
    setSortChosen(true);
    saveSortConfig(config);
  }, []);

  const toggleColumnSort = useCallback(
    (key: SortConfig['key']) => {
      if (sortConfig.key === key) {
        handleSortChange({
          key,
          direction: sortConfig.direction === 'asc' ? 'desc' : 'asc',
        });
      } else {
        handleSortChange({ key, direction: 'asc' });
      }
    },
    [sortConfig, handleSortChange]
  );

  const families = useMemo(
    () => groupFamilies(tasksCrud.tasks),
    [tasksCrud.tasks]
  );

  const roleFamilies = useMemo(
    () => families.filter((f) => taskRole(f.root) === role),
    [families, role]
  );

  const roleCounts = useMemo(() => {
    const counts = { contributor: 0, reviewer: 0, myTurn: 0 };
    for (const { root, subs } of families) {
      if (root.archived) continue;
      counts[taskRole(root)] += 1;
      for (const t of [root, ...subs]) {
        if (turnOf(t) === 'me') counts.myTurn += 1;
      }
    }
    return counts;
  }, [families]);

  const tabCounts = useMemo(
    () =>
      getTabCounts(
        roleFamilies.map((f) => familyTab(f, statusesCrud.statuses))
      ),
    [roleFamilies, statusesCrud.statuses]
  );

  const [openFamilies, setOpenFamilies] = useState(() => loadOpenFamilies());
  const toggleFamily = useCallback((id: string) => {
    setOpenFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveOpenFamilies(next);
      return next;
    });
  }, []);
  const openFamily = useCallback((id: string) => {
    setOpenFamilies((prev) => {
      const next = new Set(prev).add(id);
      saveOpenFamilies(next);
      return next;
    });
  }, []);
  const [openHolds, setOpenHolds] = useState<Set<string>>(new Set());
  const toggleHold = useCallback((id: string) => {
    setOpenHolds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const yourTurnActive = role === 'reviewer' && yourTurnOnly;

  // Null while nothing narrows the list, so families keep their usual shape.
  const matches = useMemo(() => {
    const checks: ((t: Task) => boolean)[] = [];
    if (yourTurnActive) checks.push((t) => turnOf(t) === 'me');
    if (filters.statuses.length > 0) {
      checks.push((t) => filters.statuses.includes(t.status));
    }
    if (search) {
      const q = search.toLowerCase();
      checks.push((t) =>
        [
          t.issue_url,
          t.issue_title,
          ...prList(t).map((p) => p.url),
          t.note,
          t.repo_owner,
          t.repo_name,
          `${t.repo_owner}/${t.repo_name}#${t.issue_number}`,
        ].some((text) => text?.toLowerCase().includes(q))
      );
    }
    return checks.length > 0
      ? (t: Task) => checks.every((check) => check(t))
      : null;
  }, [yourTurnActive, filters, search]);

  const familyViews = useMemo(() => {
    const inTab = roleFamilies.filter((f) => {
      const tab = familyTab(f, statusesCrud.statuses);
      return activeTab === 'all' ? tab !== 'archived' : tab === activeTab;
    });
    const views = filterFamilies(inTab, matches);

    const yourTurnFirst = role === 'reviewer' && !sortChosen;
    // A Whose turn sort saved in the reviewer tab means nothing here.
    const sort: SortConfig =
      sortConfig.key === 'turn' && role !== 'reviewer'
        ? { key: 'created_at', direction: 'desc' }
        : sortConfig;
    const byRoot = new Map(views.map((v) => [v.root.id, v]));
    const turnAt = (t: Task) => familyTurn(byRoot.get(t.id)!).turn;
    const attention = (t: Task) =>
      getAttentionScore(t, getStatusGroup(statusesCrud.statuses, t.status));
    const sorted = views
      .map((v) => v.root)
      .sort((a, b) => {
        if (yourTurnFirst) {
          const aMine = turnAt(a) === 'me' ? 0 : 1;
          const bMine = turnAt(b) === 'me' ? 0 : 1;
          if (aMine !== bMine) return aMine - bMine;
        }
        const dir = sort.direction === 'asc' ? 1 : -1;
        const fieldMap: Record<string, (t: Task) => string | number | null> = {
          issue: (t) => (t.issue_title || t.issue_url).toLowerCase(),
          pr: (t) => t.pr_url?.toLowerCase() ?? null,
          status: (t) => t.status,
          priority: (t) => {
            const family = byRoot.get(t.id)!;
            return isPrGroup(family)
              ? Math.max(...[t, ...family.subs].map(attention))
              : attention(t);
          },
          amount: (t) => t.amount,
          assigned: (t) => t.assigned_date,
          payment: (t) => t.payment_date,
          note: (t) => t.note?.toLowerCase() ?? null,
          created_at: (t) => t.created_at,
          updated_at: (t) => t.updated_at,
          turn: (t) => TURN_RANK[String(turnAt(t))],
        };
        const getter = fieldMap[sort.key];
        if (!getter) return 0;
        const aVal = getter(a);
        const bVal = getter(b);
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return dir;
        if (bVal == null) return -dir;
        if (typeof aVal === 'string' && typeof bVal === 'string') {
          return aVal.localeCompare(bVal) * dir;
        }
        if (aVal < bVal) return -dir;
        if (aVal > bVal) return dir;
        return 0;
      });

    return groupAdjacent(sorted).map((t) => byRoot.get(t.id)!);
  }, [
    roleFamilies,
    role,
    matches,
    sortChosen,
    statusesCrud.statuses,
    activeTab,
    sortConfig,
  ]);

  const rows = useMemo(
    () =>
      familyRows(familyViews, openFamilies, openHolds, statusesCrud.statuses),
    [familyViews, openFamilies, openHolds, statusesCrud.statuses]
  );
  const visibleTasks = useMemo(
    () => rows.flatMap((r) => (r.kind === 'hold' ? [] : [r.task])),
    [rows]
  );
  const countedTasks = useMemo(
    () => matchedTasks(familyViews, matches),
    [familyViews, matches]
  );

  // ── Bulk selection ──────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Selection is scoped to what's on screen. Without this, selecting rows and
  // then switching tab/filter/search would keep invisible rows selected and a
  // later bulk action would silently edit tasks the user can no longer see.
  const visibleSelectedIds = useMemo(
    () => visibleTasks.filter((t) => selectedIds.has(t.id)).map((t) => t.id),
    [visibleTasks, selectedIds]
  );

  const selectedCount = visibleSelectedIds.length;
  const allVisibleSelected =
    visibleTasks.length > 0 && selectedCount === visibleTasks.length;

  const isSelected = useCallback(
    (id: string) => selectedIds.has(id),
    [selectedIds]
  );

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const allSelected = visibleTasks.every((t) => prev.has(t.id));
      return allSelected ? new Set() : new Set(visibleTasks.map((t) => t.id));
    });
  }, [visibleTasks]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // ── Bulk handlers ───────────────────────────────────────────────────────
  const bulkNoun = (n: number) => `${n} task${n === 1 ? '' : 's'}`;

  const handleBulkUpdate = useCallback(
    async (
      updates: Partial<Task>,
      description: string,
      targetIds: string[] = visibleSelectedIds,
      message?: string
    ) => {
      // A family is archived and restored whole.
      const ids =
        'archived' in updates
          ? withSubIssues(tasksCrud.tasks, targetIds)
          : targetIds;
      if (ids.length === 0) return;

      // Snapshot the prior values before the write so the toast can offer Undo.
      // A status change also restamps status_changed_at, so carry that field
      // along or undoing the status would silently leave the stale-highlight
      // timer reset.
      const fields = Object.keys(updates) as (keyof Task)[];
      const restoreFields =
        'status' in updates
          ? [...fields, 'status_changed_at' as const]
          : fields;
      const targeted = new Set(ids);
      const snapshots = tasksCrud.tasks
        .filter((t) => targeted.has(t.id))
        .map((t) => ({
          id: t.id,
          values: Object.fromEntries(
            restoreFields.map((f) => [f, t[f]])
          ) as Partial<Task>,
        }));

      try {
        await tasksCrud.updateTasks(ids, updates);
        toast.success(message ?? `${description} for ${bulkNoun(ids.length)}`, {
          action: {
            label: 'Undo',
            onClick: () => {
              void tasksCrud
                .restoreTasks(snapshots)
                .then(() => toast.success(`Undid ${description.toLowerCase()}`))
                .catch(() => toast.error('Undo failed'));
            },
          },
        });
        clearSelection();
      } catch {
        toast.error(`Failed to update ${bulkNoun(ids.length)}`);
      }
    },
    [tasksCrud, visibleSelectedIds, clearSelection]
  );

  const handleBulkStatusChange = useCallback(
    (statusKey: string) => {
      const matched = statusesCrud.statuses.find((s) => s.key === statusKey);
      return handleBulkUpdate(
        { status: statusKey, status_group: matched?.group_name ?? 'todo' },
        `Status set to ${matched?.label ?? statusKey}`
      );
    },
    [handleBulkUpdate, statusesCrud.statuses]
  );

  // Link and Unlink can touch unselected partners, so they pass their own ids.
  const handleLink = useCallback(() => {
    if (visibleSelectedIds.length < 2) return;
    const { ids, group } = linkPlan(
      tasksCrud.tasks,
      visibleSelectedIds,
      crypto.randomUUID()
    );
    return handleBulkUpdate({ link_group: group }, 'Linked', ids);
  }, [tasksCrud.tasks, visibleSelectedIds, handleBulkUpdate]);

  const handleUnlink = useCallback(() => {
    const ids = unlinkPlan(tasksCrud.tasks, visibleSelectedIds);
    if (ids.length === 0) return;
    return handleBulkUpdate({ link_group: null }, 'Unlinked', ids);
  }, [tasksCrud.tasks, visibleSelectedIds, handleBulkUpdate]);

  // Only a row that is not itself nested can take the others in.
  const nestParents = useMemo(() => {
    if (visibleSelectedIds.length < 2) return [];
    const chosen = new Set(visibleSelectedIds);
    return families.filter((f) => chosen.has(f.root.id)).map((f) => f.root);
  }, [families, visibleSelectedIds]);

  const handleNest = useCallback(
    (parentId: string) => {
      const plan = nestPlan(tasksCrud.tasks, visibleSelectedIds, parentId);
      if (!plan) return;
      return handleBulkUpdate(
        { parent_issue: plan.parent },
        'Nested',
        plan.ids
      );
    },
    [tasksCrud.tasks, visibleSelectedIds, handleBulkUpdate]
  );

  const handleAddUnder = useCallback(
    (root: Task, ids: string[]) => {
      const plan = nestPlan(tasksCrud.tasks, ids, root.id);
      if (!plan) return;
      const added = tasksCrud.tasks.filter((t) => plan.ids.includes(t.id));
      openFamily(root.id);
      return handleBulkUpdate(
        { parent_issue: plan.parent },
        'Adding to the group',
        plan.ids,
        `${added.length} ${taskNoun(added)} added under ${shortRef(root.issue_url)}`
      );
    },
    [tasksCrud.tasks, handleBulkUpdate, openFamily]
  );

  const handleDetach = useCallback(
    (task: Task) =>
      // Empty rather than null, or the next sync would nest it again.
      handleBulkUpdate({ parent_issue: '' }, 'Detached', [task.id]),
    [handleBulkUpdate]
  );

  const selectionHasLink = useMemo(() => {
    const chosen = new Set(visibleSelectedIds);
    return tasksCrud.tasks.some((t) => chosen.has(t.id) && t.link_group);
  }, [tasksCrud.tasks, visibleSelectedIds]);

  const visibleIds = useMemo(
    () => new Set(visibleTasks.map((t) => t.id)),
    [visibleTasks]
  );
  const brackets = useMemo(() => {
    const roots = familyViews.map((v) => v.root);
    return new Map(roots.map((t, i) => [t.id, bracketPart(roots, i)]));
  }, [familyViews]);
  const getBracket = useCallback(
    (root: Task, isSub: boolean) => {
      const part = brackets.get(root.id) ?? null;
      if (!isSub) return part;
      // Sub-issue rows carry the line on to the next linked parent.
      return part === 'first' || part === 'middle' ? 'middle' : null;
    },
    [brackets]
  );
  const getHiddenPartners = useCallback(
    (task: Task) => hiddenPartners(tasksCrud.tasks, visibleIds, task),
    [tasksCrud.tasks, visibleIds]
  );

  const handleBulkDelete = useCallback(async () => {
    const ids = visibleSelectedIds;
    if (ids.length === 0) return;
    try {
      await tasksCrud.deleteTasks(ids);
      toast.success(`Deleted ${bulkNoun(ids.length)}`);
      clearSelection();
    } catch {
      toast.error(`Failed to delete ${bulkNoun(ids.length)}`);
    }
  }, [tasksCrud, visibleSelectedIds, clearSelection]);

  // Handlers
  const handleSync = useCallback(async () => {
    if (!syncReady) {
      toast.error('Connect an AI backend in Settings to enable sync.');
      return;
    }
    setSyncing(true);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      let data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Sync failed';
        setLastSyncResult({ failed: true, error: msg });
        throw new Error(msg);
      }
      if (res.status === 202) {
        data = await waitForQueuedSync(data.syncLogId);
      }
      if (data.errors?.length) {
        setLastSyncResult({
          failed: true,
          error: `${data.errors.length} tasks failed`,
        });
        toast.warning(
          `Synced ${data.tasks_updated} tasks, ${data.errors.length} failed`
        );
      } else {
        setLastSyncResult({ failed: false });
        toast.success(`Synced ${data.tasks_updated} tasks`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      setLastSyncResult({ failed: true, error: msg });
      toast.error(msg);
    } finally {
      setSyncing(false);
    }
  }, [syncReady]);

  const handleAddTask = useCallback(
    async (issueUrl: string) => {
      try {
        await tasksCrud.addTask(issueUrl, {
          isReviewer: role === 'reviewer',
        });
        toast.success('Task added');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to add task');
      }
    },
    [tasksCrud, role]
  );

  const handleUpdateTask = useCallback(
    async (id: string, updates: Partial<Task>): Promise<boolean> => {
      try {
        await tasksCrud.updateTask(id, updates);
        return true;
      } catch {
        toast.error('Failed to update');
        return false;
      }
    },
    [tasksCrud]
  );

  const handleMoveRole = useCallback(
    async (task: Task, isReviewer: boolean) => {
      const previous = task.is_reviewer;
      const ref = task.issue_number != null ? `#${task.issue_number}` : 'Task';
      try {
        await tasksCrud.updateTask(task.id, { is_reviewer: isReviewer });
      } catch {
        toast.error('Failed to update');
        return;
      }
      toast.success(
        `${ref} moved to ${isReviewer ? 'Reviewer' : 'Committer'}`,
        {
          action: {
            label: 'Undo',
            onClick: () => {
              void tasksCrud
                .updateTask(task.id, { is_reviewer: previous })
                .catch(() => toast.error('Undo failed'));
            },
          },
        }
      );
    },
    [tasksCrud]
  );

  const handleDeleteTask = useCallback(
    async (id: string) => {
      try {
        await tasksCrud.deleteTask(id);
        toast.success('Task deleted');
      } catch {
        toast.error('Failed to delete');
      }
    },
    [tasksCrud]
  );

  const handleArchiveTask = useCallback(
    async (id: string, archived: boolean) => {
      try {
        const ids = withSubIssues(tasksCrud.tasks, [id]);
        await tasksCrud.updateTasks(ids, { archived });
        const what = ids.length > 1 ? bulkNoun(ids.length) : 'Task';
        toast.success(`${what} ${archived ? 'archived' : 'unarchived'}`);
      } catch {
        toast.error('Failed to update');
      }
    },
    [tasksCrud]
  );

  const handleResetStaleTimer = useCallback(
    async (id: string) => {
      // Read the window before the write, since resetStaleTimer mutates in place.
      // An unknown key falls back to the default window.
      const days = getStaleDays(
        tasksCrud.tasks.find((t) => t.id === id)?.status ?? ''
      );
      try {
        await tasksCrud.resetStaleTimer(id);
        toast.success(`Highlight cleared — ${days}-day timer reset`);
      } catch {
        toast.error('Failed to clear highlight');
      }
    },
    [tasksCrud]
  );

  const handleSyncTask = useCallback(
    async (id: string) => {
      if (!syncReady) {
        toast.error('Connect an AI backend in Settings to enable sync.');
        return;
      }
      try {
        await tasksCrud.syncTask(id);
        toast.success('Task synced');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Sync failed');
      }
    },
    [tasksCrud, syncReady]
  );

  return {
    // Data
    tasks: tasksCrud.tasks,
    rows,
    countedTasks,
    visibleTasks,
    shownCount: familyViews.length,
    roleCount: roleFamilies.length,
    toggleFamily,
    toggleHold,

    // Role
    role,
    setRole,
    roleCounts,
    yourTurnOnly: yourTurnActive,
    setYourTurnOnly,
    loading: tasksCrud.loading || statusesCrud.loading,
    syncingTaskIds: tasksCrud.syncingTaskIds,
    statuses: statusesCrud.statuses,
    columns: customColumns.columns,
    getFieldValue: customColumns.getFieldValue,

    // Filters
    activeTab,
    setActiveTab,
    tabCounts,
    search,
    setSearch,
    filters,
    setFilters,
    activeFilterCount,

    // Column config
    visibleColumns,
    columnOrder,
    sortConfig,
    toggleColumn,
    reorderColumns,
    isColumnVisible,
    handleSortChange,
    toggleColumnSort,

    // Sync
    syncing,
    lastSyncResult,
    syncReady,
    handleSync,

    // Archive
    handleArchiveTask,
    handleResetStaleTimer,

    // Bulk selection + actions
    selectedCount,
    allVisibleSelected,
    isSelected,
    toggleSelected,
    toggleSelectAll,
    clearSelection,
    handleBulkUpdate,
    handleBulkStatusChange,
    handleBulkDelete,
    handleLink,
    handleUnlink,
    selectionHasLink,
    nestParents,
    handleNest,
    handleAddUnder,
    handleDetach,
    getBracket,
    getHiddenPartners,

    // CRUD
    handleAddTask,
    handleUpdateTask,
    handleMoveRole,
    handleDeleteTask,
    handleSyncTask,
    deleteConfirmId,
    setDeleteConfirmId,

    // Status CRUD (passed through for StatusCell)
    addStatus: (data: Parameters<typeof statusesCrud.addStatus>[0]) =>
      statusesCrud.addStatus({ ...data, role }),
    updateStatus: statusesCrud.updateStatus,
    deleteStatus: (id: string) => statusesCrud.deleteStatus(id, role),

    // Custom column CRUD
    addColumn: customColumns.addColumn,
    updateColumn: customColumns.updateColumn,
    deleteColumn: customColumns.deleteColumn,
    setFieldValue: customColumns.setFieldValue,
  };
}

export type TaskTableContext = ReturnType<typeof useTaskTable>;
