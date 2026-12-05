import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Tokens this server issues to OAuth clients.
 *
 * The client (e.g. claude.ai) never sees a Home Assistant token: it gets an
 * access token and a refresh token of this server, which are only valid
 * here. The Home Assistant refresh token from the login stays on this side,
 * in a "grant", and is used to check with Home Assistant, at every refresh,
 * that the user still exists, is still an administrator and has not revoked
 * the login.
 *
 * Access tokens live in memory only (a restart makes the client refresh).
 * Grants are kept on disk, with only a hash of our refresh token.
 */

export const TOKEN_PREFIX = 'pgmcp_';
export const ACCESS_TOKEN_TTL_S = 30 * 60;
/** A rotated refresh token still works this long, for a client that retries. */
const REFRESH_GRACE_MS = 60 * 1000;
/** Home Assistant drops refresh tokens unused for 90 days; so do we. */
const GRANT_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_GRANTS = 100;

export interface Grant {
  id: string;
  clientId: string;
  userId: string;
  userName: string;
  /** Home Assistant refresh token: never leaves this server. */
  haRefreshToken: string;
  /** client_id Home Assistant issued the refresh token to. */
  haClientId: string;
  refreshTokenHash: string;
  previousRefreshTokenHash?: string;
  previousValidUntil?: number;
  createdAt: number;
  lastUsedAt: number;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface TokenOwner {
  grantId: string;
  userId: string;
  userName: string;
}

const grants = new Map<string, Grant>();
const accessTokens = new Map<string, { grantId: string; expires: number }>();
let grantsFile: string | undefined;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function newToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function isOurToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

/** Load grants from disk and keep them there from now on. */
export function useGrantsFile(file: string | undefined): void {
  grantsFile = file;
  if (!file) return;
  try {
    const entries = JSON.parse(readFileSync(file, 'utf8')) as Grant[];
    for (const grant of entries) grants.set(grant.id, grant);
  } catch {
    // no/invalid file: start empty
  }
}

function save(): void {
  if (!grantsFile) return;
  try {
    mkdirSync(dirname(grantsFile), { recursive: true });
    writeFileSync(grantsFile, JSON.stringify([...grants.values()]), { mode: 0o600 });
  } catch (error) {
    console.error('Could not save OAuth grants:', error instanceof Error ? error.message : error);
  }
}

function issueAccessToken(grantId: string): string {
  const token = newToken();
  accessTokens.set(hashToken(token), { grantId, expires: Date.now() + ACCESS_TOKEN_TTL_S * 1000 });
  return token;
}

/**
 * Create a grant after a successful login and issue its first tokens.
 * Returns the grants that had to make room, so their Home Assistant refresh
 * tokens can be revoked.
 */
export function createGrant(input: {
  clientId: string;
  userId: string;
  userName: string;
  haRefreshToken: string;
  haClientId: string;
}): { tokens: IssuedTokens; evicted: Grant[] } {
  const evicted: Grant[] = [];
  while (grants.size >= MAX_GRANTS) {
    const oldest = [...grants.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
    if (!oldest) break;
    grants.delete(oldest.id);
    evicted.push(oldest);
  }
  const refreshToken = newToken();
  const now = Date.now();
  const grant: Grant = {
    id: randomUUID(),
    ...input,
    refreshTokenHash: hashToken(refreshToken),
    createdAt: now,
    lastUsedAt: now,
  };
  grants.set(grant.id, grant);
  save();
  return {
    tokens: { accessToken: issueAccessToken(grant.id), refreshToken, expiresIn: ACCESS_TOKEN_TTL_S },
    evicted,
  };
}

/** Who an access token of ours belongs to, or null if it is not (or no longer) valid. */
export function verifyAccessToken(token: string): TokenOwner | null {
  const key = hashToken(token);
  const entry = accessTokens.get(key);
  if (!entry) return null;
  const grant = grants.get(entry.grantId);
  if (entry.expires <= Date.now() || !grant) {
    accessTokens.delete(key);
    return null;
  }
  return { grantId: grant.id, userId: grant.userId, userName: grant.userName };
}

/** The grant a refresh token of ours belongs to (the current one, or the previous within the grace time). */
export function findGrantByRefreshToken(token: string): Grant | null {
  const hash = hashToken(token);
  const now = Date.now();
  for (const grant of grants.values()) {
    if (grant.refreshTokenHash === hash) return grant;
    if (grant.previousRefreshTokenHash === hash && (grant.previousValidUntil ?? 0) > now) return grant;
  }
  return null;
}

/** Issue new tokens for a grant, replacing its refresh token (rotation). */
export function rotateGrant(grant: Grant, user: { userName: string }): IssuedTokens {
  const refreshToken = newToken();
  const now = Date.now();
  grant.previousRefreshTokenHash = grant.refreshTokenHash;
  grant.previousValidUntil = now + REFRESH_GRACE_MS;
  grant.refreshTokenHash = hashToken(refreshToken);
  grant.userName = user.userName;
  grant.lastUsedAt = now;
  save();
  return { accessToken: issueAccessToken(grant.id), refreshToken, expiresIn: ACCESS_TOKEN_TTL_S };
}

/** Remove a grant; its access tokens stop working at once. */
export function deleteGrant(id: string): Grant | null {
  const grant = grants.get(id);
  if (!grant) return null;
  grants.delete(id);
  for (const [key, entry] of accessTokens) {
    if (entry.grantId === id) accessTokens.delete(key);
  }
  save();
  return grant;
}

/** Drop expired access tokens and idle grants; returns the dropped grants. */
export function sweepTokens(): Grant[] {
  const now = Date.now();
  for (const [key, entry] of accessTokens) {
    if (entry.expires <= now) accessTokens.delete(key);
  }
  const idle = [...grants.values()].filter((g) => now - g.lastUsedAt > GRANT_IDLE_MS);
  for (const grant of idle) deleteGrant(grant.id);
  return idle;
}

/** Tests only. */
export function resetTokenStoreForTests(): void {
  grants.clear();
  accessTokens.clear();
  grantsFile = undefined;
}

export function grantCountForTests(): number {
  return grants.size;
}
