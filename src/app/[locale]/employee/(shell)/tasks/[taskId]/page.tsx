import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDecimalDisplay } from '@/shared/number/display';
import { withOrgContext } from '@/shared/auth/session';
import {
  findEmployeePmTaskOpenApprovalRequest,
  getEmployeePmTaskDetail,
  getEmployeePmTaskCapabilities,
  listEmployeePmTaskAssigneeOptions,
  listEmployeePmTaskPendingApprovals,
} from '@/modules/employee-app/application/employee-pm-tasks';
import { loadProjectDisplayNameMap } from '@/modules/projects/application/project-display-names';
import { todayInTimeZone } from '@/shared/dates';
import { EmployeePostponeMenu } from '@/modules/employee-app/ui/employee-postpone-menu';
import {
  employeeFilterInputClass,
  employeeListPanelClass,
  employeePanelClass,
  employeePrimaryButtonClass,
  employeeSectionTitleClass,
} from '@/modules/employee-app/ui/employee-surface-styles';
import {
  assigneeDisplaysForTask,
  loadTaskAssigneeDisplayMap,
} from '@/modules/tasks/application/enrich-task-assignees';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { sumReportedHoursForTask } from '@/modules/workforce';
import { Link, redirect } from '@/shared/i18n/navigation';
import { assertEmployeeAppContext } from '@/modules/employee-app/application/session-guard';
import { NotFoundError } from '@/shared/errors';
import {
  employeeUpdateTaskStatusAction,
  employeeToggleChecklistItemAction,
  employeeAddTaskCommentAction,
  employeeAssignTaskAction,
  employeeDecideTaskApprovalAction,
  employeeSubmitTaskApprovalAction,
} from '../actions';
import {
  CommentFormClient,
  CommentAttachmentsGallery,
} from '@/modules/tasks/ui/task-comments-client';
import { TaskActivity } from '@/modules/tasks/ui/task-activity';
import { TaskContractorSection } from '@/modules/collaboration/ui';
import { getEmployeeTaskDocumentPanelData } from '@/modules/employee-app/application/employee-task-documents';
import { EmployeeTaskDocumentAttachments } from '@/modules/employee-app/ui/employee-task-document-attachments';
import { SubmitButton } from '@/components/ui/submit-button';
import { InfraTaskLink } from '@/modules/infra-mapping/ui/infra-task-link';
import { cn } from '@/shared/ui/cn';
import { EmployeeTaskActionErrorBanner } from '@/modules/employee-app/ui/employee-task-action-error-banner';

const TASK_STATUSES = [
  'todo',
  'in_progress',
  'in_review',
  'done',
  'blocked',
  'cancelled',
] as const;

const STATUS_COLORS: Record<string, string> = {
  todo: 'bg-[var(--pf-status-neutral-bg)] text-[var(--pf-status-neutral-fg)]',
  in_progress: 'bg-[var(--pf-status-info-bg)] text-[var(--pf-status-info-fg)]',
  in_review: 'bg-[var(--pf-status-pending-bg)] text-[var(--pf-status-pending-fg)]',
  done: 'bg-[var(--pf-status-success-bg)] text-[var(--pf-status-success-fg)]',
  cancelled: 'bg-[var(--pf-status-neutral-bg)] text-[var(--pf-text-muted)]',
  blocked: 'bg-[var(--pf-status-danger-bg)] text-[var(--pf-status-danger-fg)]',
};

const PRIORITY_BADGES: Record<string, string> = {
  low: 'bg-[var(--pf-status-neutral-bg)] text-[var(--pf-status-neutral-fg)]',
  medium: 'bg-[var(--pf-status-warning-bg)] text-[var(--pf-status-warning-fg)]',
  high: 'bg-[var(--pf-status-warning-bg)] text-[var(--pf-status-warning-fg)]',
  urgent: 'bg-[var(--pf-status-danger-bg)] text-[var(--pf-status-danger-fg)]',
};

interface PageProps {
  params: Promise<{ taskId: string; locale: string }>;
  searchParams: Promise<{ taskError?: string | string[] }>;
}

