import { useState } from 'react';
import { Download, Monitor, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'secondary' | 'card';
  label?: string;
}

export function PWAInstallButton({
  variant = 'secondary',
  label = 'Install App',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, platform, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'card' ? (
        <div className="bg-[#121933] border border-white/10 rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-[0.14em] text-[#86EFAC]">
              Android & Desktop App
            </p>
            <h3 className="text-lg font-semibold text-[#F5F3EE]">
              Install Meridian on your phone or computer
            </h3>
            <p className="text-xs text-[#B8B5AE] leading-relaxed max-w-xl">
              Launch full-screen without browser bars, browse cached catalog items offline, and upload product photos straight from your Android camera or desktop files.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleAction()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{isInstallable ? 'Install Now' : 'Install on Android / Desktop'}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void handleAction()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-[#121933] border border-white/15 text-[#F5F3EE] text-xs font-medium rounded-xl hover:border-[#6EE7B7] hover:text-[#86EFAC] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#86EFAC]" />
          <span>{label}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Meridian App"
        >
          <div className="bg-[#121933] border border-white/10 rounded-t-3xl sm:rounded-3xl w-full max-w-md p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.85)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.14em] text-[#86EFAC]">
                  Cross-Platform Install
                </p>
                <h3 className="mt-1 text-xl font-semibold text-[#F5F3EE]">
                  Install Meridian App
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#B8B5AE] hover:text-[#F5F3EE] rounded-xl hover:bg-white/5 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#D8D4CC]">
              <div
                className={`p-4 rounded-2xl bg-[#0B1020] border ${
                  platform === 'android' ? 'border-[#6EE7B7]/60' : 'border-white/10'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-[#F5F3EE]">
                  <Smartphone className="w-4 h-4 text-[#86EFAC]" />
                  <span>Android (Chrome / Edge / Samsung Internet)</span>
                </div>
                <p className="mt-1.5 text-xs text-[#B8B5AE] leading-relaxed">
                  1. Open this site directly in Chrome on Android (outside any preview frame).
                  <br />
                  2. Tap the <strong className="text-[#F5F3EE]">Menu (⋮)</strong> icon and select{' '}
                  <strong className="text-[#F5F3EE]">Install app</strong> or{' '}
                  <strong className="text-[#F5F3EE]">Add to Home screen</strong>.
                </p>
              </div>

              <div
                className={`p-4 rounded-2xl bg-[#0B1020] border ${
                  platform === 'desktop' ? 'border-[#6EE7B7]/60' : 'border-white/10'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-[#F5F3EE]">
                  <Monitor className="w-4 h-4 text-[#86EFAC]" />
                  <span>Desktop (Windows, macOS, Linux)</span>
                </div>
                <p className="mt-1.5 text-xs text-[#B8B5AE] leading-relaxed">
                  1. Open the app URL in Chrome or Microsoft Edge.
                  <br />
                  2. Click the <strong className="text-[#F5F3EE]">Install</strong> icon on the right side of the address bar, or open{' '}
                  <strong className="text-[#F5F3EE]">Menu → Cast, save, and share → Install page as app</strong>.
                </p>
              </div>

              {platform === 'ios' && (
                <div className="p-4 rounded-2xl bg-[#0B1020] border border-[#6EE7B7]/60">
                  <div className="flex items-center gap-2 font-semibold text-[#F5F3EE]">
                    <Smartphone className="w-4 h-4 text-[#86EFAC]" />
                    <span>iPhone & iPad (Safari)</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#B8B5AE] leading-relaxed">
                    1. Tap the <strong className="text-[#F5F3EE]">Share</strong> icon in Safari.
                    <br />
                    2. Scroll down and tap <strong className="text-[#F5F3EE]">Add to Home Screen</strong>.
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
