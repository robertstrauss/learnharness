import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { writeFileSync } from 'node:fs';
import { installServerShutdown } from '../../../scripts/lib/graceful-server.mjs';
import { registerShutdownParticipant } from '../../../lib/server-shutdown.mjs';
import { eventsResponse } from '../../../src/server/events-stream.ts';
import { emit } from '../../../src/core/events.ts';
import { registerTurn, unregisterTurn } from '../../../src/server/turn-runs.ts';
const mode = process.argv[2];
const savePath = process.argv[3];
let aborting = false;
if (mode === 'work') registerTurn('fixture', {
 abort() {
  if (aborting) return;
  aborting = true;
  console.log('ABORT');
  setTimeout(() => { writeFileSync(savePath, 'partial saved'); unregisterTurn('fixture'); }, 300);
 },
 subscribe() { throw Error('Not used'); },
});
if (mode === 'hung') registerShutdownParticipant('hung', { active: () => 1, cancel() {} });
const server = createServer((req, res) => {
 const response = eventsResponse();
 res.writeHead(200, Object.fromEntries(response.headers));
 const source = Readable.fromWeb(response.body);
 source.pipe(res);
 res.once('close', () => source.destroy());
 emit('activity-changed', {});
});
installServerShutdown(server, {
 close: async () => { if (mode === 'close-hung') await new Promise(() => {}); console.log('CLEAN'); },
 deadlineMs: ['hung', 'close-hung'].includes(mode) ? 200 : 5000,
});
server.listen(0, '127.0.0.1', () => console.log(`PORT ${server.address().port}`));
