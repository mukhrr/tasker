import type { Task, UserStatus, TaskStatusGroup } from '../shared/types';
import type {
  MessageRequest,
  TaskResponse,
  StatusesResponse,
  UpdateResponse,
  CreateTaskResponse,
  TasksBatchResponse,
} from '../shared/messages';
import { COLOR_HEX, STATUS_GROUP_LABELS, STATUS_GROUP_ORDER } from '../shared/constants';
import { statusesForTab, whoseTurn } from '../shared/role';

const CPLUS_CHIP = '<span class="cplus-chip" title="You are the C+ reviewer on this issue">C+</span>';

function sendMessage<T>(msg: MessageRequest): Promise<T> {
  return chrome.runtime.sendMessage(msg);
}

function isDarkMode(): boolean {
  return document.documentElement.getAttribute('data-color-mode') === 'dark' ||
    document.documentElement.getAttribute('data-dark-theme') === 'dark' ||
    document.documentElement.classList.contains('dark');
}

function getColorHex(colorName: string): string {
  return COLOR_HEX[colorName] ?? COLOR_HEX.gray;
}

type WidgetMode = 'issue' | 'pr';

export class StatusWidget {
  private container: HTMLDivElement;
  private shadow: ShadowRoot;
  private root: HTMLDivElement;
  private task: Task | null = null;
  private linkedTasks: Task[] = [];
  private statuses: UserStatus[] = [];
  private dropdownOpen = false;
  private dropdownTab: 'committer' | 'reviewer' = 'committer';
  private loading = true;
  private error: string | null = null;
  private owner: string;
  private repo: string;
  private number: number;
  private mode: WidgetMode;
  private linkedIssueNumbers: number[];

  constructor(owner: string, repo: string, number: number, mode: WidgetMode = 'issue', linkedIssueNumbers: number[] = []) {
    this.owner = owner;
    this.repo = repo;
    this.number = number;
    this.mode = mode;
    this.linkedIssueNumbers = linkedIssueNumbers;

    this.container = document.createElement('div');
    this.container.id = 'tasker-status-widget';
    if (mode === 'pr') {
      this.container.style.display = 'inline-flex';
      this.container.style.alignItems = 'center';
      this.container.style.flexShrink = '0';
      this.container.style.alignSelf = 'start';
      this.container.style.position = 'relative';
      // Right end of the header row, so the right-anchored dropdown opens on screen.
      this.container.style.marginLeft = 'auto';
    }
    this.shadow = this.container.attachShadow({ mode: 'closed' });
    this.root = document.createElement('div');
    this.shadow.appendChild(this.root);

    const style = document.createElement('style');
    style.textContent = this.mode === 'pr' ? this.getHeaderStyles() : this.getSidebarStyles();
    this.shadow.appendChild(style);

    document.addEventListener('click', (e) => {
      if (!this.container.contains(e.target as Node) && this.dropdownOpen) {
        this.dropdownOpen = false;
        this.render();
      }
    });
  }

  get element(): HTMLDivElement {
    return this.container;
  }

  async init() {
    this.loading = true;
    this.error = null;
    this.render();

    try {
      const sessionRes = await sendMessage<{ ok: boolean; data?: { userId: string } | null }>({ type: 'GET_SESSION' });
      if (!sessionRes.ok || !sessionRes.data) {
        this.loading = false;
        this.error = 'Not signed in to Tasker';
        this.render();
        return;
      }

      if (this.mode === 'pr') {
        await this.initPr();
      } else {
        await this.initIssue();
      }
    } catch (err) {
      this.error = (err as Error).message ?? 'Connection error';
    }

    this.loading = false;
    this.render();
  }

  private async initIssue() {
    const [taskRes, statusesRes] = await Promise.all([
      sendMessage<TaskResponse>({ type: 'QUERY_TASK', owner: this.owner, repo: this.repo, number: this.number }),
      sendMessage<StatusesResponse>({ type: 'QUERY_STATUSES' }),
    ]);

    if (!taskRes.ok) {
      this.error = taskRes.error ?? 'Failed to load task';
    } else {
      this.task = taskRes.data ?? null;
    }

    if (statusesRes.ok && statusesRes.data) {
      this.statuses = statusesRes.data;
    }
  }

