import { z } from 'zod';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z
  .string()
  .min(8, 'must be at least 8 characters')
  .max(72, 'must be at most 72 characters')
  .regex(/[A-Za-z]/, 'must contain a letter')
  .regex(/\d/, 'must contain a digit');

export const registerSchema = z.object({
  email,
  password,
  name: z.string().trim().min(1).max(120),
  // Self-service sign-up can create customers or merchants. Admins exist only via seed.
  role: z.enum(['CUSTOMER', 'MERCHANT']).default('CUSTOMER'),
});

export const loginSchema = z.object({ email, password: z.string().min(1).max(72) });

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
