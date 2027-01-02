import { EventEmitter } from 'node:events';
import {
  Agent,
  createServer,
  type IncomingMessage,
  type RequestListener,
  request,
  type Server,
} from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onStopSignal, requestStopper } from './shutdown';

describe('onStopSignal', () => {
  function signals(stop: () => Promise<unknown>, ms?: number) {
    const source = new EventEmitter();
    const exit = vi.fn();
    onStopSignal(stop, { source, exit, ms });
    return { source, exit };
  }

  it('exits cleanly once everything has stopped, whatever other signals come', async () => {
    let finish = () => {};
    const stop = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { source, exit } = signals(stop);
    source.emit('SIGTERM');
    source.emit('SIGTERM');
    source.emit('SIGINT');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stop).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(exit.mock.calls).toEqual([[0]]));
  });

  it('exits when something never stops', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { source, exit } = signals(() => new Promise(() => {}), 50);
    source.emit('SIGTERM');
    await vi.waitFor(() => expect(exit.mock.calls).toEqual([[0]]));
    expect(warn).toHaveBeenCalledOnce();
  });

  it('exits when something fails to stop', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { source, exit } = signals(async () => {
      throw new Error('gone');
    });
    source.emit('SIGTERM');
    await vi.waitFor(() => expect(exit.mock.calls).toEqual([[0]]));
    expect(error).toHaveBeenCalledOnce();
  });
});

describe('requestStopper', () => {
  let server: Server;
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  /** `ms` is long enough for a test to fail when something is waited for that should not be. */
  async function listen(handler: RequestListener, ms = 4000) {
    server = createServer(handler);
    const stop = requestStopper(server, { cut: (path) => path === '/poll', ms });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const arrived = () => new Promise((resolve) => server.once('request', resolve));
    const get = (path: string) =>
      fetch(`http://127.0.0.1:${port}${path}`).then(
        (response) => response.text(),
        () => 'cut off',
      );
    const timed = async () => {
      const started = Date.now();
      await stop();
      return Date.now() - started;
    };
    return { port, arrived, get, timed };
  }

  it('lets a request finish, and takes no more', async () => {
    const { arrived, get, timed } = await listen((_request, response) => {
      setTimeout(() => response.end('saved'), 200);
    });
    const arriving = arrived();
    const write = get('/trackers');
    await arriving;
    expect(await timed()).toBeLessThan(2000);
    expect(await write).toBe('saved');
    expect(await get('/trackers')).toBe('cut off');
  });

  it('has the connection closed after the answer, so that no other request comes on it', async () => {
    const { port, arrived, timed } = await listen((_request, response) => {
      setTimeout(() => response.writeHead(200, { 'Content-Length': 5 }).end('saved'), 100);
    });
    const arriving = arrived();
    const answer = fetch(`http://127.0.0.1:${port}/trackers`);
    await arriving;
    await timed();
    expect((await answer).headers.get('connection')).toBe('close');
  });

  it('says so too to a request that comes on an open connection during the stop', async () => {
    const { port, arrived, get, timed } = await listen((incoming, response) => {
      if (incoming.url === '/first') {
        // On its way already, so its connection stays open for another request.
        response.writeHead(200, { 'Content-Length': 5 }).write('sav');
        setTimeout(() => response.end('ed'), 100);
      } else if (incoming.url === '/second') {
        setTimeout(() => response.writeHead(200, { 'Content-Length': 5 }).end('saved'), 50);
      } else setTimeout(() => response.end('saved'), 600);
    });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const ask = (path: string) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        request({ port, host: '127.0.0.1', path, agent }, (response) => {
          response.resume().on('end', () => resolve(response));
        })
          .on('error', reject)
          .end();
      });
    // Holds the stop open meanwhile.
    let arriving = arrived();
    const slow = get('/slow');
    await arriving;
    arriving = arrived();
    const first = ask('/first');
    await arriving;
    const stopping = timed();
    expect((await first).headers.connection).toBe('keep-alive');
    expect((await ask('/second')).headers.connection).toBe('close');
    expect(await slow).toBe('saved');
    await stopping;
    agent.destroy();
  });

  it('does not wait for a poll, or for a connection without a request', async () => {
    const { port, arrived, get, timed } = await listen(() => {});
    const silent = connect(port, '127.0.0.1');
    const closed = new Promise((resolve) => silent.on('close', resolve));
    await new Promise((resolve) => silent.on('connect', resolve));
    const arriving = arrived();
    const poll = get('/poll?live=true');
    await arriving;
    expect(await timed()).toBeLessThan(2000);
    expect(await poll).toBe('cut off');
    await closed;
  });

  it('does not wait for connections that are kept for a next request', async () => {
    const { port, timed } = await listen((_request, response) => response.end('saved'));
    server.keepAliveTimeout = 180_000;
    const closed = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const idle = connect(port, '127.0.0.1');
        const end = new Promise((resolve) => idle.on('close', resolve));
        idle.write('GET /trackers HTTP/1.1\r\nHost: localhost\r\n\r\n');
        await new Promise((resolve) => idle.once('data', resolve));
        return { end };
      }),
    );
    expect(await timed()).toBeLessThan(2000);
    await Promise.all(closed.map(({ end }) => end));
  });

  it('cuts off a request that takes too long', async () => {
    const { arrived, get, timed } = await listen(() => {}, 100);
    const arriving = arrived();
    const upload = get('/backup');
    await arriving;
    expect(await timed()).toBeLessThan(2000);
    expect(await upload).toBe('cut off');
  });
});
