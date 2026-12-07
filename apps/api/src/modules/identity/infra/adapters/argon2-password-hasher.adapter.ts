import { hash, verify } from '@node-rs/argon2';
import { Injectable } from '@nestjs/common';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port.js';

const ARGON2ID_ALGORITHM = 2;

@Injectable()
export class Argon2PasswordHasherAdapter implements PasswordHasherPort {
  async hash(plainPassword: string): Promise<string> {
    return hash(plainPassword, {
      algorithm: ARGON2ID_ALGORITHM,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
  }

  async verify(hashedPassword: string, plainPassword: string): Promise<boolean> {
    try {
      return await verify(hashedPassword, plainPassword);
    } catch {
      return false;
    }
  }
}
