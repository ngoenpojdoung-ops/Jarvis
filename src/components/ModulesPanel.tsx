import type { ModuleConfig } from '../types/lumen';

interface ModulesPanelProps {
  modules: ModuleConfig[];
  notes: string[];
  powered: boolean;
  onToggleModule: (id: string) => void;
  onDeleteNote: (index: number) => void;
}

export function ModulesPanel({
  modules,
  notes,
  powered,
  onToggleModule,
  onDeleteNote,
}: ModulesPanelProps) {
  const activeCount = modules.filter((m) => m.enabled).length;

  return (
    <section
      aria-label="Modules and notes"
      className={`lumen-dimmable flex min-w-0 flex-col gap-3.5 transition-[opacity,filter] duration-500 ${
        powered ? 'opacity-100' : 'pointer-events-none opacity-25 grayscale'
      }`}
    >
      <div className="lumen-panel">
        <h2 className="mb-2.5 flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          <span>Modules</span>
          <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case tabular-nums">
            {activeCount} of {modules.length} active
          </em>
        </h2>

        {modules.map((mod, idx) => (
          <div
            key={mod.id}
            className={`grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 py-2.5 ${
              idx > 0 ? 'border-t border-dashed border-lumen-line' : 'pt-0'
            }`}
          >
            <span className="font-display text-sm font-medium leading-snug tracking-[0.06em] text-lumen-fg">
              {mod.name}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={mod.enabled}
              aria-label={`Toggle ${mod.name}`}
              onClick={() => onToggleModule(mod.id)}
              className="lumen-switch row-span-2"
            />
            <span className="text-[11px] text-lumen-dim">{mod.sub}</span>
          </div>
        ))}
      </div>

      <div className="lumen-panel">
        <h2 className="mb-2.5 flex items-baseline justify-between gap-2 font-display text-[11px] font-medium leading-none tracking-[0.22em] text-lumen-cyan uppercase">
          <span>Notes / Memory</span>
          <em className="font-mono text-[10px] font-normal not-italic tracking-[0.08em] text-lumen-dim normal-case tabular-nums">
            {notes.length} saved
          </em>
        </h2>

        <ul className="lumen-scroll flex max-h-[150px] flex-col gap-1.5 overflow-y-auto">
          {notes.length === 0 ? (
            <li className="flex items-center justify-center border border-dashed border-lumen-line bg-lumen-bg/45 px-2.5 py-2 text-xs text-lumen-dim">
              Say &quot;note: ...&quot; to save
            </li>
          ) : (
            notes.map((note, idx) => (
              <li
                key={`${idx}-${note.slice(0, 12)}`}
                className="flex items-center justify-between gap-2 border border-lumen-line bg-lumen-bg/45 px-2.5 py-1.5 text-xs"
              >
                <span className="min-w-0 break-words text-lumen-fg">{note}</span>
                <button
                  type="button"
                  onClick={() => onDeleteNote(idx)}
                  aria-label="Delete note"
                  className="lumen-chip px-2 py-1 text-[10px]"
                >
                  ×
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </section>
  );
}