  private async initPr() {
    if (this.linkedIssueNumbers.length === 0) {
      this.error = 'No linked issues found';
      return;
    }

    const [batchRes, statusesRes] = await Promise.all([
      sendMessage<TasksBatchResponse>({ type: 'QUERY_TASKS_BATCH', owner: this.owner, repo: this.repo, issueNumbers: this.linkedIssueNumbers }),
      sendMessage<StatusesResponse>({ type: 'QUERY_STATUSES' }),
    ]);

    if (!batchRes.ok) {
      this.error = batchRes.error ?? 'Failed to load tasks';
    } else {
      this.linkedTasks = batchRes.data ?? [];
    }

    if (statusesRes.ok && statusesRes.data) {
      this.statuses = statusesRes.data;
    }
  }

  private render() {
    this.root.style.setProperty('--tasker-count-bg', isDarkMode() ? '#f0f6fc' : '#24292f');
    this.root.style.setProperty('--tasker-count-color', isDarkMode() ? '#0d1117' : '#ffffff');
    this.root.style.setProperty('--tasker-count-border', isDarkMode() ? '#0d1117' : '#ffffff');
    if (this.mode === 'pr') {
      this.renderPr();
    } else {
      this.renderSidebar();
    }
  }

  // ── PR mode ──

  private renderPr() {
    const dark = isDarkMode();
    this.root.innerHTML = '';
    this.root.className = `tasker-header ${dark ? 'dark' : 'light'}`;

    if (this.loading) {
      this.root.innerHTML = `<button class="tasker-btn" disabled><div class="spinner"></div> Tasker</button>`;
      return;
    }

    if (this.error) {
      // Don't show widget if no linked issues or not signed in
      this.root.innerHTML = '';
      return;
    }

    if (this.linkedTasks.length === 0) {
      // None of the linked issues are tracked, so hide
      return;
    }

    this.renderPrStatusBadge();
  }
  private renderPrStatusBadge() {
    // Determine a common status, or show "Mixed" if they differ
    const statusKeys = new Set(this.linkedTasks.map(t => t.status));
    const isMixed = statusKeys.size > 1;
    let displayStatus: UserStatus | undefined;
    let colorHex: string;
    let label: string;

    if (isMixed) {
      colorHex = COLOR_HEX.purple;
      label = 'Mixed';
    } else {
      const key = this.linkedTasks[0].status;
      displayStatus = this.statuses.find(s => s.key === key);
      colorHex = displayStatus ? getColorHex(displayStatus.color) : getColorHex('gray');
      label = displayStatus?.label ?? key;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'tasker-wrapper';

    const btn = document.createElement('button');
    btn.className = 'tasker-btn has-status';
    btn.style.position = 'relative';
    btn.innerHTML = `
      <span class="tasker-icon">T</span>
      <span class="dot" style="background:${colorHex}"></span>
      <span class="status-label">${this.escapeHtml(label)}</span>
      ${this.prIsReview() ? CPLUS_CHIP : ''}
      <span class="linked-count">${this.linkedTasks.length} issue${this.linkedTasks.length > 1 ? 's' : ''}</span>
      <span class="chevron">${this.dropdownOpen ? '&#9650;' : '&#9660;'}</span>
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.dropdownOpen = !this.dropdownOpen;
      this.render();
    });

    const prBugs = this.linkedTasks.reduce((sum, task) => sum + (task.additional_bugs_fixed ?? 0), 0);
    if (prBugs > 0) btn.appendChild(this.renderAdditionalBugsBadge(prBugs));
    wrapper.appendChild(btn);
    this.root.appendChild(wrapper);

    if (this.dropdownOpen) {
      this.root.appendChild(this.renderPrDropdown());
    }
  }

  private renderPrDropdown(): HTMLDivElement {
    const dropdown = document.createElement('div');
    dropdown.className = 'dropdown';

    // Show which issues will be updated
    const notice = document.createElement('div');
    notice.className = 'linked-notice';
    notice.innerHTML = `Updating <strong>${this.linkedTasks.length}</strong> tracked issue${this.linkedTasks.length > 1 ? 's' : ''}: ${this.linkedTasks.map(t => `#${t.issue_number}`).join(', ')}`;
    dropdown.appendChild(notice);

    const isReview = this.prIsReview();
    const grouped = this.groupStatuses(statusesForTab(this.statuses, isReview));

    for (const group of STATUS_GROUP_ORDER) {
      const items = grouped[group];
      if (!items || items.length === 0) continue;

      const groupLabel = document.createElement('div');
      groupLabel.className = 'group-label';
      groupLabel.textContent = STATUS_GROUP_LABELS[group];
      dropdown.appendChild(groupLabel);

      for (const status of items) {
        const allMatch = this.linkedTasks.every(t => t.status === status.key);
        const row = document.createElement('button');
        row.className = `status-row ${allMatch ? 'active' : ''}`;
        row.innerHTML = `
          <span class="dot" style="background:${getColorHex(status.color)}"></span>
          <span class="label">${this.escapeHtml(status.label)}</span>
        `;
        row.addEventListener('click', async (e) => {
          e.stopPropagation();
          await this.updateLinkedStatuses(status.key, status.group_name);
        });
        dropdown.appendChild(row);
      }
    }

    return dropdown;
  }

  // A mixed set of reviews and own tasks falls back to the user's own labels.
  private prIsReview(): boolean {
    return this.linkedTasks.length > 0 && this.linkedTasks.every(t => t.is_reviewer === true);
  }

  private async updateLinkedStatuses(statusKey: string, groupName: TaskStatusGroup) {
    const oldStatuses = this.linkedTasks.map(t => ({ status: t.status, group: t.status_group }));

    // Optimistic update
    for (const t of this.linkedTasks) {
      t.status = statusKey;
      t.status_group = groupName;
    }
    this.dropdownOpen = false;
    this.render();

    const issueNumbers = this.linkedTasks.map(t => t.issue_number).filter((n): n is number => n !== null);

    const res = await sendMessage<UpdateResponse>({
      type: 'UPDATE_LINKED_STATUSES',
      owner: this.owner,
      repo: this.repo,
      issueNumbers,
      status: statusKey,
      statusGroup: groupName,
    });

    if (!res.ok) {
      // Rollback
      this.linkedTasks.forEach((t, i) => {
        t.status = oldStatuses[i].status;
        t.status_group = oldStatuses[i].group;
      });
      this.error = res.error ?? 'Update failed';
      this.render();
      setTimeout(() => { this.error = null; this.render(); }, 3000);
    }
  }

  // ── Sidebar mode (Issue) ──

  private renderSidebar() {
    const dark = isDarkMode();
    this.root.innerHTML = '';
    this.root.className = `tasker-root ${dark ? 'dark' : 'light'}`;

    if (this.loading) {
      this.root.innerHTML = `<div class="section"><div class="header">Tasker</div><div class="spinner-wrap"><div class="spinner"></div></div></div>`;
      return;
    }

    if (this.error) {
      this.root.innerHTML = `
        <div class="section">
          <div class="header">Tasker</div>
          <div class="error-msg">${this.escapeHtml(this.error)}</div>
          <button class="retry-btn">Retry</button>
        </div>`;
      this.root.querySelector('.retry-btn')?.addEventListener('click', () => this.init());
      return;
    }

    if (!this.task) {
      this.renderAddButton();
      return;
    }

    this.renderStatusBadge();
  }

  private renderAddButton() {
    const section = document.createElement('div');
    section.className = 'section';
    section.innerHTML = `<div class="header">Tasker</div>`;

    const btn = document.createElement('button');
    btn.className = 'add-btn';
    btn.textContent = 'Add to Tasker';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      btn.disabled = true;
      btn.textContent = 'Adding...';

      const res = await sendMessage<CreateTaskResponse>({
        type: 'CREATE_TASK',
        owner: this.owner,
        repo: this.repo,
        number: this.number,
      });

      if (res.ok && res.data) {
        this.task = res.data;
        this.openDropdown();
      } else {
        btn.textContent = res.error ?? 'Failed';
        setTimeout(() => { btn.disabled = false; btn.textContent = 'Add to Tasker'; }, 2000);
      }
    });

    section.appendChild(btn);
    this.root.appendChild(section);
  }

  private openDropdown() {
    this.dropdownTab = this.task?.is_reviewer === true ? 'reviewer' : 'committer';
    this.dropdownOpen = true;
    this.render();
  }

  private renderAdditionalBugsBadge(count: number): HTMLSpanElement {
    const badge = document.createElement('span');
    badge.textContent = String(count);
    badge.title = `Fixes this bug + ${count} additional bug${count === 1 ? '' : 's'}. Edit in Tasker dashboard.`;
    badge.setAttribute('aria-label', badge.title);
    badge.style.cssText = 'position:absolute;right:-6px;top:-7px;min-width:16px;box-sizing:border-box;padding:0 4px;border:2px solid var(--tasker-count-border);border-radius:999px;font-size:11px;line-height:15px;font-weight:700;text-align:center;background:var(--tasker-count-bg);color:var(--tasker-count-color);font-variant-numeric:tabular-nums';
    return badge;
  }

  private renderStatusBadge() {
    const task = this.task!;
    const currentStatus = this.statuses.find((s) => s.key === task.status);
    const colorHex = currentStatus ? getColorHex(currentStatus.color) : getColorHex('gray');
    const isReview = task.is_reviewer === true;
    const label = currentStatus?.label ?? task.status;

    const section = document.createElement('div');
    section.className = 'section';
    section.innerHTML = `<div class="header">Tasker</div>`;

    const badge = document.createElement('button');
    badge.className = 'status-badge';
    badge.style.position = 'relative';
    badge.innerHTML = `
      <span class="dot" style="background:${colorHex}"></span>
      <span class="label">${this.escapeHtml(label)}</span>
      ${isReview ? CPLUS_CHIP : ''}
      <span class="chevron">${this.dropdownOpen ? '&#9650;' : '&#9660;'}</span>
    `;
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.dropdownOpen) {
        this.dropdownOpen = false;
        this.render();
      } else {
        this.openDropdown();
      }
    });

    if ((task.additional_bugs_fixed ?? 0) > 0) badge.appendChild(this.renderAdditionalBugsBadge(task.additional_bugs_fixed));
    section.appendChild(badge);

    if (whoseTurn(task.status, isReview) === 'me') {
      const turn = document.createElement('div');
      turn.className = 'your-turn';
      turn.innerHTML = '<span class="turn-dot"></span>Your turn';
      section.appendChild(turn);
    }


    if (this.dropdownOpen) {
      section.appendChild(this.renderDropdown());
    }

    this.root.appendChild(section);
  }

  private renderDropdown(): HTMLDivElement {
    const dropdown = document.createElement('div');
    dropdown.className = 'dropdown';

    const tabs = document.createElement('div');
    tabs.className = 'role-tabs';
    tabs.setAttribute('role', 'tablist');
    for (const [tab, text] of [['committer', 'Committer'], ['reviewer', 'Reviewer']] as const) {
      const btn = document.createElement('button');
      btn.className = `role-tab ${this.dropdownTab === tab ? 'selected' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(this.dropdownTab === tab));
      btn.textContent = text;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dropdownTab = tab;
        this.render();
      });
      tabs.appendChild(btn);
    }
    dropdown.appendChild(tabs);

    const isReviewer = this.dropdownTab === 'reviewer';
    const grouped = this.groupStatuses(
      statusesForTab(this.statuses, isReviewer, this.task && (this.task.is_reviewer === true) === isReviewer ? this.task.status : undefined)
    );
    const sameRole = (this.task?.is_reviewer === true) === isReviewer;

    for (const group of STATUS_GROUP_ORDER) {
      const items = grouped[group];
      if (!items || items.length === 0) continue;

      const groupLabel = document.createElement('div');
      groupLabel.className = 'group-label';
      groupLabel.textContent = STATUS_GROUP_LABELS[group];
      dropdown.appendChild(groupLabel);

      for (const status of items) {
        const row = document.createElement('button');
        row.className = `status-row ${sameRole && this.task?.status === status.key ? 'active' : ''}`;
        row.innerHTML = `
          <span class="dot" style="background:${getColorHex(status.color)}"></span>
          <span class="label">${this.escapeHtml(status.label)}</span>
        `;
        row.addEventListener('click', async (e) => {
          e.stopPropagation();
          await this.updateStatus(status.key, status.group_name, isReviewer);
        });
        dropdown.appendChild(row);
      }
    }

    return dropdown;
  }

  private async updateStatus(statusKey: string, groupName: TaskStatusGroup, isReviewer: boolean) {
    if (!this.task) return;

    const oldStatus = this.task.status;
    const oldGroup = this.task.status_group;
    const oldReviewer = this.task.is_reviewer;
    // Null counts as a change too: picking in Committer records the role as decided.
    const roleChanged = oldReviewer !== isReviewer;

    this.task.status = statusKey;
    this.task.status_group = groupName;
    this.task.is_reviewer = isReviewer;
    this.dropdownOpen = false;
    this.render();

    const res = await sendMessage<UpdateResponse>({
      type: 'UPDATE_STATUS',
      taskId: this.task.id,
      status: statusKey,
      statusGroup: groupName,
      ...(roleChanged ? { isReviewer } : {}),
    });

    if (!res.ok) {
      this.task.status = oldStatus;
      this.task.status_group = oldGroup;
      this.task.is_reviewer = oldReviewer;
      this.error = res.error ?? 'Update failed';
      this.render();
      setTimeout(() => { this.error = null; this.render(); }, 3000);
    }
  }

  // ── Shared helpers ──

  private groupStatuses(statuses: UserStatus[] = this.statuses): Record<TaskStatusGroup, UserStatus[]> {
    const groups: Record<TaskStatusGroup, UserStatus[]> = {
      todo: [],
      in_progress: [],
      pending: [],
      complete: [],
    };
    for (const s of statuses) {
      groups[s.group_name]?.push(s);
    }
    for (const group of STATUS_GROUP_ORDER) {
      groups[group].sort((a, b) => a.position - b.position);
    }
    return groups;
  }

  private escapeHtml(str: string): string {
    const el = document.createElement('span');
    el.textContent = str;
    return el.innerHTML;
  }

  destroy() {
    this.container.remove();
  }

  // ── Header styles (PR pages) ──

  private getHeaderStyles(): string {
    return `
      .tasker-header {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 12px;
        line-height: 1.5;
        position: relative;
      }

      .tasker-wrapper {
        display: flex;
        align-items: center;
        gap: 0;
      }

      .tasker-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        border: 1px solid transparent;
        transition: all 0.15s;
        white-space: nowrap;
      }

      .tasker-header.light .tasker-btn {
        background: #f6f8fa;
        color: #24292f;
        border-color: #d1d9e0;
      }
      .tasker-header.light .tasker-btn:hover {
        background: #eaeef2;
      }
      .tasker-header.dark .tasker-btn {
        background: #21262d;
        color: #e6edf3;
        border-color: #3d444d;
      }
      .tasker-header.dark .tasker-btn:hover {
        background: #292e36;
      }

      .tasker-btn:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }

      .tasker-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        background: #2563eb;
        color: #fff;
        border-radius: 4px;
        font-weight: 800;
        font-size: 11px;
        flex-shrink: 0;
      }

      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
      }

      .status-label {
        max-width: 120px;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .linked-count {
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 10px;
        font-weight: 600;
      }
      .tasker-header.light .linked-count {
        background: #dbeafe;
        color: #1d4ed8;
      }
      .tasker-header.dark .linked-count {
        background: #1e3a5f;
        color: #93c5fd;
      }

      .chevron {
        font-size: 8px;
        opacity: 0.5;
        margin-left: 2px;
      }

      .cplus-chip {
        display: inline-block;
        padding: 0 4px;
        border-radius: 4px;
        background: #fdf3d7;
        color: #8a5a00;
        font-size: 10px;
        font-weight: 700;
        line-height: 16px;
        flex-shrink: 0;
      }

      .linked-notice {
        font-size: 11px;
        padding: 6px 10px;
        font-weight: 500;
        border-radius: 4px;
        margin-bottom: 4px;
      }
      .linked-notice strong {
        font-weight: 700;
      }
      .tasker-header.light .linked-notice {
        background: #dbeafe;
        color: #1d4ed8;
      }
      .tasker-header.dark .linked-notice {
        background: #1e3a5f;
        color: #93c5fd;
      }

      .dropdown {
        position: absolute;
        top: 100%;
        right: 0;
        min-width: 220px;
        border-radius: 8px;
        padding: 4px;
        z-index: 100;
        box-shadow: 0 4px 24px rgba(0,0,0,0.16);
        margin-top: 4px;
        max-height: 300px;
        overflow-y: auto;
      }
      .tasker-header.light .dropdown {
        background: #fff;
        border: 1px solid #d1d9e0;
      }
      .tasker-header.dark .dropdown {
        background: #2d333b;
        border: 1px solid #3d444d;
      }

      .group-label {
        font-size: 11px;
        font-weight: 600;
        padding: 6px 8px 2px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        opacity: 0.6;
      }

      .status-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 8px;
        border: none;
        border-radius: 4px;
        background: transparent;
        cursor: pointer;
        width: 100%;
        text-align: left;
        font-size: 12px;
        color: inherit;
      }
      .tasker-header.light .status-row:hover { background: #f6f8fa; }
      .tasker-header.dark .status-row:hover { background: #373e47; }
      .status-row.active { font-weight: 600; }

      .label { flex: 1; }

      .spinner {
        width: 14px;
        height: 14px;
        border: 2px solid #d1d9e0;
        border-top-color: #2563eb;
        border-radius: 50%;
        animation: spin 0.6s linear infinite;
      }
      @keyframes spin { to { transform: rotate(360deg); } }
    `;
  }

  // ── Sidebar styles (Issue pages) ──

  private getSidebarStyles(): string {
    return `
      .tasker-root {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 12px;
        line-height: 1.5;
        margin-top: 16px;
      }

      .tasker-root.dark { color: #e6edf3; }
      .tasker-root.light { color: #1f2328; }

      .section {
        border-top: 1px solid var(--border);
        padding-top: 16px;
        position: relative;
      }
      .tasker-root.light .section { border-color: #d1d9e0; }
      .tasker-root.dark .section { border-color: #3d444d; }

      .header {
        font-size: 12px;
        font-weight: 600;
        margin-bottom: 8px;
      }
      .tasker-root.light .header { color: #1f2328; }
      .tasker-root.dark .header { color: #e6edf3; }

      .status-badge {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        cursor: pointer;
        width: 100%;
        text-align: left;
        font-size: 12px;
        color: inherit;
        transition: background 0.1s;
      }
      .tasker-root.light .status-badge:hover { background: #f6f8fa; }
      .tasker-root.dark .status-badge:hover { background: #21262d; }

      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
      }

      .label { flex: 1; }

      .chevron {
        font-size: 8px;
        opacity: 0.5;
      }

      .dropdown {
        position: absolute;
        bottom: 100%;
        left: 0;
        right: 0;
        border-radius: 8px;
        padding: 4px;
        z-index: 100;
        box-shadow: 0 -4px 24px rgba(0,0,0,0.16);
        max-height: 300px;
        overflow-y: auto;
        margin-bottom: 4px;
      }
      .tasker-root.light .dropdown {
        background: #fff;
        border: 1px solid #d1d9e0;
      }
      .tasker-root.dark .dropdown {
        background: #2d333b;
        border: 1px solid #3d444d;
      }

      .group-label {
        font-size: 11px;
        font-weight: 600;
        padding: 6px 8px 2px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        opacity: 0.6;
      }

      .status-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 8px;
        border: none;
        border-radius: 4px;
        background: transparent;
        cursor: pointer;
        width: 100%;
        text-align: left;
        font-size: 12px;
        color: inherit;
      }
      .tasker-root.light .status-row:hover { background: #f6f8fa; }
      .tasker-root.dark .status-row:hover { background: #373e47; }
      .status-row.active { font-weight: 600; }

      .add-btn {
        display: block;
        width: 100%;
        padding: 6px 12px;
        border: 1px solid #d1d9e0;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: background 0.1s;
      }
      .tasker-root.dark .add-btn { border-color: #3d444d; }
      .add-btn:hover { background: #f6f8fa; }
      .tasker-root.dark .add-btn:hover { background: #21262d; }
      .add-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .role-tabs {
        display: flex;
        gap: 2px;
        padding: 2px;
        margin-bottom: 4px;
        border-radius: 6px;
        background: #f6f8fa;
      }
      .tasker-root.dark .role-tabs { background: #22272e; }
      .role-tab {
        flex: 1;
        padding: 4px 0;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: inherit;
        font-size: 12px;
        font-weight: 500;
        opacity: 0.7;
        cursor: pointer;
      }
      .role-tab.selected {
        background: #ffffff;
        box-shadow: 0 1px 2px rgba(31,35,40,0.12);
        opacity: 1;
      }
      .tasker-root.dark .role-tab.selected {
        background: #373e47;
        box-shadow: 0 1px 2px rgba(0,0,0,0.4);
      }

      .cplus-chip {
        display: inline-block;
        padding: 0 4px;
        border-radius: 4px;
        background: #fdf3d7;
        color: #8a5a00;
        font-size: 10px;
        font-weight: 700;
        line-height: 16px;
        flex-shrink: 0;
      }

      .error-msg {
        font-size: 12px;
        color: #cf222e;
        margin-bottom: 6px;
      }
      .tasker-root.dark .error-msg { color: #f85149; }

      .retry-btn {
        font-size: 11px;
        padding: 2px 8px;
        border: 1px solid #d1d9e0;
        border-radius: 4px;
        background: transparent;
        color: inherit;
        cursor: pointer;
      }
      .tasker-root.dark .retry-btn { border-color: #3d444d; }

      .spinner-wrap {
        display: flex;
        justify-content: center;
        padding: 8px 0;
      }
      .spinner {
        width: 16px;
        height: 16px;
        border: 2px solid #d1d9e0;
        border-top-color: #3b82f6;
        border-radius: 50%;
        animation: spin 0.6s linear infinite;
      }
      @keyframes spin { to { transform: rotate(360deg); } }
    `;
  }
}
