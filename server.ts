import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Read public Firebase web API key from firebase-applet-config.json for ID token verification
interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseWebApiKey(): string {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return '';
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    return typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
  } catch {
    return '';
  }
}

const FIREBASE_WEB_API_KEY = loadFirebaseWebApiKey();

// Ephemeral HMAC key fallback if VERIFICATION_SECRET is not provided in env
const SERVER_HMAC_SECRET =
  process.env.VERIFICATION_SECRET && process.env.VERIFICATION_SECRET.length >= 16
    ? process.env.VERIFICATION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface VerificationChallenge {
  challengeId: string;
  uid: string;
  email: string;
  contactNumber: string;
  codeHash: Buffer;
  expiresAt: number;
  attemptsLeft: number;
  createdAt: number;
}

interface RateLimitState {
  lastSentAt: number;
  hourlyCount: number;
  hourlyWindowStart: number;
}

const challenges = new Map<string, VerificationChallenge>();
const sendRateLimits = new Map<string, RateLimitState>();

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_HOURLY_SENDS = 10;
const MAX_VERIFY_ATTEMPTS = 5;

function cleanupExpiredChallenges(): void {
  const now = Date.now();
  for (const [id, entry] of challenges.entries()) {
    if (entry.expiresAt <= now) {
      challenges.delete(id);
    }
  }
  for (const [uid, rl] of sendRateLimits.entries()) {
    if (now - rl.hourlyWindowStart > 60 * 60 * 1000) {
      sendRateLimits.delete(uid);
    }
  }
}

function hashVerificationCode(challengeId: string, code: string): Buffer {
  return crypto
    .createHmac('sha256', SERVER_HMAC_SECRET)
    .update(`${challengeId}:${code}`)
    .digest();
}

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

