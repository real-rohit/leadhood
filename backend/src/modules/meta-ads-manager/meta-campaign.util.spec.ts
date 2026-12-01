import {
  adCopyPrompt,
  budgetFromMinorUnits,
  budgetMinorUnits,
  buildCampaignPlan,
  campaignBudgetSummary,
  campaignIssues,
  campaignPlatforms,
  campaignTips,
  cleanAdCopy,
  leadFormExtras,
  leadFormPayload,
  mergeCampaignSpec,
  metaCampaignName,
  readCampaignSpec,
  whatsappDigits,
  type CampaignSpec,
} from './meta-campaign.util.js';

const NOW = new Date('2026-11-11T06:00:00Z');
const audiences = { seedId: '111', lookalikeId: '222', exclusionId: '333' };

function spec(patch: Record<string, unknown> = {}): CampaignSpec {
  const base = mergeCampaignSpec(null, {
    objective: 'whatsapp',
    pageId: '1234567890',
    whatsappNumber: '98290 12345',
    dailyBudget: 800,
    creative: {
      mediaType: 'image',
      mediaUrl: 'https://media.example.com/p/1.jpg',
      primaryText: 'Italian marble, straight from the factory.',
      headline: 'Italian marble in Kishangarh',
    },
  });
  return mergeCampaignSpec(base, patch);
}
const plan = (s: CampaignSpec) => buildCampaignPlan(s, { name: 'Leadhood · Test · 2026-11-11', currency: 'INR', audiences, now: NOW });

