import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { stripUnsetDtoFields } from '../utils/defined-only.util.js';

/**
 * The app's ValidationPipe, but a validated DTO keeps only the fields the request sent: fields it
 * left out are removed instead of being present as undefined (which partial updates spread over
 * saved settings, wiping them).
 */
export class StrictValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata) {
    const out = await super.transform(value, metadata);
    return metadata.type === 'body' || metadata.type === 'query' ? stripUnsetDtoFields(out) : out;
  }
}
