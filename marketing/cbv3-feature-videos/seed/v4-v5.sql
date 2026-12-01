-- cbv3 explainer videos 4 (sales ledger + clean data) and 5 (Meta engine): FICTIONAL demo data.
-- Demo org only: d3e00000-0000-4000-8000-00000000d3e0. Phones +91 90000 00060..00099 only.
-- Ids: users d3e04001-*, leads d3e04002-*, customers d3e04003-*, sales d3e04004-*, misc d3e04005-*.
-- LOCAL DB ONLY.  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f v4-v5.sql
\set O '''d3e00000-0000-4000-8000-00000000d3e0'''
BEGIN;
SET LOCAL app.current_organization_id = 'd3e00000-0000-4000-8000-00000000d3e0';

-- ── Flags (demo org only) ──
UPDATE organizations SET settings = settings
  || jsonb_build_object('enabledModules', coalesce(settings->'enabledModules','{}'::jsonb) || '{"salesLedger": true}'::jsonb)
  || '{"sales": {"autoMarkWon": false, "repeatSaleGapDays": 30, "defaultCurrency": "INR"},
       "salesLinking": {"autoLinkAt": 0.85, "suggestAt": 0.5, "autoLinkMargin": 0.1, "aiTieBreak": true, "askInGroup": true, "senderIsSalesperson": true},
       "salesValue": {"estimateMissing": true, "askInGroup": true, "digest": "daily", "digestToSalesperson": true, "digestToOwner": true},
       "dataQuality": {"structuringJob": false, "structuringLookbackDays": 7, "structuringMaxItems": 300, "resolverUseModel": false, "resolverNightly": false}}'::jsonb
WHERE id = :O;

-- ── Three fictional salespeople (cannot log in) ──
INSERT INTO users (id, email, password_hash, name, profile) VALUES
 ('d3e04001-0000-4000-8000-000000000001','rahul.demo@cbv3-video-demo.test','!nologin','Rahul Demo','{"demo":"cbv3-video-demo"}'),
 ('d3e04001-0000-4000-8000-000000000002','neha.sample@cbv3-video-demo.test','!nologin','Neha Sample','{"demo":"cbv3-video-demo"}'),
 ('d3e04001-0000-4000-8000-000000000003','vikram.testwala@cbv3-video-demo.test','!nologin','Vikram Testwala','{"demo":"cbv3-video-demo"}')
ON CONFLICT (id) DO NOTHING;
INSERT INTO organization_memberships (user_id, organization_id, role, settings)
SELECT u, :O, 'agent', '{"demo":"cbv3-video-demo"}'::jsonb FROM unnest(ARRAY[
 'd3e04001-0000-4000-8000-000000000001','d3e04001-0000-4000-8000-000000000002','d3e04001-0000-4000-8000-000000000003']::uuid[]) u
WHERE NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id = u AND m.organization_id = :O);

-- ── Stages (shared with the other demo helpers: by slug, never twice) ──
INSERT INTO lead_stages (organization_id, name, slug, kind, "order", color, counts_as_qualified) VALUES
 (:O,'New','new','open',0,'gray',false),(:O,'Contacted','contacted','open',1,'blue',false),
 (:O,'Qualified','qualified','open',2,'teal',true),(:O,'Site visit','site-visit','open',3,'violet',true),
 (:O,'Negotiation','negotiation','open',4,'orange',true),(:O,'Won','won','won',5,'green',true),
 (:O,'Lost','lost','lost',6,'red',false)
ON CONFLICT (organization_id, slug) DO NOTHING;

-- ── Leads (phones 919000000060..80) ──
CREATE TEMP TABLE demo_leads (n int, name text, city text, stage text, sp int, src text, days int, company text);
INSERT INTO demo_leads VALUES
 (60,'Rohit Demo','Jaipur','won',1,'meta_form',40,'Rohit Interiors (demo)'),
 (61,'Priya Sample','Udaipur','won',2,'whatsapp',35,null),
 (62,'Anil Testwala','Ahmedabad','won',3,'indiamart',30,'Testwala Builders (demo)'),
 (63,'Sunita Demo','jaipur','negotiation',1,'meta_form',12,null),
 (64,'Karan Sample','Bangalore','won',2,'website',20,'Sample Homes (demo)'),
 (65,'Meena Testwala','New Delhi','won',3,'whatsapp',28,null),
 (66,'Deepak Demo','Kishangarh','qualified',1,'meta_form',9,null),
 (67,'Kavita Sample','Jodhpur','site-visit',2,'whatsapp',15,null),
 (68,'Rajesh Testwala','Pune','won',3,'indiamart',33,'RT Constructions (demo)'),
 (69,'Pooja Demo','Indore','contacted',1,'meta_form',4,null),
 (70,'Manoj Sample','Surat','won',2,'whatsapp',26,null),
 (71,'Neelam Testwala','Hyderabad','won',3,'website',45,'Neelam Exports (demo)'),
 (72,'Arjun Demo','Mumbai','new',1,'meta_form',2,null),
 (73,'Sneha Sample','Chandigarh','negotiation',2,'meta_form',10,null),
 (74,'Vivek Testwala','Lucknow','won',3,'whatsapp',24,null),
 (75,'Rohit D.','Jaipur Raj.','contacted',2,'whatsapp',6,null),
 (76,'Priya S','Udaipur Raj.','new',1,'whatsapp',5,null),
 (77,'Anil Bhai Testwala','Amdavad','contacted',3,'whatsapp',7,null),
 (78,'Farhan Demo','Banglore','qualified',2,'meta_form',8,null),
 (79,'Ritu Sample','Dilli','contacted',3,'meta_form',3,null),
 (80,'Gaurav Testwala','Jpr','new',1,'meta_form',1,null),
 (81,'Harish Demo','Gurgaon','qualified',3,'meta_form',11,null),
 (82,'Nisha Sample','Ahmdabad','contacted',2,'whatsapp',13,null),
 (83,'Sanjay Testwala','Bengaluru','site-visit',1,'website',16,null),
 (84,'Anjali Demo','Gurugram','new',2,'meta_form',2,null),
 (85,'Rajesh T.','Pune','contacted',3,'whatsapp',34,null);

INSERT INTO leads (id, organization_id, assigned_user_id, name, phone, company, value, stage_id, source, customer_data, nurture_meta, created_at, updated_at, is_open)
SELECT ('d3e04002-0000-4000-8000-0000000000'||d.n)::uuid, :O,
  ('d3e04001-0000-4000-8000-00000000000'||d.sp)::uuid, d.name,
  '9190000000'||CASE d.n WHEN 75 THEN 60 WHEN 76 THEN 61 WHEN 77 THEN 62 WHEN 85 THEN 68 ELSE d.n END,
  d.company, 0, (SELECT id FROM lead_stages s WHERE s.organization_id = :O AND s.slug = d.stage), d.src,
  jsonb_build_object('city', d.city), '{"demo":"cbv3-video-demo"}'::jsonb,
  now() - make_interval(days => d.days), now() - make_interval(days => greatest(d.days-3,0)), d.stage NOT IN ('won','lost')
FROM demo_leads d
ON CONFLICT (id) DO NOTHING;

-- ── Customers for the won leads ──
INSERT INTO customers (id, organization_id, phone, name, company, first_won_at, last_won_at, notes)
SELECT ('d3e04003-0000-4000-8000-0000000000'||d.n)::uuid, :O, '9190000000'||d.n, d.name, d.company,
  now() - make_interval(days => d.days-5), now() - make_interval(days => 2), 'cbv3-video-demo'
FROM demo_leads d WHERE d.stage = 'won' ON CONFLICT DO NOTHING;
UPDATE leads l SET customer_id = ('d3e04003-0000-4000-8000-0000000000'||right(l.id::text,2))::uuid
WHERE l.organization_id = :O AND l.id::text LIKE 'd3e04002-%' AND l.stage_id = (SELECT id FROM lead_stages WHERE organization_id = :O AND slug='won');

