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
import { taskRole, turnOf } from '@/lib/role';
import type { TaskRole } from '@/lib/role';
import { useRoleParam } from '@/hooks/use-role-param';
import {
  bracketPart,
  groupAdjacent,
  hiddenPartners,
  linkPlan,
  unlinkPlan,
} from '@/lib/link-groups';
import type { Task, TaskStatusGroup } from '@/types/database';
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

  const roleTasks = useMemo(
    () => tasksCrud.tasks.filter((t) => taskRole(t) === role),
    [tasksCrud.tasks, role]
  );

  const roleCounts = useMemo(() => {
    const counts = { contributor: 0, reviewer: 0, myTurn: 0 };
    for (const t of tasksCrud.tasks) {
      if (t.archived) continue;
      const r = taskRole(t);
      counts[r] += 1;
      if (turnOf(t) === 'me') counts.myTurn += 1;
    }
    return counts;
  }, [tasksCrud.tasks]);

  const tabCounts = useMemo(
    () => getTabCounts(roleTasks, statusesCrud.statuses),
    [roleTasks, statusesCrud.statuses]
  );

  const yourTurnActive = role === 'reviewer' && yourTurnOnly;

  // Filtered + sorted tasks
  const filteredTasks = useMemo(() => {
    let filtered = roleTasks;

    if (activeTab === 'archived') {
      filtered = filtered.filter((t) => t.archived);
    } else {
      filtered = filtered.filter((t) => !t.archived);
      if (activeTab !== 'all') {
        filtered = filtered.filter(
          (t) =>
            getStatusGroup(statusesCrud.statuses, t.status) ===
            (activeTab as TaskStatusGroup)
        );
      }
    }

    if (yourTurnActive) {
      filtered = filtered.filter((t) => turnOf(t) === 'me');
    }

    // Apply filters
    if (filters.statuses.length > 0) {
      filtered = filtered.filter((t) => filters.statuses.includes(t.status));
    }
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (t) =>
          t.issue_url.toLowerCase().includes(q) ||
          t.issue_title?.toLowerCase().includes(q) ||
          t.pr_url?.toLowerCase().includes(q) ||
          t.note?.toLowerCase().includes(q) ||
          t.repo_owner?.toLowerCase().includes(q) ||
          t.repo_name?.toLowerCase().includes(q) ||
          `${t.repo_owner}/${t.repo_name}#${t.issue_number}`
            .toLowerCase()
            .includes(q) ||
          `#${t.issue_number}`.includes(q)
      );
    }

    const yourTurnFirst = role === 'reviewer' && !sortChosen;
    // A Whose turn sort saved in the reviewer tab means nothing here.
    const sort: SortConfig =
      sortConfig.key === 'turn' && role !== 'reviewer'
        ? { key: 'created_at', direction: 'desc' }
        : sortConfig;
    const sorted = [...filtered].sort((a, b) => {
      if (yourTurnFirst) {
        const aMine = turnOf(a) === 'me' ? 0 : 1;
        const bMine = turnOf(b) === 'me' ? 0 : 1;
        if (aMine !== bMine) return aMine - bMine;
      }
      const dir = sort.direction === 'asc' ? 1 : -1;
      const fieldMap: Record<string, (t: Task) => string | number | null> = {
        issue: (t) => (t.issue_title || t.issue_url).toLowerCase(),
        pr: (t) => t.pr_url?.toLowerCase() ?? null,
        status: (t) => t.status,
        priority: (t) =>
          getAttentionScore(t, getStatusGroup(statusesCrud.statuses, t.status)),
        amount: (t) => t.amount,
        assigned: (t) => t.assigned_date,
        payment: (t) => t.payment_date,
        note: (t) => t.note?.toLowerCase() ?? null,
        created_at: (t) => t.created_at,
        updated_at: (t) => t.updated_at,
        turn: (t) => TURN_RANK[String(turnOf(t))],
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

    return groupAdjacent(sorted);
  }, [
    roleTasks,
    role,
    yourTurnActive,
    sortChosen,
    statusesCrud.statuses,
    activeTab,
    search,
    sortConfig,
    filters,
  ]);

  // ── Bulk selection ──────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Selection is scoped to what's on screen. Without this, selecting rows and
  // then switching tab/filter/search would keep invisible rows selected and a
  // later bulk action would silently edit tasks the user can no longer see.
  const visibleSelectedIds = useMemo(
    () => filteredTasks.filter((t) => selectedIds.has(t.id)).map((t) => t.id),
    [filteredTasks, selectedIds]
  );

  const selectedCount = visibleSelectedIds.length;
  const allVisibleSelected =
    filteredTasks.length > 0 && selectedCount === filteredTasks.length;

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
      const allSelected = filteredTasks.every((t) => prev.has(t.id));
      return allSelected ? new Set() : new Set(filteredTasks.map((t) => t.id));
    });
  }, [filteredTasks]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // ── Bulk handlers ───────────────────────────────────────────────────────
  const bulkNoun = (n: number) => `${n} task${n === 1 ? '' : 's'}`;

  const handleBulkUpdate = useCallback(
    async (
      updates: Partial<Task>,
      description: string,
      targetIds: string[] = visibleSelectedIds
    ) => {
      const ids = targetIds;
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
        toast.success(`${description} for ${bulkNoun(ids.length)}`, {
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

  const selectionHasLink = useMemo(() => {
    const chosen = new Set(visibleSelectedIds);
    return tasksCrud.tasks.some((t) => chosen.has(t.id) && t.link_group);
  }, [tasksCrud.tasks, visibleSelectedIds]);

  const visibleIds = useMemo(
    () => new Set(filteredTasks.map((t) => t.id)),
    [filteredTasks]
  );
  const getBracket = useCallback(
    (index: number) => bracketPart(filteredTasks, index),
    [filteredTasks]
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
        await tasksCrud.archiveTask(id, archived);
        toast.success(archived ? 'Task archived' : 'Task unarchived');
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
    roleTasks,
    filteredTasks,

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
