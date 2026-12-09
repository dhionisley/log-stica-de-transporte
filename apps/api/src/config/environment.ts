import { z } from 'zod';

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z
      .string()
      .url()
      .refine((value) => ['postgres:', 'postgresql:'].includes(new URL(value).protocol), {
        message: 'must use the postgres or postgresql protocol',
      }),
    REDIS_URL: z
      .string()
      .url()
      .refine((value) => ['redis:', 'rediss:'].includes(new URL(value).protocol), {
        message: 'must use the redis or rediss protocol',
      }),
    OTEL_SERVICE_NAME: z.string().trim().min(1).default('transport-api'),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3001,http://localhost:3000,http://127.0.0.1:3001'),
    OUTBOX_WORKER_ENABLED: z
      .enum(['true', 'false'])
      .default('false'),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(2000),
  })
  .passthrough();

export type Environment = z.infer<typeof environmentSchema>;

export function parseCorsOrigins(raw?: string): string[] | boolean {
  if (!raw || raw.trim() === '*') {
    return true;
  }
  const origins = raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  return origins.length > 0 ? origins : ['http://localhost:3001', 'http://localhost:3000'];
}

export function validateEnvironment(input: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const fields = [...new Set(result.error.issues.map((issue) => issue.path.join('.') || 'environment'))];
  throw new Error(`Invalid environment configuration: ${fields.join(', ')}`);
}
