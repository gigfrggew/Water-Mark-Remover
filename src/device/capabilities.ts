/** What runs the AI: the graphics chip, the processor (slower), or nothing. */
export interface Capabilities { ai: 'gpu' | 'cpu' | 'none' }

/** Devices reporting less memory than this, in GB, would close the page while loading the AI. */
const LEAST_MEMORY = 3;

/** Asks what this device can do. Never looks at its brand or model. */
export async function detectCapabilities(): Promise<Capabilities> {
  const { deviceMemory, gpu } = navigator as unknown as { deviceMemory?: number; gpu?: { requestAdapter(): Promise<object | null> } };
  // Browsers only allow the tools the AI needs on secure addresses.
  if (!isSecureContext || typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function' || (deviceMemory ?? 8) < LEAST_MEMORY) return { ai: 'none' };
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return { ai: adapter ? 'gpu' : 'cpu' };
}
