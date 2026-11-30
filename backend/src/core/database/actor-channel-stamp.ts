import { leadActivities } from './schema/index.js';
import { currentActorChannel } from '../../shared/utils/actor-context.js';

type Row = Record<string, unknown>;

function stampRow(row: Row): Row {
  const channel = currentActorChannel();
  if (!channel || row.via !== undefined) return row;
  return { ...row, via: channel.via, viaClient: channel.client };
}

/**
 * Every lead activity written while a request acts through a channel (e.g.
 * MCP) records that channel. Done here, once, for all writers — including
 * ones inside transactions — instead of at each of the many insert sites.
 */
export function stampActorChannel<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      if (prop === 'insert') {
        return (table: unknown) => {
          const builder = value.call(target, table);
          if (table !== leadActivities) return builder;
          const values = builder.values.bind(builder);
          builder.values = (rows: Row | Row[]) =>
            values(Array.isArray(rows) ? rows.map(stampRow) : stampRow(rows));
          return builder;
        };
      }
      if (prop === 'transaction') {
        return (fn: (tx: object) => unknown, config?: unknown) =>
          value.call(target, (tx: object) => fn(stampActorChannel(tx)), config);
      }
      return value.bind(target);
    },
  });
}
