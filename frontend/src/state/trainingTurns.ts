/** The longest a save waits for the one before it: a connection that hangs mustn't hold it back for good. */
const WAIT_MS = 10_000;

let last: Promise<unknown> = Promise.resolve();
let turns = 0;

/**
 * Whatever changes Your training on the server (its own saves, a plan's answers, Go easy for good) is sent one at a
 * time: two on their way could reach it the other way round. Once its answer is in, `newest` says whether it's still
 * the last one sent. If not, what the server has can't be told from that answer.
 */
export function inTurn<T>(save: (newest: () => boolean) => Promise<T>): Promise<T> {
  const mine = last.then(() => {
    const turn = ++turns;
    return save(() => turn === turns);
  });
  last = last.then(() => Promise.race([mine, new Promise((done) => setTimeout(done, WAIT_MS))])).catch(() => undefined);
  return mine;
}