-- ── Sales (S1 / S3): 14 linked + 5 unlinked ──
CREATE TEMP TABLE demo_sales (n text, lead int, src text, srcid text, d date, val numeric, standing text, sp int, status text, cust text, phone text, city text, item text, fam text, qty numeric, unit text, rate numeric, win text, notes text, meta jsonb);
INSERT INTO demo_sales VALUES
 ('01',60,'proforma','PI-DEMO-1041','2026-11-20',120150,'exact',1,'paid','Rohit Demo','919000000060','Jaipur','Statuario Marble','Italian Marble',450,'sqft',267,'applied',null,'{}'),
 ('02',61,'form_entry','demo-group-entry-0102','2026-11-18',102000,'estimated',2,'dispatched','Priya Sample','919000000061','Udaipur','Kishangarh White Marble','Indian Marble',1200,'sqft',null,'applied','Sold 1200 sqft Kishangarh White to Priya ji, Udaipur (Demo Sales Group)',
   '{"valueBasis":{"text":"Estimated: 1200 sqft × INR 85 (price of Kishangarh White Marble on 2026-11-18)","lines":[{"name":"Kishangarh White Marble","quantity":1200,"unit":"sqft","rate":85,"amount":102000,"currency":"INR","source":"product","productName":"Kishangarh White Marble","proformaNumber":null,"priceDate":"2026-11-18"}],"estimatedAt":"2026-11-18T10:20:00Z"}}'),
 ('03',62,'proforma','PI-DEMO-1038','2026-11-15',116000,'exact',3,'booked','Anil Testwala','919000000062','Ahmedabad','Black Galaxy Granite','Granite',800,'sqft',145,'applied',null,'{}'),
 ('04',64,'form_entry','demo-dispatch-entry-0104','2026-11-22',null,'missing',2,'booked','Karan Sample','919000000064','Bengaluru','Botticino Classico','Italian Marble',600,null,null,'applied','Rate not written on the dispatch slip','{"valueMissingReason":"unit_unknown"}'),
 ('05',65,'proforma','PI-DEMO-1032','2026-11-10',143500,'exact',3,'paid','Meena Testwala','919000000065','New Delhi','Makrana Albeta Marble','Indian Marble',350,'sqft',410,'applied',null,'{}'),
 ('06',68,'form_entry','demo-group-entry-0106','2026-11-08',110000,'estimated',3,'dispatched','Rajesh Testwala','919000000068','Pune','Rajnagar Marble','Indian Marble',2000,'sqft',null,'applied','Sold 2000 sqft Rajnagar to Rajesh, Pune (Demo Sales Group)',
   '{"valueBasis":{"text":"Estimated: 2000 sqft × INR 55 (rate on proforma PI-DEMO-1019 of 2026-10-30)","lines":[{"name":"Rajnagar Marble","quantity":2000,"unit":"sqft","rate":55,"amount":110000,"currency":"INR","source":"proforma","productName":"Rajnagar Marble","proformaNumber":"PI-DEMO-1019","priceDate":"2026-10-30"}],"estimatedAt":"2026-11-08T09:00:00Z"}}'),
 ('07',70,'proforma','PI-DEMO-1027','2026-11-05',108000,'exact',2,'dispatched','Manoj Sample','919000000070','Surat','Tan Brown Granite','Granite',900,'sqft',120,'applied',null,'{}'),
 ('08',74,'form_entry','demo-dispatch-entry-0108','2026-11-02',142500,'exact',3,'paid','Vivek Testwala','919000000074','Lucknow','Honey Onyx','Onyx',150,'sqft',950,'applied',null,'{}'),
 ('09',60,'proforma','PI-DEMO-0988','2026-10-14',38400,'exact',1,'paid','Rohit Demo','919000000060','Jaipur','Statuario Border','Italian Marble',120,'sqft',320,'applied',null,'{}'),
 ('10',63,'form_entry','demo-group-entry-0110','2026-11-23',72000,'estimated',1,'booked','Sunita Demo','919000000063','Jaipur','Indian Statuario','Indian Marble',300,'sqft',null,'proposed','Sold 300 sqft Indian Statuario to Sunita ji, Jaipur (Demo Sales Group)',
   '{"valueBasis":{"text":"Estimated: 300 sqft × INR 240 (price of Indian Statuario on 2026-11-23)","lines":[{"name":"Indian Statuario","quantity":300,"unit":"sqft","rate":240,"amount":72000,"currency":"INR","source":"product","productName":"Indian Statuario","proformaNumber":null,"priceDate":"2026-11-23"}],"estimatedAt":"2026-11-23T12:00:00Z"}}'),
 ('11',73,'manual','d3e04002-0000-4000-8000-000000000073','2026-11-21',null,'missing',2,'booked','Sneha Sample','919000000073','Chandigarh','Fantasy Brown Granite','Granite',null,null,null,'proposed','Customer confirmed on call, amount to fill','{"valueMissingReason":"no_quantity"}'),
 ('12',71,'trade_deal','demo-trade-0112','2026-10-28',248000,'exact',3,'booked','Neelam Testwala','919000000071','Hyderabad','Absolute Black Granite','Granite',1600,'sqft',155,'applied',null,'{}'),
 ('13',61,'proforma','PI-DEMO-0995','2026-10-20',54000,'exact',2,'paid','Priya Sample','919000000061','Udaipur','Udaipur Green Marble','Indian Marble',600,'sqft',90,'applied',null,'{}'),
 ('14',65,'form_entry','demo-group-entry-0114','2026-11-19',46500,'estimated',3,'booked','Meena Testwala','919000000065','New Delhi','Rainforest Brown Marble','Indian Marble',300,'sqft',null,'applied','Sold 300 sqft Rainforest Brown to Meena ji, Delhi (Demo Sales Group)',
   '{"valueBasis":{"text":"Estimated: 300 sqft × INR 155 (price of Rainforest Brown Marble on 2026-11-19)","lines":[{"name":"Rainforest Brown Marble","quantity":300,"unit":"sqft","rate":155,"amount":46500,"currency":"INR","source":"product","productName":"Rainforest Brown Marble","proformaNumber":null,"priceDate":"2026-11-19"}],"estimatedAt":"2026-11-19T11:00:00Z"}}'),
 -- unlinked (S2 finds the customer)
 ('15',null,'form_entry','demo-group-entry-0115','2026-11-24',null,'missing',1,'booked','Deepak bhai','919000000066','Kishangarh','Kishangarh White Marble','Indian Marble',500,'sqft',null,'none','Sold 500 sqft Kishangarh White to Deepak bhai (Demo Sales Group)','{}'),
 ('16',null,'form_entry','demo-group-entry-0116','2026-11-23',96000,'exact',2,'booked','Kavita ji','','Jodhpur','Italian Carrara','Italian Marble',400,'sqft',240,'none','Sold 400 sqft Carrara to Kavita ji, Jodhpur ₹96,000 (Demo Sales Group)','{}'),
 ('17',null,'form_entry','demo-dispatch-entry-0117','2026-11-22',64000,'exact',2,'booked','Sneha S.','','Chandigarh','Fantasy Brown Granite','Granite',400,'sqft',160,'none',null,'{}'),
 ('18',null,'form_entry','demo-group-entry-0118','2026-11-21',null,'missing',3,'booked','Mr. Gupta','','Kota','Kota Stone','Kota Stone',3000,'sqft',null,'none','Sold 3000 sqft Kota stone to Gupta ji, Kota (Demo Sales Group)','{}'),
 ('19',null,'form_entry','demo-dispatch-entry-0119','2026-11-20',88000,'exact',1,'booked','Sanjay','919000000083','Bengaluru','Statuario Marble','Italian Marble',330,'sqft',267,'none',null,'{}');

INSERT INTO sales (id, organization_id, lead_id, customer_id, link_state, sale_date, value, currency, value_standing, paid_amount, items, product_family,
  salesperson_id, status, source, source_id, customer_name, customer_phone, city, notes, win_state, metadata, created_by, created_at, updated_at)
