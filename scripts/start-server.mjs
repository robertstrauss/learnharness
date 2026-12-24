import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import next from 'next';
import { installServerShutdown } from './lib/graceful-server.mjs';

// This launcher serves the local production build. Electron's standalone
// launcher and next dev retain their own process lifecycles.
const { values } = parseArgs({ options: {
 hostname: { type: 'string', short: 'H', default: 'localhost' },
 port: { type: 'string', short: 'p', default: process.env.PORT ?? '3000' },
 help: { type: 'boolean', short: 'h' },
} });
if (values.help) {
 console.log('Usage: npm start -- [--hostname localhost] [--port 3000]');
 process.exit(0);
}
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 to 65535');
process.env.NODE_ENV = 'production';
const server = createServer();
const app = next({ dev: false, hostname: values.hostname, port, httpServer: server });
const lifetime = installServerShutdown(server, { close: () => app.close() });
await app.prepare();
if (!lifetime.isDraining()) {
 const handle = app.getRequestHandler();
 server.on('request', (req, res) => {
  if (lifetime.isDraining()) {
   res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain' });
   res.end('Server is shutting down.');
   return;
  }
  void handle(req, res).catch(error => {
   console.error('[server] Request failed:', error);
   if (!res.headersSent) res.writeHead(500);
   res.end();
  });
 });
 server.on('error', error => { console.error(error); process.exit(1); });
 server.listen(port, values.hostname, () => {
  console.log(`Ready at http://${values.hostname}:${server.address().port}`);
 });
}
