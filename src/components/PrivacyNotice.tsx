import React, { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';

const PRIVACY_NOTICE_KEY = 'brintol_privacy_notice_ack';

interface PrivacyNoticeProps {
  onOpenPrivacy: () => void;
}

export function PrivacyNotice({ onOpenPrivacy }: PrivacyNoticeProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PRIVACY_NOTICE_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) {
    return null;
  }

  const handleAcknowledge = () => {
    try {
      localStorage.setItem(PRIVACY_NOTICE_KEY, '1');
    } catch {
      // Ignore storage errors in restricted browsers
    }
    setDismissed(true);
  };

  return (
    <aside
      aria-label="Privacy notice"
      className="fixed bottom-[68px] md:bottom-4 inset-x-3 sm:inset-x-auto sm:right-5 sm:max-w-md z-30 bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl p-4 shadow-[0_14px_34px_-12px_rgba(35,17,8,0.28)]"
    >
      <div className="flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[#B85312] shrink-0 mt-0.5" />
        <div className="space-y-2.5 min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-bold text-[#231108]">Your Privacy on Brintol</p>
            <button
              type="button"
              onClick={handleAcknowledge}
              aria-label="Dismiss privacy notice"
              className="p-0.5 text-[#7A6252] hover:text-[#231108] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-[#4A3527] leading-relaxed">
            We only use essential browser storage for your bag, currency, and delivery country — no
            ad trackers and no selling personal data. Account and shipping details are used only to
            fulfill your orders.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAcknowledge}
              className="px-3.5 py-2 min-h-[36px] bg-[#4A2310] hover:bg-[#341608] text-white text-xs font-semibold rounded-[4px] transition-colors cursor-pointer"
            >
              Got it
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenPrivacy();
              }}
              className="px-3 py-2 min-h-[36px] text-xs font-semibold text-[#B85312] hover:text-[#8E3E0B] underline underline-offset-4 transition-colors cursor-pointer"
            >
              Read Privacy Policy
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
