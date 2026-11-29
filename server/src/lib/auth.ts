/**
 * Better Auth configuration with Prisma adapter.
 * Exported `auth` is used both as the request handler and to extract sessions.
 */
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { prisma } from './prisma.js';
import { TRUSTED_ORIGINS } from './origins.js';
import { googleProviderOptions } from './googleProvider.js';
import { ACCOUNT_LINKING_OPTIONS } from './accountLinking.js';
import { Resend } from 'resend';

// Lazy Resend client — only created when an email is actually sent.
// Prevents missing RESEND_API_KEY from crashing the app at startup.
function getResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set — cannot send email');
  return new Resend(key);
}

const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET;
if (!BETTER_AUTH_SECRET) {
  throw new Error('BETTER_AUTH_SECRET env var is required but not set');
}

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  secret: BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3001',
  basePath: '/auth',
  // Allow the session cookie to be sent from the Tauri desktop app.
  // Tauri runs on tauri://localhost which is a different origin from the
  // Vercel server, so cookies need SameSite=None; Secure to cross that
  // boundary. Without this Better Auth defaults to SameSite=Lax which
  // blocks cross-origin cookie sending entirely.
  //
  // (There is deliberately no cross-subdomain cookie here: it would give the
  // session cookie a `.vercel.app` domain, which would send it to every other
  // Vercel site the student visits. The desktop app now carries a session
  // token as a bearer credential instead — see routes/desktopAuth.ts.)
  advanced: {
    defaultCookieAttributes: {
      sameSite: 'none',
      secure: true,
      httpOnly: true,
    },
  },
  // The same list the CORS middleware uses — see lib/origins.ts. Better Auth
  // rejects any request whose Origin is not trusted with 403 INVALID_ORIGIN,
  // so the Windows desktop origin (http://tauri.localhost) has to be here as
  // well, not just in the CORS allowlist.
  trustedOrigins: TRUSTED_ORIGINS,

  // The desktop app cannot use the browser's session cookie, so it presents
  // a session token as `Authorization: Bearer <token>` instead. The token
  // comes from a one-time code the student redeems after signing in with
  // Google in the system browser (see routes/desktopAuth.ts).
  plugins: [bearer()],

  account: {
    // A student who signs up with a password and then picks the same email
    // in Google has to land in the same account, not in a new one — see
    // accountLinking.ts for why this is off by default and safe here.
    accountLinking: ACCOUNT_LINKING_OPTIONS,
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false, // flip to true in prod after Resend is configured
    sendResetPassword: async ({ user, url }) => {
      try {
        await getResend().emails.send({
          from:    process.env.EMAIL_FROM || 'StudyWorks <noreply@studyworks.app>',
          to:      user.email,
          subject: 'Reset your StudyWorks password',
          text:    `Click the link to reset your password:\n\n${url}\n\nThis link expires in 1 hour.`,
        });
      } catch (err) {
        console.error('[Auth] Password reset email failed:', err);
      }
    },
  },

  // ── Social sign-in ──────────────────────────────────────────────────────────
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: googleProviderOptions(),
        },
      }
    : {}),

  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => {
      try {
        await getResend().emails.send({
          from:    process.env.EMAIL_FROM || 'StudyWorks <noreply@studyworks.app>',
          to:      user.email,
          subject: 'Verify your StudyWorks account',
          text:    `Welcome to StudyWorks! Verify your email:\n\n${url}`,
        });
      } catch (err) {
        console.error('[Auth] Verification email failed:', err);
      }
    },
  },
});

export type Auth = typeof auth;
