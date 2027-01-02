import { useState } from 'react';
import { Download, Monitor, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'secondary' | 'card' | 'footer';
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
        <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[#B85312]">
              Android & Desktop App
            </p>
            <h3 className="text-lg font-bold text-[#231108]">
              Install Brintol on your phone or computer
            </h3>
            <p className="text-xs text-[#624B3B] leading-relaxed max-w-xl">
              Launch full-screen without browser bars, browse cached catalog items offline, and upload product photos straight from your device.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleAction()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-[4px] hover:bg-[#A0460E] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{isInstallable ? 'Install Now' : 'Install on Android / Desktop'}</span>
          </button>
        </div>
      ) : variant === 'footer' ? (
        <button
          type="button"
          onClick={() => void handleAction()}
          className="inline-flex items-center gap-2 text-xs text-[#F0DFC8] underline underline-offset-4 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleAction()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-[#FFFDF9] border border-[#D4C5B2] text-[#231108] text-xs font-medium rounded-[4px] hover:border-[#B85312] hover:text-[#B85312] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#B85312]" />
          <span>{label}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-[#231108]/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Brintol App"
        >
          <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-t-2xl sm:rounded-xl w-full max-w-md p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#B85312]">
                  Cross-Platform Install
                </p>
                <h3 className="mt-1 text-xl font-bold text-[#231108]">
                  Install Brintol App
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#624B3B] hover:text-[#231108] rounded-lg hover:bg-[#F5EFE6] cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#4A3527]">
              <div
                className={`p-4 rounded-lg bg-[#F5EFE6] border ${
                  platform === 'android' ? 'border-[#B85312]' : 'border-[#DFD3C3]'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-[#231108]">
                  <Smartphone className="w-4 h-4 text-[#B85312]" />
                  <span>Android (Chrome / Edge / Samsung Internet)</span>
                </div>
                <p className="mt-1.5 text-xs text-[#624B3B] leading-relaxed">
                  1. Open this site directly in Chrome on Android (outside any preview frame).
                  <br />
                  2. Tap the <strong className="text-[#231108]">Menu (⋮)</strong> icon and select{' '}
                  <strong className="text-[#231108]">Install app</strong> or{' '}
                  <strong className="text-[#231108]">Add to Home screen</strong>.
                </p>
              </div>

              <div
                className={`p-4 rounded-lg bg-[#F5EFE6] border ${
                  platform === 'desktop' ? 'border-[#B85312]' : 'border-[#DFD3C3]'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-[#231108]">
                  <Monitor className="w-4 h-4 text-[#B85312]" />
                  <span>Desktop (Windows, macOS, Linux)</span>
                </div>
                <p className="mt-1.5 text-xs text-[#624B3B] leading-relaxed">
                  1. Open the app URL in Chrome or Microsoft Edge.
                  <br />
                  2. Click the <strong className="text-[#231108]">Install</strong> icon on the right side of the address bar, or open{' '}
                  <strong className="text-[#231108]">Menu → Cast, save, and share → Install page as app</strong>.
                </p>
              </div>

              {platform === 'ios' && (
                <div className="p-4 rounded-lg bg-[#F5EFE6] border border-[#B85312]">
                  <div className="flex items-center gap-2 font-semibold text-[#231108]">
                    <Smartphone className="w-4 h-4 text-[#B85312]" />
                    <span>iPhone & iPad (Safari)</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#624B3B] leading-relaxed">
                    1. Tap the <strong className="text-[#231108]">Share</strong> icon in Safari.
                    <br />
                    2. Scroll down and tap <strong className="text-[#231108]">Add to Home Screen</strong>.
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-3 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-[4px] hover:bg-[#A0460E] transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
