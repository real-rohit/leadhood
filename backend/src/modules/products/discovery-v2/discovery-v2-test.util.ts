import { BadRequestException } from '@nestjs/common';
import {
  RERANKER_IDS,
  type DiscoveryV2Input,
  type RerankerId,
} from './discovery-v2.types.js';

/** The owner's "test a request" box (web and MCP) → engine input. The request is the latest customer line. */
export function testInput(
  organizationId: string,
  body: Record<string, any>,
): DiscoveryV2Input {
  const request =
    typeof body?.request === 'string' ? body.request.trim().slice(0, 600) : '';
  if (!request) throw new BadRequestException('Type what the customer said.');
  const earlier = Array.isArray(body?.earlier)
    ? body.earlier
        .filter(
          (l: any) =>
            l &&
            (l.who === 'customer' || l.who === 'business') &&
            typeof l.text === 'string',
        )
        .slice(-16)
        .map((l: any) => ({ who: l.who, text: String(l.text).slice(0, 1000) }))
    : [];
  const maxPrice =
    Number(body?.maxPrice) > 0 ? Number(body.maxPrice) : undefined;
  const minPrice =
    Number(body?.minPrice) > 0 ? Number(body.minPrice) : undefined;
  const reranker = (RERANKER_IDS as readonly string[]).includes(
    String(body?.reranker),
  )
    ? (body.reranker as RerankerId)
    : undefined;
  return {
    organizationId,
    query:
      typeof body?.query === 'string' && body.query.trim()
        ? body.query.trim().slice(0, 300)
        : request,
    category:
      typeof body?.category === 'string' ? body.category.slice(0, 120) : '',
    color: typeof body?.color === 'string' ? body.color.slice(0, 60) : '',
    price:
      maxPrice || minPrice
        ? {
            ...(maxPrice ? { maxPrice } : {}),
            ...(minPrice ? { minPrice } : {}),
          }
        : null,
    conversation: [...earlier, { who: 'customer' as const, text: request }],
    ...(reranker ? { reranker } : {}),
    source: 'test',
  };
}
