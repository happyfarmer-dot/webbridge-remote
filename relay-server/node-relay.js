/**
 * WebBridge Remote - Optional Self-Hosted Node.js WebSocket Relay (Zero dependencies!)
 * Usage: node relay-server/node-relay.js [port=8787]
 * Put behind Nginx / Caddy / Cloudflare Tunnel for wss:// on Port 443.
 */
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = parseInt(process.argv[2] || process.env.PORT || '8787', 10);
const rooms = new Map();

function makeWsFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('WebBridge Node Relay running.\n');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const url = new URL(req.url || '/', 'http://localhost');
  const roomName = url.searchParams.get('room') || 'default';
  if (!rooms.has(roomName)) rooms.set(roomName, new Set());
  const peers = rooms.get(roomName);
  peers.add(socket);

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        len = Number(buf.readBigUInt64BE(2)); off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) break;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
      buf = buf.subarray(off + maskLen + len);

      if (opcode === 0x08) { socket.end(); break; }
      if (opcode === 0x09) { socket.write(Buffer.from([0x8a, 0x00])); continue; }
      if (opcode !== 0x01) continue;

      if (mask) {
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      }
      const text = data.toString('utf8');
      try {
        const msg = JSON.parse(text);
        if (msg.type === 'ping') {
          socket.write(makeWsFrame('{"type":"pong"}'));
          continue;
        }
      } catch (_) {}

      const frame = makeWsFrame(text);
      for (const p of peers) {
        if (p !== socket && !p.destroyed) p.write(frame);
      }
    }
  });

  const cleanup = () => {
    peers.delete(socket);
    if (peers.size === 0) rooms.delete(roomName);
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, () => {
  console.log(`WebBridge Node Relay listening on ws://0.0.0.0:${PORT}`);
});
