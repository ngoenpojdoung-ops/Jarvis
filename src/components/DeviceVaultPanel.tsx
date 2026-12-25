import { useRef, useState } from 'react';
import type { DeviceStatus, VaultFile } from '../types/lumen';

interface DeviceVaultPanelProps {
  files: VaultFile[];
  deviceStatus: DeviceStatus;
  powered: boolean;
  screenSharing: boolean;
  screenVideoRef: React.RefObject<HTMLVideoElement | null>;
  onAddFiles: (files: FileList | File[]) => void;
  onToggleAttach: (id: string) => void;
  onRemoveFile: (id: string) => void;
  onClearFiles: () => void;
  onToggleScreenShare: () => void;
  onCaptureScreen: () => void;
  onAskScreen: () => void;
  onOpenFolder: () => void;
  onPasteClipboard: () => void;
  onRequestLocation: () => void;
  onExportNotes: () => void;
  onQuickAnalyze: (file: VaultFile) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DeviceVaultPanel({
  files,
  deviceStatus,
  powered,
  screenSharing,
  screenVideoRef,
  onAddFiles,
  onToggleAttach,
  onRemoveFile,
  onClearFiles,
  onToggleScreenShare,
  onCaptureScreen,
  onAskScreen,
  onOpenFolder,
  onPasteClipboard,
  onRequestLocation,
  onExportNotes,
  onQuickAnalyze,
}: DeviceVaultPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const attachedCount = files.filter((f) => f.attached).length;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!powered) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  return (
    <section
      aria-label="Device link and shared files"
      onDragOver={(e) => {
        e.preventDefault();
        if (powered) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`lumen-panel lumen-dimmable flex flex-col gap-3 transition-[opacity,filter,border-color] duration-300 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      } ${dragging ? 'border-lumen-cyan shadow-[0_0_16px_rgba(var(--accent-rgb),0.28)]' : ''}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 flex items-baseline gap-2.5 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          <span>Device Link &amp; Files</span>
          <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case tabular-nums">
            {files.length} shared · {attachedCount} attached
          </em>
        </h2>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-lumen-dim tabular-nums">
          <span>
            Net{' '}
            <b className="font-medium text-lumen-fg">
              {deviceStatus.online ? deviceStatus.connectionType || 'Online' : 'Offline'}
              {deviceStatus.online && deviceStatus.downlinkMbps
                ? ` · ${deviceStatus.downlinkMbps} Mb/s`
                : ''}
            </b>
          </span>
          {typeof deviceStatus.batteryPct === 'number' ? (
            <span>
              Battery{' '}
              <b className="font-medium text-lumen-fg">
                {Math.round(deviceStatus.batteryPct)}%
                {deviceStatus.batteryCharging ? ' chg' : ''}
              </b>
            </span>
          ) : null}
          {deviceStatus.locationLabel ? (
            <span>
              Loc <b className="font-medium text-lumen-cyan">{deviceStatus.locationLabel}</b>
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf,audio/*,.txt,.md,.csv,.json,.js,.ts,.tsx,.py,.html,.css,.xml,.log,.yaml,.yml"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="lumen-chip"
        >
          Add Files
        </button>

        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          className="lumen-chip"
        >
          Camera
        </button>

        <button
          type="button"
          aria-pressed={screenSharing}
          onClick={onToggleScreenShare}
          className="lumen-chip"
        >
          {screenSharing ? 'Stop Screen' : 'Share Screen'}
        </button>

        <button
          type="button"
          onClick={onOpenFolder}
          className="lumen-chip"
        >
          Folder
        </button>

        <button
          type="button"
          onClick={onPasteClipboard}
          className="lumen-chip"
        >
          Paste Clipboard
        </button>

        <button
          type="button"
          onClick={onRequestLocation}
          className="lumen-chip"
        >
          Location
        </button>

        <button
          type="button"
          onClick={onExportNotes}
          className="lumen-chip"
        >
          Export Notes
        </button>

        {files.length > 0 ? (
          <button
            type="button"
            onClick={onClearFiles}
            className="lumen-chip sm:ml-auto"
          >
            Clear All
          </button>
        ) : null}
      </div>

      <div
        className={`flex flex-wrap items-center gap-3 border border-lumen-cyan/60 bg-lumen-bg/65 p-2.5 ${
          screenSharing ? '' : 'hidden'
        }`}
      >
        <video
          ref={screenVideoRef}
          muted
          playsInline
          autoPlay
          className="h-20 w-36 shrink-0 border border-lumen-line bg-black object-contain"
        />
        <div className="min-w-[160px] flex-1">
          <div className="font-display text-xs font-medium tracking-[0.14em] text-lumen-cyan uppercase">
            Live Screen Feed
          </div>
          <p className="mt-0.5 text-[11px] text-lumen-dim">
            Ask &quot;what&apos;s on my screen?&quot; or tap Ask Screen to inspect the current frame.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={onCaptureScreen} className="lumen-chip px-2.5 py-1.5 text-[10px]">
              Snap Frame
            </button>
            <button type="button" onClick={onAskScreen} className="lumen-chip px-2.5 py-1.5 text-[10px]">
              Ask Screen
            </button>
          </div>
        </div>
      </div>

      {files.length === 0 && !screenSharing ? (
        <div className="border border-dashed border-lumen-line bg-lumen-bg/45 px-3 py-2.5 text-center text-xs text-lumen-dim">
          Drop files here or use Add Files / Camera to share photos, PDFs, audio, or text with Lumen.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {files.map((file) => (
            <li
              key={file.id}
              className={`flex items-center gap-2.5 border px-2.5 py-2 text-xs transition-colors ${
                file.attached
                  ? 'border-lumen-cyan bg-lumen-panel-2'
                  : 'border-lumen-line bg-lumen-bg/50 opacity-75'
              }`}
            >
              {file.kind === 'image' && file.previewUrl ? (
                <img
                  src={file.previewUrl}
                  alt={file.name}
                  className="h-9 w-9 shrink-0 border border-lumen-line object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-lumen-line bg-lumen-bg font-display text-[10px] font-medium text-lumen-cyan uppercase">
                  {file.kind}
                </span>
              )}

              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-lumen-fg" title={file.name}>
                  {file.name}
                </div>
                <div className="text-[11px] text-lumen-dim tabular-nums">
                  {formatBytes(file.size)} · {file.attached ? 'Attached' : 'Stored'}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  aria-pressed={file.attached}
                  onClick={() => onToggleAttach(file.id)}
                  className="lumen-chip px-2 py-1 text-[10px]"
                  title={file.attached ? 'Detach from next message' : 'Attach to next message'}
                >
                  {file.attached ? 'On' : 'Use'}
                </button>
                <button
                  type="button"
                  onClick={() => onQuickAnalyze(file)}
                  className="lumen-chip px-2 py-1 text-[10px]"
                  title="Analyze file with Lumen"
                >
                  Read
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveFile(file.id)}
                  aria-label={`Remove ${file.name}`}
                  className="lumen-chip px-2 py-1 text-[10px]"
                >
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
