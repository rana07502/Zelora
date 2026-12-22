import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MessageSquare,
  MessagesSquare,
  Package,
  PauseCircle,
  PlayCircle,
  PlusSquare,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  hashCreatorPasscode,
  MIN_CREATOR_PASSCODE_LENGTH,
  validatePasscodeInput,
} from '../lib/passcode';
import type {
  AdminGrant,
  CreatorPasscodeConfig,
  CreatorStudioStatus,
} from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';

export type CreatorAdminShortcutView =
  | 'shop'
  | 'overview'
  | 'orders'
  | 'vendor'
  | 'messages'
  | 'feedback'
  | 'account';

interface CreatorStudioViewProps {
  onNavigate: (view: CreatorAdminShortcutView) => void;
}

const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_SECONDS = 15;

export function CreatorStudioView({ onNavigate }: CreatorStudioViewProps) {
  const {
    firebaseUser,
    isPrimaryOwner,
    hasPasscodeAdminGrant,
    isAdmin,
    authBusy,
    authError,
    signInWithGoogle,
    refreshUserWallet,
  } = useMarketplaceAuth();

  // Primary owner state
  const [passcodeConfig, setPasscodeConfig] = useState<CreatorPasscodeConfig | null>(null);
  const [ownerAdmins, setOwnerAdmins] = useState<AdminGrant[]>([]);
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [passcodeEnabled, setPasscodeEnabled] = useState(true);
  const [showNewPasscode, setShowNewPasscode] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [ownerFeedback, setOwnerFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Member / passcode unlock state
  const [studioStatus, setStudioStatus] = useState<CreatorStudioStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [entryPasscode, setEntryPasscode] = useState('');
  const [showEntryPasscode, setShowEntryPasscode] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockFeedback, setUnlockFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntilMs, setCooldownUntilMs] = useState<number | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [stepDownBusy, setStepDownBusy] = useState(false);

  const loadOwnerStudioData = useCallback(async () => {
    if (!firebaseUser || !isPrimaryOwner) return;
    setOwnerLoading(true);
    try {
      const configSnap = await getDoc(doc(db, 'creatorStudio', 'passcodeConfig'));
      if (configSnap.exists()) {
        const cfg = configSnap.data() as CreatorPasscodeConfig;
        setPasscodeConfig(cfg);
        setPasscodeEnabled(cfg.enabled);
      } else {
        setPasscodeConfig(null);
        setPasscodeEnabled(true);
      }

      const adminsSnap = await getDocs(
        query(collection(db, 'admins'), orderBy('createdAt', 'desc'), limit(50))
      );
      setOwnerAdmins(
        adminsSnap.docs.map((d) => ({
          ...(d.data() as AdminGrant),
          uid: d.id,
        }))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'creatorStudio/passcodeConfig');
    } finally {
      setOwnerLoading(false);
    }
  }, [firebaseUser, isPrimaryOwner]);

  const loadMemberStatus = useCallback(async () => {
    if (!firebaseUser) return;
    setStatusLoading(true);
    try {
      const statusSnap = await getDoc(doc(db, 'creatorStudio', 'status'));
      if (statusSnap.exists()) {
        setStudioStatus(statusSnap.data() as CreatorStudioStatus);
      } else {
        setStudioStatus(null);
      }
    } catch (error) {
      console.warn('Could not read Creator Studio status:', error);
      setStudioStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (!firebaseUser) return;
    if (isPrimaryOwner) {
      void loadOwnerStudioData();
    } else {
      void loadMemberStatus();
    }
  }, [firebaseUser, isPrimaryOwner, loadOwnerStudioData, loadMemberStatus]);

  useEffect(() => {
    if (!cooldownUntilMs) {
      setCooldownLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((cooldownUntilMs - Date.now()) / 1000));
      setCooldownLeft(remaining);
      if (remaining <= 0) {
        setCooldownUntilMs(null);
        setFailedAttempts(0);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntilMs]);

  if (!firebaseUser) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#121933] border border-white/10 rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <KeyRound className="w-7 h-7 text-[#86EFAC]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#F5F3EE]">Creator Studio</h1>
          <p className="mt-2 text-sm text-[#B8B5AE] leading-relaxed">
            Sign in with your verified Google account to enter the store passcode and unlock full admin controls, or manage your master passcode as the primary store owner.
          </p>
          {authError && (
            <p className="mt-4 text-xs text-[#BBF7D0] bg-[#14532D]/40 px-3.5 py-2.5 border border-[#6EE7B7]/40 rounded-xl">
              {authError}
            </p>
          )}
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void signInWithGoogle()}
            className="mt-6 px-6 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
          >
            {authBusy ? 'Signing in...' : 'Sign in with Google'}
          </button>
        </div>
      </section>
    );
  }

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setOwnerFeedback(null);

    const validated = validatePasscodeInput(newPasscode);
    if (validated.ok === false) {
      setOwnerFeedback({ type: 'error', text: validated.error });
      return;
    }
    if (validated.normalized !== confirmPasscode.trim()) {
      setOwnerFeedback({ type: 'error', text: 'Passcodes do not match. Please re-enter both fields.' });
      return;
    }

    setOwnerBusy(true);
    try {
      const passcodeHash = await hashCreatorPasscode(validated.normalized);
      const batch = writeBatch(db);
      const configRef = doc(db, 'creatorStudio', 'passcodeConfig');
      const statusRef = doc(db, 'creatorStudio', 'status');

      if (passcodeConfig) {
        batch.update(configRef, {
          passcodeHash,
          enabled: passcodeEnabled,
          updatedByUid: firebaseUser.uid,
          updatedByEmail: firebaseUser.email || 'ranawasif0039@gmail.com',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(configRef, {
          passcodeHash,
          enabled: passcodeEnabled,
          updatedByUid: firebaseUser.uid,
          updatedByEmail: firebaseUser.email || 'ranawasif0039@gmail.com',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(statusRef, {
        passcodeEnabled,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setNewPasscode('');
      setConfirmPasscode('');
      await loadOwnerStudioData();
      setOwnerFeedback({
        type: 'success',
        text: passcodeEnabled
          ? 'Creator passcode saved and enabled. Anyone who enters this passcode in Creator Studio becomes an admin.'
          : 'Creator passcode saved in paused mode. Enable it whenever you are ready to share admin access.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'creatorStudio/passcodeConfig');
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleTogglePasscodeEnabled = async () => {
    if (!passcodeConfig) return;
    setOwnerFeedback(null);
    setOwnerBusy(true);
    const nextEnabled = !passcodeConfig.enabled;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'creatorStudio', 'passcodeConfig'), {
        passcodeHash: passcodeConfig.passcodeHash,
        enabled: nextEnabled,
        updatedByUid: firebaseUser.uid,
        updatedByEmail: firebaseUser.email || 'ranawasif0039@gmail.com',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'creatorStudio', 'status'), {
        passcodeEnabled: nextEnabled,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await loadOwnerStudioData();
      setOwnerFeedback({
        type: 'success',
        text: nextEnabled
          ? 'Passcode unlock is now active for verified users.'
          : 'Passcode unlock is paused. New users cannot unlock admin access until re-enabled.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'creatorStudio/passcodeConfig');
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleRevokeAdmin = async (adminUid: string) => {
    setOwnerFeedback(null);
    setOwnerBusy(true);
    try {
      await deleteDoc(doc(db, 'admins', adminUid));
      setOwnerAdmins((prev) => prev.filter((item) => item.uid !== adminUid));
      setOwnerFeedback({
        type: 'success',
        text: 'Admin access revoked. That account immediately returns to standard buyer permissions.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `admins/${adminUid}`);
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleRevokeAllAdmins = async () => {
    if (ownerAdmins.length === 0) return;
    setOwnerFeedback(null);
    setOwnerBusy(true);
    try {
      const batch = writeBatch(db);
      ownerAdmins.forEach((admin) => {
        batch.delete(doc(db, 'admins', admin.uid));
      });
      await batch.commit();
      setOwnerAdmins([]);
      setOwnerFeedback({
        type: 'success',
        text: 'All passcode-unlocked admin grants have been revoked.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'admins');
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleUnlockWithPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockFeedback(null);

    if (cooldownLeft > 0) {
      setUnlockFeedback({
        type: 'error',
        text: `Too many failed attempts. Please wait ${cooldownLeft} seconds before trying again.`,
      });
      return;
    }

    const validated = validatePasscodeInput(entryPasscode);
    if (validated.ok === false) {
      setUnlockFeedback({ type: 'error', text: validated.error });
      return;
    }

    setUnlockBusy(true);
    try {
      const digest = await hashCreatorPasscode(validated.normalized);
      const displayName = (
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Admin'
      )
        .trim()
        .slice(0, 100);
      const email = (firebaseUser.email || 'admin@meridian.exchange').trim().slice(0, 160);

      await setDoc(doc(db, 'admins', firebaseUser.uid), {
        uid: firebaseUser.uid,
        email,
        displayName,
        grantedVia: 'creator_passcode',
        passcodeDigest: digest,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setEntryPasscode('');
      setFailedAttempts(0);
      await refreshUserWallet();
      setUnlockFeedback({
        type: 'success',
        text: 'Passcode accepted. Full admin controls are now unlocked for your account.',
      });
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'permission-denied') {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
          setCooldownUntilMs(Date.now() + COOLDOWN_SECONDS * 1000);
          setUnlockFeedback({
            type: 'error',
            text: `Incorrect passcode. For security, passcode entry is paused for ${COOLDOWN_SECONDS} seconds.`,
          });
        } else {
          setUnlockFeedback({
            type: 'error',
            text: 'Incorrect passcode, or passcode access is currently paused by the store owner.',
          });
        }
      } else {
        handleFirestoreError(error, OperationType.CREATE, `admins/${firebaseUser.uid}`);
      }
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleStepDownAdmin = async () => {
    setUnlockFeedback(null);
    setStepDownBusy(true);
    try {
      await deleteDoc(doc(db, 'admins', firebaseUser.uid));
      await refreshUserWallet();
      setUnlockFeedback({
        type: 'success',
        text: 'Admin mode locked. Your account has returned to standard member access.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `admins/${firebaseUser.uid}`);
    } finally {
      setStepDownBusy(false);
    }
  };

  const adminWorkCards: {
    view: CreatorAdminShortcutView;
    title: string;
    detail: string;
    Icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      view: 'overview',
      title: 'Sales Overview',
      detail: 'Revenue metrics, multi-currency totals, and store analytics.',
      Icon: BarChart3,
    },
    {
      view: 'orders',
      title: 'Orders & Dispatch',
      detail: 'Update order milestones, customs stages, and carrier tracking.',
      Icon: Package,
    },
    {
      view: 'vendor',
      title: 'Active Listings & Payouts',
      detail: 'Publish products, edit stock/pricing, and manage payout methods.',
      Icon: PlusSquare,
    },
    {
      view: 'messages',
      title: 'Customer Messages',
      detail: 'Reply to buyer inquiries in end-to-end encrypted threads.',
      Icon: MessagesSquare,
    },
    {
      view: 'feedback',
      title: 'Feedback Moderation',
      detail: 'Review marketplace feedback and mark submissions reviewed.',
      Icon: MessageSquare,
    },
  ];

  // Primary owner console
  if (isPrimaryOwner) {
    return (
      <section className="max-w-6xl mx-auto px-5 sm:px-6 py-12 space-y-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-white/10">
          <div>
            <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
              Primary Store Owner · Master Passcode Console
            </p>
            <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
              Creator Studio
            </h1>
            <p className="mt-2 text-sm text-[#B8B5AE] max-w-2xl">
              Set your Creator Studio passcode below. Anyone who enters the matching passcode in Creator Studio unlocks full admin privileges across listings, orders, analytics, messages, and payouts.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#121933] border border-[#6EE7B7]/35 rounded-xl text-xs font-medium text-[#86EFAC] whitespace-nowrap shrink-0">
            <ShieldCheck className="w-4 h-4" />
            <span>
              {passcodeConfig
                ? passcodeConfig.enabled
                  ? 'Passcode Active'
                  : 'Passcode Paused'
                : 'No Passcode Set Yet'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: Set / Update Passcode */}
          <div className="lg:col-span-6 space-y-6">
            <form
              onSubmit={handleSavePasscode}
              className="bg-[#121933] border border-white/10 rounded-3xl p-6 sm:p-7 space-y-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-[#F5F3EE]">
                    {passcodeConfig ? 'Update Creator Passcode' : 'Create Creator Passcode'}
                  </h2>
                  <p className="mt-1 text-xs text-[#B8B5AE]">
                    Stored only as a one-way cryptographic SHA-256 hash—never saved in plaintext.
                  </p>
                </div>
                <KeyRound className="w-5 h-5 text-[#86EFAC] shrink-0" />
              </div>

              <div>
                <label className="block text-xs text-[#B8B5AE] mb-1.5">
                  New Passcode (minimum {MIN_CREATOR_PASSCODE_LENGTH} characters)
                </label>
                <div className="relative">
                  <input
                    type={showNewPasscode ? 'text' : 'password'}
                    required
                    minLength={MIN_CREATOR_PASSCODE_LENGTH}
                    maxLength={64}
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="Enter new master passcode"
                    className="w-full pl-3.5 pr-11 py-3 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPasscode((prev) => !prev)}
                    aria-label={showNewPasscode ? 'Hide passcode' : 'Show passcode'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#B8B5AE] hover:text-[#F5F3EE] cursor-pointer"
                  >
                    {showNewPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#B8B5AE] mb-1.5">Confirm Passcode</label>
                <input
                  type={showNewPasscode ? 'text' : 'password'}
                  required
                  minLength={MIN_CREATOR_PASSCODE_LENGTH}
                  maxLength={64}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter master passcode"
                  className="w-full px-3.5 py-3 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                />
              </div>

              <label className="flex items-start gap-3 p-3.5 bg-[#0B1020] border border-white/10 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={passcodeEnabled}
                  onChange={(e) => setPasscodeEnabled(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#6EE7B7] cursor-pointer"
                />
                <span className="text-xs text-[#B8B5AE] leading-relaxed">
                  Allow verified signed-in users to unlock admin access when they enter this passcode.
                </span>
              </label>

              {ownerFeedback && (
                <div
                  className={`p-3.5 rounded-xl border text-xs leading-relaxed flex items-start gap-2 ${
                    ownerFeedback.type === 'success'
                      ? 'bg-[#14532D]/40 border-[#6EE7B7]/40 text-[#BBF7D0]'
                      : 'bg-[#121933] border-white/20 text-[#F5F3EE]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 text-[#86EFAC] shrink-0 mt-0.5" />
                  <span>{ownerFeedback.text}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={ownerBusy || ownerLoading}
                  className="flex-1 min-w-[180px] px-5 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] disabled:opacity-60 active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
                >
                  {ownerBusy
                    ? 'Saving Passcode...'
                    : passcodeConfig
                      ? 'Update Passcode'
                      : 'Save Passcode'}
                </button>

                {passcodeConfig && (
                  <button
                    type="button"
                    disabled={ownerBusy}
                    onClick={() => void handleTogglePasscodeEnabled()}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] border border-white/15 bg-[#0B1020] text-[#F5F3EE] text-xs font-medium rounded-xl hover:border-[#6EE7B7]/60 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {passcodeConfig.enabled ? (
                      <>
                        <PauseCircle className="w-4 h-4 text-[#86EFAC]" />
                        <span>Pause Access</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-4 h-4 text-[#86EFAC]" />
                        <span>Enable Access</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Right: Passcode-Unlocked Admins */}
          <div className="lg:col-span-6 space-y-6">
            <div className="bg-[#121933] border border-white/10 rounded-3xl p-6 sm:p-7 space-y-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold text-[#F5F3EE] flex items-center gap-2">
                    <Users className="w-5 h-5 text-[#86EFAC]" />
                    <span>Passcode-Unlocked Admins</span>
                  </h2>
                  <p className="mt-1 text-xs text-[#B8B5AE]">
                    Accounts that unlocked full admin privileges using your passcode.
                  </p>
                </div>

                {ownerAdmins.length > 1 && (
                  <button
                    type="button"
                    disabled={ownerBusy}
                    onClick={() => void handleRevokeAllAdmins()}
                    className="px-3.5 py-2 min-h-[40px] border border-white/15 bg-[#0B1020] text-xs font-medium text-[#F5F3EE] rounded-xl hover:border-[#6EE7B7] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Revoke All
                  </button>
                )}
              </div>

              {ownerLoading ? (
                <p className="text-xs text-[#B8B5AE]">Loading authorized admins...</p>
              ) : ownerAdmins.length === 0 ? (
                <div className="p-5 bg-[#0B1020] border border-white/10 rounded-2xl text-xs text-[#B8B5AE] leading-relaxed">
                  No additional accounts have unlocked your passcode yet. Share your Creator Studio passcode only with trusted co-managers.
                </div>
              ) : (
                <div className="space-y-3">
                  {ownerAdmins.map((admin) => (
                    <div
                      key={admin.uid}
                      className="p-4 bg-[#0B1020] border border-white/10 rounded-2xl flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#F5F3EE] truncate flex items-center gap-2">
                          <UserCheck className="w-4 h-4 text-[#86EFAC] shrink-0" />
                          <span className="truncate">{admin.displayName}</span>
                        </p>
                        <p className="text-xs text-[#B8B5AE] truncate mt-0.5">{admin.email}</p>
                      </div>
                      <button
                        type="button"
                        disabled={ownerBusy}
                        onClick={() => void handleRevokeAdmin(admin.uid)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] border border-white/15 bg-[#121933] text-xs font-medium text-[#F5F3EE] rounded-xl hover:border-[#6EE7B7] hover:text-[#86EFAC] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Revoke</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Admin Workspace Quick Launch */}
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-[#F5F3EE]">Admin Control Center</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {adminWorkCards.map(({ view, title, detail, Icon }) => (
              <button
                key={view}
                type="button"
                onClick={() => onNavigate(view)}
                className="text-left p-5 bg-[#121933] border border-white/10 rounded-2xl hover:border-[#6EE7B7]/60 transition-colors cursor-pointer group"
              >
                <Icon className="w-5 h-5 text-[#86EFAC]" />
                <p className="mt-3 text-base font-semibold text-[#F5F3EE] group-hover:text-[#86EFAC] transition-colors">
                  {title}
                </p>
                <p className="mt-1 text-xs text-[#B8B5AE] leading-relaxed">{detail}</p>
              </button>
            ))}
          </div>
        </div>
      </section>
    );
  }

  // Passcode-unlocked admin view (non-primary owner who unlocked passcode)
  if (isAdmin && hasPasscodeAdminGrant) {
    return (
      <section className="max-w-5xl mx-auto px-5 sm:px-6 py-12 space-y-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-white/10">
          <div>
            <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
              Creator Studio · Full Admin Privileges Active
            </p>
            <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
              Admin Access Unlocked
            </h1>
            <p className="mt-2 text-sm text-[#B8B5AE] max-w-2xl">
              Your account ({firebaseUser.email}) holds full marketplace administrator controls for listings, orders, analytics, buyer messages, feedback moderation, and payout settings.
            </p>
          </div>

          <button
            type="button"
            disabled={stepDownBusy}
            onClick={() => void handleStepDownAdmin()}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] border border-white/15 bg-[#121933] rounded-xl text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lock className="w-4 h-4 text-[#86EFAC]" />
            <span>{stepDownBusy ? 'Locking...' : 'Lock / Exit Admin Mode'}</span>
          </button>
        </div>

        {unlockFeedback && (
          <div className="p-4 bg-[#14532D]/40 border border-[#6EE7B7]/40 rounded-2xl text-xs text-[#BBF7D0] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#86EFAC] shrink-0" />
            <span>{unlockFeedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {adminWorkCards.map(({ view, title, detail, Icon }) => (
            <button
              key={view}
              type="button"
              onClick={() => onNavigate(view)}
              className="text-left p-6 bg-[#121933] border border-white/10 rounded-3xl hover:border-[#6EE7B7]/60 transition-colors cursor-pointer group shadow-[0_24px_60px_-15px_rgba(0,0,0,0.45)]"
            >
              <Icon className="w-6 h-6 text-[#86EFAC]" />
              <h2 className="mt-4 text-lg font-semibold text-[#F5F3EE] group-hover:text-[#86EFAC] transition-colors">
                {title}
              </h2>
              <p className="mt-1.5 text-xs text-[#B8B5AE] leading-relaxed">{detail}</p>
            </button>
          ))}
        </div>
      </section>
    );
  }

  // Standard user passcode unlock gate
  const passcodeActive = studioStatus?.passcodeEnabled === true;

  return (
    <section className="max-w-3xl mx-auto px-5 sm:px-6 py-14 space-y-8">
      <div className="bg-[#121933] border border-white/10 rounded-3xl p-7 sm:p-10 space-y-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
              Authorized Store Management
            </p>
            <h1 className="mt-2 text-3xl font-semibold text-[#F5F3EE]">Creator Studio</h1>
          </div>
          <Unlock className="w-7 h-7 text-[#86EFAC] shrink-0" />
        </div>

        <p className="text-sm text-[#B8B5AE] leading-relaxed">
          Enter the Creator Studio passcode configured by the store owner to unlock full administrator capabilities across inventory listings, order fulfillment, sales analytics, buyer messages, and payout settings.
        </p>

        {!statusLoading && studioStatus && !passcodeActive && (
          <div className="p-4 bg-[#0B1020] border border-white/15 rounded-2xl text-xs text-[#B8B5AE] leading-relaxed">
            Creator Studio passcode entry is currently paused by the store owner.
          </div>
        )}

        {!statusLoading && !studioStatus && (
          <div className="p-4 bg-[#0B1020] border border-white/15 rounded-2xl text-xs text-[#B8B5AE] leading-relaxed">
            The store owner has not configured a Creator Studio passcode yet.
          </div>
        )}

        <form onSubmit={handleUnlockWithPasscode} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs text-[#B8B5AE] mb-1.5">Creator Passcode</label>
            <div className="relative">
              <input
                type={showEntryPasscode ? 'text' : 'password'}
                required
                minLength={MIN_CREATOR_PASSCODE_LENGTH}
                maxLength={64}
                value={entryPasscode}
                onChange={(e) => setEntryPasscode(e.target.value)}
                placeholder="Enter Creator Studio passcode"
                className="w-full pl-4 pr-11 py-3 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
              />
              <button
                type="button"
                onClick={() => setShowEntryPasscode((prev) => !prev)}
                aria-label={showEntryPasscode ? 'Hide passcode' : 'Show passcode'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#B8B5AE] hover:text-[#F5F3EE] cursor-pointer"
              >
                {showEntryPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {unlockFeedback && (
            <div
              className={`p-3.5 rounded-xl border text-xs leading-relaxed ${
                unlockFeedback.type === 'success'
                  ? 'bg-[#14532D]/40 border-[#6EE7B7]/40 text-[#BBF7D0]'
                  : 'bg-[#0B1020] border-white/20 text-[#F5F3EE]'
              }`}
            >
              {unlockFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={unlockBusy || cooldownLeft > 0}
            className="w-full sm:w-auto px-6 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] disabled:opacity-60 active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
          >
            {cooldownLeft > 0
              ? `Try again in ${cooldownLeft}s`
              : unlockBusy
                ? 'Verifying Passcode...'
                : 'Unlock Admin Access'}
          </button>
        </form>
      </div>
    </section>
  );
}
