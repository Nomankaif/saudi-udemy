export async function waitForAdminService(
  apiUrl: string,
  request: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await request(`${apiUrl}/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return true;
      if (response.status < 500) return false;
    } catch {
      // A sleeping backend may close the connection while it starts.
    }
    if (attempt < 2) await pause(1_000);
  }
  return false;
}
