import dotenv from 'dotenv';

dotenv.config();

export const env = {
  PORT: process.env.PORT ? Number(process.env.PORT) : 4000,
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  FRONTEND_URL: process.env.FRONTEND_URL ?? 'http://localhost:3000',
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? '',
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET ?? '',
};

export function assertEnv() {
  if (!env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
}
