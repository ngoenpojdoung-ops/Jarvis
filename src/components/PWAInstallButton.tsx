import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide once already running as an installed standalone app
  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className="lumen-chip inline-flex items-center gap-1.5 border-lumen-cyan"
      >
        <Download className="h-3 w-3" />
        Install App
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="lumen-chip inline-flex items-center gap-1.5"
      >
        <Download className="h-3 w-3" />
        {isIOS ? 'Install on iOS' : 'Install App'}
      </button>

      {showGuide ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div className="lumen-panel flex w-full max-w-sm flex-col gap-3">
            <h3
              id="pwa-install-title"
              className="font-display text-xs font-semibold tracking-[0.2em] text-lumen-cyan uppercase"
            >
              Install Lumen App
            </h3>
            {isIOS ? (
              <p className="text-[13px] leading-relaxed text-lumen-fg">
                1. Tap the <strong>Share</strong> icon in Safari.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
                <br />
                3. Open Lumen from your home screen in standalone mode.
              </p>
            ) : (
              <p className="text-[13px] leading-relaxed text-lumen-fg">
                Open your browser menu (⋮) on the standalone app URL and choose{' '}
                <strong>Install app</strong> or <strong>Add to Home screen</strong> so Lumen runs
                full-screen like a native app and can deliver system notifications.
              </p>
            )}
            <p className="text-[11px] text-lumen-dim">
              Note: Inside the preview frame, browsers hide the automatic install prompt until you
              open the direct app URL in its own tab.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="lumen-chip px-3 py-1.5 text-[10px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
