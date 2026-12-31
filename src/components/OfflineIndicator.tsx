import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:right-auto z-50 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-[#2E1609] border border-[#E8C79B]/40 text-xs font-medium text-[#FAF5EE] shadow-xl"
    >
      <WifiOff className="w-4 h-4 text-[#F2B880] shrink-0" />
      <span>Offline Mode — Showing cached catalog data.</span>
    </div>
  );
}