export default async function EmployeePmTaskDetailPage({ params, searchParams }: PageProps) {
  const { taskId } = await params;
  const rawTaskError = (await searchParams).taskError;
  const taskErrorMessage =
    typeof rawTaskError === 'string' && rawTaskError.trim().length > 0 ? rawTaskError : null;
  const locale = await getLocale();
  const t = await getTranslations('employeeApp.tasks');

  let task: Awaited<ReturnType<typeof getEmployeePmTaskDetail>>;
  let canUpdate = false;
  let canPostpone = false;
  let canComment = false;
  let canAssign = false;
  let canApprove = false;
  let assigneeOptions: Awaited<ReturnType<typeof listEmployeePmTaskAssigneeOptions>> = [];
  let pendingApprovals: Awaited<ReturnType<typeof listEmployeePmTaskPendingApprovals>> = [];
  let openApprovalRequest: Awaited<ReturnType<typeof findEmployeePmTaskOpenApprovalRequest>> = null;
  let assigneeNames = '';
  let projectDisplayName: string | null = null;
  let today = '';
  let reportedHours = '0';
  let canLogTime = false;
  let documentsPanel: Awaited<ReturnType<typeof getEmployeeTaskDocumentPanelData>> | null = null;
  try {
    const result = await withOrgContext(async (context) => {
      await assertEmployeeAppContext(context);
      const detail = await getEmployeePmTaskDetail(context, taskId);
      const capabilities = await getEmployeePmTaskCapabilities(context, detail);
      const [assignees, approvals, openApproval, assigneeMap, projectLabels, hoursTotal] =
        await Promise.all([
        capabilities.canAssign
          ? listEmployeePmTaskAssigneeOptions(context, detail.projectId)
          : Promise.resolve([]),
        capabilities.canApprove
          ? listEmployeePmTaskPendingApprovals(context, taskId)
          : Promise.resolve([]),
        detail.approvalRequired
          ? findEmployeePmTaskOpenApprovalRequest(context, taskId)
          : Promise.resolve(null),
        loadTaskAssigneeDisplayMap(context.db, context.organizationId, [taskId]),
        detail.projectId
          ? loadProjectDisplayNameMap(context.db, context.organizationId, [detail.projectId])
          : Promise.resolve(new Map<string, string>()),
        sumReportedHoursForTask(context.db, context.organizationId, taskId),
      ]);
      const assigneeLabels = assigneeDisplaysForTask(taskId, assigneeMap)
        .map((assignee) => assignee.displayName)
        .filter(Boolean)
        .join(', ');
      return {
        task: detail,
        canUpdate: capabilities.canUpdate,
        canPostpone: capabilities.canPostpone,
        canComment: capabilities.canComment,
        canAssign: capabilities.canAssign,
        canApprove: capabilities.canApprove,
        assigneeOptions: assignees,
        pendingApprovals: approvals,
        openApprovalRequest: openApproval,
        assigneeNames: assigneeLabels,
        projectDisplayName: detail.projectId ? (projectLabels.get(detail.projectId) ?? null) : null,
        today: todayInTimeZone(context.organization.timezone),
        canCreate: employeeHasPermission(context, PERMISSIONS.TASKS_CREATE),
        reportedHours: hoursTotal,
        canLogTime: employeeHasPermission(context, PERMISSIONS.TIME_MANAGE),
        documentsPanel: await getEmployeeTaskDocumentPanelData(context, taskId).catch(() => null),
      };
    });
    task = result.task;
    canUpdate = result.canUpdate;
    canPostpone = result.canPostpone;
    canComment = result.canComment;
    canAssign = result.canAssign;
    canApprove = result.canApprove;
    assigneeOptions = result.assigneeOptions;
    pendingApprovals = result.pendingApprovals;
    openApprovalRequest = result.openApprovalRequest;
    assigneeNames = result.assigneeNames;
    projectDisplayName = result.projectDisplayName;
    today = result.today;
    reportedHours = result.reportedHours;
    canLogTime = result.canLogTime;
    documentsPanel = result.documentsPanel;
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const statusColor = STATUS_COLORS[task.status] ?? STATUS_COLORS.todo;
  return (
    <div className="space-y-5 pb-8" data-pf-region="employee">
      {taskErrorMessage ? <EmployeeTaskActionErrorBanner message={taskErrorMessage} /> : null}
      <div className={cn(employeePanelClass, 'space-y-3')}>
        <h1 className="text-base font-semibold leading-snug">{task.title}</h1>
        {projectDisplayName ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">{projectDisplayName}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium', statusColor)}>
            {t(`status.${task.status}`, { defaultValue: task.status })}
          </span>
          {task.priority && task.priority !== 'none' ? (
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium',
                PRIORITY_BADGES[task.priority] ?? '',
              )}
            >
              {t(`priority.${task.priority}`, { defaultValue: task.priority })}
            </span>
          ) : null}
          {task.dueDate ? (
            <span className="inline-flex items-center rounded-full bg-[var(--pf-surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--pf-text-secondary)]">
              {t('dueDate', { date: task.dueDate })}
            </span>
          ) : null}
          {canPostpone ? (
            <EmployeePostponeMenu taskId={taskId} dueDate={task.dueDate} today={today} />
          ) : null}
        </div>
        {task.description ? (
          <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--pf-text-secondary)]">
            {task.description}
          </p>
        ) : null}
        {assigneeNames ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">
            {t('assigneesLabel')}: {assigneeNames}
          </p>
        ) : null}
      </div>

      <section className={cn(employeePanelClass, 'space-y-2')}>
        <h2 className={employeeSectionTitleClass}>{t('reportedTimeLabel')}</h2>
        <p className="text-sm text-[var(--pf-text-primary)]">
          {t('reportedTimeHours', {
            hours: formatDecimalDisplay(reportedHours, locale),
          })}
        </p>
        {canLogTime && task.projectId ? (
          <Link
            href={`/employee/hours/new?projectId=${task.projectId}&taskId=${taskId}`}
            className={cn(employeePrimaryButtonClass, 'inline-flex w-full justify-center sm:w-auto')}
          >
            {t('reportTimeForTask')}
          </Link>
        ) : null}
      </section>

      {task.projectId ? (
        <InfraTaskLink href={`/employee/projects/${task.projectId}/infrastructure?taskId=${taskId}`} />
      ) : null}

      {task.approvalRequired ? (
        <section className={cn(employeePanelClass, 'space-y-2')}>
          <h2 className={employeeSectionTitleClass}>{t('approvalSection')}</h2>
          {openApprovalRequest ? (
            <p className="text-sm text-[var(--pf-text-secondary)]">{t('approvalPending')}</p>
          ) : canUpdate ? (
            <form action={submitTaskApprovalForEmployee.bind(null, taskId)}>
              <SubmitButton className={employeePrimaryButtonClass}>
                {t('submitForApproval')}
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-[var(--pf-text-secondary)]">{t('approvalRequiredHint')}</p>
          )}
        </section>
      ) : null}

      {canAssign && assigneeOptions.length > 0 ? (
        <section className="space-y-2">
          <h2 className={cn('px-1', employeeSectionTitleClass)}>
            {t('assignSection')}
          </h2>
          <form action={employeeAssignTaskAction.bind(null, taskId)} className="flex flex-col gap-2 sm:flex-row">
            <select
              name="assigneeEmployeeId"
              required
              className={cn(employeeFilterInputClass, 'min-h-[44px] flex-1')}
            >
              <option value="">{t('assignSelect')}</option>
              {assigneeOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
            <SubmitButton className={employeePrimaryButtonClass}>
              {t('assignSubmit')}
            </SubmitButton>
          </form>
        </section>
      ) : canAssign ? (
        <p className="px-1 text-xs text-[var(--pf-text-secondary)]">{t('assignEmpty')}</p>
      ) : null}

      {canApprove && pendingApprovals.length > 0 ? (
        <section className="space-y-3">
          <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-[var(--pf-text-secondary)]">
            {t('approveSection')}
          </h2>
          {pendingApprovals.map((approval) => (
            <div
              key={approval.id}
              className="space-y-2 rounded-xl border border-[var(--pf-border)] bg-[var(--pf-surface)] p-4"
            >
              <p className="text-xs text-[var(--pf-text-muted)]">
                {new Date(approval.createdAt).toLocaleDateString(locale, {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
              <form action={employeeDecideTaskApprovalAction.bind(null, taskId)} className="space-y-2">
                <input type="hidden" name="requestId" value={approval.id} />
                <textarea
                  name="decisionNote"
                  rows={2}
                  placeholder={t('approveNotePlaceholder')}
                  className="w-full rounded-lg border border-[var(--pf-border)] bg-[var(--pf-surface)] px-3 py-2 text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <SubmitButton
                    name="decision"
                    value="approved"
                    className="min-h-[44px] rounded-lg bg-(--pf-lit-green-600) px-3 py-2 text-sm font-medium text-(--pf-lit-white) hover:bg-(--pf-lit-green-600)/90"
                  >
                    {t('approveAction')}
                  </SubmitButton>
                  <SubmitButton
                    name="decision"
                    value="rejected"
                    variant="secondary"
                    className="min-h-[44px] rounded-lg border border-(--pf-lit-red-300) bg-(--pf-lit-red-50) px-3 py-2 text-sm font-medium text-(--pf-lit-red-700) hover:bg-(--pf-lit-red-50)"
                  >
                    {t('rejectAction')}
                  </SubmitButton>
                </div>
              </form>
            </div>
          ))}
        </section>
      ) : canApprove ? (
        <p className="px-1 text-xs text-[var(--pf-text-secondary)]">{t('approveEmpty')}</p>
      ) : null}

      {canUpdate ? (
        <section className={cn(employeePanelClass, 'space-y-3')}>
          <h2 className={employeeSectionTitleClass}>{t('updateStatus')}</h2>
          <div className="flex flex-wrap gap-2">
            {TASK_STATUSES.map((status) => {
              const isActive = status === task.status;
              const updateWithStatus = updateEmployeeTaskStatus.bind(null, taskId, status);
              return (
                <form key={status} action={updateWithStatus}>
                  <SubmitButton
                    disabled={isActive}
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-auto rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors',
                      isActive
                        ? 'cursor-default border-[var(--pf-action-primary)] bg-[var(--pf-action-primary)] text-[var(--pf-action-primary-fg)] hover:bg-[var(--pf-action-primary)]'
                        : 'border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] text-[var(--pf-text-primary)] hover:bg-[var(--pf-bg-subtle)]',
                    )}
                  >
                    {t(`status.${status}`, { defaultValue: status })}
                  </SubmitButton>
                </form>
              );
            })}
          </div>
        </section>
      ) : null}

      {task.checklistItems.length > 0 ? (
        <section className="space-y-2">
          <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-[var(--pf-text-secondary)]">
            {t('checklistTitle', {
              done: task.checklistItems.filter((item) => item.isDone).length,
              total: task.checklistItems.length,
            })}
          </h2>
          <ul className={employeeListPanelClass}>
            {task.checklistItems.map((item) => {
              if (!canUpdate) {
                return (
                  <li key={item.id} className="flex min-h-[52px] items-center gap-3 px-4 py-3">
                    <ChecklistMark done={item.isDone} />
                    <span className={cn('flex-1 text-sm', item.isDone && 'line-through text-[var(--pf-text-muted)]')}>
                      {item.title}
                    </span>
                  </li>
                );
              }
              const toggleAction = toggleChecklistItem.bind(null, taskId, item.id, !item.isDone);
              return (
                <li key={item.id} className="min-h-[52px]">
                  <form action={toggleAction}>
                    <SubmitButton
                      variant="ghost"
                      className="flex h-auto w-full items-center justify-start gap-3 rounded-none px-4 py-3 text-start font-normal transition-colors hover:bg-[var(--pf-surface-2)] active:bg-[var(--pf-surface-3)]"
                    >
                      <ChecklistMark done={item.isDone} />
                      <span className={cn('flex-1 text-sm', item.isDone && 'line-through text-[var(--pf-text-muted)]')}>
                        {item.title}
                      </span>
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {documentsPanel?.canRead ? (
        <EmployeeTaskDocumentAttachments
          taskId={taskId}
          documents={documentsPanel.documents}
          linkCandidates={documentsPanel.linkCandidates}
          canRead={documentsPanel.canRead}
          canManage={documentsPanel.canManage}
          storageConfigured={documentsPanel.storageConfigured}
          canClassifyCompensation={documentsPanel.canClassifyCompensation}
          projectId={documentsPanel.projectId}
          canBrowseCloudFiles={documentsPanel.canBrowseCloudFiles}
        />
      ) : null}

      <section className="space-y-3">
        <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-[var(--pf-text-secondary)]">
          {t('commentsTitle')}
        </h2>
        {task.comments.length > 0 ? (
          <ul className="space-y-2">
            {task.comments.map((comment) => (
              <li
                key={comment.id}
                className={cn(employeePanelClass, 'space-y-2 !p-4')}
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-[var(--pf-text-primary)]">
                    {comment.authorDisplayName ?? t('commentAuthorSystem')}
                  </p>
                  <p className="text-xs text-[var(--pf-text-muted)]">
                    {new Date(comment.createdAt).toLocaleString(locale, {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                    {comment.isEdited ? ` · ${t('commentEdited')}` : null}
                  </p>
                </div>
                {comment.body ? (
                  <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--pf-text-primary)]">
                    {comment.body}
                  </p>
                ) : null}
                <CommentAttachmentsGallery attachments={comment.attachments} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-3 text-center text-sm text-[var(--pf-text-muted)]">{t('noComments')}</p>
        )}
        {canComment ? (
          <CommentFormClient
            taskId={taskId}
            action={employeeAddTaskCommentAction}
            placeholderText={t('commentPlaceholder')}
            submitLabel={t('postComment')}
            className={cn(employeePanelClass, 'space-y-3 !p-4')}
            textareaClassName={cn(employeeFilterInputClass, 'min-h-[88px] resize-none')}
            submitClassName={cn(employeePrimaryButtonClass, 'w-full sm:w-auto')}
          />
        ) : null}
      </section>

      <section className={employeePanelClass}>
        <TaskActivity taskId={taskId} />
      </section>

      {task.projectId ? <TaskContractorSection taskId={taskId} /> : null}
    </div>
  );
}

function ChecklistMark({ done }: { done: boolean }) {
  return (
    <span
      className={cn(
        'flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border text-xs',
        done ? 'border-(--pf-lit-green-500) bg-(--pf-lit-green-500) text-(--pf-lit-white)' : 'border-[var(--pf-border)] bg-[var(--pf-surface)]',
      )}
    >
      {done ? '✓' : null}
    </span>
  );
}

async function updateEmployeeTaskStatus(taskId: string, newStatus: string) {
  'use server';
  const locale = await getLocale();
  const result = await employeeUpdateTaskStatusAction(taskId, newStatus);
  if (result.error) {
    redirect({
      href: `/employee/tasks/${taskId}?taskError=${encodeURIComponent(result.error)}`,
      locale,
    });
  }
}

async function toggleChecklistItem(taskId: string, itemId: string, isDone: boolean) {
  'use server';
  const locale = await getLocale();
  const result = await employeeToggleChecklistItemAction(taskId, itemId, isDone);
  if (result.error) {
    redirect({
      href: `/employee/tasks/${taskId}?taskError=${encodeURIComponent(result.error)}`,
      locale,
    });
  }
}

async function submitTaskApprovalForEmployee(taskId: string) {
  'use server';
  const locale = await getLocale();
  const result = await employeeSubmitTaskApprovalAction(taskId);
  if (result.error) {
    redirect({
      href: `/employee/tasks/${taskId}?taskError=${encodeURIComponent(result.error)}`,
      locale,
    });
  }
}

