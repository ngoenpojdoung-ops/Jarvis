import { useCallback, useEffect, useState } from 'react';
import { Calendar, CheckSquare, ExternalLink, FolderOpen, Mail, RefreshCw, LogOut } from 'lucide-react';
import {
  WorkspaceApiDisabledError,
  WorkspaceAuthError,
  createCalendarEvent,
  createGmailDraft,
  createTask,
  listDriveFiles,
  listRecentEmails,
  listTasks,
  listUpcomingEvents,
  setTaskCompleted,
  type CalendarEventItem,
  type DriveFileItem,
  type GmailMessageItem,
  type GoogleTaskItem,
} from '../lib/workspaceApi';
import {
  getAccessToken,
  googleSignIn,
  initWorkspaceAuth,
  workspaceLogout,
} from '../lib/workspaceAuth';
import type { PendingConfirmAction, WorkspaceSummary } from '../types/lumen';

type WsTab = 'calendar' | 'gmail' | 'tasks' | 'drive';

interface WorkspacePanelProps {
  powered: boolean;
  onLog: (text: string, kind?: 'u' | 'a' | 's' | 't' | 'e') => void;
  onRequestConfirm: (action: PendingConfirmAction) => void;
  onCloseConfirm: () => void;
  onSummaryChange: (summary: WorkspaceSummary) => void;
}

