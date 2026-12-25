/** A listener that stands where a database would be, and counts who connects (G1-55). */
import { connect, createServer } from 'node:net';

export interface Sentinel {
  readonly port: number;
  readonly knocks: number;
  /** Connects to itself and resolves once the connection has ended: the control that a knock is counted. */
  knock(): Promise<void>;
  close(): Promise<void>;
}

export async function openSentinel(): Promise<Sentinel> {
  let knocks = 0;
  const server = createServer((socket) => {
    knocks += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return {
    port,
    get knocks() {
      return knocks;
    },
    knock: () => new Promise<void>((done) => connect(port, '127.0.0.1').on('close', () => done()).on('error', () => done())),
    close: () => new Promise<void>((done) => void server.close(() => done())),
  };
}
