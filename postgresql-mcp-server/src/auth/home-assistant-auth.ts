import { Request, Response, NextFunction } from 'express';
import { UserContext } from '../types';
import { createHash } from 'node:crypto';
import { derivePublicUrl } from './oauth-provider';
import { isOurToken, verifyAccessToken, type TokenOwner } from './grant-store';

function ownerAsUser(owner: TokenOwner | null): HomeAssistantUser | null {
  return owner ? { id: owner.userId, name: owner.userName, isAdmin: true } : null;
}

// Extend Express Request to include service context
declare global {
  namespace Express {
    interface Request {
      user?: UserContext;
    }
  }
}

/**
 * RFC 9728 / MCP authorization challenge: lets OAuth-capable clients discover
 * the protected resource metadata (and from it the authorization server).
 */
export function buildWwwAuthenticate(req: Request, invalidToken: boolean): string {
  const params: string[] = [];
  try {
    const publicUrl = derivePublicUrl(req, (process.env.PUBLIC_URL || '').trim());
    params.push(`resource_metadata="${publicUrl}/.well-known/oauth-protected-resource"`);
  } catch {
    // no resolvable host: fall back to a bare challenge
  }
  if (invalidToken) params.push('error="invalid_token"');
  return params.length ? `Bearer ${params.join(', ')}` : 'Bearer';
}

/** A Home Assistant user, as `auth/current_user` describes it. */
export interface HomeAssistantUser {
  id: string;
  name: string;
  isAdmin: boolean;
}

export type UserLookup = (token: string) => Promise<HomeAssistantUser | null>;

const USER_CACHE_TTL_MS = 60 * 1000; // a revoked token keeps working for at most a minute
const USER_CACHE_MAX_ENTRIES = 500;
const userCache = new Map<string, { user: HomeAssistantUser | null; expires: number }>();

let userLookup: UserLookup = lookupHomeAssistantUser;

/** Tests only: replace the Home Assistant lookup and clear the cache. */
export function setUserLookupForTests(lookup: UserLookup | null): void {
  userLookup = lookup ?? lookupHomeAssistantUser;
  userCache.clear();
}

function tokenCacheKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function cachedUserLookup(token: string): Promise<HomeAssistantUser | null> {
  const key = tokenCacheKey(token);
  const now = Date.now();
  const hit = userCache.get(key);
  if (hit && hit.expires > now) return hit.user;

  const user = await userLookup(token);
  if (userCache.size >= USER_CACHE_MAX_ENTRIES) {
    for (const [k, v] of userCache) {
      if (v.expires <= now) userCache.delete(k);
    }
    if (userCache.size >= USER_CACHE_MAX_ENTRIES) userCache.clear();
  }
  userCache.set(key, { user, expires: now + USER_CACHE_TTL_MS });
  return user;
}

/**
 * Home Assistant authentication middleware.
 *
 * The bearer token must belong to a Home Assistant **administrator**: the
 * server connects to the database with full rights, so a token of any other
 * Home Assistant user (or a leaked one) must not get access.
 */
