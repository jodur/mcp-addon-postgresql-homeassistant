import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  authenticateToken,
  homeAssistantWebSocketUrl,
  setUserLookupForTests,
  type HomeAssistantUser,
} from './home-assistant-auth';

async function withServer(fn: (base: string) => Promise<void>) {
  const app = express();
  app.post('/mcp', authenticateToken, (req, res) => { res.json({ ok: true, user: req.user }); });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await fn(base); } finally { server.close(); }
}

function post(base: string, token?: string) {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

const admin: HomeAssistantUser = { id: 'u-admin', name: 'Admin', isAdmin: true };
const member: HomeAssistantUser = { id: 'u-member', name: 'Family member', isAdmin: false };

describe('homeAssistantWebSocketUrl', () => {
  test('maps the base URL to the WebSocket API', () => {
    assert.equal(homeAssistantWebSocketUrl('http://homeassistant:8123'), 'ws://homeassistant:8123/api/websocket');
    assert.equal(homeAssistantWebSocketUrl('http://homeassistant:8123/'), 'ws://homeassistant:8123/api/websocket');
    assert.equal(homeAssistantWebSocketUrl('http://homeassistant:8123/api'), 'ws://homeassistant:8123/api/websocket');
    assert.equal(homeAssistantWebSocketUrl('https://ha.example.com'), 'wss://ha.example.com/api/websocket');
    assert.equal(homeAssistantWebSocketUrl('http://supervisor/core'), 'ws://supervisor/core/websocket');
  });
});

describe('authenticateToken', () => {
  afterEach(() => setUserLookupForTests(null));

  test('lets a Home Assistant administrator in', async () => {
    setUserLookupForTests(async (t) => (t === 'admin-token' ? admin : null));
    await withServer(async (base) => {
      const res = await post(base, 'admin-token');
      assert.equal(res.status, 200);
      const body = await res.json() as any;
      assert.equal(body.user.userId, 'u-admin');
      assert.equal(body.user.isAdmin, true);
    });
  });

  test('refuses a valid token of a user who is not an administrator', async () => {
    setUserLookupForTests(async () => member);
    await withServer(async (base) => {
      const res = await post(base, 'member-token');
      assert.equal(res.status, 403);
    });
  });

  test('refuses an invalid token with an invalid_token challenge', async () => {
    setUserLookupForTests(async () => null);
    await withServer(async (base) => {
      const res = await post(base, 'bad-token');
      assert.equal(res.status, 401);
      assert.ok((res.headers.get('www-authenticate') || '').includes('error="invalid_token"'));
    });
  });

  test('refuses a request without a token', async () => {
    setUserLookupForTests(async () => admin);
    await withServer(async (base) => {
      const res = await post(base);
      assert.equal(res.status, 401);
    });
  });

  test('answers 503 when Home Assistant cannot be asked', async () => {
    setUserLookupForTests(async () => { throw new Error('unreachable'); });
    await withServer(async (base) => {
      const res = await post(base, 'any-token');
      assert.equal(res.status, 503);
    });
  });

  test('asks Home Assistant once per token within the cache time', async () => {
    let calls = 0;
    setUserLookupForTests(async () => { calls++; return admin; });
    await withServer(async (base) => {
      assert.equal((await post(base, 'cached-token')).status, 200);
      assert.equal((await post(base, 'cached-token')).status, 200);
      assert.equal(calls, 1);
      assert.equal((await post(base, 'other-token')).status, 200);
      assert.equal(calls, 2);
    });
  });
});