SELECT ('d3e04004-0000-4000-8000-0000000000'||s.n)::uuid, :O,
  CASE WHEN s.lead IS NULL THEN NULL ELSE ('d3e04002-0000-4000-8000-0000000000'||s.lead)::uuid END,
  (SELECT customer_id FROM leads WHERE id::text = 'd3e04002-0000-4000-8000-0000000000'||s.lead),
  CASE WHEN s.lead IS NULL THEN 'unlinked' ELSE 'linked' END, s.d, s.val, 'INR', s.standing,
  CASE WHEN s.status='paid' THEN coalesce(s.val,0) ELSE 0 END,
  jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('name', s.item, 'family', s.fam, 'quantity', s.qty, 'unit', s.unit, 'rate', s.rate,
     'amount', CASE WHEN s.rate IS NOT NULL THEN s.qty*s.rate END))),
  s.fam, ('d3e04001-0000-4000-8000-00000000000'||s.sp)::uuid, s.status, s.src, s.srcid, s.cust, nullif(s.phone,''), s.city, s.notes, s.win,
  s.meta || '{"demo":"cbv3-video-demo"}'::jsonb, ('d3e04001-0000-4000-8000-00000000000'||s.sp)::uuid,
  s.d::timestamp + interval '11 hours', s.d::timestamp + interval '12 hours'
FROM demo_sales s
ON CONFLICT (id) DO NOTHING;

-- Lead values follow the sales (S1 keeps leads.value in step).
UPDATE leads l SET value = x.v FROM (SELECT lead_id, sum(coalesce(value,0)) v FROM sales WHERE organization_id = :O AND lead_id IS NOT NULL GROUP BY 1) x
WHERE l.id = x.lead_id;

UPDATE leads SET deleted_at = now() - interval '3 days' WHERE id = 'd3e04002-0000-4000-8000-000000000085';
-- ── A finished lead merge (Merge leads history) ──
INSERT INTO lead_merges (id, organization_id, survivor_lead_id, merged_lead_id, status, reason, moved, snapshot, merged_by, created_at)
VALUES ('d3e04005-0000-4000-8000-000000000001', :O, 'd3e04002-0000-4000-8000-000000000068', 'd3e04002-0000-4000-8000-000000000085',
 'done', 'Same phone, two chats (demo)', '{}', '{"demo":"cbv3-video-demo","mergedName":"Rajesh T."}', 'c1b727ad-067c-413c-9219-21b8f3dcde70', now() - interval '3 days')
ON CONFLICT DO NOTHING;

-- ── Data health: "Found in notes" proposals (S4), written as the structuring job would ──
INSERT INTO dq_proposals (id, organization_id, kind, status, lead_id, customer_name, source_type, source_ref, summary, evidence, payload, confidence, created_at) VALUES
 ('d3e04005-0000-4000-8000-000000000011', :O, 'sale','pending','d3e04002-0000-4000-8000-000000000067','Kavita Sample','lead_note','demo-note-011',
  'Sale: 400 sqft Italian Carrara, ₹96,000','Kavita ji final kar diya, 400 sqft Carrara, 96k, delivery next week','{"amount":96000,"currency":"INR","items":[{"name":"Italian Carrara","quantity":400,"unit":"sqft"}]}',0.86, now()-interval '1 day'),
 ('d3e04005-0000-4000-8000-000000000012', :O, 'payment','pending','d3e04002-0000-4000-8000-000000000062','Anil Testwala','call_summary','demo-call-012',
  'Payment: ₹50,000 advance received','Customer said he sent 50,000 advance by UPI today for the Black Galaxy order','{"amount":50000,"currency":"INR"}',0.81, now()-interval '2 days'),
 ('d3e04005-0000-4000-8000-000000000013', :O, 'visit','pending','d3e04002-0000-4000-8000-000000000083','Sanjay Testwala','group_message','demo-group-013',
  'Visit: showroom visit on 22 Nov','Sanjay sir aaj showroom aaye the, Statuario aur Carrara dekhe','{"date":"2026-11-22"}',0.77, now()-interval '2 days'),
 ('d3e04005-0000-4000-8000-000000000014', :O, 'dispatch','pending','d3e04002-0000-4000-8000-000000000070','Manoj Sample','group_message','demo-group-014',
  'Dispatch: truck left for Surat, 900 sqft Tan Brown','Manoj bhai ka maal nikal gaya, truck RJ-14 Surat, 900 sqft Tan Brown','{"quantity":900,"unit":"sqft"}',0.84, now()-interval '3 days'),
 ('d3e04005-0000-4000-8000-000000000015', :O, 'sale','pending','d3e04002-0000-4000-8000-000000000081','Harish Demo','voice_note','demo-voice-015',
  'Sale: 250 sqft Black Galaxy Granite, amount not said','Voice note: Harish ji ne Black Galaxy 250 sqft confirm kiya','{"items":[{"name":"Black Galaxy Granite","quantity":250,"unit":"sqft"}]}',0.68, now()-interval '4 days'),
 ('d3e04005-0000-4000-8000-000000000016', :O, 'complaint','pending','d3e04002-0000-4000-8000-000000000065','Meena Testwala','lead_note','demo-note-016',
  'Complaint: two slabs with cracks','Meena ji: 2 slab mein crack aaya, replacement chahiye','{}',0.79, now()-interval '5 days')
ON CONFLICT DO NOTHING;
INSERT INTO dq_runs (id, organization_id, job, dry_run, status, counts, cost_usd, finished_at, started_at) VALUES
 ('d3e04005-0000-4000-8000-000000000021', :O, 'structuring', false, 'done', '{"texts":42,"proposals":6,"skipped":36}', 0.0412, now()-interval '1 day', now()-interval '1 day 2 minutes')
ON CONFLICT DO NOTHING;
COMMIT;

-- ── Part 2 (video 4): an old sale form with entries and "Old records" proposals (S2 backfill shape) ──
BEGIN;
INSERT INTO ops_forms (id, organization_id, name, description, fields, status, created_by, published_at, created_at)
VALUES ('d3e04005-0000-4000-8000-000000000031', :O, 'Dispatch to customer', 'cbv3-video-demo',
 '[{"key":"customer","label":"Customer name","type":"text"},{"key":"phone","label":"Customer phone","type":"phone"},{"key":"city","label":"City","type":"text"},{"key":"product","label":"Product","type":"text"},{"key":"qty","label":"Quantity (sqft)","type":"number"}]',
 'published', 'c1b727ad-067c-413c-9219-21b8f3dcde70', '2026-07-01', '2026-07-01') ON CONFLICT DO NOTHING;
