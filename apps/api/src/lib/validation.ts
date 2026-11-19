import { z } from 'zod';
import { badRequest } from './errors.js';

export const uuidSchema = z.string().uuid();

export function parseBody<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown
): z.output<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest('VALIDATION_ERROR', 'Invalid request payload.', {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }))
    });
  }
  return result.data as z.output<TSchema>;
}

export function parseUuid(value: string, fieldName = 'id'): string {
  const result = uuidSchema.safeParse(value);
  if (!result.success) {
    throw badRequest('INVALID_ID', `Invalid ${fieldName}.`);
  }
  return result.data;
}
