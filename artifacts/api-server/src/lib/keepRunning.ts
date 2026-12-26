/**
 * @purpose Holds a process that listens on nothing open until it is told to stop: every timer the worker role runs is unreferenced, so without this it would exit as soon as it was idle.
 * @subsystem hosting
 */

/** Keeps the process alive; the answer ends it, as a server's shutdown does. */
export function keepRunning(exit: (code: number) => void = (code) => process.exit(code)): (signal: string) => void {
  const hold = setInterval(() => {}, 2 ** 31 - 1);
  return () => {
    clearInterval(hold);
    exit(0);
  };
}