INSERT INTO sale_form_mappings (organization_id, form_id, records_sale, mapping)
VALUES (:O, 'd3e04005-0000-4000-8000-000000000031', true, '{"customerName":"customer","phone":"phone","city":"city","product":"product","quantity":"qty","fixedUnit":"sqft","status":"dispatched"}')
ON CONFLICT DO NOTHING;
CREATE TEMP TABLE demo_old (n text, d date, cust text, phone text, city text, product text, qty int, band text, conf numeric, cands jsonb);
INSERT INTO demo_old VALUES
 ('41','2026-08-12','Rohit','919000000060','Jaipur','Statuario Marble',380,'high',0.97,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000060","name":"Rohit Demo","phone":"919000000060","city":"Jaipur","stage":"Won","stageKind":"won","assignedUserId":"d3e04001-0000-4000-8000-000000000001","confidence":0.97,"reasons":[{"code":"phone","text":"The phone number matches","weight":0.97}]}]'),
 ('42','2026-08-20','Manoj bhai','919000000070','Surat','Tan Brown Granite',650,'high',0.97,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000070","name":"Manoj Sample","phone":"919000000070","city":"Surat","stage":"Won","stageKind":"won","assignedUserId":"d3e04001-0000-4000-8000-000000000002","confidence":0.97,"reasons":[{"code":"phone","text":"The phone number matches","weight":0.97}]}]'),
 ('43','2026-09-03','Priya ji','','Udaipur','Udaipur Green Marble',600,'medium',0.62,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000061","name":"Priya Sample","phone":"919000000061","city":"Udaipur","stage":"Won","stageKind":"won","assignedUserId":"d3e04001-0000-4000-8000-000000000002","confidence":0.62,"reasons":[{"code":"name_partial","text":"Name partly matches: Priya Sample","params":{"name":"Priya Sample"},"weight":0.4},{"code":"city","text":"Same city: Udaipur","params":{"city":"Udaipur"},"weight":0.15},{"code":"won_customer","text":"Already a customer","weight":0.07}]},{"leadId":"d3e04002-0000-4000-8000-000000000076","name":"Priya S","phone":"919000000061","city":"Udaipur Raj.","stage":"New","stageKind":"open","assignedUserId":"d3e04001-0000-4000-8000-000000000001","confidence":0.48,"reasons":[{"code":"name_partial","text":"Name partly matches: Priya S","params":{"name":"Priya S"},"weight":0.35},{"code":"city","text":"Same city: Udaipur","params":{"city":"Udaipur"},"weight":0.13}]}]'),
 ('44','2026-09-15','Vivek','','Lucknow','Honey Onyx',120,'medium',0.58,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000074","name":"Vivek Testwala","phone":"919000000074","city":"Lucknow","stage":"Won","stageKind":"won","assignedUserId":"d3e04001-0000-4000-8000-000000000003","confidence":0.58,"reasons":[{"code":"name_partial","text":"Name partly matches: Vivek Testwala","params":{"name":"Vivek Testwala"},"weight":0.4},{"code":"city","text":"Same city: Lucknow","params":{"city":"Lucknow"},"weight":0.15}]}]'),
 ('45','2026-09-28','Karan','919000000064','Bengaluru','Botticino Classico',420,'high',0.97,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000064","name":"Karan Sample","phone":"919000000064","city":"Bangalore","stage":"Won","stageKind":"won","assignedUserId":"d3e04001-0000-4000-8000-000000000002","confidence":0.97,"reasons":[{"code":"phone","text":"The phone number matches","weight":0.97}]}]'),
 ('46','2026-10-02','Gaurav','','Jaipur','Indian Statuario',200,'low',0.38,
  '[{"leadId":"d3e04002-0000-4000-8000-000000000080","name":"Gaurav Testwala","phone":"919000000080","city":"Jpr","stage":"New","stageKind":"open","assignedUserId":"d3e04001-0000-4000-8000-000000000001","confidence":0.38,"reasons":[{"code":"name_partial","text":"Name partly matches: Gaurav Testwala","params":{"name":"Gaurav Testwala"},"weight":0.3},{"code":"city","text":"Same city: Jaipur","params":{"city":"Jaipur"},"weight":0.08}]}]');
INSERT INTO ops_form_submissions (id, organization_id, form_id, payload, submitted_by, created_at, updated_at)
SELECT ('d3e04005-0000-4000-8000-0000000000'||o.n)::uuid, :O, 'd3e04005-0000-4000-8000-000000000031',
  jsonb_build_object('customer',o.cust,'phone',o.phone,'city',o.city,'product',o.product,'qty',o.qty,'demo','cbv3-video-demo'),
  'c1b727ad-067c-413c-9219-21b8f3dcde70', o.d + time '15:00', o.d + time '15:00'
FROM demo_old o ON CONFLICT DO NOTHING;
INSERT INTO sale_link_proposals (organization_id, subject_type, subject_id, form_id, status, origin, method, band, confidence, best_lead_id, candidates, created_at)
SELECT :O, 'form_entry', ('d3e04005-0000-4000-8000-0000000000'||o.n)::uuid, 'd3e04005-0000-4000-8000-000000000031', 'open', 'backfill',
  CASE WHEN o.phone <> '' THEN 'phone' ELSE 'name' END, o.band, o.conf, (o.cands->0->>'leadId')::uuid, o.cands, now() - interval '1 day'
FROM demo_old o ON CONFLICT DO NOTHING;
COMMIT;

-- ── Part 3 (video 4): salesperson names, real form entries behind form sales, merge history ──
BEGIN;
UPDATE sales s SET salesperson_name = u.name FROM users u WHERE u.id = s.salesperson_id AND s.organization_id = :O AND s.id::text LIKE 'd3e04004-%';
INSERT INTO ops_forms (id, organization_id, name, description, fields, status, created_by, published_at, created_at)
VALUES ('d3e04005-0000-4000-8000-000000000032', :O, 'WhatsApp group sales', 'cbv3-video-demo',
 '[{"key":"customer","label":"Customer name","type":"text"},{"key":"phone","label":"Customer phone","type":"phone"},{"key":"city","label":"City","type":"text"},{"key":"product","label":"Product","type":"text"},{"key":"qty","label":"Quantity (sqft)","type":"number"},{"key":"rate","label":"Rate per sqft","type":"number"},{"key":"message","label":"Group message","type":"text"}]',
 'published', 'c1b727ad-067c-413c-9219-21b8f3dcde70', '2026-07-01', '2026-07-01') ON CONFLICT DO NOTHING;
INSERT INTO sale_form_mappings (organization_id, form_id, records_sale, mapping)
VALUES (:O, 'd3e04005-0000-4000-8000-000000000032', true, '{"customerName":"customer","phone":"phone","city":"city","product":"product","quantity":"qty","rate":"rate","fixedUnit":"sqft","status":"booked"}')
ON CONFLICT DO NOTHING;
-- one entry per form-entry sale, same id pattern d3e04005-…-0000000001NN
INSERT INTO ops_form_submissions (id, organization_id, form_id, payload, submitted_by, created_at, updated_at, lead_id)
SELECT ('d3e04005-0000-4000-8000-0000000001'||right(s.id::text,2))::uuid, :O,
  CASE WHEN s.source_id LIKE 'demo-group%' THEN 'd3e04005-0000-4000-8000-000000000032'::uuid ELSE 'd3e04005-0000-4000-8000-000000000031'::uuid END,
  jsonb_strip_nulls(jsonb_build_object('customer', s.customer_name, 'phone', s.customer_phone, 'city', s.city, 'product', s.items->0->>'name',
    'qty', (s.items->0->>'quantity')::numeric, 'rate', (s.items->0->>'rate')::numeric, 'message', s.notes, 'demo', 'cbv3-video-demo')),
  s.salesperson_id, s.created_at, s.created_at, s.lead_id
FROM sales s WHERE s.organization_id = :O AND s.id::text LIKE 'd3e04004-%' AND s.source = 'form_entry'
ON CONFLICT DO NOTHING;
UPDATE sales s SET source_id = 'd3e04005-0000-4000-8000-0000000001'||right(s.id::text,2)
WHERE s.organization_id = :O AND s.id::text LIKE 'd3e04004-%' AND s.source = 'form_entry' AND s.source_id LIKE 'demo-%';
-- merge history: snapshot with names, a few moved rows
UPDATE lead_merges SET snapshot = '{"demo":"cbv3-video-demo","survivor":{"name":"Rajesh Testwala","phone":"919000000068"},"merged":{"name":"Rajesh T.","phone":"919000000068","is_open":true}}',
  moved = '{"lead_activities":["d3e04005-0000-4000-8000-0000000002a1","d3e04005-0000-4000-8000-0000000002a2","d3e04005-0000-4000-8000-0000000002a3"],"conversations":["d3e04005-0000-4000-8000-0000000002a4"],"ops_form_submissions":["d3e04005-0000-4000-8000-0000000002a5"]}'
WHERE id = 'd3e04005-0000-4000-8000-000000000001';
COMMIT;

-- ── Part 4 (video 4): a fictional WhatsApp number (disconnected, AI off) and "Demo Sales Group" ──
BEGIN;
INSERT INTO whatsapp_instances (id, organization_id, name, phone_number, provider, provider_instance_id, status, metadata, ai_mode, followups_enabled)
VALUES ('d3e04005-0000-4000-8000-000000000041', :O, 'Demo office number', '919000000099', 'evolution', 'cbv3-video-demo-office', 'DISCONNECTED', '{"demo":"cbv3-video-demo"}', 'off', false)
ON CONFLICT DO NOTHING;
INSERT INTO whatsapp_groups (id, organization_id, whatsapp_instance_id, provider_instance_id, group_jid, subject, description, we_are_admin, participant_count, last_message_at, last_message_preview, unread_count, metadata)
VALUES ('d3e04005-0000-4000-8000-000000000042', :O, 'd3e04005-0000-4000-8000-000000000041', 'cbv3-video-demo-office', '120363000000000001@g.us', 'Demo Sales Group',
 'Sales team posts every sale here', true, 6, '2026-11-24 12:42+05:30', 'Saved. Same phone as Deepak Demo, waiting in Sales → Unlinked. What was the rate?', 0, '{"demo":"cbv3-video-demo"}')
ON CONFLICT DO NOTHING;
INSERT INTO whatsapp_group_messages (organization_id, group_id, provider_message_id, sender_jid, sender_phone, sender_name, from_me, content, created_at, metadata) VALUES
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m01','919000000091@s.whatsapp.net','919000000091','Neha Sample',false,'Sold 1200 sqft Kishangarh White to Priya ji, Udaipur','2026-11-18 10:12+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m02','919000000099@s.whatsapp.net','919000000099','VentaIQ',true,'Saved as a sale: Kishangarh White Marble × 1200 sqft, Priya Sample (Udaipur). Linked to the lead.','2026-11-18 10:12+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m03','919000000092@s.whatsapp.net','919000000092','Vikram Testwala',false,'Sold 300 sqft Rainforest Brown to Meena ji, Delhi','2026-11-19 16:40+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m04','919000000099@s.whatsapp.net','919000000099','VentaIQ',true,'Saved. Linked to Meena Testwala (same phone). Estimated ₹46,500 from the product price; reply with the real amount if different.','2026-11-19 16:41+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m05','919000000093@s.whatsapp.net','919000000093','Rahul Demo',false,'Sold 450 sqft Statuario to Rohit, Jaipur, ₹1.2 lakh','2026-11-20 13:05+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m06','919000000099@s.whatsapp.net','919000000099','VentaIQ',true,'Saved: Statuario Marble × 450 sqft, ₹1,20,150, Rohit Demo (Jaipur).','2026-11-20 13:05+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m07','919000000091@s.whatsapp.net','919000000091','Neha Sample',false,'Sold 400 sqft Carrara to Kavita ji, Jodhpur ₹96,000','2026-11-23 11:20+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m08','919000000099@s.whatsapp.net','919000000099','VentaIQ',true,'Saved. Which Kavita is it? 1) Kavita Sample, Jodhpur  2) someone new. Reply 1 or send the phone number.','2026-11-23 11:21+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m09','919000000093@s.whatsapp.net','919000000093','Rahul Demo',false,'Sold 500 sqft Kishangarh White to Deepak bhai 9000000066','2026-11-24 12:41+05:30','{"demo":"cbv3-video-demo"}'),
 (:O,'d3e04005-0000-4000-8000-000000000042','demo-m10','919000000099@s.whatsapp.net','919000000099','VentaIQ',true,'Saved. Same phone as Deepak Demo, waiting in Sales → Unlinked. What was the rate?','2026-11-24 12:42+05:30','{"demo":"cbv3-video-demo"}')
ON CONFLICT DO NOTHING;
COMMIT;

-- ════════════════════════ VIDEO 5: Meta engine (fictional, no token, nothing sent) ════════════════════════
BEGIN;
-- Fake connection: no access token (so nothing can call Meta), placeholder ids.
INSERT INTO meta_ads_connections (organization_id, enabled, ad_account_id, access_token, page_id, status, last_sync_at, metadata)
VALUES (:O, true, 'act_000000000000', NULL, '000000000000000', 'connected', now() - interval '50 minutes',
 '{"demo":"cbv3-video-demo","adAccountCurrency":"INR","adAccountName":"Demo Stone Traders (demo)",
   "capi":{"enabled":true,"datasetId":"000000000000001","currency":"INR","realtime":true,"sendCheckout":true,"sendDisqualified":true,"skipLowQuality":true,"sendHighIntent":false,
           "salesLedgerPurchases":true,"saleValueMode":"exact_and_estimated","personAttribution":true,"personAttributionDays":90,"extraIdentifiers":true,"ctwaHashedFallback":false},
   "audiences":{"enabled":true,"seedBuyers":true,"seedBuyersValue":true,"seedQualified":true,"seedVisitors":true,"buyerDays":730,"qualifiedDays":365,"lookalikeBuyersValue":true,"lookalikeRatio":0.01,"lookalikeCountries":["IN"],"excludeCustomers":true,"syncMethod":"replace"},
   "optimizer":{"accountDailyBudgetCeiling":5000,"maxChangePct":20,"maxBudgetChangesPerDay":1}}')
ON CONFLICT (organization_id) DO UPDATE SET enabled = EXCLUDED.enabled, ad_account_id = EXCLUDED.ad_account_id, page_id = EXCLUDED.page_id,
  status = EXCLUDED.status, last_sync_at = EXCLUDED.last_sync_at, metadata = EXCLUDED.metadata, access_token = NULL;

-- More ad leads (phones 86..90, 94..98)
INSERT INTO leads (id, organization_id, assigned_user_id, name, phone, value, stage_id, source, customer_data, nurture_meta, created_at, updated_at, is_open)
SELECT ('d3e04002-0000-4000-8000-0000000000'||d.n)::uuid, :O, ('d3e04001-0000-4000-8000-00000000000'||d.sp)::uuid, d.name, '9190000000'||d.n, 0,
  (SELECT id FROM lead_stages s WHERE s.organization_id = :O AND s.slug = d.stage), d.src, jsonb_build_object('city', d.city), '{"demo":"cbv3-video-demo"}'::jsonb,
  now() - make_interval(days => d.days), now() - make_interval(days => greatest(d.days-2,0)), true
FROM (VALUES (86,'Alok Demo','Jaipur','qualified',1,'meta_form',6),(87,'Bhavna Sample','Ajmer','contacted',2,'meta_form',5),
             (88,'Chetan Testwala','Kota','new',3,'meta_form',3),(89,'Divya Demo','Jaipur','site-visit',1,'meta_form',14),
             (90,'Esha Sample','Bhilwara','contacted',2,'meta_form',9),(94,'Faisal Demo','Udaipur','qualified',3,'whatsapp',7),
             (95,'Geeta Sample','Jaipur','contacted',1,'whatsapp',4),(96,'Hemant Testwala','Jodhpur','new',2,'whatsapp',2),
             (97,'Isha Demo','Ajmer','negotiation',3,'meta_form',18),(98,'Jatin Sample','Jaipur','lost',1,'meta_form',25)) AS d(n,name,city,stage,sp,src,days)
ON CONFLICT (id) DO NOTHING;

-- Ad clicks / form leads (fictional ad ids 1202000000000xx, leadgen ids 9000000000000xx)
CREATE TEMP TABLE demo_ads (ad text, adname text, adset text, adsetname text, camp text, campname text);
INSERT INTO demo_ads VALUES
 ('120200000000011','Statuario slab video · form','120200000000101','Jaipur 25-55 · form','120200000000201','Italian Marble leads · Jaipur (demo)'),
 ('120200000000012','Kishangarh White price offer · form','120200000000101','Jaipur 25-55 · form','120200000000201','Italian Marble leads · Jaipur (demo)'),
 ('120200000000013','Granite kitchen tops carousel · form','120200000000102','Rajasthan builders · form','120200000000202','Granite leads · Rajasthan (demo)'),
 ('120200000000014','Showroom walk-through reel · WhatsApp','120200000000103','Rajasthan 30+ · WhatsApp','120200000000203','Showroom visits · WhatsApp (demo)'),
 ('120200000000015','Onyx backlit wall · WhatsApp','120200000000103','Rajasthan 30+ · WhatsApp','120200000000203','Showroom visits · WhatsApp (demo)'),
 ('120200000000016','Free sample box · form','120200000000102','Rajasthan builders · form','120200000000202','Granite leads · Rajasthan (demo)');
INSERT INTO meta_ad_attributions (organization_id, lead_id, meta_lead_id, form_id, ad_id, ad_name, campaign_id, campaign_name, adset_id, adset_name, phone, source, created_time, raw_payload, page_id, ingest_status, ingest_source, metadata)
SELECT :O, ('d3e04002-0000-4000-8000-0000000000'||x.n)::uuid,
  CASE WHEN x.src='lead_ads' THEN '9000000000000'||x.n ELSE 'demo-ctwa-'||x.n END,
  CASE WHEN x.src='lead_ads' THEN '000000000000777' END, a.ad, a.adname, a.camp, a.campname, a.adset, a.adsetname, '9190000000'||x.n,
  x.src, now() - make_interval(days => x.days),
  CASE WHEN x.clid THEN jsonb_build_object('ctwa_clid','demo-clid-'||x.n,'source_id',a.ad) WHEN x.src='referral' THEN jsonb_build_object('source_id',a.ad) ELSE '{}'::jsonb END,
  '000000000000000', 'created', 'webhook', '{"demo":"cbv3-video-demo"}'
FROM (VALUES (60,'lead_ads','11',40,false),(63,'lead_ads','11',12,false),(66,'lead_ads','12',9,false),(69,'lead_ads','12',4,false),
             (72,'lead_ads','11',2,false),(73,'lead_ads','13',10,false),(78,'lead_ads','13',8,false),(79,'lead_ads','16',3,false),
             (80,'lead_ads','12',1,false),(81,'lead_ads','13',11,false),(84,'lead_ads','16',2,false),(86,'lead_ads','11',6,false),
             (87,'lead_ads','12',5,false),(88,'lead_ads','16',3,false),(89,'lead_ads','11',14,false),(90,'lead_ads','13',9,false),
             (97,'lead_ads','11',18,false),(98,'lead_ads','12',25,false),
             (61,'referral','14',35,true),(65,'referral','15',28,true),(70,'referral','14',26,false),(74,'referral','15',24,true),
             (94,'referral','14',7,true),(95,'referral','15',4,false),(96,'referral','14',2,true)) AS x(n,src,adk,days,clid)
JOIN demo_ads a ON a.ad = '1202000000000'||x.adk
ON CONFLICT DO NOTHING;

-- Who reports with whose click (M0): own clicks, a same-phone person link, ad chats without click id.
INSERT INTO meta_signal_attribution (organization_id, lead_id, kind, rule, origin_lead_id, origin_attribution_id, click_at, ad_id, reason)
SELECT :O, a.lead_id, CASE WHEN a.source='referral' AND coalesce(a.raw_payload->>'ctwa_clid','')='' THEN 'click_unknown' ELSE 'own' END,
  CASE WHEN a.source='referral' AND coalesce(a.raw_payload->>'ctwa_clid','')='' THEN NULL ELSE 'same_lead' END, NULL, a.id, a.created_time, a.ad_id,
  CASE WHEN a.source='referral' AND coalesce(a.raw_payload->>'ctwa_clid','')='' THEN 'no_click_id' END
FROM meta_ad_attributions a WHERE a.organization_id = :O AND a.lead_id::text LIKE 'd3e04002-%'
ON CONFLICT DO NOTHING;
INSERT INTO meta_signal_attribution (organization_id, lead_id, kind, rule, origin_lead_id, origin_attribution_id, click_at, ad_id, reason)
SELECT :O, ('d3e04002-0000-4000-8000-0000000000'||x.n)::uuid, 'linked', x.rule, ('d3e04002-0000-4000-8000-0000000000'||x.o)::uuid, a.id, a.created_time, a.ad_id, x.rule
FROM (VALUES (75,60,'same_phone'),(76,61,'same_phone')) AS x(n,o,rule)
JOIN meta_ad_attributions a ON a.organization_id = :O AND a.lead_id = ('d3e04002-0000-4000-8000-0000000000'||x.o)::uuid
ON CONFLICT DO NOTHING;

-- What was already sent (fictional history; the backend has no token, nothing real was sent)
INSERT INTO meta_capi_events (organization_id, lead_id, channel, milestone, event_name, event_time, value, currency, status, attempts, error, sent_at, sale_id, origin_lead_id, event_id, value_standing, match_keys, created_at)
SELECT :O, ('d3e04002-0000-4000-8000-0000000000'||e.n)::uuid, e.ch, e.ms, e.ev, now() - make_interval(days => e.days), e.val, CASE WHEN e.val IS NOT NULL THEN 'INR' END,
  e.st, CASE WHEN e.st='failed' THEN 3 ELSE 1 END, e.err, CASE WHEN e.st='sent' THEN now() - make_interval(days => e.days) END,
  CASE WHEN e.sale IS NOT NULL THEN ('d3e04004-0000-4000-8000-0000000000'||e.sale)::uuid END, NULL,
  'demo-'||e.ch||'-'||e.n||'-'||replace(e.ms,':','-'), e.vs, e.keys::jsonb, now() - make_interval(days => e.days)
FROM (VALUES
 (60,'lead_ads','lead','Lead',40,null,'sent',null,null,null,'["lead_id","ph","fn","ln","country"]'),
 (60,'lead_ads','qualified','QualifiedLead',37,null,'sent',null,null,null,'["lead_id","ph","fn","ln","country"]'),
 (60,'lead_ads','purchase:sale:d3e04004-0000-4000-8000-000000000009','Purchase',41,38400,'sent',null,'09','exact','["lead_id","ph","fn","ln","ct","country","external_id"]'),
 (60,'lead_ads','purchase:sale:d3e04004-0000-4000-8000-000000000001','Purchase',4,120150,'sent',null,'01','exact','["lead_id","ph","fn","ln","ct","country","external_id"]'),
 (63,'lead_ads','lead','Lead',12,null,'sent',null,null,null,'["lead_id","ph","fn","ln","country"]'),
 (63,'lead_ads','qualified','QualifiedLead',11,null,'sent',null,null,null,'["lead_id","ph","fn","ln","country"]'),
 (66,'lead_ads','lead','Lead',9,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (66,'lead_ads','qualified','QualifiedLead',8,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (69,'lead_ads','lead','Lead',4,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (72,'lead_ads','lead','Lead',2,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (73,'lead_ads','lead','Lead',10,null,'sent',null,null,null,'["lead_id","ph","fn","country"]'),
 (73,'lead_ads','qualified','QualifiedLead',9,null,'sent',null,null,null,'["lead_id","ph","fn","country"]'),
 (78,'lead_ads','lead','Lead',8,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (79,'lead_ads','lead','Lead',3,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (81,'lead_ads','lead','Lead',11,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (81,'lead_ads','qualified','QualifiedLead',10,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (86,'lead_ads','lead','Lead',6,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (89,'lead_ads','lead','Lead',14,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (89,'lead_ads','visit','Schedule',6,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (97,'lead_ads','lead','Lead',18,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (98,'lead_ads','lead','Lead',25,null,'sent',null,null,null,'["lead_id","ph","country"]'),
 (98,'lead_ads','lost','DisqualifiedLead',6,null,'failed','Invalid parameter (#100): event_time is more than 7 days old',null,null,'["lead_id","ph"]'),
 (61,'ctwa','lead','LeadSubmitted',35,null,'sent',null,null,null,'["ctwa_clid","ph","country"]'),
 (61,'ctwa','purchase:sale:d3e04004-0000-4000-8000-000000000013','Purchase',34,54000,'sent',null,'13','exact','["ctwa_clid","ph","country"]'),
 (61,'ctwa','purchase:sale:d3e04004-0000-4000-8000-000000000002','Purchase',5,102000,'sent',null,'02','estimated','["ctwa_clid","ph","country"]'),
 (65,'ctwa','lead','LeadSubmitted',28,null,'sent',null,null,null,'["ctwa_clid","ph","country"]'),
 (65,'ctwa','purchase:sale:d3e04004-0000-4000-8000-000000000005','Purchase',13,143500,'sent',null,'05','exact','["ctwa_clid","ph","country"]'),
 (74,'ctwa','lead','LeadSubmitted',24,null,'sent',null,null,null,'["ctwa_clid","ph","country"]'),
 (74,'ctwa','purchase:sale:d3e04004-0000-4000-8000-000000000008','Purchase',21,142500,'sent',null,'08','exact','["ctwa_clid","ph","country"]'),
 (94,'ctwa','lead','LeadSubmitted',7,null,'sent',null,null,null,'["ctwa_clid","ph","country"]')
) AS e(n,ch,ms,ev,days,val,st,err,sale,vs,keys)
ON CONFLICT DO NOTHING;

-- Daily ad spend for the last 56 days (fictional), level ad
INSERT INTO meta_ad_insights_daily (organization_id, date, level, object_id, object_name, spend, impressions, clicks)
SELECT :O, d::date, 'ad', a.ad, a.adname,
  round((CASE a.ad WHEN '120200000000011' THEN 420 WHEN '120200000000012' THEN 360 WHEN '120200000000013' THEN 300 WHEN '120200000000014' THEN 280 WHEN '120200000000015' THEN 220 ELSE 150 END
    * (0.8 + 0.4*abs(sin(extract(doy from d) + length(a.ad)))))::numeric, 2),
  (CASE a.ad WHEN '120200000000011' THEN 5200 WHEN '120200000000012' THEN 4600 ELSE 3100 END + (extract(doy from d)::int % 7)*120),
  (CASE a.ad WHEN '120200000000011' THEN 95 WHEN '120200000000012' THEN 80 ELSE 52 END + (extract(doy from d)::int % 5)*4)
FROM generate_series(current_date - 55, current_date - 1, interval '1 day') d CROSS JOIN demo_ads a
ON CONFLICT DO NOTHING;

-- "Move to better goals" (M1): two proposals to make a paused copy with Conversion leads
INSERT INTO meta_ad_recommendations (organization_id, day, level, object_id, object_name, kind, reason, detail, metrics, proposed, status)
VALUES
 (:O, current_date, 'adset', '120200000000101', 'Jaipur 25-55 · form', 'switch_goal', 'conversion_leads',
  'Move from Most leads to Conversion leads, optimising for QualifiedLead: 32% of form leads reach Qualified within 28 days (median 3 days). Applying makes a paused copy of this ad set with the new goal and the same ads; you then start the copy and pause the old one.',
  '{"stage":"qualified","share":0.32,"campaignId":"120200000000201"}', '{"optimizationGoal":"QUALITY_LEAD","stage":"qualified","from":"LEAD_GENERATION"}', 'open'),
 (:O, current_date, 'adset', '120200000000102', 'Rajasthan builders · form', 'switch_goal', 'conversion_leads',
  'Move from Most leads to Conversion leads, optimising for QualifiedLead: 29% of form leads reach Qualified within 28 days (median 4 days). Applying makes a paused copy of this ad set with the new goal and the same ads; you then start the copy and pause the old one.',
  '{"stage":"qualified","share":0.29,"campaignId":"120200000000202"}', '{"optimizationGoal":"QUALITY_LEAD","stage":"qualified","from":"LEAD_GENERATION"}', 'open')
ON CONFLICT DO NOTHING;

-- Meta pixel on hosted pages (M5): placeholder dataset id, a few fired events
INSERT INTO site_pixel_settings (organization_id, settings, updated_by)
VALUES (:O, '{"enabled":true,"datasetId":"000000000000001","consentMode":"ask","pageKinds":{"site":true,"catalog":true,"pitch":false},"bannerLanguage":"auto","serverCopy":true}', 'c1b727ad-067c-413c-9219-21b8f3dcde70')
ON CONFLICT (organization_id) DO UPDATE SET settings = EXCLUDED.settings;
INSERT INTO site_pixel_events (organization_id, page_kind, page_ref, path, event_name, event_id, dataset_id, content_ids, url, server_status, server_at, created_at)
SELECT :O, x.kind, x.ref, x.path, x.ev, 'demo-px-'||g||'-'||x.ev, '000000000000001', x.ids::jsonb, 'https://demo-stone-traders.example'||x.path,
  x.st, now() - make_interval(mins => g*37), now() - make_interval(mins => g*37)
FROM generate_series(1,6) g CROSS JOIN (VALUES
  ('site','home','/','PageView','[]','sent'),('catalog','italian-marble','/catalog/italian-marble','ViewContent','["statuario"]','sent'),
  ('catalog','italian-marble','/catalog/italian-marble','PageView','[]','sent'),('site','contact','/contact','Contact','[]','sent')) AS x(kind,ref,path,ev,ids,st)
ON CONFLICT DO NOTHING;
INSERT INTO site_pixel_events (organization_id, page_kind, page_ref, path, event_name, event_id, dataset_id, url, server_status, created_at)
VALUES (:O,'site','contact','/contact','Lead','demo-px-lead-1','000000000000001','https://demo-stone-traders.example/contact','crm', now() - interval '3 hours'),
       (:O,'catalog','granite','/catalog/granite','ViewContent','demo-px-vc-fail','000000000000001','https://demo-stone-traders.example/catalog/granite','failed', now() - interval '5 hours')
ON CONFLICT DO NOTHING;
COMMIT;

-- ── Part 2 (video 5): audiences as after a sync (fictional Meta ids and counts), creative settings ──
BEGIN;
INSERT INTO meta_audiences (organization_id, key, kind, source_key, meta_audience_id, name, is_value_based, people_count, uploaded_count, last_received, last_invalid, approx_lower, approx_upper, used_in, state, last_synced_at, created_on_meta_at, spec)
VALUES
 (:O,'buyers','seed',null,'000000000000101','VentaIQ · Buyers',false,186,186,186,4,1000,1300,'[{"id":"120200000000101","name":"Jaipur 25-55 · form","status":"ACTIVE"}]','active',now()-interval '6 hours',now()-interval '20 days','{"demo":"cbv3-video-demo"}'),
 (:O,'buyers_value','seed',null,'000000000000102','VentaIQ · Buyers with value',true,142,142,142,3,1000,1200,'[]','active',now()-interval '6 hours',now()-interval '20 days','{"demo":"cbv3-video-demo"}'),
 (:O,'qualified','seed',null,'000000000000103','VentaIQ · Qualified leads',false,640,640,640,11,2600,3100,'[{"id":"120200000000102","name":"Rajasthan builders · form","status":"ACTIVE"}]','active',now()-interval '6 hours',now()-interval '20 days','{"demo":"cbv3-video-demo"}'),
 (:O,'visitors','seed',null,null,'VentaIQ · Showroom visitors',false,35,0,null,null,null,null,'[]','too_small',null,null,'{"demo":"cbv3-video-demo"}'),
 (:O,'exclusion','exclusion',null,'000000000000105','VentaIQ · Exclude (customers, lost, chatting)',false,1920,1920,1920,22,8200,9600,'[{"id":"120200000000101","name":"Jaipur 25-55 · form","status":"ACTIVE"},{"id":"120200000000102","name":"Rajasthan builders · form","status":"ACTIVE"},{"id":"120200000000103","name":"Rajasthan 30+ · WhatsApp","status":"ACTIVE"}]','active',now()-interval '6 hours',now()-interval '20 days','{"demo":"cbv3-video-demo"}'),
 (:O,'lal:buyers_value','lookalike','buyers_value','000000000000106','VentaIQ · Lookalike 1% of buyers with value (IN)',false,0,0,null,null,2100000,2500000,'[{"id":"120200000000104","name":"India 1% lookalike · form","status":"PAUSED"}]','active',now()-interval '6 hours',now()-interval '19 days','{"ratio":0.01,"countries":["IN"],"demo":"cbv3-video-demo"}')
ON CONFLICT (organization_id, key) DO UPDATE SET meta_audience_id=EXCLUDED.meta_audience_id, name=EXCLUDED.name, is_value_based=EXCLUDED.is_value_based,
  people_count=EXCLUDED.people_count, uploaded_count=EXCLUDED.uploaded_count, last_received=EXCLUDED.last_received, last_invalid=EXCLUDED.last_invalid,
  approx_lower=EXCLUDED.approx_lower, approx_upper=EXCLUDED.approx_upper, used_in=EXCLUDED.used_in, state=EXCLUDED.state, last_synced_at=EXCLUDED.last_synced_at,
  created_on_meta_at=EXCLUDED.created_on_meta_at, spec=meta_audiences.spec || EXCLUDED.spec;
INSERT INTO meta_audience_syncs (organization_id, trigger, dry_run, status, summary, started_at, finished_at) VALUES
 (:O,'schedule',false,'done','{"demo":"cbv3-video-demo","people":2903}', now()-interval '6 hours 2 minutes', now()-interval '6 hours'),
 (:O,'manual',true,'done','{"demo":"cbv3-video-demo"}', now()-interval '1 day', now()-interval '1 day'),
 (:O,'schedule',false,'done','{"demo":"cbv3-video-demo","people":2861}', now()-interval '1 day 6 hours', now()-interval '1 day 6 hours');
COMMIT;
BEGIN;
DELETE FROM meta_audiences WHERE organization_id = :O AND key IN ('lal:buyers','lal:qualified');
UPDATE meta_ads_connections SET metadata = jsonb_set(metadata, '{audiences}', metadata->'audiences' || '{"lookalikeBuyers":false,"lookalikeQualified":false}') WHERE organization_id = :O;
COMMIT;

-- ── Part 3 (video 5): ad set / campaign / account spend rolled up from the ad rows ──
BEGIN;
INSERT INTO meta_ad_insights_daily (organization_id, date, level, object_id, object_name, spend, impressions, clicks)
SELECT :O, i.date, lv.level, CASE lv.level WHEN 'adset' THEN a.adset WHEN 'campaign' THEN a.camp ELSE 'act_000000000000' END,
  max(CASE lv.level WHEN 'adset' THEN a.adsetname WHEN 'campaign' THEN a.campname ELSE 'Demo Stone Traders (demo)' END),
  sum(i.spend), sum(i.impressions), sum(i.clicks)
FROM meta_ad_insights_daily i
JOIN (VALUES ('120200000000011','120200000000101','Jaipur 25-55 · form','120200000000201','Italian Marble leads · Jaipur (demo)'),
             ('120200000000012','120200000000101','Jaipur 25-55 · form','120200000000201','Italian Marble leads · Jaipur (demo)'),
             ('120200000000013','120200000000102','Rajasthan builders · form','120200000000202','Granite leads · Rajasthan (demo)'),
             ('120200000000016','120200000000102','Rajasthan builders · form','120200000000202','Granite leads · Rajasthan (demo)'),
             ('120200000000014','120200000000103','Rajasthan 30+ · WhatsApp','120200000000203','Showroom visits · WhatsApp (demo)'),
             ('120200000000015','120200000000103','Rajasthan 30+ · WhatsApp','120200000000203','Showroom visits · WhatsApp (demo)')) AS a(ad,adset,adsetname,camp,campname)
  ON a.ad = i.object_id
CROSS JOIN (VALUES ('adset'),('campaign'),('account')) AS lv(level)
WHERE i.organization_id = :O AND i.level = 'ad'
GROUP BY 2, 3, 4
ON CONFLICT DO NOTHING;
COMMIT;

-- ── Also done through the app API on the demo org (re-run after this file):
--   POST /sales-linking/sales/d3e04004-…-0000000000{15..19}/match   (with aiTieBreak/askInGroup briefly off, then back on)
--   POST /data-quality/lists/city/resolve  and  /lists/lead_source/resolve  {"apply":true,"useModel":false}
--   POST /organizations/<org>/meta-ads/audiences/dry-run
--   PATCH /organizations/<org>/meta-ads/creative-learning/settings {"minLeads":3,"minEvents":1}  (saved as 5 / 1)
--   POST …/creative-learning/sync  and  …/report/run {"sync":false}
-- Ads manager screens: Graph-only endpoints (manager/options, goals/readiness, goals/migration, campaigns, forms)
-- were stubbed in the browser by the capture script (no token exists), see scratchpad cap5/routes.json.

-- ═════════════ DELETE (undo everything above; demo org only) ═════════════
-- BEGIN;
-- \set O '''d3e00000-0000-4000-8000-00000000d3e0'''
-- DELETE FROM site_pixel_events WHERE organization_id = :O; DELETE FROM site_pixel_settings WHERE organization_id = :O;
-- DELETE FROM meta_creative_proposals WHERE organization_id = :O; DELETE FROM meta_creative_reports WHERE organization_id = :O;
-- DELETE FROM meta_creative_weekly WHERE organization_id = :O; DELETE FROM meta_ad_creatives WHERE organization_id = :O;
-- DELETE FROM meta_creative_settings WHERE organization_id = :O;
-- DELETE FROM meta_audience_members WHERE organization_id = :O; DELETE FROM meta_audience_syncs WHERE organization_id = :O; DELETE FROM meta_audiences WHERE organization_id = :O;
-- DELETE FROM meta_ad_recommendations WHERE organization_id = :O; DELETE FROM meta_ad_insights_daily WHERE organization_id = :O;
-- DELETE FROM meta_capi_events WHERE organization_id = :O; DELETE FROM meta_signal_attribution WHERE organization_id = :O;
-- DELETE FROM meta_ad_attributions WHERE organization_id = :O; DELETE FROM meta_ads_connections WHERE organization_id = :O;
-- DELETE FROM whatsapp_group_messages WHERE group_id = 'd3e04005-0000-4000-8000-000000000042'; DELETE FROM whatsapp_groups WHERE id = 'd3e04005-0000-4000-8000-000000000042';
-- DELETE FROM whatsapp_instances WHERE id = 'd3e04005-0000-4000-8000-000000000041';
-- DELETE FROM dq_proposals WHERE organization_id = :O; DELETE FROM dq_lead_values WHERE organization_id = :O; DELETE FROM dq_runs WHERE organization_id = :O;
-- DELETE FROM dq_value_items WHERE organization_id = :O;
-- DELETE FROM sale_link_proposals WHERE organization_id = :O; DELETE FROM lead_merges WHERE organization_id = :O;
-- DELETE FROM sales WHERE organization_id = :O AND id::text LIKE 'd3e04004-%';
-- DELETE FROM ops_form_submissions WHERE organization_id = :O AND id::text LIKE 'd3e04005-%';
-- DELETE FROM sale_form_mappings WHERE organization_id = :O AND form_id::text LIKE 'd3e04005-%';
-- DELETE FROM ops_forms WHERE id::text LIKE 'd3e04005-%';
-- DELETE FROM leads WHERE organization_id = :O AND id::text LIKE 'd3e04002-%';
-- DELETE FROM customers WHERE organization_id = :O AND id::text LIKE 'd3e04003-%';
-- DELETE FROM organization_memberships WHERE organization_id = :O AND user_id::text LIKE 'd3e04001-%';
-- DELETE FROM users WHERE id::text LIKE 'd3e04001-%';
-- UPDATE organizations SET settings = settings - 'sales' - 'salesLinking' - 'salesValue' - 'dataQuality'
--   || jsonb_build_object('enabledModules', coalesce(settings->'enabledModules','{}') - 'salesLedger') WHERE id = :O;
-- (lead_stages are shared with the other demo helpers: leave them.)
-- COMMIT;
