import { parseGitHubUrl } from './github-url';
import { StatusWidget } from './status-widget';

let currentWidget: StatusWidget | null = null;
let lastUrl = '';
// GitHub's React PR page renders its header about 10s after navigation.
const MOUNT_ATTEMPTS = 80;

function findSidebar(): Element | null {
  return (
    document.querySelector('[class*="sidebarContent"]') ??
    document.querySelector('.Layout-sidebar .BorderGrid') ??
    null
  );
}

function findPrDescriptionRow(): Element | null {
  // The flex row containing the "Open" badge and merge info
  return (
    document.querySelector('[class*="PageHeader-Description"] .d-flex.flex-justify-between') ??
    document.querySelector('[class*="PageHeader-Description"] > .d-flex.width-full') ??
    null
  );
}

/** Parse issue numbers referenced in the PR description body */
function findPrDescriptionBody(): Element | null {
  // The React PR page (Dec 2026) has no .js-comment-body; its first .markdown-body is the description.
  return (
    document.querySelector('.js-comment-body') ??
    document.querySelector('[data-testid="issue-body"]') ??
    document.querySelector('.markdown-body')
  );
}

function parseLinkedIssueNumbers(): number[] {
  const descriptionBody = findPrDescriptionBody();

  if (!descriptionBody) return [];

  const numbers = new Set<number>();
  // Match #NNNNN references (links or text)
  const links = descriptionBody.querySelectorAll('a[href*="/issues/"]');
  for (const link of links) {
    const href = (link as HTMLAnchorElement).href;
    const match = href.match(/\/issues\/(\d+)/);
    if (match) numbers.add(parseInt(match[1], 10));
  }

  // Also match plain #NNN text references
  const text = descriptionBody.textContent ?? '';
  const textMatches = text.matchAll(/#(\d{2,})/g);
  for (const m of textMatches) {
    numbers.add(parseInt(m[1], 10));
  }

  return Array.from(numbers);
}

function mountWidget() {
  const url = window.location.href;
  if (url === lastUrl) return;
  lastUrl = url;

  if (currentWidget) {
    currentWidget.destroy();
    currentWidget = null;
  }

  const parsed = parseGitHubUrl(url);
  if (!parsed) return;

  const tryMount = (attempts = 0) => {
    if (parsed.type === 'pr') {
      // Mount in the description row for PRs (next to Open badge)
      const descRow = findPrDescriptionRow();
      if (!descRow || !findPrDescriptionBody()) {
        if (attempts < MOUNT_ATTEMPTS) setTimeout(() => tryMount(attempts + 1), 250);
        return;
      }
      const linkedIssues = parseLinkedIssueNumbers();
      currentWidget = new StatusWidget(parsed.owner, parsed.repo, parsed.number, 'pr', linkedIssues);
      descRow.appendChild(currentWidget.element);
      currentWidget.init();
    } else {
      // Mount in sidebar for issues
      const sidebar = findSidebar();
      if (!sidebar) {
        if (attempts < MOUNT_ATTEMPTS) setTimeout(() => tryMount(attempts + 1), 250);
        return;
      }
      currentWidget = new StatusWidget(parsed.owner, parsed.repo, parsed.number, 'issue', []);
      sidebar.appendChild(currentWidget.element);
      currentWidget.init();
    }
  };

  tryMount();
}

// Initial mount
mountWidget();

// GitHub SPA navigation via Turbo
document.addEventListener('turbo:load', () => {
  lastUrl = '';
  mountWidget();
});

// Fallback: poll for URL changes
let pollUrl = window.location.href;
setInterval(() => {
  if (window.location.href !== pollUrl) {
    pollUrl = window.location.href;
    lastUrl = '';
    mountWidget();
  }
}, 1000);

