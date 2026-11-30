/**
 * BullMQ rejects custom job ids with ":" unless they have exactly three ":"-separated parts
 * ("Custom Id cannot contain :"). Message ids from Meta / WhatsApp sometimes contain ":", which made
 * those messages fail to queue — so every part is cleaned first.
 */
export function queueJobId(...parts: Array<string | number | null | undefined>): string {
  return parts.map((p) => String(p ?? '').replace(/:/g, '_')).join('-');
}
