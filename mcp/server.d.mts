export declare function createServer(): Promise<{
  server: { connect(transport: unknown): Promise<void> };
  state: { online: boolean; quotaOn: boolean; retryDelayS: number };
  sim: { availability: string; prompt: string };
}>;
