-- VIDEO 3 (product discovery v2) demo seed for org d3e00000-0000-4000-8000-00000000d3e0 (LOCAL DB ONLY).
-- Products/categories/truth cards/catalog knowledge are COPIED from the business's own catalogue
-- (org e062021f, products only, nothing customer-related). Photos: the original easystone.co.in
-- product photo URLs from products.metadata.image (the R2 storage keys do not load locally).
-- Marker: products.metadata.cbv3VideoDemo = 'v3'; other rows via ids derived from md5('cbv3-v3:'||...).
\set ON_ERROR_STOP on
create or replace function pg_temp.v3id(text) returns uuid language sql immutable as $$ select overlay(overlay(md5($1) placing '4' from 13) placing '8' from 17)::uuid $$;
begin;

create temp table v3_src(name text primary key) on commit drop;
insert into v3_src(name) values
('Himalayan onyx (Indian - Block 23/25)'),('Absolute Black (Granite Marble - Block s4)'),
('Immersion Grey (Italian Marble - Block 954)'),('Castle Grey (Italian Marble - Block 307)'),
('Bianco (Italian Marble - Block 1103)'),('Exotic Pink (Alaska Granite - Block 5/1635 B)'),
('Premium Grey (Italian marble - Block 3/2031)'),('Bottochino (Italian Marble - Block 11/1109)'),
('Butterfly Onyx (Italian Marble - Block 1/012)'),('Honey Onyx (Italian Marble - Block 1/08)'),
('Alaska (Alaska Granite - Block 4/1442)'),('Agora Beige (Italian Marble - Block 192)'),
('ALASKA PINK (Alaska Granite - Block 7/2234)'),('Crema marfill (Italian Marble - Block 457)'),
('Azul white (Alaska Granite - Block 4/1453 A)'),('Statuario (Italian Marble - Block 8/1687)'),
('Royal Perlato (Italian Marble - Block 306 a)'),('Fandy blue (Italian Marble - Block SRS-680)'),
('Azul gray (Alaska Granite - Block 10/986)'),('Paybal Lapato (Normal Granite - Block 9/1752)'),
('sofita gold (Italian Marble - Block 65)'),('Monalisha (Alaska Granite - Block 4/2086 A)'),
('Breccia Versilia (Italian Marble - Block 2/1999)'),('Black Markino (Italian Marble - Block 6/2134)'),
('capichino white (Alaska Granite - Block 2/2009)'),('venatino white (Indian - Block 5/1511)'),
('Lilac White (Indian Marble - Block SRS 1/1932)'),('Statuario (Italian Marble - Block 1/1261)');

create temp table v3_map on commit drop as
select p.id old_id, pg_temp.v3id('cbv3-v3:p:'||p.id) new_id, p.*
from products p join v3_src s on s.name=p.name
where p.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba' and p.is_active and p.deleted_at is null and p.source='local';

-- categories (one per name, case-folded)
insert into product_categories(id, organization_id, name, slug, description, aliases)
select pg_temp.v3id('cbv3-v3:c:'||lower(c.name)), 'd3e00000-0000-4000-8000-00000000d3e0', initcap(lower(c.name)), lower(replace(c.name,' ','-')), 'cbv3-video-demo', '[]'
from (select distinct on (lower(c.name)) c.name from product_categories c join v3_map m on m.category_id=c.id order by lower(c.name), c.name) c
on conflict (id) do nothing;

insert into products(id, organization_id, type, name, slug, description, category_id, base_price, pricing_type, unit, currency, images, metadata, is_active, videos, source, embed_status, created_at, updated_at)
select m.new_id, 'd3e00000-0000-4000-8000-00000000d3e0', m.type, m.name, m.slug||'-demo', m.description,
  pg_temp.v3id('cbv3-v3:c:'||lower(c.name)), m.base_price, m.pricing_type, m.unit, m.currency,
  coalesce((select jsonb_agg(distinct u) from (select replace(i->>'url','.in//','.in/') u from jsonb_array_elements(coalesce(m.metadata->'image','[]')) i where i->>'url' !~* '\.(mp4|mov)$') x), '[]'),
  (m.metadata - 'easystoneConversion') || '{"cbv3VideoDemo":"v3"}', true, '[]', 'local', m.embed_status,
  now() - interval '40 days', now() - interval '2 days'
from v3_map m left join product_categories c on c.id=m.category_id
on conflict (id) do nothing;

