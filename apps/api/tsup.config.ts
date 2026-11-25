import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/vercel.ts', 'src/worker.ts'],
  format: ['esm'],
  clean: true,
  splitting: false,
  noExternal: ['@coffee/shared'],
  external: [
    'pg',
    'ioredis',
    'fastify',
    'stripe',
    'drizzle-orm',
    'nodemailer',
    'zod',
    '@fastify/cookie',
    '@fastify/cors',
    '@fastify/helmet',
    '@fastify/rate-limit',
    '@open-policy-agent/opa-wasm',
    'sharp',
    /^better-auth/
  ]
});