describe('mergeCampaignSpec', () => {
  it('cleans values and keeps defaults for what was not given', () => {
    const s = spec();
    expect(s.whatsappNumber).toBe('919829012345');
    expect(s.audience).toMatchObject({ countries: ['IN'], ageMin: 25, ageMax: 60, excludeCrm: true, advantageAudience: false });
    expect(s.creative.mediaUrl).toBe('https://media.example.com/p/1.jpg');
  });

  it('a partial patch changes only the keys given (saved settings are never wiped)', () => {
    const saved = spec({ audience: { ageMin: 30, ageMax: 50, include: ['lookalike'] } });
    const next = mergeCampaignSpec(saved, { dailyBudget: 1200, audience: { ageMax: 55 }, creative: { headline: 'New headline' } });
    expect(next.dailyBudget).toBe(1200);
    expect(next.audience).toMatchObject({ ageMin: 30, ageMax: 55, include: ['lookalike'] });
    expect(next.creative.headline).toBe('New headline');
    expect(next.creative.primaryText).toBe(saved.creative.primaryText);
    expect(next.whatsappNumber).toBe('919829012345');
    // The saved object itself is not touched.
    expect(saved.dailyBudget).toBe(800);
  });

  it('drops bad ids, non-https media and unknown objectives', () => {
    const s = mergeCampaignSpec(null, { objective: 'tv', pageId: 'abc', creative: { mediaUrl: 'http://x/y.jpg', sourceId: 'nope' }, audience: { countries: ['in', 'India'], ageMin: 5, ageMax: 99 } });
    expect(s.objective).toBe('whatsapp');
    expect(s.pageId).toBeNull();
    expect(s.creative.mediaUrl).toBeNull();
    expect(s.creative.sourceId).toBeNull();
    expect(s.audience.countries).toEqual(['IN']);
    expect([s.audience.ageMin, s.audience.ageMax]).toEqual([18, 65]);
  });

  it('reads a saved jsonb spec back unchanged', () => {
    const s = spec({ audience: { cities: [{ key: '1017930', name: 'Jaipur', radiusKm: 40 }] } });
    expect(readCampaignSpec(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('whatsappDigits adds the India code to 10 digits', () => {
    expect(whatsappDigits('9829012345')).toBe('919829012345');
    expect(whatsappDigits('+971 50 123 4567')).toBe('971501234567');
    expect(whatsappDigits('12345')).toBeNull();
  });
});

describe('campaignIssues', () => {
  it('a complete click-to-WhatsApp campaign has none', () => {
    expect(campaignIssues(spec(), { audiences, now: NOW })).toEqual([]);
  });

  it('names what is missing per objective', () => {
    const fields = (s: CampaignSpec) => campaignIssues(s, { audiences: {}, now: NOW }).map((i) => i.field);
    expect(fields(spec({ whatsappNumber: null }))).toContain('whatsappNumber');
    expect(fields(spec({ objective: 'instant_form' }))).toContain('formId');
    expect(fields(spec({ objective: 'instagram_dm' }))).toContain('instagramUserId');
    expect(fields(spec({ objective: 'catalog' }))).toEqual(expect.arrayContaining(['catalogId', 'creative.link']));
    expect(fields(spec({ dailyBudget: 50 }))).toContain('dailyBudget');
    expect(fields(spec({ creative: { mediaUrl: null, primaryText: '' } }))).toEqual(expect.arrayContaining(['creative.mediaUrl', 'creative.primaryText']));
    expect(fields(spec({ audience: { include: ['seed', 'lookalike'] } }))).toContain('audience.include');
    expect(fields(spec({ endAt: '2026-11-11T10:00:00Z' }))).toContain('endAt');
    expect(fields(spec({ audience: { countries: [] } }))).toContain('audience.countries');
  });
});

describe('buildCampaignPlan', () => {
  it('click-to-WhatsApp: everything PAUSED, chat opens with the org number, CRM exclusion on', () => {
    const p = plan(spec());
    expect(p.campaign).toMatchObject({ objective: 'OUTCOME_LEADS', status: 'PAUSED', daily_budget: 80000, bid_strategy: 'LOWEST_COST_WITHOUT_CAP', special_ad_categories: [] });
    expect(p.adset).toMatchObject({
      status: 'PAUSED',
      optimization_goal: 'CONVERSATIONS',
      destination_type: 'WHATSAPP',
      promoted_object: { page_id: '1234567890', whatsapp_phone_number: '919829012345' },
    });
    expect(p.ad.status).toBe('PAUSED');
    expect(p.targeting).toMatchObject({
      geo_locations: { countries: ['IN'] },
      age_min: 25,
      age_max: 60,
      excluded_custom_audiences: [{ id: '333' }],
      targeting_automation: { advantage_audience: 0 },
    });
    expect(p.targeting.custom_audiences).toBeUndefined();
    const creative = p.creative() as any;
    expect(creative.object_story_spec.page_id).toBe('1234567890');
    expect(creative.object_story_spec.link_data).toMatchObject({
      picture: 'https://media.example.com/p/1.jpg',
      name: 'Italian marble in Kishangarh',
      call_to_action: { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } },
    });
  });

  it('instant form: lead generation on the ad with the chosen form', () => {
    const p = plan(spec({ objective: 'instant_form', formId: '55555' }));
    expect(p.campaign.objective).toBe('OUTCOME_LEADS');
    expect(p.adset).toMatchObject({ optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD', promoted_object: { page_id: '1234567890' } });
    expect(p.adset.promoted_object).not.toHaveProperty('lead_ads_selected_pixel_id');
    expect((p.creative() as any).object_story_spec.link_data.call_to_action).toEqual({ type: 'SIGN_UP', value: { lead_gen_form_id: '55555' } });
  });

  it('Messenger and Instagram chat ads', () => {
    const m = plan(spec({ objective: 'messenger' }));
    expect(m.campaign.objective).toBe('OUTCOME_ENGAGEMENT');
    expect(m.adset).toMatchObject({ optimization_goal: 'CONVERSATIONS', destination_type: 'MESSENGER' });
    expect((m.creative() as any).object_story_spec.link_data.call_to_action.type).toBe('MESSAGE_PAGE');

    const ig = plan(spec({ objective: 'instagram_dm', instagramUserId: '17841400000000000' }));
    expect(ig.adset.destination_type).toBe('INSTAGRAM_DIRECT');
    expect(ig.targeting.publisher_platforms).toEqual(['instagram']);
    const c = ig.creative() as any;
    expect(c.object_story_spec.instagram_user_id).toBe('17841400000000000');
    expect(c.object_story_spec.link_data.call_to_action).toEqual({ type: 'INSTAGRAM_MESSAGE', value: { app_destination: 'INSTAGRAM_DIRECT' } });
  });

  it('catalog ad: product set on the ad set and a template creative', () => {
    const p = plan(spec({ objective: 'catalog', catalogId: '9000001', productSetId: '9000002', creative: { link: 'https://shop.example.com/catalog' } }));
    expect(p.campaign.objective).toBe('OUTCOME_SALES');
    expect(p.adset.promoted_object).toEqual({ product_set_id: '9000002' });
    expect(p.adset.destination_type).toBeUndefined();
    const c = p.creative() as any;
    expect(c.product_set_id).toBe('9000002');
    expect(c.object_story_spec.template_data).toMatchObject({ link: 'https://shop.example.com/catalog', call_to_action: { type: 'SHOP_NOW' } });
  });

  it('a video ad uses the uploaded video and its thumbnail', () => {
    const p = plan(spec({ creative: { mediaType: 'video', mediaUrl: 'https://media.example.com/v/1.mp4' } }));
    const c = p.creative({ id: '7001', thumbnailUrl: 'https://thumb/1.jpg' }) as any;
    expect(c.object_story_spec.video_data).toMatchObject({ video_id: '7001', image_url: 'https://thumb/1.jpg', title: 'Italian marble in Kishangarh' });
    expect(c.object_story_spec.video_data.call_to_action).toEqual({ type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } });
  });

  it('audience: cities replace the country, CRM audiences and gender are added, schedule is set', () => {
    const p = plan(
      spec({
        startAt: '2026-11-12T00:00:00Z',
        endAt: '2026-11-20T00:00:00Z',
        audience: {
          cities: [{ key: '1017930', name: 'Jaipur', radiusKm: 30 }],
          regions: [{ key: '1738', name: 'Rajasthan' }],
          gender: 'female',
          include: ['seed', 'lookalike'],
          excludeCrm: false,
          advantageAudience: true,
        },
      }),
    );
    expect(p.targeting.geo_locations).toEqual({
      location_types: ['home'],
      regions: [{ key: '1738' }],
      cities: [{ key: '1017930', radius: 30, distance_unit: 'kilometer' }],
    });
    expect(p.targeting).toMatchObject({ genders: [2], custom_audiences: [{ id: '111' }, { id: '222' }], targeting_automation: { advantage_audience: 1 } });
    expect(p.targeting.excluded_custom_audiences).toBeUndefined();
    expect(p.adset.start_time).toBe(Math.floor(Date.parse('2026-11-12T00:00:00Z') / 1000));
    expect(p.adset.end_time).toBe(Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000));
  });
});

describe('lead quality settings', () => {
  it('Quality leads: conversion leads goal learning from the CAPI dataset', () => {
    const p = buildCampaignPlan(spec({ objective: 'instant_form', formId: '55555', leadGoal: 'quality' }), {
      name: 'Leadhood · Test',
      currency: 'INR',
      audiences,
      datasetId: '424242',
    });
    expect(p.adset).toMatchObject({
      optimization_goal: 'QUALITY_LEAD',
      destination_type: 'ON_AD',
      promoted_object: { page_id: '1234567890', pixel_id: '424242' },
    });
    // Other objectives ignore the lead goal.
    expect(plan(spec({ leadGoal: 'quality' })).adset.optimization_goal).toBe('CONVERSATIONS');
  });

  it('Quality leads cannot be published without the Conversions API', () => {
    const s = spec({ objective: 'instant_form', formId: '55555', leadGoal: 'quality' });
    expect(campaignIssues(s, { audiences, now: NOW }).map((i) => i.field)).toContain('leadGoal');
    expect(campaignIssues(s, { audiences, now: NOW, capiReady: true })).toEqual([]);
  });

  it('keeps Audience Network out unless turned on', () => {
    expect(plan(spec()).targeting.publisher_platforms).toEqual(['facebook', 'instagram']);
    expect(plan(spec({ objective: 'messenger' })).targeting.publisher_platforms).toEqual(['facebook', 'instagram', 'messenger']);
    expect(plan(spec({ objective: 'instagram_dm', instagramUserId: '17841400000000000' })).targeting.publisher_platforms).toEqual(['instagram']);
    expect(plan(spec({ audience: { audienceNetwork: true } })).targeting.publisher_platforms).toBeUndefined();
    expect(campaignPlatforms(spec({ objective: 'instagram_dm', audience: { audienceNetwork: true } }))).toEqual(['instagram']);
  });

  it('tips name the settings that bring poor leads', () => {
    const fields = (s: CampaignSpec) => campaignTips(s).map((t) => t.field);
    expect(fields(spec())).toEqual(['audience.countries']);
    expect(fields(spec({ audience: { cities: [{ key: '1017930', name: 'Jaipur', radiusKm: 30 }] } }))).toEqual([]);
    expect(fields(spec({ objective: 'instant_form', formId: '1', audience: { regions: [{ key: '1738', name: 'Rajasthan' }], audienceNetwork: true } }))).toEqual([
      'leadGoal',
      'audience.audienceNetwork',
    ]);
  });

  it('reads old drafts with the safe defaults', () => {
    const s = readCampaignSpec({ objective: 'instant_form' });
    expect(s.leadGoal).toBe('volume');
    expect(s.audience.audienceNetwork).toBe(false);
    expect(mergeCampaignSpec(s, { leadGoal: 'quality', audience: { audienceNetwork: true } })).toMatchObject({ leadGoal: 'quality', audience: { audienceNetwork: true } });
    expect(mergeCampaignSpec(s, { leadGoal: 'nonsense' }).leadGoal).toBe('volume');
  });
});

describe('budget helpers', () => {
  it('uses the smallest unit of the currency', () => {
    expect(budgetMinorUnits(500, 'INR')).toBe(50000);
    expect(budgetMinorUnits(500, 'JPY')).toBe(500);
    expect(budgetFromMinorUnits(50000, 'USD')).toBe(500);
    expect(budgetFromMinorUnits(500, 'JPY')).toBe(500);
  });

  it('totals the spend when there is an end date', () => {
    expect(campaignBudgetSummary(spec({ endAt: '2026-11-18T06:00:00Z' }), NOW)).toEqual({ days: 7, totalBudget: 5600 });
    expect(campaignBudgetSummary(spec(), NOW)).toEqual({ days: null, totalBudget: null });
  });

  it('names the campaign for Ads Manager', () => {
    expect(metaCampaignName('  Diwali   offer ', NOW)).toBe('Leadhood · Diwali offer · 2026-11-11');
  });
});

describe('AI ad copy', () => {
  it('the prompt carries only the given facts and asks for English', () => {
    const { system, prompt } = adCopyPrompt({
      businessName: 'Stone eXpert',
      objective: 'whatsapp',
      subject: { name: 'Statuario', description: 'White marble with grey veins', price: 'INR 450 per sqft' },
      notes: 'new lot',
      winners: ['Italian marble video'],
    });
    expect(system).toMatch(/English/);
    expect(system).toMatch(/no invented prices/);
    expect(prompt).toContain('Statuario');
    expect(prompt).toContain('INR 450 per sqft');
    expect(prompt).toContain('WhatsApp');
    expect(prompt).toContain('Italian marble video');
    // Copy filters as well as attracts.
    expect(system).toMatch(/Write for buyers, not browsers/);
    expect(system).toMatch(/Never use "free"/);
    expect(prompt).toMatch(/who it is for and what it costs/);
  });

  it('writes Hindi when asked, keeping names and prices as given', () => {
    const { system } = adCopyPrompt({ businessName: 'Stone eXpert', objective: 'instant_form', subject: null, language: 'hindi' });
    expect(system).toMatch(/Hindi in Devanagari/);
    expect(system).not.toMatch(/simple English/);
  });

  it('cleans the model output to Meta limits and drops empty variants', () => {
    const out = cleanAdCopy({
      variants: [
        { primaryText: ' Hello ', headline: 'H'.repeat(200), description: 'd' },
        { primaryText: '', headline: 'x', description: '' },
        'junk',
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0].primaryText).toBe('Hello');
    expect(out[0].headline).toHaveLength(80);
    expect(cleanAdCopy(null)).toEqual([]);
  });
});


describe('instant form for quality leads', () => {
  const base = { name: 'Marble enquiry', privacyPolicyUrl: 'https://example.com/privacy' };

  it('defaults: Higher intent, hidden from people outside the ad audience, name + phone first', () => {
    const p = leadFormPayload(base) as any;
    expect(p).toMatchObject({ is_optimized_for_quality: true, block_display_for_non_targeted_viewer: true, locale: 'en_US' });
    expect(p.questions.slice(0, 2)).toEqual([{ type: 'FULL_NAME' }, { type: 'PHONE' }]);
    expect(p.is_phone_sms_verify_enabled).toBeUndefined();
    expect(p.context_card).toBeUndefined();
    // No WhatsApp and no own link: a plain thank-you, privacy page only as Meta's end link.
    expect(p.thank_you_page).toMatchObject({ button_type: 'NONE' });
    expect(p.follow_up_action_url).toBe('https://example.com/privacy');
  });

  it('multiple-choice questions, intro, WhatsApp thank-you button, Hindi labels, SMS check', () => {
    const p = leadFormPayload({
      ...base,
      fields: ['city', 'bogus'],
      questions: ['Area in sq ft?', { label: 'When do you need it?', options: ['This month', 'In 3 months', 'Just looking', 'This month'] }, { label: 'One option', options: ['Only'] }],
      introText: 'From INR 450 per sq ft. Minimum order 500 sq ft. Jaipur only.',
      whatsappNumber: '98290 12345',
      language: 'hindi',
      verifyPhone: true,
      higherIntent: false,
    }) as any;
    expect(p.questions).toEqual([
      { type: 'FULL_NAME' },
      { type: 'PHONE' },
      { type: 'CITY' },
      { type: 'CUSTOM', key: 'question_1', label: 'Area in sq ft?' },
      {
        type: 'CUSTOM',
        key: 'question_2',
        label: 'When do you need it?',
        options: [
          { key: 'q2_option_1', value: 'This month' },
          { key: 'q2_option_2', value: 'In 3 months' },
          { key: 'q2_option_3', value: 'Just looking' },
        ],
      },
      { type: 'CUSTOM', key: 'question_3', label: 'One option' },
    ]);
    expect(p.context_card).toEqual({ title: 'Marble enquiry', style: 'PARAGRAPH_STYLE', content: ['From INR 450 per sq ft. Minimum order 500 sq ft. Jaipur only.'] });
    expect(p.thank_you_page).toMatchObject({ button_type: 'VIEW_WEBSITE', website_url: 'https://wa.me/919829012345', button_text: 'Chat on WhatsApp' });
    expect(p.follow_up_action_url).toBe('https://wa.me/919829012345');
    expect(p).toMatchObject({ locale: 'hi_IN', is_phone_sms_verify_enabled: true, is_optimized_for_quality: false });
  });

  it('reads a loose request body', () => {
    expect(leadFormExtras({ questions: ['a', { label: 'b', options: [1, 2] }], higherIntent: 'no', language: 'x' })).toMatchObject({
      questions: ['a', { label: 'b', options: ['1', '2'] }],
      higherIntent: true,
      verifyPhone: false,
      language: 'english',
    });
    expect(leadFormExtras({ higherIntent: false }).higherIntent).toBe(false);
  });
});
