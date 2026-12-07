import { z } from 'zod';
import { createZodDto } from '../../../../../common/pipes/zod-validation.pipe.js';

export const RegisterSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(128),
});

export class RegisterDto extends createZodDto(RegisterSchema) {}

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export class LoginDto extends createZodDto(LoginSchema) {}
