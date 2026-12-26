import { setTimeout as delay } from 'node:timers/promises';
import { redactHome } from '../record/index.ts';
import { ballastRunDir } from '../phases/cache/sweep.ts';
import { describeExit, EngineDeathError, type EngineExit } from './death.ts';
import type { BenchCollaborators, EngineSession, LaunchedEngine } from './index.ts';
import { engineNote, type EngineNoteFile } from './leftover.ts';

/** A tail of this size or more may have lost its beginning (the launcher keeps 4 KiB). */
const FULL_TAIL_BYTES = 4096 - 3;
/** The last output can arrive just after the exit. */
const DRAIN_MS = 100;

/**
 * The engine's last stderr lines, safe to store and print: the home directory is replaced. The
 * first line of a cut tail is dropped, because half a home path would not be recognised.
 */
export function cleanOutput(tail: string, home: string): string {
  let text = tail;
  if (Buffer.byteLength(tail) >= FULL_TAIL_BYTES) {
    const line = /[\r\n]/.exec(tail) ?? /\s/.exec(tail);
    text = line === null ? '' : tail.slice(line.index + 1);
  }
  return redactHome(text, home).trim();
}

/** `cleanOutput` of a running or ended engine; empty when its output cannot be seen. */
export async function lastOutput(engine: LaunchedEngine, home: string): Promise<string> {
  if (engine.stderrTail === undefined) return '';
  await delay(DRAIN_MS);
  return cleanOutput(engine.stderrTail(), home);
}

/** The error of a run whose engine still answers, with what the engine last wrote. */
export async function withOutput(
  error: unknown,
  engine: LaunchedEngine,
  home: string,
): Promise<unknown> {
  const output = await lastOutput(engine, home);
  if (output === '' || !(error instanceof Error)) return error;
  return new Error(`${error.message}\nlast engine output:\n${output}`, { cause: error });
}

/**
 * An engine session whose launches carry the run guards of P0-60: an engine the system killed
 * for memory ends as `killed-by-jetsam`, no error of a launch names the home directory, and the
 * engine is noted in the run directory for as long as it runs.
 */
export function guardSession(
  session: EngineSession,
  c: Pick<BenchCollaborators, 'jetsamReason' | 'home' | 'lockPath' | 'warn'>,
): EngineSession {
  return {
    ...session,
    async launch(values, signal, onStart) {
      const since = Date.now();
      let started: number | undefined;
      let note: EngineNoteFile | undefined;
      const classify = async (exit: EngineExit): Promise<EngineExit> => {
        // Jetsam kills with SIGKILL; nothing else is worth waiting for a report.
        const killed = exit.class === 'signal' && exit.signal === 'SIGKILL';
        if (started === undefined || !(killed || exit.class === 'refused')) return exit;
        const reason = await c.jetsamReason(started, since);
        return reason === null ? exit : { class: 'killed-by-jetsam', reason };
      };
      try {
        const engine = await session.launch(values, signal, (pid) => {
          started = pid;
          note = engineNote(ballastRunDir(c.lockPath), pid, c.warn);
          note.write();
          onStart?.(pid);
        });
        started = engine.pid;
        // A script engine (`#!/usr/bin/env`) has its final command line only now.
        note?.write();
        const stop = async () => {
          await engine.stop();
          await note?.remove();
        };
        return { ...engine, stop, classify };
      } catch (error) {
        await note?.remove();
        if (error instanceof EngineDeathError) {
          const exit = await classify(error.exit);
          const tail = cleanOutput(error.stderrTail, c.home);
          throw new EngineDeathError(describeExit(exit), exit, error.argv, tail);
        }
        if (!(error instanceof Error)) throw error;
        const message = redactHome(error.message, c.home);
        throw message === error.message ? error : new Error(message, { cause: error });
      }
    },
  };
}
