import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { authenticateToken, setUserLookupForTests, type HomeAssistantUser } from './home-assistant-auth';
import { createOAuthRouter, base64url } from './oauth-provider';
import { grantCountForTests, resetTokenStoreForTests, TOKEN_PREFIX } from './grant-store';

const admin: HomeAssistantUser = { id: 'u-admin', name: 'Admin', isAdmin: true };
const member: HomeAssistantUser = { id: 'u-member', name: 'Member', isAdmin: false };

/** A fake Home Assistant: /auth/token and /auth/revoke. */
class FakeHomeAssistant {
  revoked: string[] = [];
  refreshCalls = 0;
  acceptRefresh = true;
  /** Which user each HA access token belongs to. */
  users = new Map<string, HomeAssistantUser>();
  currentUser: HomeAssistantUser = admin;
  private seq = 0;
  server?: http.Server;
  url = '';

  async start() {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.post('/auth/token', (req, res) => {
      const token = `ha-access-${++this.seq}`;
      this.users.set(token, this.currentUser);
      if (req.body.grant_type === 'authorization_code') {
        res.json({ access_token: token, refresh_token: `ha-refresh-${this.seq}`, expires_in: 1800, token_type: 'Bearer' });
      } else {
        this.refreshCalls++;
        if (!this.acceptRefresh || this.revoked.includes(req.body.refresh_token)) {
          res.status(400).json({ error: 'invalid_grant' });
          return;
        }
        res.json({ access_token: token, expires_in: 1800, token_type: 'Bearer' });
      }
    });
    app.post('/auth/revoke', (req, res) => { this.revoked.push(req.body.token); res.status(200).end(); });
    this.server = http.createServer(app);
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  lookup = async (token: string) => this.users.get(token) ?? null;

  stop() { this.server?.close(); }
}

let ha: FakeHomeAssistant;
let mcpCalls = 0;

async function withMcpServer(fn: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(createOAuthRouter({ haBaseUrl: ha.url, haPublicUrlOverride: 'https://ha.example.com', lookupUser: ha.lookup }));
  app.post('/mcp', authenticateToken, (req, res) => { mcpCalls++; res.json({ user: req.user }); });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await fn(base); } finally { server.close(); }
}

const verifier = 'test-code-verifier-0123456789-abcdefghijklmnop';
const challenge = base64url(createHash('sha256').update(verifier).digest());

/** Register, authorize, come back from "Home Assistant" and return our code. */
async function login(base: string): Promise<{ status: number; code?: string }> {
  const reg = await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://client.example/cb'] }) });
  const { client_id } = await reg.json() as any;
  const auth = await fetch(`${base}/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent('https://client.example/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=s1`, { redirect: 'manual' });
  const state = new URL(auth.headers.get('location')!).searchParams.get('state');
  const cb = await fetch(`${base}/callback?code=ha-code&state=${state}`, { redirect: 'manual' });
  if (cb.status !== 302) return { status: cb.status };
  const back = new URL(cb.headers.get('location')!);
  assert.equal(back.searchParams.get('state'), 's1');
  return { status: cb.status, code: back.searchParams.get('code')! };
}

function form(body: Record<string, string>) {
  return { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() };
}

async function redeem(base: string, code: string) {
  return fetch(`${base}/token`, form({ grant_type: 'authorization_code', code, code_verifier: verifier }));
}

const callMcp = (base: string, token: string) => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });

