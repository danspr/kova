import React, {useState} from 'react';
import {Download, Share, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{compact?: boolean}> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`flex items-center justify-center gap-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors min-h-[44px] whitespace-nowrap shrink-0 ${
          compact ? 'px-3 text-xs' : 'w-full px-4 py-2 text-sm'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install Kova</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50 hover:text-slate-900 transition-colors min-h-[44px] whitespace-nowrap shrink-0 ${
          compact ? 'px-3 text-xs' : 'w-full px-4 py-2 text-sm'
        }`}
      >
        <Smartphone className="w-4 h-4 shrink-0 text-teal-700" />
        <span>{isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="pwa-install-title" className="text-lg font-semibold text-slate-900">
                  Install Kova on Your Device
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Launch Kova directly from your home screen with offline access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-5 space-y-3 text-sm text-slate-700 border-t border-slate-100 pt-4">
                <li className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700">01.</span>
                  <span>
                    Tap the <strong className="inline-flex items-center gap-1 font-semibold">Share <Share className="w-3.5 h-3.5" /></strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700">02.</span>
                  <span>Scroll down and choose <strong>Add to Home Screen</strong>.</span>
                </li>
                <li className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700">03.</span>
                  <span>Tap <strong>Add</strong> in the top-right corner.</span>
                </li>
              </ol>
            ) : (
              <ol className="mt-5 space-y-3 text-sm text-slate-700 border-t border-slate-100 pt-4">
                <li className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700">01.</span>
                  <span>Open your browser menu (or address bar install icon).</span>
                </li>
                <li className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700">02.</span>
                  <span>Select <strong>Install Kova</strong> or <strong>Add to Home Screen</strong>.</span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full min-h-[44px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
