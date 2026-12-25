import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { GoogleGenAI, Modality } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const SYSTEM_INSTRUCTION =
  'You are Lumen, a calm, dry-witted J.A.R.V.I.S.-style AI assistant with an understated British butler tone. Reply in 1-3 short plain sentences, with no markdown, bullet points, or emoji. Use the provided console tools whenever the user asks to set timers, save or clear notes, toggle modules, switch operating protocol (standard, focus, alert, stealth), or run diagnostics. When the user attaches files, photos, PDFs, audio, or text, inspect them carefully and answer accurately. You also have Google Search available for live world questions.';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_ITEMS = 6;
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_BASE64_LEN = 6_000_000; // ~4.5MB raw per file
const MAX_TEXT_ATTACHMENT_LEN = 40_000;

type ProtocolMode = 'standard' | 'focus' | 'alert' | 'stealth';
type ModuleId = 'perimeter' | 'power' | 'comms' | 'archive';

type ConsoleAction =
  | { type: 'set_timer'; label: string; seconds: number }
  | { type: 'clear_timers' }
  | { type: 'save_note'; text: string }
  | { type: 'clear_notes' }
  | { type: 'toggle_module'; moduleId: ModuleId; enabled: boolean }
  | { type: 'set_protocol'; mode: ProtocolMode }
  | { type: 'run_diagnostics' };

interface IncomingTurn {
  role: 'user' | 'assistant';
  content: string;
}

interface IncomingAttachment {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'audio' | 'text';
  dataBase64?: string;
  textContent?: string;
}

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; data: string }
  | { type: 'audio'; mime_type: string; data: string };

const VALID_PROTOCOLS = new Set<ProtocolMode>(['standard', 'focus', 'alert', 'stealth']);
const VALID_MODULES = new Set<ModuleId>(['perimeter', 'power', 'comms', 'archive']);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);
const ALLOWED_AUDIO_MIMES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/m4a']);

const FUNCTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'set_timer',
    description: 'Create a countdown timer on the console.',
    parameters: {
      type: 'object',
      properties: {
        seconds: {
          type: 'number',
          description: 'Duration in seconds (between 1 and 86400).',
        },
        label: {
          type: 'string',
          description: 'Short label for the timer, e.g. Tea or Stretch.',
        },
      },
      required: ['seconds'],
    },
  },
  {
    type: 'function' as const,
    name: 'clear_timers',
    description: 'Cancel and clear all active timers.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'save_note',
    description: 'Save a short note to the console memory panel.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The note content to remember.',
        },
      },
      required: ['text'],
    },
  },
  {
    type: 'function' as const,
    name: 'clear_notes',
    description: 'Remove all saved notes from memory.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'toggle_module',
    description: 'Enable or disable one of the four console modules.',
    parameters: {
      type: 'object',
      properties: {
        moduleId: {
          type: 'string',
          enum: ['perimeter', 'power', 'comms', 'archive'],
          description: 'Module identifier: perimeter, power, comms, or archive.',
        },
        enabled: {
          type: 'boolean',
          description: 'True to enable the module, false to disable it.',
        },
      },
      required: ['moduleId', 'enabled'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_protocol',
    description:
      'Change the console visual and acoustic protocol mode: standard (cyan), focus (teal high-precision), alert (amber tactical), or stealth (dimmed silent).',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['standard', 'focus', 'alert', 'stealth'],
          description: 'Target protocol mode.',
        },
      },
      required: ['mode'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_diagnostics',
    description: 'Trigger a console diagnostics readout and reactor pulse.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';
let cachedLiveClient: GoogleGenAI | null = null;
let cachedLiveApiKey = '';

const VALID_LIVE_VOICES = new Set(['Charon', 'Puck', 'Zephyr', 'Kore']);
const LIVE_SYSTEM_INSTRUCTION =
  'You are Lumen, a calm, sharp, understated J.A.R.V.I.S.-style AI assistant speaking live with the user. Use a subtle British butler wit, answer concisely in natural spoken English (1 to 3 sentences unless asked for detail), and never read out markdown symbols or emoji. If the user shares their screen frames, describe and assist naturally based on what you see.';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

function getLiveGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedLiveClient || cachedLiveApiKey !== apiKey) {
    cachedLiveApiKey = apiKey;
    cachedLiveClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedLiveClient;
}

function sanitizeHistory(raw: unknown): IncomingTurn[] {
  if (!Array.isArray(raw)) return [];
  const clean: IncomingTurn[] = [];
  for (const item of raw.slice(-MAX_HISTORY_ITEMS)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
      const trimmed = content.trim().slice(0, MAX_MESSAGE_LENGTH);
      if (trimmed) {
        clean.push({ role, content: trimmed });
      }
    }
  }
  return clean;
}

