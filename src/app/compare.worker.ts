// Background comparison for larger images. Runs entirely in this tab; it only
// receives pixel buffers from the page and sends results back to it.
import { createHandler, type WorkerRequest } from "../core/analyze";

const handle = createHandler();
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};
scope.onmessage = (e) => {
  const reply = handle(e.data);
  if (reply) scope.postMessage(reply.response, reply.transfer);
};
