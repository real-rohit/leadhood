'use client';

/**
 * Super Admin desktop widgets: platform numbers from GET /platform-control/pulse (one query for all
 * four). Only offered to a Leadhood Super Admin in their own org (WidgetAccess.platform).
 */
import { useT, type AppKey } from '@/i18n/app';
import { usePlatformPulse, fmtUsd } from '@/components/platform-control/OverviewTab';
import { CountUp } from '../primitives';
import { plural } from '@/components/platform-control/fields';
import type { WidgetProps } from '../types';
import { Loadable } from './shared';
import classes from '../widgets.module.css';

function Metric({
  label,
  value,
  text,
  sub,
  tone,
  size,
}: {
  label: AppKey;
  value?: number;
  text?: string;
  sub: string;
  tone?: 'danger' | 'success';
  size: WidgetProps['size'];
}) {
  const { t } = useT();
  return (
    <div className={classes.stack}>
      <div className={`${classes.label} ${tone === 'danger' ? classes.toneDanger : tone === 'success' ? classes.toneSuccess : ''}`}>{t(label)}</div>
      <div className={classes.hero} style={{ fontSize: size === 'small' ? 44 : 56 }}>
        {text ?? <CountUp value={value ?? 0} />}
      </div>
      <div className={classes.sub} style={{ marginTop: 10 }}>
        {sub}
      </div>
    </div>
  );
}

export function PlatformTenantsWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = usePlatformPulse();
  const d = q.data;
  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {d && (
        <Metric
          size={size}
          label="webPlatform.widget.tenantsSub"
          value={d.tenants.active + d.tenants.trial}
          sub={t('webPlatform.pulse.tenantsHint', { active: d.tenants.active, trial: d.tenants.trial, total: d.tenants.total })}
        />
      )}
    </Loadable>
  );
}

export function PlatformSignupsWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = usePlatformPulse();
  const d = q.data;
  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {d && (
        <Metric
          size={size}
          label="webPlatform.widget.signupsSub"
          value={d.signups.last7Days}
          tone={d.signups.last7Days > 0 ? 'success' : undefined}
          sub={t('webPlatform.pulse.signupsHint', { n: d.signups.last30Days })}
        />
      )}
    </Loadable>
  );
}

export function PlatformAiSpendWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = usePlatformPulse();
  const d = q.data;
  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {d && (
        <Metric
          size={size}
          label="webPlatform.widget.aiSpendSub"
          text={fmtUsd(d.aiSpendUsd.today)}
          sub={t('webPlatform.pulse.aiSpendHint', { amount: fmtUsd(d.aiSpendUsd.last30Days) })}
        />
      )}
    </Loadable>
  );
}

export function PlatformErrorsWidget({ size }: WidgetProps) {
  const { t } = useT();
  const q = usePlatformPulse();
  const d = q.data;
  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {d && (
        <Metric
          size={size}
          label="webPlatform.widget.errorsSub"
          value={d.errors.toolErrors24h}
          tone={d.errors.toolErrors24h || d.errors.failedPushes ? 'danger' : 'success'}
          sub={plural(t, 'webPlatform.pulse.errorsHint', d.errors.failedPushes)}
        />
      )}
    </Loadable>
  );
}
