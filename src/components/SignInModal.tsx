import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, ArrowRight, ShoppingBag, X } from 'lucide-react';
import { AccountVerificationGate } from './AccountVerificationGate';
import { useMarketplaceAuth } from './FirebaseProvider';

interface SignInModalProps {
  isOpen: boolean;
  reason?: string | null;
  onClose: () => void;
  onReady?: () => void;
  onOpenPrivacyPolicy?: () => void;
}

export function SignInModal({
  isOpen,
  reason,
  onClose,
  onReady,
  onOpenPrivacyPolicy,
}: SignInModalProps) {
  const { firebaseUser, isAccountVerified, profileLoading, authBusy, authError, signInWithGoogle } =
    useMarketplaceAuth();

  useEffect(() => {
    if (isOpen && firebaseUser && isAccountVerified && !profileLoading) {
      onReady?.();
    }
  }, [isOpen, firebaseUser, isAccountVerified, profileLoading, onReady]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="signin-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 bg-[#231108]/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Sign in to Brintol"
        >
          <motion.div
            key="signin-modal-card"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-md bg-[#FFFDF9] border border-[#DFD3C3] rounded-xl shadow-2xl overflow-hidden my-auto"
          >
            <div className="bg-[#4A2310] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/assets/aistudio/Gemini_Generated_Image_b653f804e8da110d_b3b4c31f.jpeg"
                  alt="Brintol logo"
                  className="w-9 h-9 rounded-md object-cover border border-[#E8C79B]/40 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-base font-bold tracking-tight truncate">
                    {firebaseUser ? 'Verify your account' : 'Sign in to Brintol'}
                  </p>
                  {reason && (
                    <p className="text-xs text-[#F0DFC8] mt-0.5 truncate">{reason}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sign in dialog"
                className="p-1.5 rounded-[4px] text-[#F0DFC8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!firebaseUser ? (
              <div className="p-6 space-y-5">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-lg text-[#B85312] shrink-0">
                    <ShoppingBag className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-[#231108]">
                      Browse freely. Sign in to buy.
                    </h2>
                    <p className="text-sm text-[#624B3B] leading-relaxed">
                      Sign in with your Google / Gmail account to complete your purchase, save delivery details, and track your order.
                    </p>
                  </div>
                </div>

                {authError && (
                  <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] rounded-lg text-xs text-[#991B1B] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signInWithGoogle()}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] hover:bg-[#A0460E] text-white text-sm font-semibold rounded-[4px] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <span>{authBusy ? 'Signing in...' : 'Continue with Google / Gmail'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-full py-2 text-xs font-medium text-[#624B3B] hover:text-[#231108] transition-colors cursor-pointer"
                >
                  Keep browsing without signing in
                </button>

                <p className="pt-2 border-t border-[#EAE0D3] text-[11px] text-[#624B3B] text-center leading-relaxed">
                  Google Sign-In shares only your name and email — we never see your password or
                  sell your data.{' '}
                  {onOpenPrivacyPolicy && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPrivacyPolicy();
                      }}
                      className="text-[#B85312] underline underline-offset-2 font-medium cursor-pointer"
                    >
                      Privacy Policy
                    </button>
                  )}
                </p>
              </div>
            ) : profileLoading ? (
              <div className="p-8 text-center space-y-3">
                <div className="h-1 w-40 mx-auto bg-[#E8DDD0] rounded-full overflow-hidden">
                  <div className="h-full w-1/2 bg-[#B85312] rounded-full animate-loading-shimmer" />
                </div>
                <p className="text-xs text-[#624B3B]">Loading your account...</p>
              </div>
            ) : (
              <AccountVerificationGate embedded onCancel={onClose} />
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
