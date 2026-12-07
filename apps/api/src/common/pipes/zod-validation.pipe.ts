import {
  type ArgumentMetadata,
  BadRequestException,
  Injectable,
  Optional,
  type PipeTransform,
} from '@nestjs/common';
import { type ZodTypeAny, type infer as ZodInfer } from 'zod';

export interface ZodDtoClass<TSchema extends ZodTypeAny = ZodTypeAny> {
  new (): ZodInfer<TSchema>;
  isZodDto: true;
  schema: TSchema;
}

export function createZodDto<TSchema extends ZodTypeAny>(schema: TSchema): ZodDtoClass<TSchema> {
  class AugmentedZodDto {
    static readonly isZodDto = true as const;
    static readonly schema = schema;
  }

  return AugmentedZodDto as unknown as ZodDtoClass<TSchema>;
}

function isZodDtoClass(value: unknown): value is ZodDtoClass {
  return (
    typeof value === 'function' &&
    'isZodDto' in value &&
    (value as { isZodDto?: unknown }).isZodDto === true &&
    'schema' in value
  );
}

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(
    @Optional() private readonly schema?: ZodTypeAny,
    @Optional() private readonly targetType: ArgumentMetadata['type'] = 'body',
  ) {}

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (this.schema && metadata.type !== this.targetType) {
      return value;
    }

    const targetSchema =
      this.schema ?? (isZodDtoClass(metadata.metatype) ? metadata.metatype.schema : undefined);

    if (!targetSchema) {
      return value;
    }

    const result = targetSchema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    return result.data;
  }
}
