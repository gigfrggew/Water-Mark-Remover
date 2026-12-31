/** Splits long work into short turns, so the page stays alive and a cancel can get through. */
export class Pace {
  private last = performance.now();
  constructor(private readonly signal?: AbortSignal) {}

  due(): boolean {
    return performance.now() - this.last > 40;
  }

  async rest() {
    await nextTurn();
    this.signal?.throwIfAborted();
    this.last = performance.now();
  }
}

/** Lets waiting events run first. A timer would add up to 15 ms to every pause. */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}
