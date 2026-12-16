// PropCall AI — SSO (Karat üst uygulaması → Supabase Auth access token → PropCall oturumu).
//
// Bu dosya SAF mantık içerir: jeton doğrulama + kullanıcı çözümleme/otomatik oluşturma.
// DB'ye ve ağa dokunan her şey SsoDeps ile dışarıdan verilir — böylece tests/sso/ altındaki
// birim testleri DB/ağ olmadan çalışır. Express rotaları server.ts'te (/api/auth/sso, /sso).
// Env değişkenleri ve akışlar: docs/SSO.md

import crypto from 'crypto';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import type { UserRow, UserRole } from './users';
import { USER_ROLES } from './users';

export type VerifyToken = (token: string) => Promise<JWTPayload>;

export interface SsoDeps {
  verifyToken: VerifyToken;
  getUserByEmail(email: string): Promise<UserRow | null>;
  getUserById(id: string): Promise<UserRow | null>;
  createUser(params: { email: string; passwordHash: string; name?: string; role?: UserRole }): Promise<UserRow>;
  hashPassword(password: string): Promise<string>;
  provisionNewUserDefaults(userId: string, name?: string): Promise<void>;
  setUserRole(id: string, role: UserRole): Promise<void>;
  recordSsoLogin(id: string, subject: string | null): Promise<void>;
  /** Kayıtlı olmayan e-posta için hesap aç (SSO_AUTO_PROVISION, varsayılan açık). */
  autoProvision: boolean;
  /** app_metadata.propcall_role claim'ine güven (SSO_TRUST_ROLE_CLAIM=1). */
  trustRoleClaim: boolean;
}

export class SsoError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'SsoError';
  }
}

export interface SsoResult {
  user: UserRow;
  created: boolean;
}

// ─── Jeton doğrulayıcı (varsayılan: jose) ──────────────────────────────────

// Supabase: JWKS = {SUPABASE_URL}/auth/v1/.well-known/jwks.json, issuer = {SUPABASE_URL}/auth/v1,
// audience = 'authenticated'. Eski (legacy) projelerde jeton HS256 ile imzalıdır ve JWKS
// boş döner — SUPABASE_JWT_SECRET verilmişse ona düşülür.
export function createSupabaseVerifier(supabaseUrl: string, jwtSecret?: string): VerifyToken {
  const base   = supabaseUrl.replace(/\/+$/, '');
  const issuer = `${base}/auth/v1`;
  const jwks   = createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`));
  const secret = jwtSecret?.trim() ? new TextEncoder().encode(jwtSecret.trim()) : null;

  return async (token: string) => {
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer, audience: 'authenticated' });
      return payload;
    } catch (jwksErr) {
      if (!secret) throw jwksErr;
      const { payload } = await jwtVerify(token, secret, { issuer, audience: 'authenticated', algorithms: ['HS256'] });
      return payload;
    }
  };
}

// ─── Claim okuma ───────────────────────────────────────────────────────────

function claimString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function extractEmail(payload: JWTPayload): string | null {
  const raw = claimString(payload.email) ?? claimString((payload.user_metadata as Record<string, unknown> | undefined)?.email);
  if (!raw || !raw.includes('@')) return null;
  return raw.toLowerCase();
}

function extractName(payload: JWTPayload, email: string): string {
  const meta = (payload.user_metadata ?? {}) as Record<string, unknown>;
  return claimString(meta.full_name)
    ?? claimString(meta.name)
    ?? claimString(payload.name)
    ?? email.split('@')[0];
}

function extractRoleClaim(payload: JWTPayload): UserRole | null {
  const meta = (payload.app_metadata ?? {}) as Record<string, unknown>;
  const r = claimString(meta.propcall_role);
  return r && (USER_ROLES as readonly string[]).includes(r) ? (r as UserRole) : null;
}

// ─── Ana akış ──────────────────────────────────────────────────────────────

export async function resolveSsoUser(accessToken: unknown, deps: SsoDeps): Promise<SsoResult> {
  if (typeof accessToken !== 'string' || !accessToken.trim() || accessToken.length > 8192) {
    throw new SsoError(400, 'missing_token', 'accessToken zorunlu');
  }

  let payload: JWTPayload;
  try {
    payload = await deps.verifyToken(accessToken.trim());
  } catch (err) {
    console.warn('[SSO] Jeton doğrulanamadı:', err instanceof Error ? err.message : err);
    throw new SsoError(401, 'invalid_token', 'SSO jetonu geçersiz veya süresi dolmuş');
  }

  const email = extractEmail(payload);
  if (!email) throw new SsoError(400, 'missing_email', 'SSO jetonunda e-posta yok');
  const subject   = claimString(payload.sub);
  const roleClaim = deps.trustRoleClaim ? extractRoleClaim(payload) : null;

  let user = await deps.getUserByEmail(email);
  let created = false;

  if (!user) {
    if (!deps.autoProvision) {
      throw new SsoError(403, 'user_not_found', 'Bu e-posta için PropCall hesabı yok — yöneticinizle iletişime geçin');
    }
    // Şifre kullanılamaz rastgele bir değer: hesap yalnızca SSO ile açılır; danışman
    // isterse daha sonra "Şifre değiştir" ile kendi şifresini koyabilir.
    const passwordHash = await deps.hashPassword(crypto.randomBytes(32).toString('hex'));
    user = await deps.createUser({ email, passwordHash, name: extractName(payload, email), role: roleClaim ?? 'agent' });
    created = true;
    await deps.provisionNewUserDefaults(user.id, user.name || undefined);
  } else {
    if (!user.isActive) {
      throw new SsoError(403, 'user_inactive', 'Hesabınız devre dışı bırakılmış — yöneticinizle iletişime geçin');
    }
    if (roleClaim && roleClaim !== user.role) {
      await deps.setUserRole(user.id, roleClaim);
    }
  }

  await deps.recordSsoLogin(user.id, subject);
  const fresh = await deps.getUserById(user.id);
  return { user: fresh ?? user, created };
}

// GET /sso?next=... için: yalnızca aynı origin'de göreli yol kabul edilir. Açık
// yönlendirme (open redirect) kapalı: "//evil.com", "https://...", "\\evil" vb. → "/".
export function sanitizeNextPath(next: unknown): string {
  if (typeof next !== 'string') return '/';
  const n = next.trim();
  if (!n || n.length > 2048) return '/';
  if (!n.startsWith('/')) return '/';
  if (n.startsWith('//') || n.startsWith('/\\')) return '/';
  if (/[\r\n]/.test(n) || /[\\]/.test(n)) return '/';
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(n)) return '/';
  return n;
}