export async function authenticateToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const isDebugMode = process.env.LOG_LEVEL === 'debug';

  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (isDebugMode) {
        console.log('❌ Authentication failed: Missing or invalid authorization header');
      }
      res.set('WWW-Authenticate', buildWwwAuthenticate(req, false));
      res.status(401).json({
        success: false,
        error: 'Authorization header with Bearer token is required',
        timestamp: new Date().toISOString()
      });
      return;
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    if (!token) {
      if (isDebugMode) {
        console.log('❌ Authentication failed: Empty token');
      }
      res.set('WWW-Authenticate', buildWwwAuthenticate(req, false));
      res.status(401).json({
        success: false,
        error: 'Token is required',
        timestamp: new Date().toISOString()
      });
      return;
    }

    // A token this server issued through OAuth: checked here, never sent to
    // Home Assistant. Its user was an administrator at login and is checked
    // again at every refresh.
    const haUser: HomeAssistantUser | null = isOurToken(token)
      ? ownerAsUser(verifyAccessToken(token))
      : await cachedUserLookup(token);

    if (!haUser) {
      if (isDebugMode) {
        console.log('❌ Authentication failed: Invalid token');
      }
      res.set('WWW-Authenticate', buildWwwAuthenticate(req, true));
      res.status(401).json({
        success: false,
        error: 'Invalid or expired token',
        timestamp: new Date().toISOString()
      });
      return;
    }

    if (!haUser.isAdmin) {
      console.log(`⛔ Access refused: Home Assistant user "${haUser.name}" (${haUser.id}) is not an administrator`);
      res.status(403).json({
        success: false,
        error: 'Only Home Assistant administrators may use this server',
        timestamp: new Date().toISOString()
      });
      return;
    }

    req.user = {
      userId: haUser.id,
      username: haUser.name,
      isAdmin: true,
      permissions: process.env.ENABLE_WRITE_OPERATIONS === 'true' ? ['read', 'write'] : ['read']
    };

    if (isDebugMode) {
      console.log(`✅ Authentication successful: ${haUser.name}`);
    }

    next();
  } catch (error) {
    console.error('Authentication error:', error);
    res.status(503).json({
      success: false,
      error: 'Could not verify the token with Home Assistant',
      timestamp: new Date().toISOString()
    });
  }
}

/** Home Assistant's WebSocket API URL for the configured base URL. */
export function homeAssistantWebSocketUrl(baseUrl: string): string {
  let base = baseUrl.trim().replace(/\/+$/, '');
  if (base.endsWith('/api')) base = base.slice(0, -4);
  const url = new URL(base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  // The Supervisor proxies Core's WebSocket at /core/websocket.
  url.pathname = url.pathname.replace(/\/+$/, '') + (url.pathname.endsWith('/core') ? '/websocket' : '/api/websocket');
  return url.toString();
}

/**
 * Ask Home Assistant who the token belongs to (WebSocket `auth/current_user`).
 * Returns null for a token Home Assistant does not accept.
 */
export async function lookupHomeAssistantUser(
  token: string,
  baseUrl: string = process.env.HA_BASE_URL || 'http://homeassistant:8123',
  timeoutMs = 5000
): Promise<HomeAssistantUser | null> {
  const url = homeAssistantWebSocketUrl(baseUrl);

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let settled = false;
    const finish = (err: Error | null, user?: HomeAssistantUser | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* already closed */ }
      if (err) reject(err); else resolve(user ?? null);
    };
    const timer = setTimeout(() => finish(new Error(`Home Assistant did not answer within ${timeoutMs} ms (${url})`)), timeoutMs);

    ws.addEventListener('error', () => finish(new Error(`Cannot reach Home Assistant at ${url}`)));
    ws.addEventListener('close', () => finish(new Error('Home Assistant closed the WebSocket connection')));
    ws.addEventListener('message', (event: MessageEvent) => {
      let msg: any;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return finish(new Error('Invalid message from Home Assistant'));
      }
      if (msg.type === 'auth_required') {
        ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      } else if (msg.type === 'auth_invalid') {
        finish(null, null);
      } else if (msg.type === 'auth_ok') {
        ws.send(JSON.stringify({ id: 1, type: 'auth/current_user' }));
      } else if (msg.type === 'result' && msg.id === 1) {
        if (!msg.success || !msg.result) return finish(null, null);
        finish(null, {
          id: String(msg.result.id),
          name: String(msg.result.name ?? ''),
          isAdmin: msg.result.is_admin === true,
        });
      }
    });
  });
}

/**
 * Check if user has permission for write operations
 */
export function hasWritePermission(user: UserContext): boolean {
  return process.env.ENABLE_WRITE_OPERATIONS === 'true';
}

/**
 * Check if user has admin permissions
 */
export function hasAdminPermission(user: UserContext): boolean {
  return user.isAdmin;
}

/**
 * Get user context from request
 */
export function getUserContext(req: Request): UserContext | null {
  return req.user || null;
}
