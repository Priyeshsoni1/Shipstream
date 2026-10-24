import { z } from 'zod';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : v))
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'must be a positive amount with up to 2 decimals'))
  .refine((v) => Number(v) > 0, 'must be greater than 0');

const skuInput = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Z0-9-]+$/, 'use upper-case letters, digits and dashes'),
  attributes: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(2).max(200),
  description: z.string().max(2000).default(''),
  price: money,
  currency: z.string().length(3).toUpperCase().default('INR'),
  merchantId: z.string().uuid().optional(),
  skus: z.array(skuInput).max(50).default([]),
});

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    description: z.string().max(2000).optional(),
    price: money.optional(),
    currency: z.string().length(3).toUpperCase().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'at least one field is required');

export const createSkuSchema = skuInput.extend({ productId: z.string().uuid() });

export const createWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/),
});

export const stockParamsSchema = z.object({ skuId: z.string().uuid(), warehouseId: z.string().uuid() });
export const setStockSchema = z.object({ available: z.number().int().min(0).max(1_000_000) });

export const listProductsQuery = z.object({
  merchantId: z.string().uuid().optional(),
  search: z.string().trim().max(100).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const stockQuery = z.object({ sku: z.string().min(2).max(64) });
export const idParams = z.object({ id: z.string().uuid() });
export const orderIdParams = z.object({ orderId: z.string().uuid() });