describe('OAuth flow without token passthrough', () => {
  beforeEach(async () => {
    resetTokenStoreForTests();
    ha = new FakeHomeAssistant();
    await ha.start();
    // Home Assistant tokens must never be needed to reach /mcp in these tests.
    setUserLookupForTests(async () => { throw new Error('authenticateToken must not ask Home Assistant'); });
    mcpCalls = 0;
  });
  afterEach(() => { ha.stop(); setUserLookupForTests(null); });

  test('the client gets tokens of this server, never Home Assistant tokens', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const res = await redeem(base, code!);
      assert.equal(res.status, 200);
      const tokens = await res.json() as any;
      assert.ok(tokens.access_token.startsWith(TOKEN_PREFIX));
      assert.ok(tokens.refresh_token.startsWith(TOKEN_PREFIX));
      assert.ok(!JSON.stringify(tokens).includes('ha-'));
      assert.equal(tokens.token_type, 'Bearer');

      const mcp = await callMcp(base, tokens.access_token);
      assert.equal(mcp.status, 200);
      const body = await mcp.json() as any;
      assert.equal(body.user.userId, 'u-admin');
    });
  });

  test('refresh rotates the tokens and checks with Home Assistant', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const first = await (await redeem(base, code!)).json() as any;
      const res = await fetch(`${base}/token`, form({ grant_type: 'refresh_token', refresh_token: first.refresh_token }));
      assert.equal(res.status, 200);
      const second = await res.json() as any;
      assert.equal(ha.refreshCalls, 1);
      assert.notEqual(second.refresh_token, first.refresh_token);
      assert.ok(second.access_token.startsWith(TOKEN_PREFIX));
      assert.equal((await callMcp(base, second.access_token)).status, 200);
    });
  });

  test('a login revoked in Home Assistant ends access at the next refresh', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const tokens = await (await redeem(base, code!)).json() as any;
      ha.acceptRefresh = false;
      const res = await fetch(`${base}/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }));
      assert.equal(res.status, 400);
      assert.equal((await res.json() as any).error, 'invalid_grant');
      assert.equal(grantCountForTests(), 0);
      assert.equal((await callMcp(base, tokens.access_token)).status, 401);
    });
  });

  test('a user who is no longer an administrator loses access at the next refresh', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const tokens = await (await redeem(base, code!)).json() as any;
      ha.currentUser = { ...admin, isAdmin: false };
      const res = await fetch(`${base}/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }));
      assert.equal(res.status, 400);
      assert.equal((await callMcp(base, tokens.access_token)).status, 401);
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(ha.revoked.length, 1);
    });
  });

  test('a non-administrator cannot log in, and their Home Assistant login is revoked', async () => {
    ha.currentUser = member;
    await withMcpServer(async (base) => {
      const result = await login(base);
      assert.equal(result.status, 403);
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(ha.revoked.length, 1);
      assert.equal(grantCountForTests(), 0);
    });
  });

  test('a wrong PKCE verifier gets no tokens', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const res = await fetch(`${base}/token`, form({ grant_type: 'authorization_code', code: code!, code_verifier: 'wrong' }));
      assert.equal(res.status, 400);
      assert.equal(grantCountForTests(), 0);
    });
  });

  test('an unknown token of ours is refused without asking Home Assistant', async () => {
    await withMcpServer(async (base) => {
      const res = await callMcp(base, `${TOKEN_PREFIX}does-not-exist`);
      assert.equal(res.status, 401);
    });
  });

  test('revocation ends the login and revokes it in Home Assistant', async () => {
    await withMcpServer(async (base) => {
      const { code } = await login(base);
      const tokens = await (await redeem(base, code!)).json() as any;
      const res = await fetch(`${base}/revoke`, form({ token: tokens.refresh_token }));
      assert.equal(res.status, 200);
      await new Promise((r) => setTimeout(r, 50)); // revocation at Home Assistant is fire-and-forget
      assert.equal(ha.revoked.length, 1);
      assert.equal((await callMcp(base, tokens.access_token)).status, 401);
      const again = await fetch(`${base}/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }));
      assert.equal(again.status, 400);
    });
  });

  test('a Home Assistant refresh token is not accepted at /token', async () => {
    await withMcpServer(async (base) => {
      const res = await fetch(`${base}/token`, form({ grant_type: 'refresh_token', refresh_token: 'ha-refresh-1' }));
      assert.equal(res.status, 400);
      assert.equal(ha.refreshCalls, 0);
    });
  });
});