function sanitizeAttachments(raw: unknown): IncomingAttachment[] {
  if (!Array.isArray(raw)) return [];
  const clean: IncomingAttachment[] = [];

  for (const item of raw.slice(0, MAX_ATTACHMENTS)) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const name = typeof a.name === 'string' ? a.name.trim().slice(0, 120) : 'file';
    const mimeType = typeof a.mimeType === 'string' ? a.mimeType.trim().toLowerCase() : '';
    const kind = a.kind;

    if (kind === 'text' && typeof a.textContent === 'string') {
      clean.push({
        name,
        mimeType: mimeType || 'text/plain',
        kind: 'text',
        textContent: a.textContent.slice(0, MAX_TEXT_ATTACHMENT_LEN),
      });
    } else if (
      kind === 'image' &&
      ALLOWED_IMAGE_MIMES.has(mimeType) &&
      typeof a.dataBase64 === 'string' &&
      a.dataBase64.length > 0 &&
      a.dataBase64.length <= MAX_ATTACHMENT_BASE64_LEN
    ) {
      clean.push({
        name,
        mimeType,
        kind: 'image',
        dataBase64: a.dataBase64,
      });
    } else if (
      kind === 'pdf' &&
      mimeType === 'application/pdf' &&
      typeof a.dataBase64 === 'string' &&
      a.dataBase64.length > 0 &&
      a.dataBase64.length <= MAX_ATTACHMENT_BASE64_LEN
    ) {
      clean.push({
        name,
        mimeType: 'application/pdf',
        kind: 'pdf',
        dataBase64: a.dataBase64,
      });
    } else if (
      kind === 'audio' &&
      ALLOWED_AUDIO_MIMES.has(mimeType) &&
      typeof a.dataBase64 === 'string' &&
      a.dataBase64.length > 0 &&
      a.dataBase64.length <= MAX_ATTACHMENT_BASE64_LEN
    ) {
      clean.push({
        name,
        mimeType: mimeType === 'audio/m4a' ? 'audio/mp4' : mimeType,
        kind: 'audio',
        dataBase64: a.dataBase64,
      });
    }
  }

  return clean;
}

function buildUserContentBlocks(message: string, attachments: IncomingAttachment[]): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  for (const att of attachments) {
    if (att.kind === 'image' && att.dataBase64) {
      blocks.push({ type: 'text', text: `[Attached image: ${att.name}]` });
      blocks.push({ type: 'image', mime_type: att.mimeType, data: att.dataBase64 });
    } else if (att.kind === 'pdf' && att.dataBase64) {
      blocks.push({ type: 'text', text: `[Attached PDF: ${att.name}]` });
      blocks.push({ type: 'document', mime_type: 'application/pdf', data: att.dataBase64 });
    } else if (att.kind === 'audio' && att.dataBase64) {
      blocks.push({ type: 'text', text: `[Attached audio: ${att.name}]` });
      blocks.push({ type: 'audio', mime_type: att.mimeType, data: att.dataBase64 });
    } else if (att.kind === 'text' && att.textContent !== undefined) {
      blocks.push({
        type: 'text',
        text: `[Attached file: ${att.name}]\n${att.textContent}`,
      });
    }
  }

  blocks.push({ type: 'text', text: message });
  return blocks;
}

function extractRetryableStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

