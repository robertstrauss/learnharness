/** Shared between the unbundled launcher and Next's separately bundled routes. */
const key = Symbol.for('learnharness.server-shutdown.v1');
/** @typedef {{active: () => number, cancel: () => void}} Participant */
/** @type {{phase: 'running'|'draining'|'cancelling', participants: Map<string, Participant>, streams: Set<() => void>}} */
const state = globalThis[key] ??= { phase: 'running', participants: new Map(), streams: new Set() };

export function isServerDraining() { return state.phase !== 'running'; }
export function isServerCancelling() { return state.phase === 'cancelling'; }
export function beginServerDrain() { if (state.phase === 'running') state.phase = 'draining'; }
/** @param {string} name @param {Participant} participant */
export function registerShutdownParticipant(name, participant) {
 state.participants.set(name, participant);
 if (isServerCancelling()) participant.cancel();
}
export function activeShutdownWork() {
 let count = 0;
 for (const participant of state.participants.values()) count += participant.active();
 return count;
}
/** @param {() => void} close */
export function registerShutdownStream(close) {
 if (isServerCancelling()) { close(); return () => {}; }
 state.streams.add(close);
 return () => { state.streams.delete(close); };
}
export function cancelServerWork() {
 state.phase = 'cancelling';
 for (const close of [...state.streams]) {
  try { close(); } catch (error) { console.error('[shutdown] Stream cleanup failed:', error); }
 }
 for (const participant of state.participants.values()) {
  try { participant.cancel(); } catch (error) { console.error('[shutdown] Work cancellation failed:', error); }
 }
}
