import {
  cleanSizes,
  cleanSpec,
  insertWidgetBlock,
  parseSplitReply,
  parseWidgetReply,
  pickTools,
  removeWidgetBlock,
  toolsInHtml,
  widgetSystemPrompt,
} from './custom-widgets.util.js';

const W = '11111111-2222-3333-4444-555555555555';

const spec = (over: Record<string, unknown> = {}) => ({
  name: 'Dispatch today',
  description: 'Trucks out and pending loads',
  icon: 'truck',
  color: 'jade',
  sizes: ['medium', 'small', 'huge'],
  defaultSize: 'medium',
  tools: ['list_tasks', 'not a tool', 'list_tasks', 'made_up_tool'],
  html: '<div>ok</div>',
  ...over,
});

describe('Widget Studio util', () => {
  it('keeps sizes in grid order and drops unknown ones', () => {
    expect(cleanSizes(['xlarge', 'small', 'bad', 'small'])).toEqual(['small', 'xlarge']);
    expect(cleanSizes([])).toEqual(['small', 'medium']);
  });

  it('parses a fenced model reply and cleans it', () => {
    const known = new Set(['list_tasks']);
    const out = parseWidgetReply('Here you go:\n```json\n' + JSON.stringify(spec()) + '\n```', known);
    expect(out).toMatchObject({
      name: 'Dispatch today',
      icon: 'truck',
      color: 'jade',
      sizes: ['small', 'medium'],
      defaultSize: 'medium',
      tools: ['list_tasks'],
      key: 'dispatch-today',
    });
  });

  it('falls back on bad icon, colour and default size', () => {
    const out = cleanSpec(spec({ icon: 'unicorn', color: '#ff0000', defaultSize: 'xlarge' }))!;
    expect(out.icon).toBe('chart-pie');
    expect(out.color).toBe('navy');
    expect(out.defaultSize).toBe('small');
  });

  it('refuses a reply without HTML or name', () => {
    expect(cleanSpec(spec({ html: '' }))).toBeNull();
    expect(cleanSpec(spec({ name: '  ' }))).toBeNull();
    expect(() => parseWidgetReply('no json here')).toThrow();
  });

  it('splits a dashboard reply, unique keys, at most six', () => {
    const many = Array.from({ length: 9 }, (_, i) => spec({ key: `piece ${i % 7}`, name: `W${i}` }));
    const out = parseSplitReply(JSON.stringify({ widgets: many }));
    expect(out).toHaveLength(6);
    expect(new Set(out.map((s) => s.key)).size).toBe(6);
    expect(out[0].key).toBe('piece-0');
  });

  it('finds the tools a dashboard calls', () => {
    const known = new Set(['list_ops_form_submissions', 'get_tasks_summary']);
    const html = `vq.call("list_ops_form_submissions", {}); callTool('get_tasks_summary'); "other_thing"`;
    expect(toolsInHtml(html, known).sort()).toEqual(['get_tasks_summary', 'list_ops_form_submissions']);
  });

  it('offers the source tools first, then core reads, then keyword matches, only from the catalog', () => {
    const catalog = [
      { name: 'list_tasks', description: 'Tasks', readOnly: true },
      { name: 'list_ops_purchase_orders', description: 'Purchase orders for dispatch', readOnly: true },
      { name: 'create_ops_purchase_order', description: 'New purchase order', readOnly: false },
      { name: 'get_ops_stock_overview', description: 'Stock', readOnly: true },
      { name: 'delete_lead', description: 'Delete a lead', readOnly: false },
    ];
    const out = pickTools('purchase orders waiting for dispatch', catalog, { must: ['get_ops_stock_overview'] });
    const names = out.map((t) => t.name);
    expect(names[0]).toBe('get_ops_stock_overview');
    expect(names).toContain('list_tasks');
    expect(names.indexOf('list_ops_purchase_orders')).toBeLessThan(names.indexOf('create_ops_purchase_order'));
    expect(names).not.toContain('delete_lead');
    expect(pickTools('x', catalog, { max: 1 })).toHaveLength(1);
  });

  it('puts the runtime contract and the tools into the system prompt', () => {
    const p = widgetSystemPrompt([{ name: 'list_tasks', description: 'Tasks', readOnly: true }]);
    expect(p).toContain('vq.call');
    expect(p).toContain('vq.subscribe');
    expect(p).toContain('- list_tasks: Tasks');
    expect(p).toContain('--vq-accent');
  });

  it('adds, resizes and removes a dashboard block', () => {
    const page = '<html><body><h1>Hi</h1></body></html>';
    const one = insertWidgetBlock(page, W, 'medium');
    expect(one).toContain(`<div data-vq-widget="${W}" data-size="medium"></div>\n</body>`);
    const resized = insertWidgetBlock(one, W, 'large');
    expect(resized.match(/data-vq-widget/g)).toHaveLength(1);
    expect(resized).toContain('data-size="large"');
    expect(removeWidgetBlock(resized, W)).not.toContain('data-vq-widget');
    const marked = insertWidgetBlock('<main><!-- vq-widgets --></main>', W, 'small');
    expect(marked).toBe(`<main><!-- vq-widgets -->\n<div data-vq-widget="${W}" data-size="small"></div></main>`);
    expect(() => insertWidgetBlock(page, '"><script>', 'small')).toThrow();
  });
});
