import { useEffect, useState } from 'react';

interface ProductVisualProps {
  imageUrl: string;
  visualVariant: string;
  title: string;
  category: string;
  className?: string;
}

export function ProductVisual({
  imageUrl,
  visualVariant,
  title,
  category,
  className = 'w-full h-full object-cover',
}: ProductVisualProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  if (imageUrl && !imgFailed) {
    return (
      <img
        src={imageUrl}
        alt={title}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={className}
      />
    );
  }

  return (
    <div
      className="w-full h-full bg-[#161F3D] flex flex-col items-center justify-center p-6 select-none relative overflow-hidden"
      role="img"
      aria-label={title}
    >
      <div className="w-28 h-28 flex items-center justify-center text-[#F5F3EE]">
        {visualVariant === 'speaker' ? (
          <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth="2.2">
            <rect x="22" y="16" width="76" height="88" rx="10" fill="#1D274B" stroke="#F5F3EE" />
            <circle cx="60" cy="46" r="14" stroke="#F5F3EE" />
            <circle cx="60" cy="46" r="5" fill="#6EE7B7" stroke="none" />
            <circle cx="60" cy="78" r="20" stroke="#F5F3EE" />
            <circle cx="60" cy="78" r="8" stroke="#6EE7B7" />
          </svg>
        ) : visualVariant === 'pen' ? (
          <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M26 94 L40 72 L86 26 L94 34 L48 80 Z" fill="#6EE7B7" stroke="#F5F3EE" />
            <path d="M26 94 L33 83 L37 87 Z" fill="#F5F3EE" />
            <line x1="72" y1="40" x2="80" y2="48" stroke="#0B1020" />
            <line x1="20" y1="100" x2="100" y2="100" stroke="#8E8B84" strokeDasharray="3 3" />
          </svg>
        ) : visualVariant === 'textile' ? (
          <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="20" y="28" width="80" height="64" rx="6" fill="#1D274B" stroke="#F5F3EE" />
            <path d="M20 44 H100 M20 60 H100 M20 76 H100" stroke="#6EE7B7" strokeOpacity="0.65" />
            <path d="M36 28 V92 M52 28 V92 M68 28 V92 M84 28 V92" stroke="#F5F3EE" strokeOpacity="0.35" />
          </svg>
        ) : (
          <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" stroke="currentColor" strokeWidth="2.2">
            <circle cx="60" cy="60" r="36" fill="#1D274B" stroke="#F5F3EE" />
            <path d="M36 60 H84 M60 24 C74 38 74 82 60 96 M60 24 C46 38 46 82 60 96" stroke="#6EE7B7" />
          </svg>
        )}
      </div>
      <span className="mt-3 text-[11px] tracking-[0.14em] uppercase text-[#B8B5AE] font-medium text-center">
        {category}
      </span>
    </div>
  );
}
