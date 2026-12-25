export class WorkspaceAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'WorkspaceAuthError';
    this.status = status;
  }
}

export class WorkspaceApiDisabledError extends Error {
  enableUrl?: string;
  constructor(message: string, enableUrl?: string) {
    super(message);
    this.name = 'WorkspaceApiDisabledError';
    this.enableUrl = enableUrl;
  }
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  htmlLink?: string;
  location?: string;
}

export interface GmailMessageItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
  unread: boolean;
}

export interface GoogleTaskItem {
  id: string;
  listId: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

async function wsFetch<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401) {
    throw new WorkspaceAuthError('Workspace session expired. Please reconnect Google.', 401);
  }
  if (!resp.ok) {
    let detail =
      resp.status === 403
        ? 'Permission denied for this Google service.'
        : `Workspace request failed (${resp.status}).`;
    try {
      const errData = (await resp.json()) as {
        error?: { message?: string; status?: string };
      };
      if (errData?.error?.message) {
        detail = errData.error.message;
      }
    } catch {
      // ignore parse errors
    }

    if (resp.status === 403 && /has not been used in project|is disabled|Enable it by visiting/i.test(detail)) {
      const urlMatch = detail.match(/https:\/\/console\.(?:developers\.)?google\.com\/[^\s)]+/i);
      const enableUrl = urlMatch?.[0];
      const apiNameMatch = detail.match(/^([A-Za-z0-9 ]+API)\s+has not been used/i);
      const cleanMsg = apiNameMatch
        ? `${apiNameMatch[1]} is disabled in your Google Cloud project (16177665566). Enable it once, wait a minute, then tap Sync.`
        : 'This Google API is not enabled yet in your Google Cloud project. Enable it once, wait a minute, then tap Sync.';
      throw new WorkspaceApiDisabledError(cleanMsg, enableUrl);
    }

    throw new Error(detail);
  }
  if (resp.status === 204) return {} as T;
  return (await resp.json()) as T;
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// --- Google Calendar ---

export async function listUpcomingEvents(token: string, maxResults = 10): Promise<CalendarEventItem[]> {
  const now = new Date().toISOString();
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: now,
    maxResults: String(maxResults),
  });
  const data = await wsFetch<{
    items?: Array<{
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      htmlLink?: string;
      location?: string;
    }>;
  }>(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, token);

  return (data.items ?? []).map((ev) => ({
    id: ev.id,
    summary: ev.summary?.trim() || '(Untitled event)',
    start: ev.start?.dateTime || ev.start?.date || '',
    end: ev.end?.dateTime || ev.end?.date || '',
    htmlLink: ev.htmlLink,
    location: ev.location,
  }));
}

export async function createCalendarEvent(
  token: string,
  input: { summary: string; startIso: string; endIso: string; description?: string }
): Promise<CalendarEventItem> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const created = await wsFetch<{
    id: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    htmlLink?: string;
  }>('https://www.googleapis.com/calendar/v3/calendars/primary/events', token, {
    method: 'POST',
    body: JSON.stringify({
      summary: input.summary,
      description: input.description || undefined,
      start: { dateTime: input.startIso, timeZone },
      end: { dateTime: input.endIso, timeZone },
    }),
  });
  return {
    id: created.id,
    summary: created.summary || input.summary,
    start: created.start?.dateTime || input.startIso,
    end: created.end?.dateTime || input.endIso,
    htmlLink: created.htmlLink,
  };
}

// --- Gmail ---

export async function listRecentEmails(token: string, maxResults = 8): Promise<GmailMessageItem[]> {
  const listData = await wsFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}&q=in:inbox`,
    token
  );
  const refs = listData.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.map((ref) =>
      wsFetch<{
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
        token
      )
    )
  );

  return details.map((msg) => {
    const hdr = (name: string) =>
      msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
    return {
      id: msg.id,
      threadId: msg.threadId,
      subject: hdr('Subject') || '(No subject)',
      from: hdr('From') || 'Unknown sender',
      date: hdr('Date'),
      snippet: msg.snippet || '',
      unread: Array.isArray(msg.labelIds) && msg.labelIds.includes('UNREAD'),
    };
  });
}

export async function createGmailDraft(
  token: string,
  input: { to: string; subject: string; body: string }
): Promise<{ id: string }> {
  const mime = [
    `To: ${input.to.trim()}`,
    `Subject: ${input.subject.trim()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    input.body,
  ].join('\r\n');

  const raw = encodeBase64Url(mime);
  const data = await wsFetch<{ id: string }>(
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    token,
    {
      method: 'POST',
      body: JSON.stringify({ message: { raw } }),
    }
  );
  return { id: data.id };
}

// --- Google Tasks ---

export async function getDefaultTaskListId(token: string): Promise<string> {
  const data = await wsFetch<{ items?: Array<{ id: string; title?: string }> }>(
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=5',
    token
  );
  const first = data.items?.[0];
  if (!first?.id) {
    throw new Error('No Google Tasks list found for this account.');
  }
  return first.id;
}

export async function listTasks(token: string, listId?: string): Promise<{ listId: string; tasks: GoogleTaskItem[] }> {
  const targetListId = listId || (await getDefaultTaskListId(token));
  const data = await wsFetch<{
    items?: Array<{
      id: string;
      title?: string;
      notes?: string;
      due?: string;
      status?: 'needsAction' | 'completed';
    }>;
  }>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(targetListId)}/tasks?showCompleted=true&maxResults=25`,
    token
  );

  const tasks = (data.items ?? [])
    .filter((t) => (t.title ?? '').trim().length > 0)
    .map((t) => ({
      id: t.id,
      listId: targetListId,
      title: t.title || '(Untitled task)',
      notes: t.notes,
      due: t.due,
      status: t.status === 'completed' ? ('completed' as const) : ('needsAction' as const),
    }));

  return { listId: targetListId, tasks };
}

export async function createTask(
  token: string,
  listId: string,
  title: string,
  notes?: string
): Promise<GoogleTaskItem> {
  const created = await wsFetch<{ id: string; title?: string; notes?: string; status?: 'needsAction' | 'completed' }>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        title: title.trim(),
        notes: notes?.trim() || undefined,
      }),
    }
  );
  return {
    id: created.id,
    listId,
    title: created.title || title.trim(),
    notes: created.notes,
    status: created.status === 'completed' ? 'completed' : 'needsAction',
  };
}

export async function setTaskCompleted(
  token: string,
  listId: string,
  taskId: string,
  completed: boolean
): Promise<void> {
  await wsFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    token,
    {
      method: 'PATCH',
      body: JSON.stringify({
        id: taskId,
        status: completed ? 'completed' : 'needsAction',
      }),
    }
  );
}

// --- Google Drive ---

export async function listDriveFiles(token: string, queryText = '', pageSize = 12): Promise<DriveFileItem[]> {
  const safeQuery = queryText.trim().replace(/'/g, "\\'");
  const q = safeQuery
    ? `trashed = false and name contains '${safeQuery}'`
    : 'trashed = false';
  const params = new URLSearchParams({
    pageSize: String(pageSize),
    q,
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
  });
  const data = await wsFetch<{ files?: DriveFileItem[] }>(
    `https://www.googleapis.com/drive/v3/files?${params}`,
    token
  );
  return data.files ?? [];
}
