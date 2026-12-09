// Tracks whether a renderer's GPU device or context is gone. Listeners hear about each loss once, with its reason.
export class LossState {
  private reason: string | null = null;
  private readonly listeners: ((reason: string) => void)[] = [];

  get lost(): boolean {
    return this.reason !== null;
  }

  get lostReason(): string | null {
    return this.reason;
  }

  onLost(callback: (reason: string) => void): void {
    this.listeners.push(callback);
  }

  markLost(reason: string): void {
    if (this.reason !== null) return;
    this.reason = reason;
    for (const l of this.listeners) l(reason);
  }

  recovered(): void {
    this.reason = null;
  }
}
