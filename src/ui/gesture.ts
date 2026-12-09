// A press-drag-release gesture bound to one pointer. Only the pointer that pressed can move it or commit it. A cancel
// (pointercancel, lost capture, Escape) aborts it: nothing is returned, so nothing is ordered.
export interface Span<T> {
  a: T;
  b: T;
}

export class DragGesture<T> {
  private active: { id: number; a: T; b: T } | null = null;

  get current(): Span<T> | null {
    return this.active ? { a: this.active.a, b: this.active.b } : null;
  }

  // Starts a gesture at `at`. A press while another gesture is live is ignored: the first pointer keeps the drag.
  begin(id: number, at: T): boolean {
    if (this.active) return false;
    this.active = { id, a: at, b: at };
    return true;
  }

  // Follows the pointer that owns the gesture. `at` is null off the world, which keeps the last column.
  move(id: number, at: T | null): void {
    if (this.active && id === this.active.id && at !== null) this.active.b = at;
  }

  // The owning pointer's release commits the span. Any other pointer's release is ignored. A release off the world
  // ends the gesture at the last column it was over.
  end(id: number, at: T | null): Span<T> | null {
    if (!this.active || id !== this.active.id) return null;
    const span = { a: this.active.a, b: at ?? this.active.b };
    this.active = null;
    return span;
  }

  // Aborts the gesture: for the given pointer, or for any pointer when no id is given (Escape).
  abort(id?: number): void {
    if (this.active && (id === undefined || id === this.active.id)) this.active = null;
  }
}
