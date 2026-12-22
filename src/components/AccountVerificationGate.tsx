import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  buildInternationalPhone,
  COUNTRY_CALLING_CODES,
  findCountryByIso,
  findCountryByName,
  splitInternationalPhone,
} from '../lib/countryCodes';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useMarketplaceAuth } from './FirebaseProvider';

export function AccountVerificationGate() {
  const {
    firebaseUser,
    userProfile,
    authBusy,
    authError,
    signInWithGoogle,
    logout,
    refreshUserWallet,
  } = useMarketplaceAuth();

  const initialSplit = splitInternationalPhone(userProfile?.contactNumber);
  const defaultCountryMatch = findCountryByName(userProfile?.defaultCountry);

  const [countryIso, setCountryIso] = useState(
    initialSplit?.iso || defaultCountryMatch?.iso || 'PK'
  );
  const [localPhone, setLocalPhone] = useState(
    initialSplit ? initialSplit.localNumber : userProfile?.contactNumber || ''
  );
  const [gmail, setGmail] = useState('');
  const [step, setStep] = useState<'details' | 'code'>('details');
  const [challengeId, setChallengeId] = useState('');
  const [sentToEmail, setSentToEmail] = useState('');
  const [sentContactNumber, setSentContactNumber] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [emailConfigReady, setEmailConfigReady] = useState<boolean | null>(null);
  const [emailConfigIssue, setEmailConfigIssue] = useState<string | null>(null);

  const selectedCountry = findCountryByIso(countryIso);

  useEffect(() => {
    if (firebaseUser?.email && !gmail) {
      setGmail(firebaseUser.email);
    }
  }, [firebaseUser?.email, gmail]);

  useEffect(() => {
    if (userProfile?.contactNumber && !localPhone) {
      const parsed = splitInternationalPhone(userProfile.contactNumber);
      if (parsed) {
        setCountryIso(parsed.iso);
        setLocalPhone(parsed.localNumber);
      } else {
        setLocalPhone(userProfile.contactNumber);
      }
    } else if (!userProfile?.contactNumber && userProfile?.defaultCountry && !localPhone) {
      const matched = findCountryByName(userProfile.defaultCountry);
      if (matched) setCountryIso(matched.iso);
    }
  }, [userProfile?.contactNumber, userProfile?.defaultCountry, localPhone]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/verification-config')
      .then((r) => r.json())
      .then((data: { emailDeliveryConfigured?: boolean; ready?: boolean; issueMessage?: string }) => {
        if (active) {
          const isReady = data.ready ?? Boolean(data.emailDeliveryConfigured);
          setEmailConfigReady(isReady);
          setEmailConfigIssue(!isReady && data.issueMessage ? data.issueMessage : null);
        }
      })
      .catch(() => {
        if (active) {
          setEmailConfigReady(null);
          setEmailConfigIssue(null);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  const validateInputs = (): { ok: true; cleanContact: string; cleanGmail: string } | { ok: false; error: string } => {
    const cleanLocal = localPhone.trim();
    const cleanGmail = gmail.trim().toLowerCase();

    if (!cleanLocal) {
      return { ok: false, error: 'Contact number is required.' };
    }

    const cleanContact = buildInternationalPhone(selectedCountry.dialCode, cleanLocal);
    if (
      !cleanContact ||
      cleanContact.length < 7 ||
      cleanContact.length > 24 ||
      !/^\+?[0-9\s\-()]{7,24}$/.test(cleanContact)
    ) {
      return {
        ok: false,
        error: `Enter a valid contact number for ${selectedCountry.name} (e.g. ${selectedCountry.dialCode} ${selectedCountry.sample}).`,
      };
    }

    const localDigits = cleanLocal.replace(/\D/g, '');
    const digitsOnly = cleanContact.replace(/\D/g, '');
    if (localDigits.length < 5 || digitsOnly.length < 7 || digitsOnly.length > 15) {
      return { ok: false, error: 'Contact number must contain 7 to 15 digits including country code.' };
    }

    if (!cleanGmail) {
      return { ok: false, error: 'Gmail address is required.' };
    }
    if (!/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/.test(cleanGmail)) {
      return {
        ok: false,
        error: 'Please enter a valid Gmail address (ending with @gmail.com).',
      };
    }

    return { ok: true, cleanContact, cleanGmail };
  };

  const handleSendCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!firebaseUser) return;

    setErrorMsg(null);
    setInfoMsg(null);

    const validated = validateInputs();
    if (validated.ok === false) {
      setErrorMsg(validated.error);
      return;
    }

    setSending(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const resp = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          email: validated.cleanGmail,
          contactNumber: validated.cleanContact,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        challengeId?: string;
        email?: string;
        error?: string;
        configRequired?: boolean;
      };

      if (!resp.ok || !data.ok || !data.challengeId) {
        if (data.configRequired) {
          setEmailConfigReady(false);
        }
        setErrorMsg(data.error || 'Could not send verification code to your Gmail.');
        return;
      }

      setChallengeId(data.challengeId);
      setSentToEmail(data.email || validated.cleanGmail);
      setSentContactNumber(validated.cleanContact);
      setCodeInput('');
      setStep('code');
      setCooldownSec(30);
      setInfoMsg(
        `A 6-digit verification code has been sent to ${data.email || validated.cleanGmail}.`
      );
    } catch {
      setErrorMsg('Network error while sending the verification code. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;

    setErrorMsg(null);
    const cleanedCode = codeInput.replace(/\s+/g, '');
    if (!/^[0-9]{6}$/.test(cleanedCode)) {
      setErrorMsg('Incorrect code. Please enter the 6-digit verification code sent to your Gmail.');
      return;
    }

    setVerifying(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const resp = await fetch('/api/auth/verify-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          challengeId,
          code: cleanedCode,
        }),
      });

      const data = (await resp.json()) as {
        ok?: boolean;
        verified?: boolean;
        email?: string;
        contactNumber?: string;
        error?: string;
      };

      if (!resp.ok || !data.verified || !data.email || !data.contactNumber) {
        setErrorMsg(
          data.error || 'Incorrect code. Please check your Gmail and try again.'
        );
        return;
      }

      const userPath = `users/${firebaseUser.uid}`;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          contactNumber: data.contactNumber,
          gmailVerified: true,
          verifiedEmail: data.email,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      }

      await refreshUserWallet();
    } catch {
      setErrorMsg('Unable to complete verification right now. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1020] text-[#F5F3EE] flex flex-col justify-center px-4 py-12 coral-glow">
      <div className="max-w-md w-full mx-auto space-y-6">
        <div className="text-center space-y-2">
          <p className="font-display text-3xl font-semibold tracking-tight text-[#F5F3EE]">
            Meridian
          </p>
          <p className="text-xs tracking-[0.16em] uppercase text-[#86EFAC]">
            Account Verification Required
          </p>
        </div>

        <div className="bg-[#121933] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.75)] space-y-6">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-[#6EE7B7]/15 border border-[#6EE7B7]/35 rounded-xl text-[#86EFAC] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-[#F5F3EE]">
                Verify Contact Number & Gmail
              </h1>
              <p className="mt-1 text-xs text-[#B8B5AE] leading-relaxed">
                Enter your contact number and Gmail address to receive a verification code. Only verified users who enter the correct code can enter the app.
              </p>
            </div>
          </div>

          {!firebaseUser ? (
            <div className="space-y-4 pt-2 border-t border-white/10">
              <p className="text-xs text-[#D8D4CC] leading-relaxed">
                First, sign in with your Google account so we can link your verified contact number and Gmail code to your account.
              </p>

              {authError && (
                <div className="p-3 bg-[#14532D]/40 border border-[#6EE7B7]/40 rounded-xl text-xs text-[#BBF7D0] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <span>{authBusy ? 'Signing in...' : 'Continue with Google / Gmail'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-5 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0B1020] border border-white/10 rounded-xl">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.1em] text-[#B8B5AE]">
                    Signed In As
                  </p>
                  <p className="text-xs font-medium text-[#F5F3EE] truncate">
                    {firebaseUser.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStep('details');
                    setErrorMsg(null);
                    setInfoMsg(null);
                    void logout();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#B8B5AE] hover:text-[#86EFAC] border border-white/10 rounded-lg shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Switch</span>
                </button>
              </div>

              {emailConfigReady === false && (
                <div className="p-3.5 bg-[#14532D]/30 border border-[#6EE7B7]/40 rounded-xl text-xs text-[#BBF7D0] space-y-1">
                  <p className="font-semibold text-[#F5F3EE]">
                    Email Delivery Setup Issue
                  </p>
                  <p className="leading-relaxed">
                    {emailConfigIssue || (
                      <>
                        Add <span className="font-mono-data">SMTP_USER</span> and{' '}
                        <span className="font-mono-data">SMTP_PASS</span> (Gmail App Password) or{' '}
                        <span className="font-mono-data">RESEND_API_KEY</span> in AI Studio Secrets so codes can be emailed to users&apos; Gmail inboxes.
                      </>
                    )}
                  </p>
                </div>
              )}

              {step === 'details' ? (
                <form onSubmit={handleSendCode} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#F5F3EE] mb-1.5">
                      Contact Number <span className="text-[#86EFAC]">*</span>
                    </label>
                    <div className="flex items-stretch gap-2">
                      <select
                        aria-label="International country calling code"
                        value={countryIso}
                        onChange={(e) => setCountryIso(e.target.value)}
                        className="w-[144px] sm:w-[158px] shrink-0 px-2.5 py-3 text-xs sm:text-sm font-mono-data text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7] cursor-pointer truncate"
                      >
                        {COUNTRY_CALLING_CODES.map((c) => (
                          <option
                            key={c.iso}
                            value={c.iso}
                            className="bg-[#121933] text-[#F5F3EE]"
                          >
                            {c.iso} ({c.dialCode}) · {c.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative flex-1 min-w-0">
                        <Phone className="w-4 h-4 text-[#B8B5AE] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          required
                          value={localPhone}
                          onChange={(e) =>
                            setLocalPhone(e.target.value.replace(/[^0-9\s\-()]/g, ''))
                          }
                          placeholder={selectedCountry.sample}
                          className="w-full pl-9 pr-3 py-3 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                        />
                      </div>
                    </div>
                    <p className="mt-1.5 text-[11px] text-[#B8B5AE]">
                      Country: <span className="text-[#F5F3EE]">{selectedCountry.name}</span>{' '}
                      <span className="font-mono-data text-[#86EFAC]">({selectedCountry.dialCode})</span>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#F5F3EE] mb-1.5">
                      Gmail Address <span className="text-[#86EFAC]">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#B8B5AE] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={gmail}
                        onChange={(e) => setGmail(e.target.value)}
                        placeholder="yourname@gmail.com"
                        className="w-full pl-9 pr-3 py-3 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                      />
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="p-3 bg-[#14532D]/40 border border-[#6EE7B7]/40 rounded-xl text-xs text-[#BBF7D0] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={sending}
                    className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{sending ? 'Sending Code...' : 'Send Verification Code to Gmail'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyCode} className="space-y-4">
                  {infoMsg && (
                    <div className="p-3 bg-[#0B1020] border border-[#6EE7B7]/40 rounded-xl text-xs text-[#D8D4CC] flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#86EFAC] shrink-0 mt-0.5" />
                      <span>{infoMsg}</span>
                    </div>
                  )}

                  <div className="text-xs text-[#B8B5AE] space-y-0.5">
                    <p>
                      Contact:{' '}
                      <span className="font-mono-data text-[#F5F3EE]">
                        {sentContactNumber || buildInternationalPhone(selectedCountry.dialCode, localPhone)}
                      </span>
                    </p>
                    <p>
                      Gmail: <span className="text-[#F5F3EE]">{sentToEmail}</span>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#F5F3EE] mb-1.5">
                      6-Digit Gmail Verification Code <span className="text-[#86EFAC]">*</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#B8B5AE] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        autoFocus
                        value={codeInput}
                        onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Enter 6-digit code"
                        className="w-full pl-9 pr-3 py-3 text-base font-mono-data tracking-[0.28em] text-[#F5F3EE] placeholder:tracking-normal placeholder:text-sm placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                      />
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="p-3 bg-[#14532D]/45 border border-[#6EE7B7]/50 rounded-xl text-xs font-medium text-[#BBF7D0] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={verifying}
                    className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <span>{verifying ? 'Checking Code...' : 'Verify Code & Enter App'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sending || cooldownSec > 0}
                      onClick={() => void handleSendCode()}
                      className="inline-flex items-center gap-1.5 text-xs text-[#86EFAC] hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {cooldownSec > 0 ? `Resend in ${cooldownSec}s` : 'Resend Code'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('details');
                        setErrorMsg(null);
                        setInfoMsg(null);
                      }}
                      className="text-xs text-[#B8B5AE] hover:text-[#F5F3EE] cursor-pointer"
                    >
                      Change Details
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