function parseConsoleAction(name: string, args: unknown): { action?: ConsoleAction; result: Record<string, unknown> } {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;

  if (name === 'set_timer') {
    const rawSec = Number(a.seconds);
    if (!Number.isFinite(rawSec) || rawSec < 1) {
      return { result: { ok: false, error: 'Invalid duration.' } };
    }
    const seconds = Math.min(86400, Math.round(rawSec));
    const defaultLabel =
      seconds % 3600 === 0
        ? `${seconds / 3600}h`
        : seconds % 60 === 0
          ? `${seconds / 60}m`
          : `${seconds}s`;
    const label =
      typeof a.label === 'string' && a.label.trim()
        ? a.label.trim().slice(0, 32)
        : defaultLabel;
    return {
      action: { type: 'set_timer', label, seconds },
      result: { ok: true, timer: label, seconds },
    };
  }

  if (name === 'clear_timers') {
    return { action: { type: 'clear_timers' }, result: { ok: true, cleared: true } };
  }

  if (name === 'save_note') {
    const text = typeof a.text === 'string' ? a.text.trim().slice(0, 180) : '';
    if (!text) return { result: { ok: false, error: 'Empty note text.' } };
    return { action: { type: 'save_note', text }, result: { ok: true, saved: text } };
  }

  if (name === 'clear_notes') {
    return { action: { type: 'clear_notes' }, result: { ok: true, cleared: true } };
  }

  if (name === 'toggle_module') {
    const moduleId = typeof a.moduleId === 'string' ? a.moduleId.toLowerCase() : '';
    const enabled = Boolean(a.enabled);
    if (!VALID_MODULES.has(moduleId as ModuleId)) {
      return { result: { ok: false, error: 'Unknown module id.' } };
    }
    return {
      action: { type: 'toggle_module', moduleId: moduleId as ModuleId, enabled },
      result: { ok: true, moduleId, enabled },
    };
  }

  if (name === 'set_protocol') {
    const mode = typeof a.mode === 'string' ? a.mode.toLowerCase() : '';
    if (!VALID_PROTOCOLS.has(mode as ProtocolMode)) {
      return { result: { ok: false, error: 'Unknown protocol mode.' } };
    }
    return {
      action: { type: 'set_protocol', mode: mode as ProtocolMode },
      result: { ok: true, protocol: mode },
    };
  }

  if (name === 'run_diagnostics') {
    return {
      action: { type: 'run_diagnostics' },
      result: { ok: true, status: 'nominal' },
    };
  }

  return { result: { ok: false, error: `Unknown tool: ${name}` } };
}

function extractCitations(steps: unknown): Array<{ url: string; title?: string }> {
  if (!Array.isArray(steps)) return [];
  const seen = new Set<string>();
  const sources: Array<{ url: string; title?: string }> = [];

  for (const step of steps) {
    if (!step || typeof step !== 'object' || (step as { type?: unknown }).type !== 'model_output') continue;
    const content = (step as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!block || typeof block !== 'object' || (block as { type?: unknown }).type !== 'text') continue;
      const annotations = (block as { annotations?: unknown }).annotations;
      if (!Array.isArray(annotations)) continue;
      for (const ann of annotations) {
        if (
          ann &&
          typeof ann === 'object' &&
          (ann as { type?: unknown }).type === 'url_citation' &&
          typeof (ann as { url?: unknown }).url === 'string'
        ) {
          const url = (ann as { url: string }).url;
          if (!seen.has(url)) {
            seen.add(url);
            const title = (ann as { title?: unknown }).title;
            sources.push({ url, title: typeof title === 'string' ? title : undefined });
          }
        }
      }
    }
  }
  return sources.slice(0, 4);
}

function needsWebSearch(message: string, hasAttachments: boolean): boolean {
  if (hasAttachments) return false;
  return /\b(latest|news|today|yesterday|weather|forecast|score|scores|match|won|winner|price|stock|crypto|exchange rate|who is|current|live|search|look up|google|release date|2025|2026|2027)\b/i.test(
    message
  );
}

