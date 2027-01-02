import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

export type ApiRequest = IncomingMessage & {
  body?: unknown;
  method?: string;
  headers: IncomingMessage['headers'];
};

export type ApiResponse = ServerResponse & {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
};

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
}

interface SignedChallengePayload {
  v: 1;
  nonce: string;
  uid: string;
  email: string;
  contactNumber: string;
  expiresAt: number;
  codeHash: string;
}

interface RateLimitState {
  lastSentAt: number;
  hourlyCount: number;
  hourlyWindowStart: number;
}

interface AttemptState {
  attemptsLeft: number;
  expiresAt: number;
}

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_HOURLY_SENDS = 10;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TOKEN_LENGTH = 4096;

// In-memory fallback key only used when no server-side secret env var is configured
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

// Best-effort per-instance anti-abuse maps (token validity itself is stateless across serverless cold starts)
const sendRateLimits = new Map<string, RateLimitState>();
const verifyAttempts = new Map<string, AttemptState>();
const usedNonces = new Map<string, number>();

function stripEnvQuotes(val: string | undefined): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function loadFirebaseWebApiKey(): string {
  const fromEnv =
    stripEnvQuotes(process.env.FIREBASE_WEB_API_KEY) ||
    stripEnvQuotes(process.env.VITE_FIREBASE_API_KEY);
  if (fromEnv) return fromEnv;

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(moduleDir, '../../firebase-applet-config.json'),
  ];

  for (const configPath of candidatePaths) {
    if (!fs.existsSync(configPath)) continue;
    try {
      const raw = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(raw) as FirebaseAppletConfig;
      if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return parsed.apiKey.trim();
      }
    } catch {
      // Try next candidate
    }
  }
  return '';
}

function getSigningKey(): Buffer {
  const explicitSecret = stripEnvQuotes(process.env.VERIFICATION_SECRET);
  if (explicitSecret.length >= 16) {
    return crypto
      .createHmac('sha256', explicitSecret)
      .update('zelora-verification-signing-key-v1')
      .digest();
  }

  // Derive a consistent cross-instance key from configured email credentials so stateless
  // serverless verification works out-of-the-box on Vercel even without setting VERIFICATION_SECRET.
  const cfg = getEmailDeliverySettings();
  const seed = cfg.smtpPass || cfg.resendKey;
  if (seed) {
    return crypto
      .createHmac('sha256', seed)
      .update('zelora-verification-derived-key-v1')
      .digest();
  }

  return EPHEMERAL_FALLBACK_KEY;
}

function cleanupState(): void {
  const now = Date.now();
  for (const [uid, rl] of sendRateLimits.entries()) {
    if (now - rl.hourlyWindowStart > 60 * 60 * 1000) {
      sendRateLimits.delete(uid);
    }
  }
  for (const [nonce, state] of verifyAttempts.entries()) {
    if (state.expiresAt <= now) {
      verifyAttempts.delete(nonce);
    }
  }
  for (const [nonce, expiresAt] of usedNonces.entries()) {
    if (expiresAt <= now) {
      usedNonces.delete(nonce);
    }
  }
}

function hashVerificationCode(
  key: Buffer,
  nonce: string,
  uid: string,
  email: string,
  contactNumber: string,
  code: string
): string {
  return crypto
    .createHmac('sha256', key)
    .update(`${nonce}:${uid}:${email}:${contactNumber}:${code}`)
    .digest('hex');
}

function signChallengeToken(payload: SignedChallengePayload): string {
  const key = getSigningKey();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function parseAndVerifyChallengeToken(token: string): SignedChallengePayload | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const key = getSigningKey();
  const expectedSig = crypto.createHmac('sha256', key).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SignedChallengePayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.email !== 'string' ||
      typeof parsed.contactNumber !== 'string' ||
      typeof parsed.expiresAt !== 'number' ||
      typeof parsed.codeHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(parsed.codeHash)
    ) {
      return null;
    }
    return parsed as SignedChallengePayload;
  } catch {
    return null;
  }
}

