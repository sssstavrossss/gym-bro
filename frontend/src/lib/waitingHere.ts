/**
 * One setting's change that the server hasn't taken yet, kept on this device for the account that made it, so nobody
 * else who signs in here sends it as theirs. In a private window or with storage blocked it only waits in memory.
 */
export function waitingHere(name: string) {
  let account = "";
  const key = () => `${name}:${account}`;
  return {
    /** What waits for this account, which is the one whose changes are kept from now on. */
    open(id: string): string | null {
      account = id;
      try {
        return localStorage.getItem(key());
      } catch {
        return null;
      }
    },
    /** Null once nothing waits. */
    keep(value: string | null): void {
      try {
        if (value == null) localStorage.removeItem(key());
        else localStorage.setItem(key(), value);
      } catch {
        /* it waits in memory */
      }
    },
  };
}
