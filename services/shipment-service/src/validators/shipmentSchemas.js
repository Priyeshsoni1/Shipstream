import { z } from 'zod';
import { SHIPMENT_STATUS } from '@shipstream/contracts';
import { TRACKING_NUMBER_RE } from '../domain/trackingNumber.js';

export const carrierWebhookSchema = z.object({
  eventId: z.string().min(8).max(100),
  trackingNumber: z.string().regex(TRACKING_NUMBER_RE),
  status: z.enum(Object.values(SHIPMENT_STATUS).filter((s) => s !== 'CREATED' && s !== 'CANCELLED')),
  seq: z.number().int().positive(),
  location: z.string().max(120).nullable().optional(),
  occurredAt: z.string().datetime(),
  sentAt: z.string().datetime(),
});

export const trackingParams = z.object({
  trackingNumber: z
    .string()
    .transform((v) => v.trim().toUpperCase())
    .pipe(z.string().regex(TRACKING_NUMBER_RE, 'not a valid tracking number')),
});
export const idParams = z.object({ id: z.string().uuid() });
export const listQuery = z.object({ orderId: z.string().uuid().optional() });