export function getEmailDeliverySettings() {
  const resendKey = stripEnvQuotes(process.env.RESEND_API_KEY);
  const resendFrom = stripEnvQuotes(process.env.RESEND_FROM);
  const smtpHost = stripEnvQuotes(process.env.SMTP_HOST) || 'smtp.gmail.com';
  const smtpPort = Number(stripEnvQuotes(process.env.SMTP_PORT) || 465);
  const rawSmtpUser = stripEnvQuotes(process.env.SMTP_USER);
  const smtpUser =
    rawSmtpUser && !rawSmtpUser.includes('@') && smtpHost.includes('gmail.com')
      ? `${rawSmtpUser}@gmail.com`
      : rawSmtpUser;
  const rawSmtpPass = stripEnvQuotes(process.env.SMTP_PASS);
  // Google displays 16-char App Passwords in 4-char groups separated by spaces
  const smtpPass = smtpHost.includes('gmail.com')
    ? rawSmtpPass.replace(/\s+/g, '')
    : rawSmtpPass;
  const smtpFrom = stripEnvQuotes(process.env.SMTP_FROM) || `Brintol <${smtpUser}>`;

  const hasSmtp = Boolean(smtpUser && smtpPass);
  const hasResend = Boolean(resendKey);
  const hasCustomResendFrom = Boolean(resendFrom && !resendFrom.includes('onboarding@resend.dev'));

  // Prefer SMTP when configured unless Resend has a verified custom sender domain
  const primaryProvider: 'smtp' | 'resend' | 'none' =
    hasSmtp && (!hasResend || !hasCustomResendFrom)
      ? 'smtp'
      : hasResend
        ? 'resend'
        : hasSmtp
          ? 'smtp'
          : 'none';

  return {
    resendKey,
    resendFrom: resendFrom || 'Brintol Verification <onboarding@resend.dev>',
    hasCustomResendFrom,
    smtpHost,
    smtpPort: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 465,
    smtpUser,
    smtpPass,
    smtpFrom,
    hasSmtp,
    hasResend,
    primaryProvider,
  };
}

function isEmailDeliveryConfigured(): boolean {
  return getEmailDeliverySettings().primaryProvider !== 'none';
}

function classifyEmailError(error: unknown): { code: string; userMessage: string } {
  const errObj = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown;
    responseCode?: unknown;
    message?: unknown;
  };
  const msg = String(errObj.message || error || '');
  const code = String(errObj.code || '');
  const responseCode = Number(errObj.responseCode || 0);

  if (
    code === 'EAUTH' ||
    responseCode === 535 ||
    /Username and Password not accepted|Invalid login|BadCredentials/i.test(msg)
  ) {
    return {
      code: 'SMTP_AUTH_FAILED',
      userMessage:
        'Gmail rejected SMTP_USER or SMTP_PASS (535). Make sure SMTP_USER is your full @gmail.com address and SMTP_PASS is a 16-character Google App Password (with 2-Step Verification enabled), not your regular Gmail password.',
    };
  }

  if (/only send testing emails to your own email address|domain is not verified/i.test(msg)) {
    return {
      code: 'RESEND_SANDBOX_ONLY',
      userMessage:
        'Resend is in testing mode (onboarding@resend.dev), which only delivers to your own Resend account email. Verify a domain in Resend and set RESEND_FROM, or configure Gmail SMTP_USER and SMTP_PASS to email any user.',
    };
  }

  if (/Invalid API key|API key is invalid|401/i.test(msg)) {
    return {
      code: 'RESEND_INVALID_KEY',
      userMessage: 'RESEND_API_KEY is invalid or expired. Check your environment variables.',
    };
  }

  if (
    code === 'ECONNECTION' ||
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    code === 'ECONNREFUSED' ||
    /timeout|ECONNREFUSED|ENOTFOUND/i.test(msg)
  ) {
    return {
      code: 'SMTP_CONNECTION_FAILED',
      userMessage:
        'Could not connect to the Gmail SMTP server. Check SMTP_HOST / SMTP_PORT or try again in a moment.',
    };
  }

  return {
    code: 'EMAIL_SEND_FAILED',
    userMessage:
      'Could not send the verification email to your Gmail. Check your SMTP_USER / SMTP_PASS (Google App Password) or RESEND_API_KEY configuration.',
  };
}

async function verifySmtpConnection(): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const cfg = getEmailDeliverySettings();
  if (!cfg.hasSmtp) {
    return { ok: false, code: 'NOT_CONFIGURED', message: 'SMTP credentials missing.' };
  }

  const portsToTry = cfg.smtpPort === 465 ? [465, 587] : [cfg.smtpPort, 465];
  let lastErr: unknown = null;

  for (const port of portsToTry) {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
      auth: {
        user: cfg.smtpUser,
        pass: cfg.smtpPass,
      },
    });
    try {
      await transporter.verify();
      return { ok: true };
    } catch (err) {
      lastErr = err;
      const classified = classifyEmailError(err);
      if (classified.code === 'SMTP_AUTH_FAILED') {
        return { ok: false, code: classified.code, message: classified.userMessage };
      }
    }
  }

  const classified = classifyEmailError(lastErr);
  return { ok: false, code: classified.code, message: classified.userMessage };
}

