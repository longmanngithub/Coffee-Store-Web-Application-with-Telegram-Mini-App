import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/vercel.ts'],
  format: ['esm'],
  clean: true,
  splitting: false,
  noExternal: ['@coffee/shared'],
  external: [
    'pg',
    'fastify',
    'stripe',
    'drizzle-orm',
    'nodemailer',
    'zod',
    '@fastify/cookie',
    '@fastify/cors',
    '@fastify/helmet',
    '@fastify/rate-limit',
    /^better-auth/
  ]
});
