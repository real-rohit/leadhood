'use client';

import { useMemo, useState } from 'react';
import { Alert, Box, Button, Group, Tabs, Text, Title } from '@mantine/core';
import {
  IconBolt, IconBucket, IconBuilding, IconCalendarStats, IconCurrencyRupee, IconLamp, IconLayoutBoardSplit, IconPrinter, IconRulerMeasure, IconTimeline, IconVectorTriangle, IconWall,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  BOQ_DEFAULTS, RATE_DEFAULTS, costByGroup, actualSetbacks, areaStatement, boq, compliance, costLines, costTotal, defaultByeLaws, elevation,
  engineering, engineeringCostLines, exteriorOf, houseModel, projectPlan, section, type BoqOptions, type ByeLaws, type HouseDesign, type Rates, type VastuState,
} from '../lib';
import { AreaPanel } from './AreaPanel';
import { BoqPanel } from './BoqPanel';
import { ElecPlumbPanel, elecPlumbCsv } from './ElecPlumbPanel';
import { InteriorsPanel, interiorsCsv, type CeilingChoice } from './InteriorsPanel';
import { PlanPanel, planCsv } from './PlanPanel';
import { PlanDrawing } from './PlanDrawing';
import { StructurePanel, structureCsv } from './StructurePanel';
import { DrawingSvg } from './DrawingSvg';
import './builder.css';

/** Number formatter shared by the builder panels. */
export type Fmt = (n: number, digits?: number) => string;

/**
 * Builder tab of the Vastu editor: area statement and bye-law check, BOQ with a cost estimate (CSV / print),
 * electrical and plumbing take-off, interiors (false ceiling per room, furniture schedule), the project plan with a
 * payment schedule, and drawings (dimensioned plan with a ruler and DXF export, front elevation, section) — all from
 * the 3D house model. Bye-law limits, BOQ options and rates are saved in the design through `onBuilder`, the
 * ceiling choices through `onCeiling`.
 */
