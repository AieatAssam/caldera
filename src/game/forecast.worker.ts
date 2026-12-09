// Runs the flow forecast off the main thread. One request per worker: the page posts a snapshot, the worker posts
// progress ticks, then the result. The page terminates the worker to cancel.
import { forecastOf, restoreLevel, type ForecastSnapshot } from './forecast';

export type ForecastMessage = { kind: 'progress'; tick: number } | { kind: 'done'; cells: Uint16Array };

// The worker's global scope, typed without the webworker lib (the project compiles against the DOM lib).
interface WorkerScope {
  onmessage: ((e: MessageEvent<ForecastSnapshot>) => void) | null;
  postMessage(message: ForecastMessage, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e: MessageEvent<ForecastSnapshot>): void => {
  const cells = forecastOf(restoreLevel(e.data), (tick) => scope.postMessage({ kind: 'progress', tick }));
  scope.postMessage({ kind: 'done', cells }, [cells.buffer]);
};
