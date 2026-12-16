import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { listenOrReject } from './start-server.js';

describe('listenOrReject', () => {
  it('rejects when the port is already in use', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r));
    const { port } = blocker.address() as AddressInfo;
    try {
      await expect(listenOrReject(express(), port, '127.0.0.1')).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      blocker.close();
    }
  });
  it('resolves with a listening server on a free port', async () => {
    const server = await listenOrReject(express(), 0, '127.0.0.1');
    expect(server.listening).toBe(true);
    server.close();
  });
});
