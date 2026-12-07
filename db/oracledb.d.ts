declare module 'oracledb' {
  export interface ConnectionAttributes {
    user?: string;
    password?: string;
    connectString?: string;
    privilege?: number;
  }

  export interface ExecuteOptions {
    outFormat?: number;
    autoCommit?: boolean;
  }

  export interface Result<T = unknown> {
    rows?: T[];
    rowsAffected?: number;
  }

  export interface Connection {
    execute<T = unknown>(
      sql: string,
      bindParams?: Record<string, unknown> | unknown[],
      options?: ExecuteOptions
    ): Promise<Result<T>>;
    close(): Promise<void>;
  }

  export const SYSDBA: number;
  export const OUT_FORMAT_OBJECT: number;
  export function getConnection(connAttrs: ConnectionAttributes): Promise<Connection>;
}