async function verifyFirebaseBearerToken(
  req: ApiRequest
): Promise<{ ok: true; uid: string; email: string } | { ok: false; status: number; error: string }> {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : rawAuth || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: 'Please sign in with Google first.' };
  }
  const idToken = match[1].trim();
  if (!idToken || idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const firebaseWebApiKey = loadFirebaseWebApiKey();
  if (!firebaseWebApiKey) {
    return { ok: false, status: 500, error: 'Firebase configuration is unavailable on the server.' };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) {
      return { ok: false, status: 401, error: 'Your Google sign-in session expired. Please sign in again.' };
    }
    const payload = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = payload.users?.[0];
    if (!user?.localId) {
      return { ok: false, status: 401, error: 'Unable to verify your Google account.' };
    }
    return {
      ok: true,
      uid: user.localId,
      email: (user.email || '').toLowerCase(),
    };
  } catch {
    return { ok: false, status: 502, error: 'Could not verify your Google session. Please try again.' };
  }
}

async function sendViaSmtp(params: {
  toEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<void> {
  const cfg = getEmailDeliverySettings();
  const portsToTry = cfg.smtpPort === 465 ? [465, 587] : [cfg.smtpPort, 465];
  let lastErr: unknown = null;

  for (const port of portsToTry) {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: {
        user: cfg.smtpUser,
        pass: cfg.smtpPass,
      },
    });
    try {
      await transporter.sendMail({
        from: cfg.smtpFrom,
        to: params.toEmail,
        subject: params.subject,
        text: params.textBody,
        html: params.htmlBody,
      });
      return;
    } catch (err) {
      lastErr = err;
      const classified = classifyEmailError(err);
      if (classified.code === 'SMTP_AUTH_FAILED') {
        throw err;
      }
    }
  }

  throw lastErr;
}

