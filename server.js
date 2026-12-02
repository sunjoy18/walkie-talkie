// Office Walkie: push-to-talk relay server.
// Serves the web app and relays audio between connected people.
// Locally it uses HTTPS with a self-signed certificate (browsers need HTTPS for the mic).
// Behind a hosting platform that provides HTTPS, set PLAIN_HTTP=1.
// Set WALKIE_CODE to require a passcode to join.

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8443;
const PLAIN_HTTP = process.env.PLAIN_HTTP === '1';
const CODE = process.env.WALKIE_CODE || '';
const MAX_TALK_MS = 60000; // a transmission is cut off after 60 s

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

// Self-signed certificate, generated once and reused so people only accept the
// browser warning once. Regenerated if this machine gets a new IP address.
function loadCert(ips) {
  const selfsigned = require('selfsigned');
  const dir = path.join(__dirname, 'certs');
  const keyF = path.join(dir, 'key.pem'), certF = path.join(dir, 'cert.pem'), ipF = path.join(dir, 'ips.json');
  try {
    const saved = JSON.parse(fs.readFileSync(ipF, 'utf8'));
    if (ips.every(ip => saved.includes(ip))) {
      return { key: fs.readFileSync(keyF), cert: fs.readFileSync(certF) };
    }
  } catch (_) { /* generate below */ }
  const altNames = [{ type: 2, value: 'localhost' }, ...ips.map(ip => ({ type: 7, ip }))];
  const pems = selfsigned.generate([{ name: 'commonName', value: 'office-walkie' }], {
    days: 825, keySize: 2048, algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames }],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyF, pems.private);
  fs.writeFileSync(certF, pems.cert);
  fs.writeFileSync(ipF, JSON.stringify(ips));
  return { key: pems.private, cert: pems.cert };
}

const ips = lanIPs();
const pagePath = [path.join(__dirname, 'public', 'index.html'), path.join(__dirname, 'index.html')]
  .find(p => fs.existsSync(p));
if (!pagePath) { console.error('index.html not found. Put it in a "public" folder next to server.js.'); process.exit(1); }
const page = fs.readFileSync(pagePath);

const handler = (req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (req.url === '/' || req.url.startsWith('/?') || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(page);
  } else {
    res.writeHead(404); res.end('Not found');
  }
};
const server = PLAIN_HTTP ? http.createServer(handler) : https.createServer(loadCert(ips), handler);

const wss = new WebSocketServer({ server });
let nextId = 1;
const clients = new Map(); // ws -> { id, name }
const talkers = new Map(); // ws -> { to: id | null (everyone), timer }

const send = (c, o) => { if (c.readyState === 1) c.send(JSON.stringify(o)); };
const find = id => { for (const [w, c] of clients) if (c.id === id) return w; return null; };
const roster = () => [...clients.values()];

// Who hears this talker: everyone else, or just the chosen person.
function receiversOf(t) {
  const s = talkers.get(t);
  if (!s) return [];
  if (s.to == null) return [...clients.keys()].filter(c => c !== t);
  const r = find(s.to);
  return r ? [r] : [];
}

// Is anyone currently talking to this client?
function talkerHeardBy(ws) {
  const me = clients.get(ws);
  for (const [t, s] of talkers) if (t !== ws && (s.to == null || (me && s.to === me.id))) return t;
  return null;
}

function stopTalk(ws) {
  const s = talkers.get(ws);
  if (!s) return;
  clearTimeout(s.timer);
  const rec = receiversOf(ws);
  talkers.delete(ws);
  const me = clients.get(ws);
  rec.forEach(r => send(r, { t: 'idle', id: me && me.id }));
}

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data, isBinary) => {
    if (isBinary) { // audio frame: relay only from an active talker
      if (!talkers.has(ws)) return;
      receiversOf(ws).forEach(r => { if (r.readyState === 1) r.send(data, { binary: true }); });
      return;
    }
    let m; try { m = JSON.parse(data.toString()); } catch (_) { return; }

    if (m.t === 'join') {
      if (CODE && m.code !== CODE) { send(ws, { t: 'denied' }); return ws.close(); }
      const name = String(m.name || 'Guest').slice(0, 24);
      const existing = clients.get(ws);
      const me = existing || { id: nextId++, name };
      me.name = name;
      clients.set(ws, me);
      send(ws, { t: 'welcome', id: me.id });
      const list = { t: 'roster', people: roster() };
      wss.clients.forEach(c => { if (clients.has(c)) send(c, list); });
      for (const [t, s] of talkers) { // tell a late joiner about a live broadcast
        if (s.to == null && t !== ws) send(ws, { t: 'talking', id: clients.get(t).id, name: clients.get(t).name, private: false });
      }
      return;
    }

    const me = clients.get(ws);
    if (!me) return; // must join first

    if (m.t === 'start') {
      if (talkers.has(ws)) return;
      const to = m.to == null ? null : Number(m.to);
      const busy = who => send(ws, { t: 'busy', by: who });
      const heard = talkerHeardBy(ws);
      if (heard) return busy(clients.get(heard).name); // someone is talking to you: wait
      if (to == null) {
        const other = [...talkers.keys()][0];
        if (other) return busy(clients.get(other).name); // a broadcast reaches everyone
      } else {
        const target = find(to);
        if (!target) return busy('(person went offline)');
        if (talkers.has(target)) return busy(clients.get(target).name);
        const h = talkerHeardBy(target);
        if (h) return busy(clients.get(target).name + ' is on another call');
      }
      const timer = setTimeout(() => { stopTalk(ws); send(ws, { t: 'cutoff' }); }, MAX_TALK_MS);
      talkers.set(ws, { to, timer });
      receiversOf(ws).forEach(r => send(r, { t: 'talking', id: me.id, name: me.name, private: to != null }));
    } else if (m.t === 'stop') {
      stopTalk(ws);
    } else if (m.t === 'ping') { // "come here" chime; never rings the caller
      const to = m.to == null ? null : Number(m.to);
      const msg = { t: 'ping', from: me.name, private: to != null };
      if (to == null) wss.clients.forEach(c => { if (c !== ws && clients.has(c)) send(c, msg); });
      else { const r = find(to); if (r) send(r, msg); }
    }
  });

  ws.on('close', () => {
    stopTalk(ws);
    // anyone talking privately to this person is cut off
    const me = clients.get(ws);
    clients.delete(ws);
    if (me) {
      for (const [t, s] of [...talkers]) if (s.to === me.id) { stopTalk(t); send(t, { t: 'cutoff' }); }
      const list = { t: 'roster', people: roster() };
      wss.clients.forEach(c => { if (clients.has(c)) send(c, list); });
    }
  });
});

// Drop dead connections (phones that left the Wi-Fi, laptops that slept)
setInterval(() => {
  wss.clients.forEach(c => {
    if (!c.isAlive) return c.terminate();
    c.isAlive = false; c.ping();
  });
}, 15000);

server.listen(PORT, '0.0.0.0', () => {
  if (PLAIN_HTTP) return console.log(`Office Walkie running on port ${PORT} (plain HTTP, TLS handled by the host)`);
  console.log('Office Walkie is running. Open one of these on any device on the same Wi-Fi:');
  (ips.length ? ips : ['localhost']).forEach(ip => console.log(`  https://${ip}:${PORT}`));
});