function formatEventTime(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  if (isDateOnly) {
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function shortMime(mimeType: string): string {
  if (mimeType.includes('document')) return 'Doc';
  if (mimeType.includes('spreadsheet')) return 'Sheet';
  if (mimeType.includes('presentation')) return 'Slides';
  if (mimeType.includes('folder')) return 'Folder';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.startsWith('image/')) return 'Image';
  return 'File';
}

function GoogleLogoSvg() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function WorkspacePanel({
  powered,
  onLog,
  onRequestConfirm,
  onCloseConfirm,
  onSummaryChange,
}: WorkspacePanelProps) {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [tab, setTab] = useState<WsTab>('calendar');
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [tabErrors, setTabErrors] = useState<Partial<Record<WsTab, { message: string; enableUrl?: string }>>>({});

  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [emails, setEmails] = useState<GmailMessageItem[]>([]);
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [taskListId, setTaskListId] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [driveQuery, setDriveQuery] = useState('');

  // Quick-add form states
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventDate, setNewEventDate] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  });
  const [draftTo, setDraftTo] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const pushSummary = useCallback(
    (
      connected: boolean,
      email: string | null,
      evList: CalendarEventItem[],
      mailList: GmailMessageItem[],
      taskList: GoogleTaskItem[],
      fileList: DriveFileItem[]
    ) => {
      const unread = mailList.filter((m) => m.unread);
      const openTasks = taskList.filter((t) => t.status !== 'completed');
      onSummaryChange({
        connected,
        email: email || undefined,
        eventCount: evList.length,
        nextEventTitle: evList[0]?.summary,
        nextEventTime: evList[0] ? formatEventTime(evList[0].start) : undefined,
        unreadMailCount: unread.length,
        latestMailSubject: (unread[0] || mailList[0])?.subject,
        openTaskCount: openTasks.length,
        topTaskTitle: openTasks[0]?.title,
        driveFileCount: fileList.length,
      });
    },
    [onSummaryChange]
  );

  const fetchAllWorkspace = useCallback(
    async (token: string, email: string | null, query = '') => {
      setLoading(true);
      setApiError(null);
      setAuthError(null);
      setTabErrors({});

      const nextErrors: Partial<Record<WsTab, { message: string; enableUrl?: string }>> = {};
      let expired = false;

      const recordErr = (wsTab: WsTab, reason: unknown) => {
        if (reason instanceof WorkspaceAuthError) {
          expired = true;
          return;
        }
        if (reason instanceof WorkspaceApiDisabledError) {
          nextErrors[wsTab] = { message: reason.message, enableUrl: reason.enableUrl };
          return;
        }
        nextErrors[wsTab] = {
          message: reason instanceof Error ? reason.message : 'Unable to load this Google service.',
        };
      };

      const [evRes, mailRes, taskRes, driveRes] = await Promise.allSettled([
        listUpcomingEvents(token, 10),
        listRecentEmails(token, 8),
        listTasks(token),
        listDriveFiles(token, query, 12),
      ]);

      const nextEvents = evRes.status === 'fulfilled' ? evRes.value : [];
      const nextEmails = mailRes.status === 'fulfilled' ? mailRes.value : [];
      const nextTasks = taskRes.status === 'fulfilled' ? taskRes.value.tasks : [];
      const nextListId = taskRes.status === 'fulfilled' ? taskRes.value.listId : null;
      const nextDrive = driveRes.status === 'fulfilled' ? driveRes.value : [];

      if (evRes.status === 'rejected') recordErr('calendar', evRes.reason);
      if (mailRes.status === 'rejected') recordErr('gmail', mailRes.reason);
      if (taskRes.status === 'rejected') recordErr('tasks', taskRes.reason);
      if (driveRes.status === 'rejected') recordErr('drive', driveRes.reason);

      if (expired) {
        setAuthError('Workspace session expired. Please reconnect Google.');
        setHasToken(false);
        setLoading(false);
        return;
      }

      setEvents(nextEvents);
      setEmails(nextEmails);
      setTaskListId(nextListId);
      setTasks(nextTasks);
      setDriveFiles(nextDrive);
      setTabErrors(nextErrors);
      pushSummary(true, email, nextEvents, nextEmails, nextTasks, nextDrive);
      setLoading(false);
    },
    [pushSummary]
  );

  useEffect(() => {
    const unsub = initWorkspaceAuth((user, tokenReady) => {
      const email = user?.email || null;
      setUserEmail(email);
      setHasToken(tokenReady);
      if (!user) {
        setEvents([]);
        setEmails([]);
        setTasks([]);
        setDriveFiles([]);
        setTaskListId(null);
        setAuthError(null);
        setApiError(null);
        pushSummary(false, null, [], [], [], []);
      }
    });
    return unsub;
  }, [pushSummary]);

  const handleSignIn = async (promptConsent = false) => {
    setLoading(true);
    setAuthError(null);
    setApiError(null);
    try {
      const { user, token } = await googleSignIn(promptConsent);
      const email = user.email || null;
      setUserEmail(email);
      setHasToken(true);
      onLog(`Google Workspace connected (${email || 'account'}).`, 't');
      await fetchAllWorkspace(token, email, driveQuery);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in cancelled or failed.';
      setAuthError(msg);
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await workspaceLogout();
    setUserEmail(null);
    setHasToken(false);
    setEvents([]);
    setEmails([]);
    setTasks([]);
    setDriveFiles([]);
    setTaskListId(null);
    setAuthError(null);
    setApiError(null);
    pushSummary(false, null, [], [], [], []);
    onLog('Google Workspace disconnected.', 's');
  };

  const handleRefresh = () => {
    const token = getAccessToken();
    if (!token) {
      setAuthError('Reconnect Google to refresh live Workspace data.');
      setHasToken(false);
      return;
    }
    void fetchAllWorkspace(token, userEmail, driveQuery);
  };

  const handleSearchDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getAccessToken();
    if (!token) {
      setAuthError('Reconnect Google to search Drive.');
      return;
    }
    setLoading(true);
    setApiError(null);
    try {
      const files = await listDriveFiles(token, driveQuery, 12);
      setDriveFiles(files);
      pushSummary(true, userEmail, events, emails, tasks, files);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setAuthError(err.message);
        setHasToken(false);
      } else {
        setApiError(err instanceof Error ? err.message : 'Drive search failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const requestCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newEventTitle.trim();
    const token = getAccessToken();
    if (!title || !token) return;
    const start = new Date(newEventDate);
    if (Number.isNaN(start.getTime())) return;
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    onRequestConfirm({
      title: 'Confirm Calendar Event',
      description: `Add "${title}" to your primary Google Calendar on ${start.toLocaleString()} (1 hour)?`,
      confirmLabel: 'Create Event',
      onConfirm: async () => {
        onCloseConfirm();
        setApiError(null);
        try {
          const created = await createCalendarEvent(token, {
            summary: title,
            startIso: start.toISOString(),
            endIso: end.toISOString(),
          });
          setNewEventTitle('');
          const next = [created, ...events].sort((a, b) => a.start.localeCompare(b.start));
          setEvents(next);
          pushSummary(true, userEmail, next, emails, tasks, driveFiles);
          onLog(`Calendar event created: ${created.summary}.`, 't');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not create event.';
          if (err instanceof WorkspaceAuthError) {
            setAuthError(msg);
            setHasToken(false);
          } else {
            setApiError(msg);
          }
        }
      },
    });
  };

  const requestCreateDraft = (e: React.FormEvent) => {
    e.preventDefault();
    const token = getAccessToken();
    if (!token || !draftTo.trim() || !draftSubject.trim()) return;

    onRequestConfirm({
      title: 'Confirm Gmail Draft',
      description: `Save a draft email in Gmail to "${draftTo.trim()}" with subject "${draftSubject.trim()}"? (It will NOT be sent automatically.)`,
      confirmLabel: 'Save Draft',
      onConfirm: async () => {
        onCloseConfirm();
        setApiError(null);
        try {
          await createGmailDraft(token, {
            to: draftTo.trim(),
            subject: draftSubject.trim(),
            body: draftBody,
          });
          onLog(`Gmail draft saved for ${draftTo.trim()}.`, 't');
          setDraftTo('');
          setDraftSubject('');
          setDraftBody('');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not create Gmail draft.';
          if (err instanceof WorkspaceAuthError) {
            setAuthError(msg);
            setHasToken(false);
          } else {
            setApiError(msg);
          }
        }
      },
    });
  };

  const requestCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    const token = getAccessToken();
    if (!title || !token || !taskListId) return;

    onRequestConfirm({
      title: 'Confirm New Task',
      description: `Add "${title}" to your default Google Tasks list?`,
      confirmLabel: 'Add Task',
      onConfirm: async () => {
        onCloseConfirm();
        setApiError(null);
        try {
          const created = await createTask(token, taskListId, title);
          setNewTaskTitle('');
          const next = [created, ...tasks];
          setTasks(next);
          pushSummary(true, userEmail, events, emails, next, driveFiles);
          onLog(`Google Task added: ${created.title}.`, 't');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not add task.';
          if (err instanceof WorkspaceAuthError) {
            setAuthError(msg);
            setHasToken(false);
          } else {
            setApiError(msg);
          }
        }
      },
    });
  };

  const requestToggleTask = (task: GoogleTaskItem) => {
    const token = getAccessToken();
    if (!token) return;
    const nextDone = task.status !== 'completed';

    onRequestConfirm({
      title: nextDone ? 'Complete Task' : 'Reopen Task',
      description: `${nextDone ? 'Mark' : 'Reopen'} "${task.title}" ${nextDone ? 'as completed' : 'as active'} in Google Tasks?`,
      confirmLabel: nextDone ? 'Mark Done' : 'Reopen',
      onConfirm: async () => {
        onCloseConfirm();
        setApiError(null);
        try {
          await setTaskCompleted(token, task.listId, task.id, nextDone);
          const next = tasks.map((t) =>
            t.id === task.id ? { ...t, status: nextDone ? ('completed' as const) : ('needsAction' as const) } : t
          );
          setTasks(next);
          pushSummary(true, userEmail, events, emails, next, driveFiles);
          onLog(`Task ${nextDone ? 'completed' : 'reopened'}: ${task.title}.`, 't');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not update task.';
          if (err instanceof WorkspaceAuthError) {
            setAuthError(msg);
            setHasToken(false);
          } else {
            setApiError(msg);
          }
        }
      },
    });
  };

  const connectedReady = Boolean(userEmail && hasToken);

  return (
    <section
      aria-label="Google Workspace assistant"
      className={`lumen-panel lumen-dimmable flex flex-col gap-3 transition-[opacity,filter] duration-500 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          Personal Assistant · Workspace
        </h2>

        {userEmail ? (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="max-w-[200px] truncate text-lumen-dim">{userEmail}</span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || !hasToken}
              aria-label="Refresh Workspace data"
              className="lumen-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] disabled:opacity-45"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
            <button
              type="button"
              onClick={() => {
                void handleSignOut();
              }}
              className="lumen-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px]"
            >
              <LogOut className="h-3 w-3" />
              Sign out
            </button>
          </div>
        ) : null}
      </div>

      {!connectedReady ? (
        <div className="flex w-full min-w-0 flex-col items-start justify-between gap-3 overflow-hidden border border-lumen-line bg-lumen-bg/50 p-3.5 sm:flex-row sm:items-center">
          <div className="w-full min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            <p className="text-[13px] text-lumen-fg">
              {userEmail
                ? 'Your Workspace session token expired. Reconnect to load live Calendar, Gmail, Tasks, and Drive.'
                : 'Connect your Google account for live Calendar events, Gmail inbox & drafts, Tasks, and Drive files.'}
            </p>
            <p className="mt-1 text-[11px] text-lumen-dim">
              Tokens stay in memory for this session only. Every change asks for your confirmation first.
            </p>
            {authError ? <p className="mt-1.5 text-xs text-lumen-err break-words [overflow-wrap:anywhere]">{authError}</p> : null}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void handleSignIn(Boolean(userEmail));
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2.5 border border-[#dadce0] bg-white px-4 py-2.5 font-sans text-[13px] font-medium text-[#1f1f1f] transition-colors hover:bg-[#f1f3f4] disabled:cursor-wait disabled:opacity-60"
          >
            <GoogleLogoSvg />
            <span>{loading ? 'Connecting...' : userEmail ? 'Reconnect Google' : 'Sign in with Google'}</span>
          </button>
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="Workspace sections" className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'calendar', label: `Calendar (${events.length})`, Icon: Calendar },
                { id: 'gmail', label: `Gmail (${emails.filter((m) => m.unread).length} unread)`, Icon: Mail },
                { id: 'tasks', label: `Tasks (${tasks.filter((t) => t.status !== 'completed').length})`, Icon: CheckSquare },
                { id: 'drive', label: `Drive (${driveFiles.length})`, Icon: FolderOpen },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
                className="lumen-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px]"
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}
          </div>

          {apiError ? (
            <div className="break-words text-xs text-lumen-err [overflow-wrap:anywhere]">{apiError}</div>
          ) : null}

          {loading ? (
            <div className="border border-lumen-line bg-lumen-bg/40 p-4 text-xs text-lumen-dim">
              Loading live Workspace data...
            </div>
          ) : tabErrors[tab] ? (
            <div className="flex w-full min-w-0 flex-col gap-2.5 border border-lumen-amber/60 bg-lumen-bg/50 p-3 text-xs">
              <p className="break-words text-lumen-amber [overflow-wrap:anywhere]">
                {tabErrors[tab]?.message}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {tabErrors[tab]?.enableUrl ? (
                  <a
                    href={tabErrors[tab]?.enableUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lumen-chip inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Enable API in Google Cloud
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="lumen-chip inline-flex items-center gap-1.5 px-3 py-1.5 text-[10px]"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry Sync
                </button>
              </div>
            </div>
          ) : tab === 'calendar' ? (
            <div className="flex flex-col gap-2.5">
              <form onSubmit={requestCreateEvent} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newEventTitle}
                  onChange={(e) => setNewEventTitle(e.target.value)}
                  placeholder="New event title"
                  className="min-w-[160px] flex-1 border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <input
                  type="datetime-local"
                  value={newEventDate}
                  onChange={(e) => setNewEventDate(e.target.value)}
                  aria-label="Event date and time"
                  className="border border-lumen-line-hot bg-lumen-bg/65 px-2 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <button
                  type="submit"
                  disabled={!newEventTitle.trim()}
                  className="lumen-chip px-3 py-1.5 text-[10px] disabled:opacity-40"
                >
                  Add Event
                </button>
              </form>

              {events.length === 0 ? (
                <div className="border border-dashed border-lumen-line p-3 text-xs text-lumen-dim">
                  No upcoming events on your primary calendar.
                </div>
              ) : (
                <ul className="lumen-scroll flex max-h-[190px] flex-col gap-1.5 overflow-y-auto pr-1">
                  {events.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-start justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-lumen-fg">{ev.summary}</div>
                        <div className="text-[11px] text-lumen-dim">{formatEventTime(ev.start)}</div>
                      </div>
                      {ev.htmlLink ? (
                        <a
                          href={ev.htmlLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${ev.summary}`}
                          className="shrink-0 text-lumen-cyan hover:opacity-80"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : tab === 'gmail' ? (
            <div className="flex flex-col gap-2.5">
              <form onSubmit={requestCreateDraft} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="email"
                  value={draftTo}
                  onChange={(e) => setDraftTo(e.target.value)}
                  placeholder="Draft to: email@example.com"
                  className="border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <input
                  type="text"
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  placeholder="Subject"
                  className="border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <textarea
                  rows={2}
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  placeholder="Draft message body (saved as draft, never auto-sent)"
                  className="border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan sm:col-span-2"
                />
                <div className="flex justify-end sm:col-span-2">
                  <button
                    type="submit"
                    disabled={!draftTo.trim() || !draftSubject.trim()}
                    className="lumen-chip px-3 py-1.5 text-[10px] disabled:opacity-40"
                  >
                    Save Draft
                  </button>
                </div>
              </form>

              {emails.length === 0 ? (
                <div className="border border-dashed border-lumen-line p-3 text-xs text-lumen-dim">
                  Inbox is empty.
                </div>
              ) : (
                <ul className="lumen-scroll flex max-h-[190px] flex-col gap-1.5 overflow-y-auto pr-1">
                  {emails.map((mail) => (
                    <li
                      key={mail.id}
                      className="flex flex-col gap-0.5 border border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`truncate ${mail.unread ? 'font-medium text-lumen-cyan' : 'text-lumen-fg'}`}>
                          {mail.subject}
                        </span>
                        {mail.unread ? (
                          <span className="shrink-0 font-display text-[9px] tracking-[0.14em] text-lumen-amber uppercase">
                            Unread
                          </span>
                        ) : null}
                      </div>
                      <span className="truncate text-[11px] text-lumen-dim">{mail.from}</span>
                      {mail.snippet ? (
                        <span className="line-clamp-1 text-[11px] text-lumen-fg/75">{mail.snippet}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : tab === 'tasks' ? (
            <div className="flex flex-col gap-2.5">
              <form onSubmit={requestCreateTask} className="flex gap-2">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Add a Google Task..."
                  className="min-w-0 flex-1 border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <button
                  type="submit"
                  disabled={!newTaskTitle.trim() || !taskListId}
                  className="lumen-chip px-3 py-1.5 text-[10px] disabled:opacity-40"
                >
                  Add Task
                </button>
              </form>

              {tasks.length === 0 ? (
                <div className="border border-dashed border-lumen-line p-3 text-xs text-lumen-dim">
                  No tasks in your default list yet.
                </div>
              ) : (
                <ul className="lumen-scroll flex max-h-[190px] flex-col gap-1.5 overflow-y-auto pr-1">
                  {tasks.map((task) => {
                    const done = task.status === 'completed';
                    return (
                      <li
                        key={task.id}
                        className="flex items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-1.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => requestToggleTask(task)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center border text-[10px] ${
                              done
                                ? 'border-lumen-ok bg-lumen-ok text-lumen-bg'
                                : 'border-lumen-line-hot text-transparent'
                            }`}
                          >
                            ✓
                          </span>
                          <span className={`truncate ${done ? 'text-lumen-dim line-through' : 'text-lumen-fg'}`}>
                            {task.title}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <form onSubmit={handleSearchDrive} className="flex gap-2">
                <input
                  type="text"
                  value={driveQuery}
                  onChange={(e) => setDriveQuery(e.target.value)}
                  placeholder="Filter Google Drive files by name..."
                  className="min-w-0 flex-1 border border-lumen-line-hot bg-lumen-bg/65 px-2.5 py-1.5 text-xs text-lumen-fg outline-none focus:border-lumen-cyan"
                />
                <button type="submit" className="lumen-chip px-3 py-1.5 text-[10px]">
                  Search
                </button>
              </form>

              {driveFiles.length === 0 ? (
                <div className="border border-dashed border-lumen-line p-3 text-xs text-lumen-dim">
                  No matching Google Drive files found.
                </div>
              ) : (
                <ul className="lumen-scroll flex max-h-[190px] flex-col gap-1.5 overflow-y-auto pr-1">
                  {driveFiles.map((file) => (
                    <li
                      key={file.id}
                      className="flex items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-lumen-fg">{file.name}</div>
                        <div className="text-[10px] tracking-[0.08em] text-lumen-dim uppercase">
                          {shortMime(file.mimeType)}
                          {file.modifiedTime ? ` · ${new Date(file.modifiedTime).toLocaleDateString()}` : ''}
                        </div>
                      </div>
                      {file.webViewLink ? (
                        <a
                          href={file.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${file.name} in Drive`}
                          className="shrink-0 text-lumen-cyan hover:opacity-80"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