async function sendViaResend(params: {
  toEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<void> {
  const cfg = getEmailDeliverySettings();
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: cfg.resendFrom,
      to: [params.toEmail],
      subject: params.subject,
      text: params.textBody,
      html: params.htmlBody,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Email provider error (${res.status}): ${errText || 'Failed to send email'}`);
  }
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendVerificationEmail(params: {
  toEmail: string;
  code: string;
  contactNumber: string;
}): Promise<void> {
  const { toEmail, code, contactNumber } = params;
  const subject = `${code} is your Brintol verification code`;
  const textBody = [
    'Brintol — Account Verification',
    '',
    `Your 6-digit verification code is: ${code}`,
    '',
    `Contact Number: ${contactNumber}`,
    `Gmail: ${toEmail}`,
    '',
    'This code expires in 10 minutes. Enter this code on the verification screen to access the app.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0B1020; color:#F5F3EE; padding:32px; border-radius:16px; max-width:520px; margin:0 auto;">
      <p style="font-size:12px; letter-spacing:2px; text-transform:uppercase; color:#6EE7B7; margin:0 0 8px;">Brintol</p>
      <h1 style="font-size:22px; margin:0 0 16px; color:#F5F3EE;">Verify your account</h1>
      <p style="font-size:14px; color:#B8B5AE; line-height:1.6; margin:0 0 20px;">
        Enter the 6-digit verification code below to confirm your Gmail and contact number (${escapeHtml(contactNumber)}):
      </p>
      <div style="background:#121933; border:1px solid rgba(255,255,255,0.14); border-radius:12px; padding:18px 24px; text-align:center; margin:0 0 20px;">
        <span style="font-family:ui-monospace, Menlo, monospace; font-size:32px; font-weight:700; letter-spacing:8px; color:#6EE7B7;">${escapeHtml(code)}</span>
      </div>
      <p style="font-size:12px; color:#8E8B84; margin:0;">
        This code expires in 10 minutes. If you did not request verification, you can safely ignore this email.
      </p>
    </div>
  `;

  const cfg = getEmailDeliverySettings();
  if (cfg.primaryProvider === 'smtp') {
    try {
      await sendViaSmtp({ toEmail, subject, textBody, htmlBody });
      return;
    } catch (smtpErr) {
      if (cfg.hasResend) {
        try {
          await sendViaResend({ toEmail, subject, textBody, htmlBody });
          return;
        } catch {
          throw smtpErr;
        }
      }
      throw smtpErr;
    }
  }

  await sendViaResend({ toEmail, subject, textBody, htmlBody });
}

function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  res.setHeader('Cache-Control', 'no-store');
  if (typeof res.status === 'function') {
    const nextRes = res.status(statusCode);
    if (typeof nextRes.json === 'function') {
      nextRes.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    if (req.body.length > MAX_BODY_BYTES) return {};
    try {
      const parsed = JSON.parse(req.body) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function handleVerificationConfig(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  const cfg = getEmailDeliverySettings();
  if (cfg.primaryProvider === 'none') {
    sendJson(res, 200, {
      emailDeliveryConfigured: false,
      provider: 'none',
      ready: false,
      issueCode: 'NOT_CONFIGURED',
      issueMessage:
        'Add SMTP_USER and SMTP_PASS (16-character Gmail App Password) or RESEND_API_KEY in your environment variables / secrets.',
    });
    return;
  }

  if (cfg.primaryProvider === 'smtp') {
    const smtpHealth = await verifySmtpConnection();
    if (smtpHealth.ok === false) {
      sendJson(res, 200, {
        emailDeliveryConfigured: true,
        provider: 'smtp',
        ready: false,
        issueCode: smtpHealth.code,
        issueMessage: smtpHealth.message,
      });
      return;
    }
    sendJson(res, 200, {
      emailDeliveryConfigured: true,
      provider: 'smtp',
      ready: true,
    });
    return;
  }

  sendJson(res, 200, {
    emailDeliveryConfigured: true,
    provider: 'resend',
    ready: cfg.hasCustomResendFrom,
    ...(!cfg.hasCustomResendFrom
      ? {
          issueCode: 'RESEND_SANDBOX_ONLY',
          issueMessage:
            'Resend is using onboarding@resend.dev (testing mode), which only emails your own Resend account address. Set RESEND_FROM with a verified domain or add Gmail SMTP_USER + SMTP_PASS to email any user.',
        }
      : {}),
  });
}

export async function handleSendVerificationCode(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  cleanupState();

  const authResult = await verifyFirebaseBearerToken(req);
  if (authResult.ok === false) {
    sendJson(res, authResult.status, { ok: false, error: authResult.error });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { ok: false, error: 'Request payload is too large.' });
    return;
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawContact = typeof body.contactNumber === 'string' ? body.contactNumber.trim() : '';

  if (
    !rawEmail ||
    rawEmail.length > 160 ||
    !/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/.test(rawEmail)
  ) {
    sendJson(res, 400, {
      ok: false,
      error: 'Please enter a valid Gmail address (ending with @gmail.com).',
    });
    return;
  }

  if (
    !rawContact ||
    rawContact.length < 7 ||
    rawContact.length > 24 ||
    !/^\+?[0-9\s\-()]{7,24}$/.test(rawContact)
  ) {
    sendJson(res, 400, {
      ok: false,
      error: 'Please enter a valid contact number (7 to 24 characters, digits and + - ( ) allowed).',
    });
    return;
  }

  const digitsOnly = rawContact.replace(/\D/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    sendJson(res, 400, {
      ok: false,
      error: 'Contact number must contain between 7 and 15 digits.',
    });
    return;
  }

  if (!isEmailDeliveryConfigured()) {
    sendJson(res, 503, {
      ok: false,
      configRequired: true,
      error:
        'Gmail delivery is not configured yet. Add SMTP_USER and SMTP_PASS (Gmail App Password) or RESEND_API_KEY in your environment variables / secrets.',
    });
    return;
  }

  const now = Date.now();
  const rate = sendRateLimits.get(authResult.uid) || {
    lastSentAt: 0,
    hourlyCount: 0,
    hourlyWindowStart: now,
  };

  if (now - rate.hourlyWindowStart > 60 * 60 * 1000) {
    rate.hourlyCount = 0;
    rate.hourlyWindowStart = now;
  }

  const elapsedSinceLast = now - rate.lastSentAt;
  if (elapsedSinceLast < RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((RESEND_COOLDOWN_MS - elapsedSinceLast) / 1000);
    sendJson(res, 429, {
      ok: false,
      error: `Please wait ${waitSec}s before requesting another verification code.`,
    });
    return;
  }

  if (rate.hourlyCount >= MAX_HOURLY_SENDS) {
    sendJson(res, 429, {
      ok: false,
      error: 'Too many verification attempts. Please try again later.',
    });
    return;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const nonce = crypto.randomUUID();
  const expiresAt = now + CODE_TTL_MS;
  const key = getSigningKey();
  const codeHash = hashVerificationCode(key, nonce, authResult.uid, rawEmail, rawContact, code);

  try {
    await sendVerificationEmail({
      toEmail: rawEmail,
      code,
      contactNumber: rawContact,
    });

    const challengeId = signChallengeToken({
      v: 1,
      nonce,
      uid: authResult.uid,
      email: rawEmail,
      contactNumber: rawContact,
      expiresAt,
      codeHash,
    });

    verifyAttempts.set(nonce, { attemptsLeft: MAX_VERIFY_ATTEMPTS, expiresAt });
    rate.lastSentAt = now;
    rate.hourlyCount += 1;
    sendRateLimits.set(authResult.uid, rate);

    sendJson(res, 200, {
      ok: true,
      challengeId,
      email: rawEmail,
      expiresInSeconds: CODE_TTL_MS / 1000,
    });
  } catch (error) {
    console.error('Failed to send Gmail verification email:', error);
    const classified = classifyEmailError(error);
    sendJson(res, 502, {
      ok: false,
      errorCode: classified.code,
      error: classified.userMessage,
    });
  }
}

export async function handleVerifyCode(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { ok: false, verified: false, error: 'Method not allowed.' });
    return;
  }

  cleanupState();

  const authResult = await verifyFirebaseBearerToken(req);
  if (authResult.ok === false) {
    sendJson(res, authResult.status, { ok: false, verified: false, error: authResult.error });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { ok: false, verified: false, error: 'Request payload is too large.' });
    return;
  }

  const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
  const submittedCode = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';

  if (!challengeId || !/^[0-9]{6}$/.test(submittedCode)) {
    sendJson(res, 400, {
      ok: false,
      verified: false,
      error: 'Incorrect code. Please enter the 6-digit code sent to your Gmail.',
    });
    return;
  }

  const challenge = parseAndVerifyChallengeToken(challengeId);
  if (!challenge || challenge.uid !== authResult.uid) {
    sendJson(res, 400, {
      ok: false,
      verified: false,
      error: 'Verification session expired. Please request a new code to your Gmail.',
    });
    return;
  }

  if (Date.now() > challenge.expiresAt) {
    sendJson(res, 400, {
      ok: false,
      verified: false,
      error: 'This verification code has expired. Please request a new code.',
    });
    return;
  }

  if (usedNonces.has(challenge.nonce)) {
    sendJson(res, 400, {
      ok: false,
      verified: false,
      error: 'This verification code has already been used. Please request a new code.',
    });
    return;
  }

  const attemptState = verifyAttempts.get(challenge.nonce) || {
    attemptsLeft: MAX_VERIFY_ATTEMPTS,
    expiresAt: challenge.expiresAt,
  };
  if (attemptState.attemptsLeft <= 0) {
    sendJson(res, 429, {
      ok: false,
      verified: false,
      error: 'Too many incorrect code attempts. Please request a new verification code.',
    });
    return;
  }

  const key = getSigningKey();
  const expectedHash = Buffer.from(challenge.codeHash, 'hex');
  const candidateHash = Buffer.from(
    hashVerificationCode(
      key,
      challenge.nonce,
      challenge.uid,
      challenge.email,
      challenge.contactNumber,
      submittedCode
    ),
    'hex'
  );

  const matches =
    candidateHash.length === expectedHash.length &&
    crypto.timingSafeEqual(candidateHash, expectedHash);

  if (!matches) {
    attemptState.attemptsLeft -= 1;
    verifyAttempts.set(challenge.nonce, attemptState);
    sendJson(res, 400, {
      ok: false,
      verified: false,
      attemptsLeft: attemptState.attemptsLeft,
      error: 'Incorrect code. Please check your Gmail and try again.',
    });
    return;
  }

  verifyAttempts.delete(challenge.nonce);
  usedNonces.set(challenge.nonce, challenge.expiresAt);
  sendJson(res, 200, {
    ok: true,
    verified: true,
    email: challenge.email,
    contactNumber: challenge.contactNumber,
  });
}
