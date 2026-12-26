/**
 * WebBridge Remote - Optional Private Relay Server (Cloudflare Workers + Durable Objects)
 * Runs on standard HTTPS/WSS Port 443 (wss://<your-worker>.workers.dev)
 * Only forwards opaque E2EE ciphertext between 'pc' and 'mobile' peers in the same hashed room.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('WebBridge Private Relay is running (WSS Port 443).', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      });
    }
    const room = url.searchParams.get('room') || 'default';
    const id = env.ROOMS.idFromName(room);
    const stub = env.ROOMS.get(id);
    return stub.fetch(request);
  }
};

export class RelayRoom {
  constructor(state) {
    this.state = state;
    this.clients = new Set();
  }

  async fetch(request) {
    if (this.clients.size >= 4) {
      return new Response('Room full', { status: 429 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.clients.add(server);

    server.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ping') {
          server.send('{"type":"pong"}');
          return;
        }
        for (const peer of this.clients) {
          if (peer !== server && peer.readyState === 1) {
            peer.send(ev.data);
          }
        }
      } catch (_) {}
    });

    const cleanup = () => this.clients.delete(server);
    server.addEventListener('close', cleanup);
    server.addEventListener('error', cleanup);

    return new Response(null, { status: 101, webSocket: client });
  }
}
