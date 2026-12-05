'use client';

/**
 * TaskListView — High-density sortable task list.
 *
 * Sortable by: due date, priority, created.
 * Columns: title, project, status, priority, assignees, due date.
 * Responsive: desktop table | mobile card stack.
 * Click row → opens TaskDetailSheet via onOpenTask callback.
 *
 * Agent A dependency:
 *   TaskCardData type from task-api.ts
 *   TODO: swap to `import { TaskCardData } from '@/modules/tasks'` when Agent A delivers.
 */

import { AlertCircle, ArrowDown, ArrowUp, Calendar, ChevronsUpDown } from 'lucide-react';
import { useMemo, useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { coerceBusinessDate, type BusinessDate } from '@/shared/dates/dates';
import { formatBusinessDateMonthDay } from '@/shared/dates/format';
import { cn } from '@/shared/ui/cn';
import { MainAppTableShell } from '@/components/patterns/main-app';
import { uwmListRowClass } from '@/shared/ui/uwm-surface-styles';
import type { TaskCardData, TaskPriority, TaskStatus } from './task-api';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type SortField = 'dueDate' | 'priority' | 'createdAt' | 'title';
type SortDir = 'asc' | 'desc';

const PRIORITY_ORDER: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
};

const STATUS_TONE: Record<
  TaskStatus,
  'neutral' | 'info' | 'pending' | 'warning' | 'danger' | 'success'
> = {
  todo: 'neutral',
  in_progress: 'info',
  in_review: 'pending',
  blocked: 'danger',
  done: 'success',
  cancelled: 'neutral',
};

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'info' | 'warning' | 'danger'> = {
  none: 'neutral',
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
};

const STATUS_VALUES: TaskStatus[] = [
  'todo',
  'in_progress',
  'in_review',
  'blocked',
  'done',
  'cancelled',
];

const PRIORITY_VALUES: TaskPriority[] = ['urgent', 'high', 'medium', 'low', 'none'];

const INLINE_SELECT_CLASS =
  'max-w-full rounded border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] px-1.5 py-1 text-xs text-[var(--pf-text-primary)]';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseDueBusinessDate(dueDate: string): BusinessDate {
  return coerceBusinessDate(dueDate);
}

function formatDueDateLabel(dueDate: string, locale: string): string {
  return formatBusinessDateMonthDay(parseDueBusinessDate(dueDate), locale);
}

function isTaskOverdue(dueDate: string, status: TaskStatus): boolean {
  if (status === 'done' || status === 'cancelled') return false;
  const today = new Date().toISOString().slice(0, 10);
  return dueDate < today;
}

function AssigneeAvatar({
  displayName,
  avatarUrl,
}: {
  displayName: string | null;
  avatarUrl?: string | null;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        className="size-5 shrink-0 rounded-full border border-[var(--pf-bg-surface)] object-cover"
      />
    );
  }

  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--pf-bg-surface)] bg-[var(--pf-teal-100)] text-[0.55rem] font-semibold uppercase text-[var(--pf-teal-800)]"
    >
      {(displayName ?? '?')[0]}
    </span>
  );
}

function AssigneeNamesCell({
  assignees,
  unassignedLabel,
}: {
  assignees: TaskCardData['assignees'];
  unassignedLabel: string;
}) {
  if (assignees.length === 0) {
    return <span className="text-xs text-[var(--pf-text-muted)]">{unassignedLabel}</span>;
  }

  return (
    <div className="flex max-w-xs flex-col gap-1">
      {assignees.map((assignee) => (
        <div key={assignee.id} className="flex min-w-0 items-center gap-1.5">
          <AssigneeAvatar displayName={assignee.displayName} avatarUrl={assignee.avatarUrl} />
          <span className="truncate text-xs text-[var(--pf-text-primary)]">
            {assignee.displayName ?? unassignedLabel}
          </span>
        </div>
      ))}
    </div>
  );
}