-- attribute definitions (org-wide)
insert into product_attribute_defs(id, organization_id, category_id, key, label, type, allowed_values, synonyms, unit, group_key, fill, feed_key, feed_parse, vision_hint, use_as_filter, use_in_search_text, use_in_index, sort_order, is_active, preset)
select pg_temp.v3id('cbv3-v3:a:'||d.key), 'd3e00000-0000-4000-8000-00000000d3e0', null, key, label, type, allowed_values, synonyms, unit, group_key, fill, feed_key, feed_parse, vision_hint, use_as_filter, use_in_search_text, use_in_index, sort_order, is_active, preset
from product_attribute_defs d where d.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba' and d.category_id is null
on conflict do nothing;

-- truth cards + values
insert into product_truth_cards(id, organization_id, product_id, status, photo_kinds, facets, measures, price_amount, price_on_request, in_stock, stock_qty, index_line, feed_filled_at, vision_read_at, vision_model, vision_cost_usd, photos_read, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:t:'||m.old_id), 'd3e00000-0000-4000-8000-00000000d3e0', m.new_id, t.status,
  coalesce((select jsonb_agg(jsonb_build_object('url', img.u, 'kind', coalesce(t.photo_kinds->(img.n::int-1)->>'kind','full_slab')))
            from jsonb_array_elements_text((select images from products where id=m.new_id)) with ordinality img(u,n)), '[]'),
  t.facets, t.measures, t.price_amount, t.price_on_request, t.in_stock, t.stock_qty, t.index_line, t.feed_filled_at, t.vision_read_at, t.vision_model, t.vision_cost_usd, t.photos_read, t.created_at, t.updated_at
from v3_map m join product_truth_cards t on t.product_id=m.old_id
on conflict (product_id) do nothing;

insert into product_truth_values(id, organization_id, product_id, attr_key, value, standing, confidence, source_detail, ai_value, ai_confidence, suggested_value, suggested_by_id, suggestion_note, review_status, review_reason, set_by_id, set_at, confirmed_by_id, confirmed_at, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:v:'||v.id), 'd3e00000-0000-4000-8000-00000000d3e0', m.new_id, v.attr_key, v.value, v.standing, v.confidence, v.source_detail, v.ai_value, v.ai_confidence, v.suggested_value,
  case when v.suggested_by_id is null then null else '9330b9c5-2387-4b73-8ad3-96df88a72aca'::uuid end, v.suggestion_note, v.review_status, v.review_reason,
  case when v.set_by_id is null then null else 'c1b727ad-067c-413c-9219-21b8f3dcde70'::uuid end, v.set_at,
  case when v.confirmed_by_id is null then null else 'c1b727ad-067c-413c-9219-21b8f3dcde70'::uuid end, v.confirmed_at, v.created_at, v.updated_at
from v3_map m join product_truth_values v on v.product_id=m.old_id
on conflict (product_id, attr_key) do nothing;

-- text vectors (product facts) so the rules checker / search test has something to rank
insert into product_embeddings(id, organization_id, product_id, kind, image_url, embedding, created_at, updated_at, model, model_version, content_hash)
select pg_temp.v3id('cbv3-v3:e:'||e.id), 'd3e00000-0000-4000-8000-00000000d3e0', m.new_id, e.kind, e.image_url, e.embedding, e.created_at, e.updated_at, e.model, e.model_version, e.content_hash
from v3_map m join product_embeddings e on e.product_id=m.old_id and e.kind='text'
on conflict do nothing;

-- truth-card runs (aggregate summaries only)
insert into product_truth_jobs(id, organization_id, status, dry_run, scope, model, total, processed, failed, pending, estimated_usd, spent_usd, budget_usd, summary, pause_reason, error, started_by_id, started_via, heartbeat_at, created_at, finished_at, updated_at)
select pg_temp.v3id('cbv3-v3:j:'||j.id), 'd3e00000-0000-4000-8000-00000000d3e0', status, dry_run, '{}', model, total, processed, failed, '[]', estimated_usd, spent_usd, budget_usd, summary - 'productIds', pause_reason, error, 'c1b727ad-067c-413c-9219-21b8f3dcde70', started_via, heartbeat_at, created_at, finished_at, updated_at
from product_truth_jobs j where j.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba'
on conflict do nothing;

-- catalog knowledge (aggregate counts only; substitutes remapped to the copied lots)
insert into catalog_knowledge_entries(id, organization_id, name, name_key, what_it_is, answer_mode, substitute_product_ids, substitute_description, difference, status, source, evidence, created_by_id, approved_by_id, approved_at, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:k:'||k.id), 'd3e00000-0000-4000-8000-00000000d3e0', k.name, k.name_key, k.what_it_is, k.answer_mode,
  coalesce((select jsonb_agg(m.new_id) from jsonb_array_elements_text(k.substitute_product_ids) s(x) join v3_map m on m.old_id=s.x::uuid), '[]'),
  k.substitute_description, k.difference, k.status, k.source, k.evidence, null, null, null, k.created_at, k.updated_at
from catalog_knowledge_entries k where k.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba'
on conflict do nothing;

insert into catalog_knowledge_aliases(id, organization_id, alias, alias_key, loose_key, sound_key, target_kind, target_product_id, target_variety_key, target_variety_name, target_category_id, target_entry_id, form, status, source, evidence, note, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:al:'||a.id), 'd3e00000-0000-4000-8000-00000000d3e0', alias, alias_key, loose_key, sound_key, target_kind,
  (select new_id from v3_map where old_id=a.target_product_id), target_variety_key, target_variety_name, null,
  case when a.target_entry_id is null then null else pg_temp.v3id('cbv3-v3:k:'||a.target_entry_id) end, form, status, source, evidence, note, created_at, updated_at
from catalog_knowledge_aliases a where a.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba'
on conflict do nothing;

insert into catalog_fit_rules(id, organization_id, product_kind, category_id, use_case, verdict, thickness_note, notes, status, source, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:f:'||f.id), 'd3e00000-0000-4000-8000-00000000d3e0', product_kind, null, use_case, verdict, thickness_note, notes, status, source, created_at, updated_at
from catalog_fit_rules f where f.organization_id='e062021f-560c-4bf0-84c8-b45d1fb07cba'
on conflict do nothing;

commit;

-- feature switches on the DEMO org only
update organizations set settings = settings
  || jsonb_build_object('truthCards', '{"enabled": true, "reviewBelow": 0.7, "extractionModel": "gemini-3.5-flash", "maxPhotosPerLot": 6, "useInSearchText": true, "defaultBudgetUsd": 5}'::jsonb)
  || jsonb_build_object('discoveryV2', '{"enabled": true, "maxLots": 4, "reranker": "rules", "claudeModel": "claude-sonnet-5-5", "inStockOnly": true, "minConfidence": 0.6, "rerankCandidates": 20, "catalogIndexEnabled": false, "fallBackToOldEngine": true, "unrecordedAttributes": "show_as_unrecorded", "catalogIndexMaxTokens": 25000, "priceOnRequestWithBudget": false}'::jsonb)
  || jsonb_build_object('discoveryMedia', '{"enabled": true, "verdictBy": "decision", "candidates": 12, "kindPreset": "general", "visionModel": "", "cropToProduct": false, "customerVideo": true, "kindClassifier": "decision", "readAttributes": true, "voiceCorrection": true, "defaultBudgetUsd": 3, "kindDescriptions": {}, "verdictCandidates": 4, "photosPerCandidate": 3, "productVideoDirect": false, "productVideoFrames": 4, "customerVideoFrames": 3, "voiceAudioEmbedding": false, "notProductMinConfidence": 0.55}'::jsonb)
  || jsonb_build_object('discoveryFeedback', coalesce(settings->'discoveryFeedback','{}'::jsonb) || '{"enabled": true}'::jsonb)
where id='d3e00000-0000-4000-8000-00000000d3e0';

-- ───────────── Part 2: fictional chats where the AI suggested products (phones +91 90000 00040..46) ─────────────
begin;
create temp table v3_chat(n int, name text, city text, company text, ask text, asked text, req jsonb, answer text, shown text[], reply text, ago interval, stage text) on commit drop;
insert into v3_chat values
(40,'Neha Sample','Udaipur','Sample Villa (demo)','White marble with grey veins for living room floor chahiye, around 600 per sq ft. Kya options hain?','white marble with grey veins for living room flooring, about Rs 600/sqft',
 '["Stone type: marble (said, must)","Base colour: white (said, must)","Vein colour: grey (said, nice)","Use: indoor flooring (said, must)","Price: up to Rs 600/sqft (said, must)"]','exact_match',
 array['Statuario (Italian Marble - Block 8/1687)','Statuario (Italian Marble - Block 1/1261)','Bianco (Italian Marble - Block 1103)'],
 'Two Statuario lots fit: white with grey veins, 18 mm polished. Block 8/1687 is Rs 595/sqft (10% off running), Block 1/1261 is close in look. Sending photos of both.', interval '9 minutes','Qualified'),
(41,'Arjun Testwala','Jaipur','Testwala Interiors (demo)','Botticino hai kya? Kitchen counter ke liye','botticino for kitchen counter',
 '["Name: botticino (said, must)","Use: kitchen counter (said, must)"]','fits_with_difference',
 array['Crema marfill (Italian Marble - Block 457)','Agora Beige (Italian Marble - Block 192)'],
 'We have a beige Italian marble close to what you asked: Crema marfill, Block 457, Rs 355/sqft. For a kitchen counter we suggest 18-20 mm and sealing.', interval '3 hours','Contacted'),
(42,'Kavita Demo','Ahmedabad','Demo Builders (demo)','Makrana white ka rate batao, 2000 sq ft','makrana white marble, 2000 sqft',
 '["Name: makrana (said, must)","Base colour: white (said, must)","Quantity: 2000 sqft (said)"]','fits_with_difference',
 array['venatino white (Indian - Block 5/1511)','Lilac White (Indian Marble - Block SRS 1/1932)'],
 'Closest white Indian marble we have now is Venatino White, Block 5/1511, Rs 145/sqft. Sharing a photo.', interval '6 hours','New'),
(43,'Sanjay Example','Indore','Example Homes (demo)','Black granite for staircase, 40 steps','black granite for staircase',
 '["Stone type: granite (said, must)","Base colour: black (said, must)","Use: staircase (said, must)"]','exact_match',
 array['Black Markino (Italian Marble - Block 6/2134)','Absolute Black (Granite Marble - Block s4)'],
 'For a black staircase: Black Markino, Block 6/2134, Rs 290/sqft, and Absolute Black. Photos below.', interval '1 day','Qualified'),
(44,'Pooja Placeholder','Kishangarh','Placeholder Farms (demo)','Pink granite for front elevation, budget 220','pink granite for front elevation, up to Rs 220/sqft',
 '["Stone type: granite (said, must)","Base colour: pink (said, must)","Use: wall cladding (said, must)","Price: up to Rs 220/sqft (said, must)"]','exact_match',
 array['Exotic Pink (Alaska Granite - Block 5/1635 B)','ALASKA PINK (Alaska Granite - Block 7/2234)'],
 'Exotic Pink, Block 5/1635 B, Rs 208/sqft fits your budget, and Alaska Pink at Rs 190/sqft. Photos below.', interval '1 day 4 hours','Contacted'),
(45,'Rahul Mockwala','Delhi','Mockwala Lounge (demo)','Backlit onyx for bar counter wall','backlit onyx for bar counter wall',
 '["Stone type: onyx (said, must)","Use: backlit feature wall (said, must)"]','exact_match',
 array['Honey Onyx (Italian Marble - Block 1/08)','Butterfly Onyx (Italian Marble - Block 1/012)'],
 'Honey Onyx and Butterfly Onyx both light up well when backlit. Rs 1600/sqft each. Photos below.', interval '2 days','Site visit'),
(46,'Meena Fictional','Surat','Fictional Studio (demo)','Dyna jaisa beige marble chahiye hall ke liye','beige marble like dyna for hall flooring',
 '["Base colour: beige (said, must)","Name: dyna (said, nice)","Use: indoor flooring (said, must)"]','fits_with_difference',
 array['sofita gold (Italian Marble - Block 65)','Crema marfill (Italian Marble - Block 457)'],
 'Sofita Gold, Block 65, Rs 295/sqft is a warm beige that suits a hall floor. Photo below.', interval '2 days 5 hours','Qualified');

create temp table v3_chat2 on commit drop as
select c.*, ('d3e0c300-0000-4000-8000-0000000000'||c.n)::uuid conv_id, ('d3e0a300-0000-4000-8000-0000000000'||c.n)::uuid lead_id,
  ('9190000000'||c.n) phone, now() - c.ago t_ai,
  array(select p.id from unnest(c.shown) with ordinality s(nm,o) join products p on p.name=s.nm and p.organization_id='d3e00000-0000-4000-8000-00000000d3e0' order by o) shown_ids
from v3_chat c;

insert into conversations(id, organization_id, customer_phone, assigned_user_id, status, unread_count, labels, last_message_at, created_at, updated_at, ai_status, active_lead_id, origin_channel)
select conv_id, 'd3e00000-0000-4000-8000-00000000d3e0', phone, '9330b9c5-2387-4b73-8ad3-96df88a72aca', 'open', case when n=40 then 1 else 0 end, '[]', t_ai + interval '2 minutes', t_ai - interval '3 days', t_ai, 'active', null, 'whatsapp'
from v3_chat2 on conflict (id) do nothing;

insert into leads(id, organization_id, conversation_id, assigned_user_id, name, phone, company, value, tags, priority, customer_data, stage_id, source, created_at, updated_at)
select lead_id, 'd3e00000-0000-4000-8000-00000000d3e0', conv_id, '9330b9c5-2387-4b73-8ad3-96df88a72aca', name, phone, company, 0, '["cbv3-video-demo"]', 'medium',
  jsonb_build_object('city', city, 'marker', 'cbv3-video-demo', 'requirement', asked),
  (select id from lead_stages where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and name=v3_chat2.stage limit 1), 'whatsapp', t_ai - interval '3 days', t_ai
from v3_chat2 on conflict (id) do nothing;
update conversations c set active_lead_id=x.lead_id from v3_chat2 x where c.id=x.conv_id;

-- customer ask, AI reply with first lot photo (search matched to this message), AI second photo, customer reaction (hero chat)
insert into messages(id, organization_id, conversation_id, sender_type, content, metadata, created_at, updated_at)
select pg_temp.v3id('cbv3-v3:m1:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'customer'::message_sender_type, 'Hi, saw your page. Do you have stock right now?', '{"marker":"cbv3-video-demo"}'::jsonb, t_ai - interval '20 minutes', t_ai - interval '20 minutes' from v3_chat2
union all
select pg_temp.v3id('cbv3-v3:m2:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'ai'::message_sender_type, 'Namaste! Yes, 300+ lots of Italian marble and granite are in stock at our Kishangarh yard. What is it for, and roughly how many sq ft?', '{"marker":"cbv3-video-demo"}'::jsonb, t_ai - interval '19 minutes', t_ai - interval '19 minutes' from v3_chat2
union all
select pg_temp.v3id('cbv3-v3:m3:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'customer'::message_sender_type, ask, '{"marker":"cbv3-video-demo"}'::jsonb, t_ai - interval '1 minute', t_ai - interval '1 minute' from v3_chat2
union all
select pg_temp.v3id('cbv3-v3:m4:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'ai'::message_sender_type, reply,
  jsonb_build_object('marker','cbv3-video-demo','mediaType','image','mediaUrl',(select images->>0 from products where id=shown_ids[1]),'productIds',to_jsonb(shown_ids)), t_ai, t_ai from v3_chat2
union all
select pg_temp.v3id('cbv3-v3:m5:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'ai'::message_sender_type, (select name from products where id=shown_ids[2]),
  jsonb_build_object('marker','cbv3-video-demo','mediaType','image','mediaUrl',(select images->>0 from products where id=shown_ids[2]),'productIds',jsonb_build_array(shown_ids[2])), t_ai + interval '20 seconds', t_ai + interval '20 seconds' from v3_chat2
union all
select pg_temp.v3id('cbv3-v3:m6:'||n), 'd3e00000-0000-4000-8000-00000000d3e0'::uuid, conv_id, 'customer',
  case n when 40 then 'First one looks good. Can I see it at the yard on Saturday?' when 41 then 'Ye Botticino nahi hai bhai' when 43 then 'Markino is marble na? I need granite' else 'Ok, send rate list also' end,
  '{"marker":"cbv3-video-demo"}'::jsonb, t_ai + interval '2 minutes', t_ai + interval '2 minutes' from v3_chat2
on conflict (id) do nothing;

-- the engine v2 searches behind those AI replies (what the teach-search row reads)
insert into discovery_feedback_searches(id, organization_id, conversation_id, query, asked_for, request_key, requirement, terms, musts, answer_type, shown_ids, shown, context, created_at)
select pg_temp.v3id('cbv3-v3:s:'||n), 'd3e00000-0000-4000-8000-00000000d3e0', conv_id, ask, asked,
  (select string_agg(w, ' ' order by w) from regexp_split_to_table(lower(regexp_replace(asked,'[^a-zA-Z0-9 ]',' ','g')),'\s+') w where length(w)>2 and w not in ('for','about','the','and','like','with','chahiye','kya','hai')),
  req, '[]', '[]', answer, to_jsonb(shown_ids),
  (select jsonb_agg(jsonb_build_object('productId',p.id,'name',p.name,'photo',p.images->>0,'verdict',case when o=1 then 'meets' else 'fits_except' end) order by o)
     from unnest(shown_ids) with ordinality s(pid,o) join products p on p.id=s.pid),
  jsonb_build_array(jsonb_build_object('who','customer','text','Hi, saw your page. Do you have stock right now?'),
                    jsonb_build_object('who','business','text','Namaste! Yes, 300+ lots of Italian marble and granite are in stock at our Kishangarh yard. What is it for, and roughly how many sq ft?'),
                    jsonb_build_object('who','customer','text',ask)),
  t_ai - interval '4 seconds'
from v3_chat2 on conflict (id) do nothing;
update discovery_feedback_searches s set terms = x.t from (values (41,'["botticino"]'::jsonb),(42,'["makrana"]'::jsonb),(46,'["dyna"]'::jsonb)) x(n,t)
  where s.conversation_id = ('d3e0c300-0000-4000-8000-0000000000'||x.n)::uuid;
commit;

-- ───────────── Part 3: a used-looking truth-card review queue (demo org only) ─────────────
begin;
create temp table v3_p on commit drop as select id, name from products where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- catalog and photos disagree
update product_truth_values set ai_value='"beige"', ai_confidence=0.9, suggested_value='"beige"', suggestion_note='Photo reader (gemini-3.5-flash) sees this', review_status='pending', review_reason='conflict'
 where attr_key='base_colour' and product_id=(select id from v3_p where name='Agora Beige (Italian Marble - Block 192)');
-- AI not sure enough (below 70%)
update product_truth_values set confidence=0.58, ai_confidence=0.58, review_status='pending', review_reason='low_confidence'
 where attr_key='vein_style' and product_id=(select id from v3_p where name='Fandy blue (Italian Marble - Block SRS-680)');
update product_truth_values set confidence=0.62, ai_confidence=0.62, review_status='pending', review_reason='low_confidence'
 where attr_key='pattern_size' and product_id=(select id from v3_p where name='Royal Perlato (Italian Marble - Block 306 a)');
update product_truth_values set confidence=0.6, ai_confidence=0.6, review_status='pending', review_reason='low_confidence'
 where attr_key='pattern_size' and product_id=(select id from v3_p where name='Monalisha (Alaska Granite - Block 4/2086 A)');
-- staff suggestions (Test Sales One)
update product_truth_values set suggested_value='"honed"', suggested_by_id='9330b9c5-2387-4b73-8ad3-96df88a72aca', suggestion_note='Checked at the yard: the surface is honed, not raw', review_status='pending', review_reason='staff_suggestion'
 where attr_key='finish' and product_id=(select id from v3_p where name='Castle Grey (Italian Marble - Block 307)');
update product_truth_values set suggested_value='["flooring", "wall cladding", "staircase"]', suggested_by_id='9330b9c5-2387-4b73-8ad3-96df88a72aca', suggestion_note='Sold this lot for steps twice, add staircase', review_status='pending', review_reason='staff_suggestion'
 where attr_key='suited_uses' and product_id=(select id from v3_p where name='Azul gray (Alaska Granite - Block 10/986)');
-- owner already confirmed four cards
update product_truth_values set standing='confirmed', confidence=1, confirmed_by_id='c1b727ad-067c-413c-9219-21b8f3dcde70', confirmed_at=now()-interval '1 day', set_by_id='c1b727ad-067c-413c-9219-21b8f3dcde70'
 where standing='ai' and review_status<>'pending' and product_id in (select id from v3_p where name in ('Statuario (Italian Marble - Block 8/1687)','Bottochino (Italian Marble - Block 11/1109)','Absolute Black (Granite Marble - Block s4)','Exotic Pink (Alaska Granite - Block 5/1635 B)'));
update product_truth_cards set status='confirmed' where product_id in (select id from v3_p where name in ('Statuario (Italian Marble - Block 8/1687)','Bottochino (Italian Marble - Block 11/1109)','Absolute Black (Granite Marble - Block s4)','Exotic Pink (Alaska Granite - Block 5/1635 B)'));
update product_truth_cards c set status='needs_review' where c.organization_id='d3e00000-0000-4000-8000-00000000d3e0'
 and exists (select 1 from product_truth_values v where v.product_id=c.product_id and v.review_status='pending');
commit;

-- ───────────── Part 4: product search test runs (D6). Copied measured runs; cases are the anonymized golden set d1 ─────────────
begin;
create temp table v3_ev(id uuid, ord int) on commit drop;
insert into v3_ev values ('d0c3f71b-04d9-4b2e-90c1-9d29954ee2f2',1),('b79ad4f8-1701-42bc-b4cc-d2959ee8a71a',2),('a10d075f-7f00-4b9b-9304-3bea03e3a395',3),
 ('d12b2f3d-a374-4e8a-8400-e138265856dc',4),('07d4e35e-4e41-4a03-a2a8-12faec05ab7c',5),('284ed6e6-a35e-4982-adb5-7337ea8a270a',6);
insert into evaluations(id, organization_id, reply_path, golden_version, golden_sha256, grader_model, grader_version, status, repeats, scenario_count, selection, budget_usd, estimated_usd, reply_cost_usd, grader_cost_usd, score, pass_all_rate, hard_limit_failures, summary, cost_per_turn_usd, note, error, started_by_id, started_via, created_at, started_at, finished_at, updated_at, kind)
select pg_temp.v3id('cbv3-v3:ev:'||e.id), 'd3e00000-0000-4000-8000-00000000d3e0', reply_path, golden_version, golden_sha256, grader_model, grader_version, status, repeats, scenario_count, selection, budget_usd, estimated_usd, reply_cost_usd, grader_cost_usd, score, pass_all_rate, hard_limit_failures, summary, cost_per_turn_usd,
  case x.ord when 1 then 'Baseline: today''s engine' when 2 then 'Engine v2, rules checker (text)' when 3 then 'Engine v2, Claude checker (text)' when 4 then 'Photo search (new)' when 5 then 'Before search corrections' else 'After 7 owner corrections' end,
  error, 'c1b727ad-067c-413c-9219-21b8f3dcde70', started_via, created_at, started_at, finished_at, updated_at, kind
from evaluations e join v3_ev x on x.id=e.id on conflict do nothing;
insert into evaluation_results(id, evaluation_id, organization_id, scenario_id, pattern, attempt, reply, score, rubric, must_do_met, must_not_violated, hard_limit_failures, deterministic, grader_notes, skipped, error, reply_cost_usd, grader_cost_usd, latency_ms, created_at)
select pg_temp.v3id('cbv3-v3:er:'||r.id), pg_temp.v3id('cbv3-v3:ev:'||r.evaluation_id), 'd3e00000-0000-4000-8000-00000000d3e0', scenario_id, pattern, attempt, reply, score, rubric, must_do_met, must_not_violated, hard_limit_failures, deterministic, grader_notes, skipped, error, reply_cost_usd, grader_cost_usd, latency_ms, created_at
from evaluation_results r join v3_ev x on x.id=r.evaluation_id on conflict do nothing;
commit;

-- ───────────── Part 5 (done through the app's API after the SQL above; local backend, tokens from scripts/dev/.local-tokens.json) ─────────────
-- Teach-search feedback (POST /api/products/discovery-feedback/feedback, /teach) and catalog-knowledge reviews (PATCH /api/catalog-knowledge/entries/:id, POST /api/catalog-knowledge/review).
-- No paid AI is called by these endpoints. Script copies:
--   A=./api.sh; export $(grep '^DATABASE_URL=' "/Users/harshitchoudhary/Desktop/AI CRM Workspace/backend/.env" | xargs); D=d3e00000-0000-4000-8000-00000000d3e0
--   pid(){ psql "$DATABASE_URL" -Atc "select id from products where organization_id='$D' and name='$1'"; }
--   sid(){ psql "$DATABASE_URL" -Atc "select id from discovery_feedback_searches where conversation_id='d3e0c300-0000-4000-8000-0000000000$1'"; }
--   conv(){ echo "d3e0c300-0000-4000-8000-0000000000$1"; }
--   BOT=$(pid 'Bottochino (Italian Marble - Block 11/1109)'); CM=$(pid 'Crema marfill (Italian Marble - Block 457)'); AB=$(pid 'Absolute Black (Granite Marble - Block s4)'); MK=$(pid 'Black Markino (Italian Marble - Block 6/2134)'); AG=$(pid 'Agora Beige (Italian Marble - Block 192)'); SG=$(pid 'sofita gold (Italian Marble - Block 65)')
--   $A agent2 POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 41)\",\"conversationId\":\"$(conv 41)\",\"verdict\":\"wrong\",\"correctProductId\":\"$BOT\",\"wrongProductIds\":[\"$CM\"],\"note\":\"Customer wrote Botticino, our lot is listed as Bottochino\"}"; echo
--   $A agent2 POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 42)\",\"conversationId\":\"$(conv 42)\",\"verdict\":\"not_have\",\"note\":\"We do not keep Makrana; offer Venatino only as a look-alike\"}"; echo
--   $A agent2 POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 43)\",\"conversationId\":\"$(conv 43)\",\"verdict\":\"wrong\",\"correctProductId\":\"$AB\",\"wrongProductIds\":[\"$MK\"],\"note\":\"Markino is marble, customer asked granite for steps\"}"; echo
--   $A agent2 POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 44)\",\"conversationId\":\"$(conv 44)\",\"verdict\":\"right\"}"; echo
--   $A owner POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 45)\",\"conversationId\":\"$(conv 45)\",\"verdict\":\"right\"}"; echo
--   $A owner POST /products/discovery-feedback/feedback "{\"searchId\":\"$(sid 46)\",\"conversationId\":\"$(conv 46)\",\"verdict\":\"wrong\",\"correctProductId\":\"$AG\",\"wrongProductIds\":[\"$SG\"],\"note\":\"Agora Beige is the closest to Dyna\"}"; echo
--   CG=$(pid 'Castle Grey (Italian Marble - Block 307)'); IG=$(pid 'Immersion Grey (Italian Marble - Block 954)')
--   $A owner POST /products/discovery-feedback/teach "{\"mode\":\"show\",\"request\":\"grey italian marble for tv wall\",\"productIds\":[\"$CG\",\"$IG\"],\"note\":\"Both have bold veins that look good on a wall\"}"; echo
--   A=./api.sh; export $(grep '^DATABASE_URL=' "/Users/harshitchoudhary/Desktop/AI CRM Workspace/backend/.env" | xargs); D=d3e00000-0000-4000-8000-00000000d3e0
--   q(){ psql "$DATABASE_URL" -Atc "$1"; }
--   pid(){ q "select id from products where organization_id='$D' and name='$1'"; }
--   eid(){ q "select id from catalog_knowledge_entries where organization_id='$D' and name='$1'"; }
--   VW=$(pid 'venatino white (Indian - Block 5/1511)'); LW=$(pid 'Lilac White (Indian Marble - Block SRS 1/1932)'); ST=$(pid 'Statuario (Italian Marble - Block 1/1261)'); ST2=$(pid 'Statuario (Italian Marble - Block 8/1687)')
--   $A owner PATCH /catalog-knowledge/entries/$(eid Makrana) "{\"answerMode\":\"do_not_have_offer_substitute\",\"substituteProductIds\":[\"$VW\",\"$LW\"],\"difference\":\"Venatino and Lilac White are Indian white marbles with a softer grey vein; Makrana is denser and whiter.\"}" | head -c 200; echo
--   $A owner PATCH /catalog-knowledge/entries/$(eid Calacatta) "{\"answerMode\":\"do_not_have_offer_substitute\",\"substituteProductIds\":[\"$ST\",\"$ST2\"],\"difference\":\"Statuario has finer grey veins; Calacatta has bolder gold-grey veins.\"}" | head -c 200; echo
--   $A owner PATCH /catalog-knowledge/entries/$(eid Kota) "{\"answerMode\":\"can_source\"}" | head -c 200; echo
--   for n in Makrana Calacatta Kota Tiles Thassos; do $A owner POST /catalog-knowledge/review "{\"kind\":\"entry\",\"id\":\"$(eid $n)\",\"decision\":\"approve\"}" | head -c 120; echo; done
--   $A owner POST /catalog-knowledge/review "{\"kind\":\"entry\",\"id\":\"$(eid Faragama)\",\"decision\":\"reject\"}" | head -c 120; echo
--   for a in monalisa Saturio marquina 'cream marfil'; do id=$(q "select id from catalog_knowledge_aliases where organization_id='$D' and alias='$a'"); $A owner POST /catalog-knowledge/review "{\"kind\":\"alias\",\"id\":\"$id\",\"decision\":\"approve\"}" | head -c 120; echo; done
--   for id in $(q "select id from catalog_fit_rules where organization_id='$D' order by created_at limit 6"); do $A owner POST /catalog-knowledge/review "{\"kind\":\"fit_rule\",\"id\":\"$id\",\"decision\":\"approve\"}" | head -c 100; echo; done

-- ───────────── UNDO (uncomment to remove everything video 3 added to the demo org) ─────────────
-- -- UNDO (video 3 rows only, demo org)
-- begin;
-- delete from discovery_feedback_audit where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from discovery_feedback_cases where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from discovery_feedback_pairs where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from discovery_feedback_proposals where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from discovery_feedback where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from discovery_feedback_searches where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from evaluation_results where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and evaluation_id in (select id from evaluations where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and kind='discovery');
-- delete from evaluations where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and kind='discovery';
-- delete from messages where conversation_id::text like 'd3e0c300-0000-4000-8000-0000000000%';
-- update conversations set active_lead_id=null where id::text like 'd3e0c300-0000-4000-8000-0000000000%';
-- delete from leads where id::text like 'd3e0a300-0000-4000-8000-0000000000%';
-- delete from conversations where id::text like 'd3e0c300-0000-4000-8000-0000000000%';
-- delete from catalog_knowledge_audit where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from catalog_knowledge_aliases where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from catalog_knowledge_entries where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from catalog_fit_rules where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from product_truth_jobs where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from product_truth_values where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from product_truth_cards where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from product_attribute_defs where organization_id='d3e00000-0000-4000-8000-00000000d3e0';
-- delete from product_embeddings where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and product_id in (select id from products where metadata->>'cbv3VideoDemo'='v3');
-- delete from products where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and metadata->>'cbv3VideoDemo'='v3';
-- delete from product_categories where organization_id='d3e00000-0000-4000-8000-00000000d3e0' and description='cbv3-video-demo';
-- update organizations set settings = settings - 'truthCards' - 'discoveryV2' - 'discoveryMedia' - 'discoveryFeedback' where id='d3e00000-0000-4000-8000-00000000d3e0';
-- commit;
