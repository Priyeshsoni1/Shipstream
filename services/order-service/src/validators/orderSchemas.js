import { z } from 'zod';
import { addressSchema, ORDER_STATUS } from '@shipstream/contracts';

export const createOrderSchema = z.object({
  items: z
    .array(z.object({ skuId: z.string().uuid(), quantity: z.number().int().min(1).max(100) }))
    .min(1)
    .max(20),
  shippingAddress: addressSchema,
});

export const listOrdersQuery = z
  .object({
    status: z.enum(Object.values(ORDER_STATUS)).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: '"from" must be before "to"',
    path: ['from'],
  });

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(3).max(300).default('Cancelled by user'),
});
export const idParams = z.object({ id: z.string().uuid() });
export const idempotencyKeySchema = z.string().uuid();
