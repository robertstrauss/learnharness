import { activeShutdownWork, beginServerDrain, cancelServerWork, isServerDraining } from '../../lib/server-shutdown.mjs';

/** Own HTTP draining separately from work settlement: an idle SSE connection
 * must not prevent cancellation, and a detached agent must not lose its save.
 * @param {import('node:http').Server} server
 * @param {{close: () => Promise<void>, log?: (message: string) => void, exit?: (code: number) => void, deadlineMs?: number}} options
 */
export function installServerShutdown(server, options) {
 const log = options.log ?? console.warn;
 const exit = options.exit ?? (code => process.exit(code));
 const sockets = new Set();
 let firstInterruptAt;
 let exitCode = 130;
 let httpClosed = false;
 let cancelling = false;
 let finishing = false;
 let poll;
 let deadline;
 server.on('connection', socket => {
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
  if (isServerDraining()) socket.destroy();
 });
 function finish() {
  if (finishing) return;
  finishing = true;
  void options.close().then(() => {
   clearInterval(poll);
   clearTimeout(deadline);
   process.off('SIGINT', interrupt);
   process.off('SIGTERM', terminate);
   exit(exitCode);
  }).catch(error => {
   log(`[shutdown] Cleanup failed: ${error}`);
   exit(exitCode);
  });
 }
 function check() {
  if (activeShutdownWork() !== 0) return;
  if (cancelling) for (const socket of sockets) socket.destroy();
  if (httpClosed) finish();
 }
 function drain() {
  if (isServerDraining()) return;
  beginServerDrain();
  server.close(() => { httpClosed = true; check(); });
  server.closeIdleConnections();
  poll = setInterval(check, 50);
  if (sockets.size || activeShutdownWork()) {
   log('[shutdown] Shutdown waiting for connected clients or active work. Press Ctrl+C again to cancel work and close connections; unfinished output may be lost.');
  }
  check();
 }
 function cancel() {
  if (cancelling) return;
  cancelling = true;
  log('[shutdown] Cancelling work and closing connections; allowing up to 5 seconds for saving and cleanup.');
  // Arm before callbacks: a failed/hung cleanup cannot disable the deadline.
  deadline = setTimeout(() => {
   log('[shutdown] Cleanup deadline reached. Exiting; unfinished output may not have been saved.');
   for (const socket of sockets) socket.destroy();
   exit(exitCode);
  }, options.deadlineMs ?? 5000);
  cancelServerWork();
  check();
 }
 function interrupt() {
  const now = performance.now();
  if (firstInterruptAt === undefined) { firstInterruptAt = now; drain(); return; }
  // A shell and its launcher can forward the same terminal signal twice.
  if (now - firstInterruptAt < 250) return;
  cancel();
 }
 function terminate() { exitCode = 143; drain(); cancel(); }
 process.on('SIGINT', interrupt);
 process.on('SIGTERM', terminate);
 return { isDraining: isServerDraining };
}