function getEmailDeliverySettings() {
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
  const smtpFrom = stripEnvQuotes(process.env.SMTP_FROM) || `Meridian Global Exchange <${smtpUser}>`;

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
    resendFrom: resendFrom || 'Meridian Verification <onboarding@resend.dev>',
    hasCustomResendFrom,
    smtpHost,
    smtpPort,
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
      userMessage: 'RESEND_API_KEY is invalid or expired. Check your AI Studio Secrets.',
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
  req: Request
): Promise<{ ok: true; uid: string; email: string } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: 'Please sign in with Google first.' };
  }
  const idToken = match[1].trim();
  if (!idToken || idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }
  if (!FIREBASE_WEB_API_KEY) {
    return { ok: false, status: 500, error: 'Firebase configuration is unavailable on the server.' };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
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

async function sendVerificationEmail(params: {
  toEmail: string;
  code: string;
  contactNumber: string;
}): Promise<void> {
  const { toEmail, code, contactNumber } = params;
  const subject = `${code} is your Meridian verification code`;
  const textBody = [
    'Meridian Global Exchange — Account Verification',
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
      <p style="font-size:12px; letter-spacing:2px; text-transform:uppercase; color:#FF857A; margin:0 0 8px;">Meridian Global Exchange</p>
      <h1 style="font-size:22px; margin:0 0 16px; color:#F5F3EE;">Verify your account</h1>
      <p style="font-size:14px; color:#B8B5AE; line-height:1.6; margin:0 0 20px;">
        Enter the 6-digit verification code below to confirm your Gmail and contact number (${escapeHtml(contactNumber)}):
      </p>
      <div style="background:#121933; border:1px solid rgba(255,255,255,0.14); border-radius:12px; padding:18px 24px; text-align:center; margin:0 0 20px;">
        <span style="font-family:ui-monospace, Menlo, monospace; font-size:32px; font-weight:700; letter-spacing:8px; color:#FF857A;">${escapeHtml(code)}</span>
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

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/auth/verification-config', async (_req: Request, res: Response) => {
    const cfg = getEmailDeliverySettings();
    if (cfg.primaryProvider === 'none') {
      res.json({
        emailDeliveryConfigured: false,
        provider: 'none',
        ready: false,
        issueCode: 'NOT_CONFIGURED',
        issueMessage:
          'Add SMTP_USER and SMTP_PASS (16-character Gmail App Password) or RESEND_API_KEY in AI Studio Secrets.',
      });
      return;
    }

    if (cfg.primaryProvider === 'smtp') {
      const smtpHealth = await verifySmtpConnection();
      if (smtpHealth.ok === false) {
        res.json({
          emailDeliveryConfigured: true,
          provider: 'smtp',
          ready: false,
          issueCode: smtpHealth.code,
          issueMessage: smtpHealth.message,
        });
        return;
      }
      res.json({
        emailDeliveryConfigured: true,
        provider: 'smtp',
        ready: true,
      });
      return;
    }

    res.json({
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
  });

  app.post('/api/auth/send-verification-code', async (req: Request, res: Response) => {
    cleanupExpiredChallenges();

    const authResult = await verifyFirebaseBearerToken(req);
    if (authResult.ok === false) {
      res.status(authResult.status).json({ ok: false, error: authResult.error });
      return;
    }

    const body = (req.body || {}) as { email?: unknown; contactNumber?: unknown };
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const rawContact =
      typeof body.contactNumber === 'string' ? body.contactNumber.trim() : '';

    if (
      !rawEmail ||
      rawEmail.length > 160 ||
      !/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/.test(rawEmail)
    ) {
      res.status(400).json({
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
      res.status(400).json({
        ok: false,
        error: 'Please enter a valid contact number (7 to 24 characters, digits and + - ( ) allowed).',
      });
      return;
    }

    const digitsOnly = rawContact.replace(/\D/g, '');
    if (digitsOnly.length < 7 || digitsOnly.length > 15) {
      res.status(400).json({
        ok: false,
        error: 'Contact number must contain between 7 and 15 digits.',
      });
      return;
    }

    if (!isEmailDeliveryConfigured()) {
      res.status(503).json({
        ok: false,
        configRequired: true,
        error:
          'Gmail delivery is not configured yet. Add SMTP_USER and SMTP_PASS (Gmail App Password) or RESEND_API_KEY in AI Studio Secrets, then restart the app.',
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
      res.status(429).json({
        ok: false,
        error: `Please wait ${waitSec}s before requesting another verification code.`,
      });
      return;
    }

    if (rate.hourlyCount >= MAX_HOURLY_SENDS) {
      res.status(429).json({
        ok: false,
        error: 'Too many verification attempts. Please try again later.',
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomUUID();
    const codeHash = hashVerificationCode(challengeId, code);

    // Replace any previous pending challenges for this user
    for (const [id, entry] of challenges.entries()) {
      if (entry.uid === authResult.uid) {
        challenges.delete(id);
      }
    }

    try {
      await sendVerificationEmail({
        toEmail: rawEmail,
        code,
        contactNumber: rawContact,
      });

      challenges.set(challengeId, {
        challengeId,
        uid: authResult.uid,
        email: rawEmail,
        contactNumber: rawContact,
        codeHash,
        expiresAt: now + CODE_TTL_MS,
        attemptsLeft: MAX_VERIFY_ATTEMPTS,
        createdAt: now,
      });

      rate.lastSentAt = now;
      rate.hourlyCount += 1;
      sendRateLimits.set(authResult.uid, rate);

      res.json({
        ok: true,
        challengeId,
        email: rawEmail,
        expiresInSeconds: CODE_TTL_MS / 1000,
      });
    } catch (error) {
      console.error('Failed to send Gmail verification email:', error);
      const classified = classifyEmailError(error);
      res.status(502).json({
        ok: false,
        errorCode: classified.code,
        error: classified.userMessage,
      });
    }
  });

  app.post('/api/auth/verify-code', async (req: Request, res: Response) => {
    cleanupExpiredChallenges();

    const authResult = await verifyFirebaseBearerToken(req);
    if (authResult.ok === false) {
      res.status(authResult.status).json({ ok: false, verified: false, error: authResult.error });
      return;
    }

    const body = (req.body || {}) as { challengeId?: unknown; code?: unknown };
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
    const submittedCode = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';

    if (!challengeId || !/^[0-9]{6}$/.test(submittedCode)) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Incorrect code. Please enter the 6-digit code sent to your Gmail.',
      });
      return;
    }

    const challenge = challenges.get(challengeId);
    if (!challenge || challenge.uid !== authResult.uid) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Verification session expired. Please request a new code to your Gmail.',
      });
      return;
    }

    if (Date.now() > challenge.expiresAt) {
      challenges.delete(challengeId);
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'This verification code has expired. Please request a new code.',
      });
      return;
    }

    if (challenge.attemptsLeft <= 0) {
      challenges.delete(challengeId);
      res.status(429).json({
        ok: false,
        verified: false,
        error: 'Too many incorrect code attempts. Please request a new verification code.',
      });
      return;
    }

    const expectedHash = challenge.codeHash;
    const candidateHash = hashVerificationCode(challengeId, submittedCode);
    const matches =
      candidateHash.length === expectedHash.length &&
      crypto.timingSafeEqual(candidateHash, expectedHash);

    if (!matches) {
      challenge.attemptsLeft -= 1;
      if (challenge.attemptsLeft <= 0) {
        challenges.delete(challengeId);
      }
      res.status(400).json({
        ok: false,
        verified: false,
        attemptsLeft: challenge.attemptsLeft,
        error: 'Incorrect code. Please check your Gmail and try again.',
      });
      return;
    }

    challenges.delete(challengeId);
    res.json({
      ok: true,
      verified: true,
      email: challenge.email,
      contactNumber: challenge.contactNumber,
    });
  });

  const httpServer = http.createServer(app);

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'guard-vite-client-ws-send',
          enforce: 'post',
          transform(code, id) {
            const cleanId = id.split('?')[0].replace(/\\/g, '/');
            if (
              cleanId.endsWith('/vite/dist/client/client.mjs') ||
              cleanId.endsWith('/@vite/client')
            ) {
              const target = 'ws.send(JSON.stringify(data));';
              if (code.includes(target)) {
                return {
                  code: code.replace(
                    target,
                    'if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(data)); }'
                  ),
                  map: null,
                };
              }
            }
            return null;
          },
        },
      ],
      server: {
        middlewareMode: true,
        port: PORT,
        allowedHosts: true,
        forwardConsole: false,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: {
          server: httpServer,
        },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
