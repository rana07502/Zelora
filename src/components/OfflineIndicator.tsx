import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:right-auto z-50 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#17203F] border border-[#6EE7B7]/50 text-xs font-medium text-[#F5F3EE] shadow-[0_16px_40px_-10px_rgba(0,0,0,0.75)]"
    >
      <WifiOff className="w-4 h-4 text-[#86EFAC] shrink-0" />
      <span>Offline Mode — Showing cached catalog data.</span>
    </div>
  );
}
