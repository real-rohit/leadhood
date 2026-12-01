'use client';

/**
 * Template fields in words people read ("daily AI budget", not `dailyBudgetUsd`), and a template
 * version shown as a readable field list with the raw JSON one click away.
 */
import { useState } from 'react';
import { Button, Code, Stack, Table, Text } from '@mantine/core';
import type { AppKey, AppT } from '@/i18n/app';

/** camelCase / snake_case → "camel case". */
function humanize(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** A field's name: its own translation when it has one (webPlatform.field.<key>), else in words. */
export function fieldLabel(t: AppT, key: string): string {
  const k = `webPlatform.field.${key}` as AppKey;
  const text = t(k);
  return text === k ? humanize(key) : text;
}

export function fieldList(t: AppT, keys: string[]): string {
  return keys.map((k) => fieldLabel(t, k)).join(', ');
}

function valueText(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** One version's fields as a table; "Show JSON" for the exact payload. */
export function PayloadView({ t, payload }: { t: AppT; payload: Record<string, unknown> }) {
  const [raw, setRaw] = useState(false);
  const entries = Object.entries(payload);
  return (
    <Stack gap={4} mt={6}>
      {raw ? (
        <Code block style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {JSON.stringify(payload, null, 2)}
        </Code>
      ) : (
        <Table verticalSpacing={4} horizontalSpacing="xs" withRowBorders={false}>
          <Table.Tbody>
            {entries.map(([k, v]) => (
              <Table.Tr key={k}>
                <Table.Td w="34%" style={{ verticalAlign: 'top' }}>
                  <Text size="xs" c="dimmed">
                    {fieldLabel(t, k)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
                    {valueText(v)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => setRaw((x) => !x)}>
        {raw ? t('webPlatform.payload.fields') : t('webPlatform.payload.json')}
      </Button>
    </Stack>
  );
}

/** "1 tenant" vs "{n} tenants": the `…One` key when n is 1 and it exists. */
export function plural(t: AppT, key: AppKey, n: number, vars: Record<string, string | number> = {}): string {
  if (n === 1) {
    const one = `${key}One` as AppKey;
    const text = t(one, { n, ...vars });
    if (text !== one) return text;
  }
  return t(key, { n, ...vars });
}