export function BuilderTab({ state, projectName, onCeiling, onBuilder }: {
  state: VastuState; projectName: string; onCeiling?: (c: CeilingChoice) => void; onBuilder?: (b: NonNullable<HouseDesign['builder']>) => void;
}) {
  const { t, locale } = useT();
  const saved = state.design?.builder;
  const [laws, setLawsNow] = useState<ByeLaws>(() => ({ ...defaultByeLaws(state), ...saved?.laws }));
  const [opt, setOptNow] = useState<BoqOptions>(() => ({ ...BOQ_DEFAULTS, ...saved?.opt }));
  const [rates, setRatesNow] = useState<Rates>(() => ({ ...RATE_DEFAULTS, ...saved?.rates }));
  const setLaws = (v: ByeLaws) => { setLawsNow(v); onBuilder?.({ laws: v, opt, rates }); };
  const setOpt = (v: BoqOptions) => { setOptNow(v); onBuilder?.({ laws, opt: v, rates }); };
  const setRates = (v: Rates) => { setRatesNow(v); onBuilder?.({ laws, opt, rates: v }); };
  const [tab, setTab] = useState<string | null>('area');

  const model = useMemo(() => houseModel(state), [state]);
  const ext = useMemo(() => exteriorOf(state.design), [state.design]);
  // Catalog stones picked in 3D, by name (the BOQ groups flooring by stone name).
  const stoneIds = useMemo(() => {
    const d = state.design, out: Record<string, string> = {};
    for (const r of [d?.defaultStone, ...Object.values(d?.floorStone ?? {})]) if (r?.kind === 'product') out[r.name] = r.productId;
    return out;
  }, [state.design]);
  const data = useMemo(() => {
    if (!model) return null;
    const area = areaStatement(model, state);
    const bq = boq(model, area, state.design, opt);
    return { area, bq, eng: engineering(model, area, state.design), setbacks: actualSetbacks(model), elev: elevation(model, ext), sec: section(model, ext) };
  }, [model, state, opt, ext]);
  const checks = useMemo(() => (data ? compliance(data.area, data.setbacks, laws) : []), [data, laws]);
  const cost = useMemo(() => {
    if (!data) return null;
    const lines = [...costLines(data.bq, data.area, rates), ...engineeringCostLines(data.eng, rates)];
    return { lines, ...costTotal(lines, data.area) };
  }, [data, rates]);
  const plan = useMemo(() => (model && data && cost ? projectPlan(model, data.area, data.eng.ceiling.sqft, cost.total) : null), [model, data, cost]);

  const fmt: Fmt = (n, digits = 0) => n.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits });

  if (!model || !data || !cost || !plan) {
    return <Box className="vastu-builder"><Alert color="gray">{t('webVastu.bt.noModel')}</Alert></Box>;
  }
  const multi = model.storeys.length > 1;
  // ₹ in lakh / crore, the way builders quote.
  const inr = (n: number) => (n >= 1e7 ? `₹${fmt(n / 1e7, 2)} ${t('webVastu.bt.crore')}` : `₹${fmt(n / 1e5, 1)} ${t('webVastu.bt.lakh')}`);
  const bq = data.bq, groups = costByGroup(cost.lines);
  const kpis = [
    { icon: IconTimeline, value: t('webVastu.bt.heroMonths', { n: fmt(plan.totalWeeks / 4.33, 1) }), label: t('webVastu.bt.heroTime') },
    { icon: IconBucket, value: fmt(bq.mortarCement + bq.plasterCement + bq.concreteCement), label: t('webVastu.bt.heroCement') },
    { icon: IconLayoutBoardSplit, value: `${fmt(bq.steelKg / 1000, 1)} t`, label: t('webVastu.bt.heroSteel') },
    { icon: IconWall, value: fmt(bq.bricks), label: t('webVastu.bt.heroBricks') },
  ];
  const extraCsv = [
    [], ...elecPlumbCsv(t, data.eng.elec, data.eng.plumb, multi, fmt),
    [], ...interiorsCsv(t, data.eng.ceiling, data.eng.furniture, rates, multi, data.eng.rooms),
    [], ...planCsv(t, plan),
    [], ...structureCsv(t, bq.frame, fmt),
  ];
  return (
    <Box className="vastu-builder">
      <Box className="vastu-builder-print">
        <Title order={3} className="vastu-bt-print-title">{projectName}</Title>
        <Box className="vastu-bt-hero">
          <Group justify="space-between" align="center" wrap="nowrap" gap="md">
            <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>{t('webVastu.bt.note')}</Text>
            <Button className="vastu-builder-noprint" size="sm" variant="default" leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>
              {t('webVastu.bt.print')}
            </Button>
          </Group>
          <div className="vastu-bt-hero-main">
            <div className="vastu-bt-hero-cost">
              <div className="vastu-bt-hero-total">{inr(cost.total)}</div>
              <Text size="sm" c="dimmed">{t('webVastu.bt.heroPer', { rate: fmt(cost.perSqft), area: fmt(data.area.totalBuiltUp) })}</Text>
            </div>
            <div className="vastu-bt-split">
              <div className="vastu-bt-bar" role="img" aria-label={t('webVastu.bt.heroSplit')}>
                {groups.map(g => <span key={g.group} className={`vastu-bt-seg is-${g.group}`} style={{ width: `${(g.amount / cost.total) * 100}%` }} title={`${t(`webVastu.bt.grp_${g.group}`)}: ${inr(g.amount)}`} />)}
              </div>
              <div className="vastu-bt-legend">
                {groups.map(g => (
                  <div key={g.group} className="vastu-bt-legend-item">
                    <span className={`vastu-bt-dot is-${g.group}`} />
                    <span className="vastu-bt-legend-name">{t(`webVastu.bt.grp_${g.group}`)}</span>
                    <span className="vastu-bt-legend-amt">{inr(g.amount)}</span>
                    <span className="vastu-bt-legend-pct">{fmt((g.amount / cost.total) * 100)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="vastu-bt-kpis">
            {kpis.map(k => {
              const Icon = k.icon;
              return (
                <div key={k.label} className="vastu-bt-kpi">
                  <Icon size={18} className="vastu-bt-kpi-icon" />
                  <span className="vastu-bt-kpi-value">{k.value}</span>
                  <span className="vastu-bt-kpi-label">{k.label}</span>
                </div>
              );
            })}
          </div>
        </Box>
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List className="vastu-builder-noprint vastu-builder-tabs" mb="lg">
            <Tabs.Tab value="area" leftSection={<IconRulerMeasure size={16} />}>{t('webVastu.bt.tabArea')}</Tabs.Tab>
            <Tabs.Tab value="boq" leftSection={<IconCurrencyRupee size={16} />}>{t('webVastu.bt.tabBoq')}</Tabs.Tab>
            <Tabs.Tab value="elec" leftSection={<IconBolt size={16} />}>{t('webVastu.bt.tabElec')}</Tabs.Tab>
            <Tabs.Tab value="interiors" leftSection={<IconLamp size={16} />}>{t('webVastu.bt.tabInteriors')}</Tabs.Tab>
            <Tabs.Tab value="plan" leftSection={<IconCalendarStats size={16} />}>{t('webVastu.bt.tabPlan')}</Tabs.Tab>
            <Tabs.Tab value="struct" leftSection={<IconBuilding size={16} />}>{t('webVastu.bt.tabStruct')}</Tabs.Tab>
            <Tabs.Tab value="draw" leftSection={<IconVectorTriangle size={16} />}>{t('webVastu.bt.tabDraw')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="area">
            <AreaPanel area={data.area} checks={checks} laws={laws} onLaws={setLaws} onResetLaws={() => setLaws(defaultByeLaws(state))} fmt={fmt} />
          </Tabs.Panel>
          <Tabs.Panel value="boq">
            <BoqPanel
              area={data.area} bq={data.bq} lines={cost.lines} total={cost.total} perSqft={cost.perSqft}
              opt={opt} onOpt={setOpt} rates={rates} onRates={setRates} fmt={fmt} projectName={projectName} stoneIds={stoneIds} extraCsv={extraCsv} center={state.center}
            />
          </Tabs.Panel>
          <Tabs.Panel value="elec">
            <ElecPlumbPanel elec={data.eng.elec} plumb={data.eng.plumb} multi={multi} fmt={fmt} />
          </Tabs.Panel>
          <Tabs.Panel value="interiors">
            <InteriorsPanel ceiling={data.eng.ceiling} furniture={data.eng.furniture} rooms={data.eng.rooms} rates={rates} multi={multi} fmt={fmt} saved={state.design?.ceiling} onCeiling={onCeiling} />
          </Tabs.Panel>
          <Tabs.Panel value="plan">
            <PlanPanel plan={plan} total={cost.total} fmt={fmt} />
          </Tabs.Panel>
          <Tabs.Panel value="struct">
            <StructurePanel model={model} frame={bq.frame} builtUpSqft={data.area.totalBuiltUp} thumbKg={bq.steelKg} opt={opt} onOpt={setOpt} fmt={fmt} projectName={projectName} />
          </Tabs.Panel>
          <Tabs.Panel value="draw">
            <PlanDrawing model={model} area={data.area} projectName={projectName} />
            <DrawingSvg drawing={data.elev} title={t('webVastu.bt.elevTitle')} kind="elevation" />
            <DrawingSvg drawing={data.sec} title={t('webVastu.bt.secTitle')} kind="section" />
          </Tabs.Panel>
        </Tabs>
      </Box>
    </Box>
  );
}