function sortTasks(tasks: TaskCardData[], field: SortField, dir: SortDir): TaskCardData[] {
  return [...tasks].sort((a, b) => {
    let cmp = 0;
    switch (field) {
      case 'dueDate':
        cmp =
          (a.dueDate ? new Date(a.dueDate).getTime() : Infinity) -
          (b.dueDate ? new Date(b.dueDate).getTime() : Infinity);
        break;
      case 'priority':
        cmp = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        break;
      case 'createdAt':
        cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        break;
      case 'title':
        cmp = a.title.localeCompare(b.title);
        break;
    }
    return dir === 'asc' ? cmp : -cmp;
  });
}

// ---------------------------------------------------------------------------
// Sort header button
// ---------------------------------------------------------------------------

function SortableHeader({
  field,
  currentField,
  currentDir,
  onSort,
  children,
}: {
  field: SortField;
  currentField: SortField;
  currentDir: SortDir;
  onSort: (field: SortField) => void;
  children: React.ReactNode;
}) {
  const active = field === currentField;

  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      className={cn(
        'inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide',
        active
          ? 'text-[var(--pf-text-primary)]'
          : 'text-[var(--pf-text-muted)] hover:text-[var(--pf-text-secondary)]',
      )}
      aria-pressed={active}
    >
      {children}
      {active ? (
        currentDir === 'asc' ? (
          <ArrowUp aria-hidden className="size-3" />
        ) : (
          <ArrowDown aria-hidden className="size-3" />
        )
      ) : (
        <ChevronsUpDown aria-hidden className="size-3 opacity-40" />
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Mobile card
// ---------------------------------------------------------------------------

function TaskMobileCard({
  task,
  onOpen,
  locale,
}: {
  task: TaskCardData;
  onOpen: (id: string) => void;
  locale: string;
}) {
  const t = useTranslations('tasks');
  const dueDate = task.dueDate;
  const isOverdue = dueDate != null && isTaskOverdue(dueDate, task.status);

  return (
    <button
      type="button"
      onClick={() => onOpen(task.id)}
      className="flex w-full flex-col gap-1.5 rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-3 text-start hover:border-[var(--pf-border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pf-focus-ring)]"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium">{task.title}</span>
        {task.isBlocked && (
          <AlertCircle aria-label={t('status.blocked')} className="size-4 shrink-0 text-[var(--pf-status-danger-fg)]" />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={STATUS_TONE[task.status]} className="text-[0.6rem]">
          {t(`status.${task.status}`)}
        </Badge>
        <Badge tone={PRIORITY_TONE[task.priority]} className="text-[0.6rem]">
          {t(`priority.${task.priority}`)}
        </Badge>
        {task.projectId ? (
          <>
            {task.projectName ? (
              <span className="text-xs text-[var(--pf-text-muted)]">{task.projectName}</span>
            ) : null}
            {task.clientName ? (
              <span className="text-xs text-[var(--pf-text-muted)]">{task.clientName}</span>
            ) : null}
          </>
        ) : (
          <span className="text-xs text-[var(--pf-text-muted)]">{t('noProject')}</span>
        )}
        {dueDate && (
          <span
            className={cn(
              'inline-flex items-center gap-0.5 text-xs',
              isOverdue
                ? 'font-medium text-[var(--pf-status-danger-fg)]'
                : 'text-[var(--pf-text-muted)]',
            )}
          >
            <Calendar aria-hidden className="size-3" />
            {formatDueDateLabel(dueDate, locale)}
          </span>
        )}
      </div>
      {task.assignees.length > 0 ? (
        <AssigneeNamesCell assignees={task.assignees} unassignedLabel={t('unassigned')} />
      ) : (
        <span className="text-xs text-[var(--pf-text-muted)]">{t('unassigned')}</span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// TaskListView
// ---------------------------------------------------------------------------

export interface TaskListAssigneeOption {
  id: string;
  displayName: string;
  kind: 'org_member' | 'employee';
}

export interface TaskListViewProps {
  tasks: TaskCardData[];
  /** Called when user clicks a row — parent opens TaskDetailSheet */
  onOpenTask: (taskId: string) => void;
  /** Desktop inline edit for status, priority, due date, assignee */
  editable?: boolean;
  onUpdateTask?: (
    taskId: string,
    data: Record<string, unknown>,
  ) => void | Promise<{ success?: boolean; error?: string } | void>;
  onAssigneeChange?: (
    taskId: string,
    assignee: { orgMemberId?: string | null; employeeId?: string | null },
  ) => void | Promise<{ success?: boolean; error?: string } | void>;
  assigneeOptions?: readonly TaskListAssigneeOption[];
  /** Show project column (true for My Work; false for board-scoped lists) */
  showProject?: boolean;
  /** Optional empty state override */
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

function stopRowClick(e: React.MouseEvent | React.KeyboardEvent) {
  e.stopPropagation();
}

export function TaskListView({
  tasks,
  onOpenTask,
  editable = false,
  onUpdateTask,
  onAssigneeChange,
  assigneeOptions = [],
  showProject = true,
  emptyTitle,
  emptyDescription,
  className,
}: TaskListViewProps) {
  const t = useTranslations('tasks');
  const locale = useLocale();
  const [sortField, setSortField] = useState<SortField>('dueDate');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [, startTransition] = useTransition();

  const canEdit = editable && (onUpdateTask != null || onAssigneeChange != null);

  const sorted = useMemo(
    () => sortTasks(tasks, sortField, sortDir),
    [tasks, sortField, sortDir],
  );

  const handleSort = (field: SortField) => {
    if (field === sortField) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  if (sorted.length === 0) {
    return (
      <EmptyState
        title={emptyTitle ?? t('list.empty.title')}
        description={emptyDescription ?? t('list.empty.description')}
        className={className}
      />
    );
  }

  return (
    <div className={cn('flex flex-col gap-2', className)} data-pf-ma-list="" data-pf-region="tasks">
      {/* Desktop table */}
      <div data-pf-block="table">
      <MainAppTableShell className="hidden md:block">
        <table className="w-full text-sm">
          <thead className="border-b border-[var(--pf-border-default)] bg-[var(--pf-bg-subtle)]">
            <tr>
              <th className="px-4 py-2.5 text-start" scope="col">
                <SortableHeader
                  field="title"
                  currentField={sortField}
                  currentDir={sortDir}
                  onSort={handleSort}
                >
                  {t('list.columns.title')}
                </SortableHeader>
              </th>
              {showProject && (
                <th className="px-4 py-2.5 text-start" scope="col">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--pf-text-muted)]">
                    {t('list.columns.project')}
                  </span>
                </th>
              )}
              <th className="px-4 py-2.5 text-start" scope="col">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--pf-text-muted)]">
                  {t('list.columns.status')}
                </span>
              </th>
              <th className="px-4 py-2.5 text-start" scope="col">
                <SortableHeader
                  field="priority"
                  currentField={sortField}
                  currentDir={sortDir}
                  onSort={handleSort}
                >
                  {t('list.columns.priority')}
                </SortableHeader>
              </th>
              <th className="px-4 py-2.5 text-start" scope="col">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--pf-text-muted)]">
                  {t('list.columns.assignees')}
                </span>
              </th>
              <th className="px-4 py-2.5 text-start" scope="col">
                <SortableHeader
                  field="dueDate"
                  currentField={sortField}
                  currentDir={sortDir}
                  onSort={handleSort}
                >
                  {t('list.columns.dueDate')}
                </SortableHeader>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--pf-border-default)]">
            {sorted.map((task) => {
              const dueDate = task.dueDate;
              const isOverdue = dueDate != null && isTaskOverdue(dueDate, task.status);

              return (
                <tr
                  key={task.id}
                  onClick={() => onOpenTask(task.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenTask(task.id);
                    }
                  }}
                  className={cn(
                    uwmListRowClass,
                    'group/tr cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--pf-focus-ring)]',
                  )}
                  aria-label={t('list.openTask', { title: task.title })}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      {task.isBlocked && (
                        <AlertCircle
                          aria-label={t('status.blocked')}
                          className="size-3.5 shrink-0 text-[var(--pf-status-danger-fg)]"
                        />
                      )}
                      <span className="font-medium text-[var(--pf-text-brand)] underline-offset-2 group-hover/tr:underline">
                        {task.title}
                      </span>
                    </div>
                  </td>
                  {showProject && (
                    <td className="px-4 py-2.5 text-[var(--pf-text-muted)]">
                      {task.projectId ? (
                        <span className="flex flex-col">
                          <span>{task.projectName ?? t('list.notAvailable')}</span>
                          {task.clientName ? (
                            <span className="text-xs">{task.clientName}</span>
                          ) : null}
                        </span>
                      ) : (
                        t('noProject')
                      )}
                    </td>
                  )}
                  <td className="px-4 py-2.5" onClick={stopRowClick} onKeyDown={stopRowClick}>
                    {canEdit && onUpdateTask ? (
                      <select
                        aria-label={t('list.columns.status')}
                        value={task.status}
                        className={INLINE_SELECT_CLASS}
                        onChange={(e) => {
                          const status = e.target.value as TaskStatus;
                          startTransition(() => {
                            void onUpdateTask(task.id, { status });
                          });
                        }}
                      >
                        {STATUS_VALUES.map((status) => (
                          <option key={status} value={status}>
                            {t(`status.${status}`)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Badge tone={STATUS_TONE[task.status]} className="text-xs">
                        {t(`status.${task.status}`)}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-2.5" onClick={stopRowClick} onKeyDown={stopRowClick}>
                    {canEdit && onUpdateTask ? (
                      <select
                        aria-label={t('list.columns.priority')}
                        value={task.priority}
                        className={INLINE_SELECT_CLASS}
                        onChange={(e) => {
                          const priority = e.target.value as TaskPriority;
                          startTransition(() => {
                            void onUpdateTask(task.id, { priority });
                          });
                        }}
                      >
                        {PRIORITY_VALUES.map((priority) => (
                          <option key={priority} value={priority}>
                            {t(`priority.${priority}`)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Badge tone={PRIORITY_TONE[task.priority]} className="text-xs">
                        {t(`priority.${task.priority}`)}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-2.5" onClick={stopRowClick} onKeyDown={stopRowClick}>
                    {canEdit && onAssigneeChange && assigneeOptions.length > 0 ? (
                      <select
                        aria-label={t('list.columns.assignees')}
                        value={task.assignees[0]?.id ?? ''}
                        className={INLINE_SELECT_CLASS}
                        onChange={(e) => {
                          const option = assigneeOptions.find((row) => row.id === e.target.value);
                          if (!option) return;
                          startTransition(() => {
                            void onAssigneeChange(
                              task.id,
                              option.kind === 'employee'
                                ? { employeeId: option.id }
                                : { orgMemberId: option.id },
                            );
                          });
                        }}
                      >
                        <option value="">{t('unassigned')}</option>
                        {assigneeOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.displayName}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <AssigneeNamesCell assignees={task.assignees} unassignedLabel={t('unassigned')} />
                    )}
                  </td>
                  <td className="px-4 py-2.5" onClick={stopRowClick} onKeyDown={stopRowClick}>
                    {canEdit && onUpdateTask ? (
                      <input
                        type="date"
                        aria-label={t('list.columns.dueDate')}
                        defaultValue={dueDate ?? ''}
                        className={INLINE_SELECT_CLASS}
                        onChange={(e) => {
                          const value = e.target.value || null;
                          startTransition(() => {
                            void onUpdateTask(task.id, { dueDate: value });
                          });
                        }}
                      />
                    ) : dueDate ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-xs',
                          isOverdue
                            ? 'font-semibold text-[var(--pf-status-danger-fg)]'
                            : 'text-[var(--pf-text-muted)]',
                        )}
                      >
                        <Calendar aria-hidden className="size-3" />
                        {formatDueDateLabel(dueDate, locale)}
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--pf-text-muted)]">{t('list.notAvailable')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </MainAppTableShell>
      </div>

      {/* Mobile card stack */}
      <div className="flex flex-col gap-2 md:hidden">
        {sorted.map((task) => (
          <TaskMobileCard key={task.id} task={task} onOpen={onOpenTask} locale={locale} />
        ))}
      </div>
    </div>
  );
}
