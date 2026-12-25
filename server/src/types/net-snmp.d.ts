declare module 'net-snmp' {
  export interface Varbind {
    oid: string;
    type: number;
    value: unknown;
  }

  export interface SessionOptions {
    version?: number;
    timeout?: number;
    retries?: number;
  }

  export interface SnmpSession {
    get(oids: string[], callback: (err: Error | null, varbinds: Varbind[]) => void): void;
    subtree(
      oid: string,
      maxRepetitions: number,
      feedCallback: (varbinds: Varbind[]) => void,
      doneCallback: (err: Error | null) => void
    ): void;
    close(): void;
  }

  export const Version2c: number;
  export function createSession(host: string, community: string, options?: SessionOptions): SnmpSession;
  export function isVarbindError(varbind: Varbind): boolean;

  const snmp: {
    Version2c: number;
    createSession: typeof createSession;
    isVarbindError: typeof isVarbindError;
  };
  export default snmp;
}