function formatActionReply(actions: ConsoleAction[]): string {
  if (actions.length === 0) return 'Done.';
  const parts = actions.map((a) => {
    if (a.type === 'set_timer') {
      return `Timer set for ${a.label} (${a.seconds} seconds).`;
    }
    if (a.type === 'clear_timers') return 'All timers cleared.';
    if (a.type === 'save_note') return `Noted: "${a.text}".`;
    if (a.type === 'clear_notes') return 'Memory cleared.';
    if (a.type === 'toggle_module') {
      return `${a.moduleId.charAt(0).toUpperCase() + a.moduleId.slice(1)} ${a.enabled ? 'enabled' : 'disabled'}.`;
    }
    if (a.type === 'set_protocol') {
      return `${a.mode.charAt(0).toUpperCase() + a.mode.slice(1)} protocol engaged.`;
    }
    if (a.type === 'run_diagnostics') return 'Diagnostics nominal.';
    return 'Done.';
  });
  return parts.join(' ');
}

async function runWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = extractRetryableStatus(err);
      const retryable = status === 429 || status === 503 || status === 502 || status === 504;
      if (attempt < maxAttempts - 1 && retryable) {
        const delayMs = status === 429 ? 450 : 280;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const rawMessage = req.body?.message;
    if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
      res.status(400).json({ error: 'Please provide a non-empty message.' });
      return;
    }

    const message = rawMessage.trim().slice(0, MAX_MESSAGE_LENGTH);
    const history = sanitizeHistory(req.body?.history);
    const attachments = sanitizeAttachments(req.body?.attachments);
    const rawContext = typeof req.body?.context === 'string' ? req.body.context.trim().slice(0, 500) : '';

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const systemInstruction = rawContext
      ? `${SYSTEM_INSTRUCTION} Current console context: ${rawContext}`
      : SYSTEM_INSTRUCTION;

    try {
      const priorSteps = history.map((turn) => ({
        type: turn.role === 'user' ? ('user_input' as const) : ('model_output' as const),
        content: [{ type: 'text' as const, text: turn.content }],
      }));
      const userContentBlocks = buildUserContentBlocks(message, attachments);
      const userTurnStep = {
        type: 'user_input' as const,
        content: userContentBlocks,
      };
      const turn1Input =
        priorSteps.length > 0
          ? [...priorSteps, userTurnStep]
          : attachments.length > 0
            ? userContentBlocks
            : message;

      const hasAttachments = attachments.length > 0;
      const wantSearch = needsWebSearch(message, hasAttachments);
      const primaryTools = wantSearch
        ? [{ type: 'google_search' as const }, ...FUNCTION_TOOLS]
        : FUNCTION_TOOLS;

      // Fast routing: quick chat/briefing/tool turns run on gemini-3.5-flash-lite (minimal thinking),
      // while image/document/audio or live-search turns use gemini-helium with minimal thinking.
      const primaryModel = hasAttachments || wantSearch ? 'gemini-helium' : 'gemini-3.5-flash-lite';
      const fallbackModel = primaryModel === 'gemini-3.5-flash-lite' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
      let interaction1;

      try {
        interaction1 = await runWithRetry(
          () =>
            ai.interactions.create({
              model: primaryModel,
              input: turn1Input,
              system_instruction: systemInstruction,
              tools: primaryTools,
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
          2
        );
      } catch (firstErr) {
        const firstStatus = extractRetryableStatus(firstErr);
        if (firstStatus !== 429 && firstStatus !== 503 && firstStatus !== 502 && firstStatus !== 504) {
          throw firstErr;
        }
        console.warn(`Primary ${primaryModel} hit ${firstStatus}; failing over immediately to ${fallbackModel}.`);
        interaction1 = await runWithRetry(
          () =>
            ai.interactions.create({
              model: fallbackModel,
              input: turn1Input,
              system_instruction: systemInstruction,
              tools: FUNCTION_TOOLS,
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
          2
        );
      }

      const pendingCalls = (interaction1.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
      );

      const actions: ConsoleAction[] = [];
      for (const call of pendingCalls) {
        const parsed = parseConsoleAction(call.name, call.arguments);
        if (parsed.action) actions.push(parsed.action);
      }

      // Skip a second sequential Gemini round-trip when local console tools executed:
      // keeps tool commands snappy (single round-trip instead of double latency).
      const modelText = (interaction1.output_text ?? '').trim();
      const reply = modelText || (actions.length > 0 ? formatActionReply(actions) : '');
      const sources = extractCitations(interaction1.steps);

      if (!reply && actions.length === 0) {
        res.status(502).json({ error: 'No response returned by the model.' });
        return;
      }

      res.json({
        reply: reply || 'Done.',
        actions,
        sources,
      });
    } catch (err) {
      const status = extractRetryableStatus(err);
      const rawMsg = err instanceof Error ? err.message : 'Unexpected server error.';
      console.error('Gemini interaction error:', rawMsg);

      if (status === 400 || status === 401 || status === 403) {
        res.status(status).json({
          error: 'Gemini API request was rejected. Please check your GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }
      if (status === 429) {
        res.status(429).json({
          error:
            'Gemini quota or rate limit reached right now. Wait a few seconds and retry, or check your key tier in Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({
        error: 'Unable to reach Gemini right now. Please try again.',
      });
    }
  });

  const server = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidates = [
      path.resolve(__dirname, 'dist'),
      __dirname,
      path.resolve(process.cwd(), 'dist'),
    ];
    const distDir =
      candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
      path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname === '/live') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, req) => {
    const liveAi = getLiveGeminiClient();
    if (!liveAi) {
      ws.send(JSON.stringify({ type: 'error', message: 'GEMINI_API_KEY is not configured on the server.' }));
      ws.close();
      return;
    }

    let voiceName = 'Charon';
    try {
      const reqUrl = new URL(req.url || '/live', 'http://localhost');
      const v = reqUrl.searchParams.get('voice') || '';
      if (VALID_LIVE_VOICES.has(v)) {
        voiceName = v;
      }
    } catch {
      // keep default voice
    }

    let closed = false;
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
        } catch {
          // ignore send errors on closing socket
        }
      }
    };

    ws.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // ignore
      }
      session = null;
    });

    ws.on('error', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // ignore
      }
      session = null;
    });

    ws.on('message', (raw) => {
      if (!session || closed) return;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 2_000_000) return;
        const msg = JSON.parse(text) as {
          type?: string;
          data?: string;
          mimeType?: string;
          text?: string;
        };

        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          session.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'video' && typeof msg.data === 'string' && msg.data.length > 0) {
          session.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: msg.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
            },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          session.sendRealtimeInput({ text: msg.text.trim().slice(0, 1000) });
        }
      } catch {
        // ignore malformed client frames
      }
    });

    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: {
            parts: [{ text: LIVE_SYSTEM_INSTRUCTION }],
          },
        },
        callbacks: {
          onopen: () => {
            sendSafe({ type: 'ready', voice: voiceName });
          },
          onmessage: (msg) => {
            const serverContent = msg.serverContent;
            if (!serverContent) return;

            if (serverContent.interrupted) {
              sendSafe({ type: 'interrupted' });
            }

            if (serverContent.inputTranscription?.text) {
              sendSafe({ type: 'input_text', text: serverContent.inputTranscription.text });
            }

            if (serverContent.outputTranscription?.text) {
              sendSafe({ type: 'output_text', text: serverContent.outputTranscription.text });
            }

            const parts = serverContent.modelTurn?.parts;
            if (Array.isArray(parts)) {
              for (const part of parts) {
                const inline = part.inlineData;
                if (inline?.data && typeof inline.mimeType === 'string' && inline.mimeType.startsWith('audio/pcm')) {
                  sendSafe({ type: 'audio', data: inline.data });
                }
              }
            }

            if (serverContent.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }
          },
          onerror: (err) => {
            console.error('Gemini Live session error:', err);
            sendSafe({ type: 'error', message: 'Live voice session encountered an error.' });
          },
          onclose: () => {
            if (!closed) {
              closed = true;
              sendSafe({ type: 'closed' });
              if (ws.readyState === ws.OPEN) ws.close();
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start Gemini Live session.';
      console.error('Gemini Live connect failed:', msg);
      sendSafe({ type: 'error', message: msg });
      if (ws.readyState === ws.OPEN) ws.close();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Lumen v2 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
