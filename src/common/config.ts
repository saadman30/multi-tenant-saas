export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export const databaseConfig = (): DatabaseConfig => {
  const injectSuperuser = process.env.FAILURE_INJECT_SUPERUSER === 'true';

  return {
    host: process.env.DATABASE_HOST || 'localhost',
    port: parseInt(process.env.DATABASE_PORT || '5432', 10),
    database: process.env.DATABASE_NAME || 'multi_tenant_saas',
    user: injectSuperuser
      ? process.env.DATABASE_ADMIN_USER || 'postgres'
      : process.env.DATABASE_USER || 'app_role',
    password: injectSuperuser
      ? process.env.DATABASE_ADMIN_PASSWORD || 'postgres'
      : process.env.DATABASE_PASSWORD || 'app_role_password',
  };
};

export const TENANT_HEADER = 'x-tenant-id';
export const REQUEST_ID_HEADER = 'x-request-id';
