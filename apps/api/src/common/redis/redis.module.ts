import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service.js';

export const REDIS_URL_TOKEN = 'REDIS_URL_TOKEN';

@Global()
@Module({
  providers: [
    {
      provide: RedisService,
      useFactory: (): RedisService => {
        const redisUrl = process.env['REDIS_URL'] ?? 'redis://localhost:6379';
        return new RedisService(redisUrl);
      },
    },
  ],
  exports: [RedisService],
})
export class RedisModule {}
