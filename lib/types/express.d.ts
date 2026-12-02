export {};

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: {
        sub: number;
        actorType: 'CUSTOMER' | 'ADMIN';
        role?: 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN';
        cif?: string;
        jti?: string;
      };
    }
  }
}
