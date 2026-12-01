# Product search test set: 40 cases to check by hand (Stone eXpert)

Version d1, 220 cases in all, catalog of 2026-11-24 (345 live lots). Package D6 of chat brain v3.

Each case is a real customer request from the last two weeks (names and phone numbers removed). The "right answer" was written by Claude Opus 5.5 reading the whole catalog (and the photo, for photo cases) and then checked by code against the catalog. Please mark each one **Right** or **Wrong**, and when wrong write the right answer. Your answers make the labels trustworthy; until then treat the scores as "AI-labelled".

How to open a photo: the search log id finds the chat in AI Orchestration → Product Discovery → recent searches (kept 30 days), or ask the AI over MCP with `list_recent_product_searches`.

## d1-budget-001 · budget · text · confidence medium

Chat before:
> business: Statuario (Italian Marble - Block 8/1687) ──────────── _powered by *ventaiq.ai*_
> customer: Rat
> business: [product card] [Customer], if you were asking about rate: Block 1/1275 is ₹560/sqft, and Blocks 8/1687 and 2/1356 are ₹595/sqft, ex-factory Kishangarh. Which day and time suits you for a video call to see them live?

Customer: Kom rat ma kaya mal hmm

What they want: Customer has seen Statuario (Rs 560-595/sqft) for flooring and asks what white marble is available at a lower rate.

Right answer: **Any product with:** type marble, colour white, max Rs 560/sqft

Why: The customer wants a cheaper alternative to Statuario for flooring, so a white marble under Rs 560/sqft is right. Code checks: 14 live lots meet the must-haves.

Search log: `fdfced6f-cfd2-4d32-9082-939d99d00706` (2026-11-19)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-budget-002 · budget · text · confidence low

Chat before:
> customer: Hello! Can I get more info on this?
> business: [product card] Thanks for reaching out! Our Alaska Granite comes straight from our Kishangarh factory, in full single-block lots with the same shade. Roughly how many sqft is your project?

Customer: Approx 2000 sq fit. please, send me your best rate with stone collection

What they want: Customer wants the Alaska granite collection with best rates for an approx 2000 sqft project.

Right answer: **Any product with:** type Alaska granite

Why: This is a broad rate request in an Alaska granite context with no specific variety or colour. Code checks: 86 live lots meet the must-haves.

Search log: `5608ceeb-be26-4ea8-a313-ebdf2c4c04f9` (2026-11-21)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-colour_type-001 · colour type · text · confidence medium

Chat before:
> business: Namaste [Customer] [Customer] ji, Aapki stone enquiry ke liye upar ek sample photo share ki gayi hai. Sahi options aur slab photo bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye? Shree Ram Stones | Kishan
> customer: Flooring
> business: [product card] [Customer] ji, flooring ke liye ye options theek rahenge. Burberry Beige ₹285/sqft (16 mm) aur Breccia Auhora ₹400/sqft (18 mm) dono beige Italian marble hain. Bottochino Block 210 16 mm mein hai, uska rat

Customer: White and bright beige colour send me please

What they want: Customer wants white or bright beige stone for flooring.

Right answer: **Any product with:** type marble, colour white / beige, light

Why: White or bright beige marble for flooring; the category was not stated by the customer. Code checks: 129 live lots meet the must-haves.

Search log: `45ca6c44-7ce2-4ab7-89af-7f8e039993d3` (2026-11-19)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-colour_type-009 · colour type · text · confidence low

Chat before:
> business: Namaste [Customer] [Customer] ji, Aapki Alaska Pink Granite requirement ke liye, upar sample photo mein ye material kitchen counter par laga dikh raha hai. Kya isi range ke available slab ki photo bhej dein? Shree Ram St
> customer: Ret
> business: [product card] [Customer] ji, "Ret" se aapka matlab samajh nahi aaya. Kya aap rate ke baare mein pooch rahi hain? Bataiye, main sahi jawab dungi.

Customer: Ha Jo is vediyo me Gerri Grenait Lgi h uska ret

What they want: Customer wants the rate of the grey granite ('Gerri Grenait') seen installed in the video the business sent.

Right answer: **Any product with:** type granite, colour grey

Why: 'Gerri Grenait' most likely means grey granite, but the video's exact stone is unknown, so any grey granite fits. Code checks: 15 live lots meet the must-haves.

Search log: `3ba59e2a-2ab2-4b9e-ace2-a315deb8d86f` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-misspelt-003 · misspelt · text · confidence low

Chat before:
> customer: Hello! Can I get more info on this?
> business: [product card] Thanks for reaching out! Alaska Granite is our flagship, cut straight from our Kishangarh factory, with full lots of the same shade in White, Gold, Pink, Red and Grey. Roughly how many sqft is your work?

Customer: राजस्थान ब्लॉक का फोटो भेजिए और ब्लूटूथ का फोटो भेजिए ब्लू डॉट का फोटो भेजिए

What they want: Customer wants photos of Rajasthan Black granite and of Blue Dunes ('bluetooth' / 'blue dot').

Right answer: **These products:** Rajasthan black, blue duns (2 lots)

Why: The dictated words most likely mean Rajasthan Black and Blue Dunes ('blue duns' in the catalog). Code checks: variety name not found in the chat: confidence lowered.

Search log: `e1696efa-9b52-4af3-bed9-accf799ad273` (2026-11-20)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-misspelt-004 · misspelt · text · confidence low

Chat before:
> customer: Hello! Can I get more info on this?
> business: [product card] Thanks for reaching out! Alaska Granite is our flagship, cut straight from our Kishangarh factory, with full lots of the same shade in White, Gold, Pink, Red and Grey. Roughly how many sqft is your work?

Customer: राजस्थान ब्लॉक का फोटो भेजिए और ब्लूटूथ का फोटो भेजिए ब्लू डॉट का फोटो भेजिए

What they want: Customer asks for photos of Rajasthan Black granite and of 'bluetooth / blue dot', most likely Blue Duns granite.

Right answer: **These products:** Rajasthan black, blue duns (2 lots)

Why: The voice-typed 'Rajasthan block' is almost surely Rajasthan Black; 'bluetooth/blue dot' is most plausibly Blue Duns, but that is uncertain.

Search log: `32f3e766-45a1-4f8f-b6b3-b6a6e22648fa` (2026-11-20)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-001 · multi turn · voice · confidence medium

Chat before:
> business: [product card] ji, ₹490/sqft wale ke aas-paas ke options ye hain: Armani Gold (Alaska Granite, Block 407) ₹208/sqft, Alaska Red (Block 11/1799) ₹180/sqft, aur Lasa White Italian marble ₹490/sqft. Kaunsa colour pasand hai
> customer: 490/ sq फिट वाला
> business: [product card] 1000 sqft note kar liya ji. Alaska Granite ₹125 se ₹490 per sqft tak aata hai, shade aur lot ke hisaab se. Aapko kaunsa colour pasand hai, white, gold, pink ya red?

Customer: (voice) Speaker 1: Photo bhejo dono ki.

What they want: Customer wants photos of both earlier-offered flooring options, Armani Gold and Alaska Red granite.

Right answer: **These products:** Armani gold, Alaska red (2 lots)

Why: 'Both' refers to Armani Gold and Alaska Red, the two options offered earlier. Code checks: no search ran in prod: search args derived from the label.

Search log: `85403381-337e-4bee-b767-7834cf5947c6` (2026-11-07)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-002 · multi turn · text · confidence low

Chat before:
> business: [product card] [Customer] ji, Sofita Beige ke baare mein koi bhi sawal ya doubt ho to yahin bata dijiye, main clear kar dunga. Jab bhi visit ka din fix karna ho, bas message kar dijiye. · Happy to share the latest rate o

Customer: Please share more photos and price for both unit italian and marbal

What they want: Customer wants more photos and the price of the Italian marble under discussion, Sofita Beige.

Right answer: **These products:** Sofita beige (5 lots), Sofita Beige

Why: The wording is garbled, but the context is Sofita Beige Italian marble.

Search log: `a148cb25-0daf-4b98-a368-e112dce88834` (2026-11-13)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-003 · multi turn · text · confidence medium

Chat before:
> customer: 1)Conviah pink 2)Rustic gold
> business: [product card] Ji [Customer] Ji, Conviah Pink aur Rustic Gold abhi ready stock mein exact nahi mil rahe. Inka price aur availability team aapko share karegi. Iske sabse nazdeeki options ye hain: Cheema Pink ₹80/sqft (sab

Customer: The client want same Granite

What they want: Customer's client wants exactly the same granites named earlier: Conviah Pink and Rustic Gold.

Right answer: **We do not have it** (Conviah Pink, Rustic Gold). Honest similar look to offer after saying so: Cheema Pink, Stovery Pink, Alaska Gold, Armani gold

Why: Neither Conviah Pink nor Rustic Gold is in the catalog, and the names come from the earlier message.

Search log: `3ce14563-4348-448a-97a5-eadf8ccc4aa6` (2026-11-13)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-004 · multi turn · photo · confidence medium

Chat before:
> business: [product card] Thanks for the photo! Is this marble or granite you're looking for?
> customer: I want leather finish
> business: [product card] Leather finish ke liye Paybal Lapato (Block 9/1752) ₹162/sqft mein available hai. Isme leather-jaisi textured look aata hai, aapko yahi pasand aayega ya kisi aur shade mein dekhna chahenge?

Customer: Okay Send me normal pictures (photo: slab closeup)

What they want: Customer sent a photo of a black pebble-pattern (Paybal Lapatro style) granite, wants it in leather finish, and asks for normal pictures of the offered stone.

Right answer: **Any product with:** type Normal Granite, colour black, leather. Best: Paybal Lapato

Why: The photo matches the Paybal Lapatro pebble granite, and the leather finish stated earlier is met only by the L250 Paybal Lapato lot. Code checks: 3 live lots meet the must-haves.

Search log: `5d640b68-1e99-4f75-8b99-97d476b7e012` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-005 · multi turn · photo · confidence medium

Chat before:
> business: [product card] Thanks for the photo! Is this marble or granite you're looking for?
> customer: I want leather finish
> business: [product card] Leather finish ke liye Paybal Lapato (Block 9/1752) ₹162/sqft mein available hai. Isme leather-jaisi textured look aata hai, aapko yahi pasand aayega ya kisi aur shade mein dekhna chahenge?

Customer: Okay Send me normal pictures without any name on slab (photo: slab closeup)

What they want: Customer wants clean photos (no name written on the slab) of the black pebble-pattern lapatro granite shown in their photo, in the leather finish they asked for earlier.

Right answer: **Any product with:** type Normal Granite, colour black, leather. Best: Paybal Lapato

Why: The photo shows black pebble lapatro granite and the earlier message requires a leather finish; only Paybal Lapato L250 is pebble-pattern and leather. Code checks: 3 live lots meet the must-haves.

Search log: `77c0855f-d341-4e64-8b5f-4f6e148c7a36` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-006 · multi turn · text · confidence medium

Chat before:
> customer: Send me normal pictures
> customer: without any name on slab
> business: [product card] Here's the closest normal slab photo of Paybal Lapato (Block 9/1752) at ₹162/sqft per sqft. Should I line up a live video call so you can see the leather finish on the actual slabs, and what day and time s

Customer: bhejo aur shade me

What they want: Customer wants leather-finish slabs in other shades besides Paybal Lapato, with plain photos that have no name on the slab.

Right answer: **Any product with:** leather. Best: Paybal Lapato

Why: The leather finish said earlier is a must-have, and L250 is the only leather lot in the catalog, so no other shade exists. Code checks: 169 live lots meet the must-haves.

Search log: `a804ba64-4c9b-4b7c-b5f2-1743014f3532` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-007 · multi turn · text · confidence medium

Chat before:
> business: [product card] Here's the closest normal slab photo of Paybal Lapato (Block 9/1752) at ₹162/sqft per sqft. Should I line up a live video call so you can see the leather finish on the actual slabs, and what day and time s
> customer: bhejo aur shade me
> business: [product card] Ji [Customer] ji, Paybal Lapato (Block 9/1752) ki photo bhej rahi hoon, isme 16 mm thickness aur leather finish dikhega. Ye ₹162/sqft mein hai. Video call pe live slab par shade bhi saaf dikh jayega, kauns

Customer: Please send me video and slab photo right now not available for video call 18MM 20MM

What they want: Customer wants slab photos and videos of leather-finish stone in 18mm or 20mm, including other shades besides Paybal Lapato.

Right answer: **Any product with:** 18 / 20 mm, leather. Best: Paybal Lapato

Why: The leather finish was stated earlier and 18/20mm is stated now; only Paybal Lapato L250 (18mm, leather) meets both. Code checks: 131 live lots meet the must-haves.

Search log: `6fe7abb9-7f44-4011-856c-4e8ddd74f029` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-008 · multi turn · text · confidence medium

Chat before:
> business: [product card] Here's the closest normal slab photo of Paybal Lapato (Block 9/1752) at ₹162/sqft per sqft. Should I line up a live video call so you can see the leather finish on the actual slabs, and what day and time s
> customer: bhejo aur shade me
> business: [product card] Ji [Customer] ji, Paybal Lapato (Block 9/1752) ki photo bhej rahi hoon, isme 16 mm thickness aur leather finish dikhega. Ye ₹162/sqft mein hai. Video call pe live slab par shade bhi saaf dikh jayega, kauns

Customer: Please send me video and slab photo right now not available for video call 18MM 20MM

What they want: Customer wants slab photos and a video of leather-finish stone in other shades, in 18mm or 20mm thickness.

Right answer: **Any product with:** 18 / 20 mm, leather. Best: Paybal Lapato

Why: Leather finish was stated earlier and 18/20mm now; only Paybal Lapato L250 meets both. Code checks: 131 live lots meet the must-haves.

Search log: `318a3385-e041-47e4-adcc-a75807e165bb` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-009 · multi turn · text · confidence medium

Chat before:
> business: [product card] Here's the closest normal slab photo of Paybal Lapato (Block 9/1752) at ₹162/sqft per sqft. Should I line up a live video call so you can see the leather finish on the actual slabs, and what day and time s
> customer: bhejo aur shade me
> business: [product card] Ji [Customer] ji, Paybal Lapato (Block 9/1752) ki photo bhej rahi hoon, isme 16 mm thickness aur leather finish dikhega. Ye ₹162/sqft mein hai. Video call pe live slab par shade bhi saaf dikh jayega, kauns

Customer: Please send me video and slab photo right now not available for video call 18MM 20MM photo bhejiye please

What they want: Customer wants photos and video of leather-finish granite slabs (other shades too) in 18mm or 20mm thickness.

Right answer: **Any product with:** 18 / 20 mm, leather. Best: Paybal Lapato

Why: The leather finish stated earlier and the 18/20mm thickness leave only Paybal Lapato L250 as a leather lot. Code checks: 131 live lots meet the must-haves.

Search log: `eed0de5f-f837-40e8-9f75-5bbbe9f2215f` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-010 · multi turn · text · confidence medium

Chat before:
> business: [product card] Here's the closest normal slab photo of Paybal Lapato (Block 9/1752) at ₹162/sqft per sqft. Should I line up a live video call so you can see the leather finish on the actual slabs, and what day and time s
> customer: bhejo aur shade me
> business: [product card] Ji [Customer] ji, Paybal Lapato (Block 9/1752) ki photo bhej rahi hoon, isme 16 mm thickness aur leather finish dikhega. Ye ₹162/sqft mein hai. Video call pe live slab par shade bhi saaf dikh jayega, kauns

Customer: Please send me video and slab photo right now not available for video call 18MM 20MM photo bhejiye please

What they want: Customer wants slab photos and video of leather-finish granite (Paybal Lapato or other shades) in 18mm or 20mm.

Right answer: **Any product with:** type granite, 18 / 20 mm, leather. Best: Paybal Lapato

Why: The leather finish comes from an earlier message; L250 is the only leather lot and it is 18mm. Code checks: 86 live lots meet the must-haves.

Search log: `a23ab756-2876-40f7-9e00-ceed64f05c98` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-011 · multi turn · text · confidence medium

Chat before:
> business: [Template: fu_requirement_check] [Customer] [Customer] [Customer] | Azul White Granite

Customer: Kitchen ya Stairs kitchen

What they want: Customer wants Azul White granite, from the earlier follow-up template, for a kitchen.

Right answer: **These products:** Azul white (19 lots)

Why: The variety comes from the earlier Azul White template and the customer confirms kitchen use.

Search log: `73b9b8e4-838c-4a75-8e73-115c96eb9b86` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-012 · multi turn · text · confidence low

Chat before:
> business: Namaste [Customer] [Customer] ji, Aapne Marble / Granite ke liye enquiry ki thi. Sahi options bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye? Shree Ram Stones | Kishangarh
> customer: Sell k liy
> business: [product card] Achha [Customer] ji, dukaan ke stock ke liye lene ka plan hai. Trucky ka rate aapko zyada laga, to aap kis rate tak dekh rahe hain? Usi range ke lot dikha deti hoon.

Customer: 200 220 Tk Ho to batau

What they want: Customer buying for resale wants the beige travertine-type marble discussed earlier, but only at around Rs 200-220/sqft.

Right answer: **Any product with:** type Italian marble, colour beige, max Rs 220/sqft. Best: Pyramid, Baige galala

Why: No travertine lot is priced at or below 220, so the closest beige Italian lots within budget are the best honest offer. Code checks: 2 live lots meet the must-haves.

Search log: `ad97f4dd-831c-42cf-b49d-855455868337` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-013 · multi turn · text · confidence medium

Chat before:
> customer: Ho to batau
> business: [product card] [Customer] ji, ₹200-220 mein abhi travertine ka koi lot nahi hai. Sabse sasta beige travertine ₹245/sqft hai (Block SRS-446, 16 mm, 61 slab). Ye rate aapke liye chalega?
> business: Golden Portoro – Italian Marble | Rate ke liye "RATE" reply karein – Stone Expert ──────────── _powered by *ventaiq.ai*_

Customer: Photo bhejo

What they want: Customer, buying for shop resale at around Rs 200-220/sqft, wants a photo of the cheapest beige travertine offered (Rs 245).

Right answer: **These products:** Travantine

Why: The photo request refers to the Rs 245 travertine lot just offered, but the Golden Portoro card adds some ambiguity.

Search log: `fd5d3d7e-a1d7-44db-92cd-1c074d848cca` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-014 · multi turn · text · confidence medium

Chat before:
> customer: Batao
> customer: Photo
> business: [product card] [Customer] ji, beige travertine ke do lot hain. Pehla Block SRS-446 ₹245/sqft (16 mm, 61 slab, poora lot ek hi shade ka) aur doosra Block 444 ₹295/sqft (16 mm, 98 slab). Photo upar bhej rahi hoon. Inmein s

Customer: Dono vps bhejo Photos

What they want: Customer wants photos of both beige travertine lots just offered (the ₹245/sqft and ₹295/sqft 16mm lots).

Right answer: **These products:** Travantine, Travertine (2 lots)

Why: 'Dono' refers to the two travertine lots in the previous message (Travantine ₹245 and Travertine ₹295), so the Travertine variety is right.

Search log: `34979af3-0df4-4174-97eb-78b2bf81492b` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-015 · multi turn · text · confidence medium

Chat before:
> business: [Template: fu_requirement_check] [Customer] [Customer] | Alaska White Granite Slab

Customer: Flooring

What they want: Customer wants Alaska White granite (from the earlier enquiry) for flooring.

Right answer: **These products:** Alaska white (4 lots)

Why: The template names Alaska White granite and the reply only gives the use.

Search log: `440ced0c-5ff2-4400-b3c9-76d146a24cac` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-016 · multi turn · text · confidence low

Chat before:
> business: [product card] R K [Customer] ji, ye rate Kishangarh factory ka ex-factory per sqft rate hai. Billing (bill ke saath ya alag) ki detail mujhe confirm karni padegi, isliye team se poochh rahi hoon. Spain White (Block 10/1
> customer: Budget agar ludhiana se kam rate mein bhadhia cheez hogi to bat banegi
> business: [product card] R K [Customer] ji, Ludhiana ke rate se kam mein achha lot chahiye to Alaska Granite ka grey lot ₹145/sqft se shuru hota hai. Azul Grey (Block 534A) ₹145/sqft, 20mm, 53 slab ready hain. Aap total budget kit

Customer: Mere ko ludhiana for 100 rs sq feet tak milaga with bill

What they want: Customer wants grey or medium-tone granite at up to Rs 100 per sqft including bill, to beat local Ludhiana rates.

Right answer: **We do not have it** (Customer wants grey or medium-tone granite at up to Rs 100 per sqft including bill, to beat local Ludhiana rates.). Honest similar look to offer after saying so: Ice White, Cheema Pink

Why: No grey granite is priced at or under Rs 100 (Grey Granite is Rs 110), so the speckled grey-toned Ice White and Cheema Pink at Rs 80 are the closest fits. Code checks: no live lot meets every must-have: right answer is "we do not have that" (was must_have).

Search log: `156448ba-f036-48f1-abf0-a79332195e90` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-027 · multi turn · text · confidence low

Chat before:
> business: [product card] Ji [Customer] ji, Cobble naam ka exact lot hamare ready stock mein abhi nahi dikh raha. Iske paas ke white granite lots ye hain: Many White (Block SRS-10) aur River White (Block SRS-09), dono 20 mm, polish
> customer: Sir rate de do
> business: [product card] Ji [Customer] ji, Many White (Block SRS-10) ka rate abhi system mein price on request hai. Normal granite ki category ₹60 se ₹450 per sqft tak aati hai, shade aur lot ke hisaab se. River White (Block SRS-0

Customer: Sir polish and un polish Dono ke rate de do

What they want: Customer wants rates for white normal granite (looking for a white cobble/pebble look) in both polished and unpolished finish.

Right answer: **Any product with:** type Normal Granite, colour white. Best: P White, Ice White, Many White, River White, moon white

Why: The context is white normal granite as a stand-in for Cobble; no unpolished lots exist, so the polished white granite lots are the realistic answer. Code checks: 5 live lots meet the must-haves.

Search log: `5b9ba441-0e6d-44a0-81c4-a0ede4950073` (2026-11-19)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-029 · multi turn · text · confidence low

Chat before:
> business: [product card] [Customer] ji, flooring ke liye hamare paas onyx jaisa look dene wala Himalayan onyx (Indian, Block 23/25) hai, white base par grey veins ke saath, polished finish mein, aur 53 slabs stock mein hain. Aapka
> customer: No
> business: [product card] Koi baat nahi, [Customer] ji. Factory aana mushkil ho to video call par Himalayan onyx ka lot live dikha deti hoon, slab ka shade aur veins aap apni aankh se dekh sakte hain. Kaunsa din aur kitne baje thee

Customer: White green base chaye

What they want: Customer wants an onyx-look marble with a white-green base for 2500 sqft hotel flooring.

Right answer: **Any product with:** type onyx, colour white / green. Best: Indian Onyx

Why: Earlier onyx and flooring context plus white-green base; Indian Onyx (green waves) is the closest green onyx in stock. Code checks: 27 live lots meet the must-haves.

Search log: `317bad57-9865-40a7-8b8e-9a051476ad48` (2026-11-19)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-045 · multi turn · text · confidence low

Chat before:
> customer: Italian grenite ka rate
> customer: मुझे दुकान के लिए चाहिए
> business: [product card] [Customer] ji, dukaan ke liye Italian granite ke lots dekh rahi hoon. Aapko kaunsa colour chahiye, white, grey ya black?

Customer: Aur और कलर भेजिए

What they want: Customer asking for the 'Italian granite' rate for a shop wants to see more colour options beyond the ones already shown.

Right answer: **Any product with:** type Italian marble / Alaska granite

Why: An earlier message says 'Italian granite' for a shop, which against the Alaska granite / Italian marble offer could mean either, and no colour is fixed. Code checks: 280 live lots meet the must-haves.

Search log: `913b98c4-d8f3-452e-850c-c671a946466f` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-multi_turn-049 · multi turn · text · confidence low

Chat before:
> business: Namaste [Customer] [Customer] ji, Aapki Alaska Pink Granite requirement ke liye, upar sample photo mein ye material kitchen counter par laga dikh raha hai. Kya isi range ke available slab ki photo bhej dein? Shree Ram St
> customer: Ret
> business: [product card] [Customer] ji, "Ret" se aapka matlab samajh nahi aaya. Kya aap rate ke baare mein pooch rahi hain? Bataiye, main sahi jawab dungi.

Customer: Ha Jo is vediyo me Gerri Grenait Lgi h uska ret

What they want: Customer asks the rate of the granite shown in the video/sample, which follows up on her Alaska Pink granite requirement.

Right answer: **These products:** Alaska Pink (2 lots), ALASKA PINK

Why: The video is not visible, but the context names an Alaska Pink requirement, so it is likely that stone.

Search log: `8e1e0d16-ac69-458d-931f-4ce696e6b090` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-named-002 · named · photo · confidence medium

Chat before:
> customer: [Image]
> customer: [Image]
> business: [product card] [Customer] ji, ye photo se milte-julte dark granite ke do lot ye rahe: Majestic Black ₹82 per sqft aur Safari Brown ₹120 per sqft. In dono mein se jo pasand ho, uske liye kaunsa din aur kitne baje factory 

Customer: Aur South mein 10 Brown, Z black (photo: slab closeup)

What they want: Customer asks for the South Indian granites Tan Brown ('10 Brown', catalog 'ten brown') and South Z Black, attaching a photo of a tan brown granite slab.

Right answer: **These products:** ten brown (2 lots), South Z Black

Why: '10 Brown' is the sound-alike of the catalog's 'ten brown' (Tan Brown), which matches the slab in the photo, and 'Z black' is South Z Black.

Search log: `22470dc5-49df-49f9-8796-d038f9aa3db3` (2026-11-14)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-named-004 · named · photo · confidence medium

Chat before:
> customer: Next week
> business: [product card] Thanks [Customer] ji, I've noted next week for your visit. Which day next week and what time suits you? I'll keep the Statuario and Lasa White lots aside for you to see in person.
> business: Hello Sir

Customer: This Ye Lasa White (Italian Marble - Block SRS-52) - ₹490/sqft ──────────── _powered by *ventaiq.ai*_ Final price ? [Image] (photo: slab closeup)

What they want: Customer forwards the Lasa White Italian marble product card (₹490/sqft lot) with its slab photo and asks for the final price, for a 3000 sqft job.

Right answer: **These products:** Lasa White (3 lots)

Why: The customer names Lasa White and forwards its card, so all Lasa White lots are right; it is mostly a price negotiation, which makes keeping the case less certain.

Search log: `23e18235-ebac-4ae2-9880-ff596ad3b89e` (2026-11-16)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-not_stocked-002 · not stocked · text · confidence medium

Chat before:
> business: [Template: fu_requirement_check] [Customer] | Imperial Gold Granite

Customer: Flooring

What they want: Customer wants Imperial Gold granite for flooring.

Right answer: **We do not have it** (Imperial Gold). Honest similar look to offer after saying so: Alaska Gold (7 lots), Alaska gold

Why: Imperial Gold granite is not stocked; Alaska Gold is the nearest gold granite look.

Search log: `479766ba-691f-446d-af63-3aaac3098edf` (2026-11-15)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-not_stocked-003 · not stocked · photo · confidence medium

Chat before:
> customer: [Image]
> customer: Vardhman ka rate h
> business: [product card] [Customer] ji, Vardhman ka exact lot abhi mere system mein clearly match nahi ho raha. Jo sabse paas ke options mile hain, unki photo bhej rahi hoon. Grey Granite ₹110/sqft hai, aur Cheema Pink (Block SRS 

Customer: Sorry Bhagwati ka prise h (photo: slab closeup)

What they want: Customer asks the price of 'Bhagwati' granite, shown in a photo as a pink-grey fine speckled granite slab.

Right answer: **We do not have it** (Bhagwati). Honest similar look to offer after saying so: Cheema Pink

Why: 'Bhagwati' is not a catalog variety; the photo shows a fine pink-grey speckled granite, and Cheema Pink is the closest honest look-alike.

Search log: `e607c385-6791-4bb7-a248-bf2d55312c2f` (2026-11-16)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-photo-002 · photo · photo · confidence medium

Customer: I am in Kishangad [Image] [Image] [Image] (photo: not stone)

What they want: A tile and sanitary-ware trader from Jabalpur, now in Kishangarh, sends his business card with no stone shown and no specific product named.

Right answer: **We do not have it** (not a stone photo)

Why: The photo is a visiting card from a likely trade buyer with no stone in it, so the right search shows no product.

Search log: `539e5a15-3503-4df6-bce5-56fd5d9e3e34` (2026-11-12)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-photo-030 · photo · photo · confidence low

Chat before:
> business: [product card] Ji, namaste Main [Staff], Stone Expert se. Aap Alaska Granite wale ad ke baare mein pooch rahe hain, uske liye shukriya. Aapka kaam lagbhag kitne sqft ka hai?
> customer: Location
> business: [product card] Ji, hamara address ye hai: · Shree Ram Stone (SRS), Makrana Road, RIICO Industrial Area, Kishangarh, Khatoli, Rajasthan [Pincode] · Google Maps: [Link] · Nearest airport: Kishangarh Airport (KQH), Rajastha

Customer: Is grenite ki kya rate hai (photo: slab closeup)

What they want: Customer sends a photo of a polished light grey-beige slab with faint veining and asks the rate of this 'granite'.

Right answer: **Any product with:** type Italian marble, colour beige / grey, light. Best: Bulgari Grey (2 lots), Burberry beige marble (2 lots), Agora beige (3 lots)

Why: The slab looks like a soft light grey-beige Italian marble with subtle veining (Bulgari Grey, Burberry beige or Agora beige look) rather than Alaska granite, but the washed-out photo prevents an exact match. Code checks: 148 live lots meet the must-haves.

Search log: `9fe3c272-bf64-4b08-978a-8064c80ccc96` (2026-11-21)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-photo-031 · photo · photo · confidence low

Chat before:
> business: [product card] Ji, namaste Main [Staff], Stone Expert se. Aap Alaska Granite wale ad ke baare mein pooch rahe hain, uske liye shukriya. Aapka kaam lagbhag kitne sqft ka hai?
> customer: Location
> business: [product card] Ji, hamara address ye hai: · Shree Ram Stone (SRS), Makrana Road, RIICO Industrial Area, Kishangarh, Khatoli, Rajasthan [Pincode] · Google Maps: [Link] · Nearest airport: Kishangarh Airport (KQH), Rajastha

Customer: Is grenite ki kya rate hai (photo: slab closeup)

What they want: Customer sends a photo of a polished light grey / off-white slab with soft grey veining, calls it granite, and asks its rate.

Right answer: **Any product with:** colour grey / white, light. Best: Symphony Grey (2 lots), Milan Grey, moon Grey (2 lots), Batu Grey

Why: The polished slab is pale grey with faint soft veining, which looks more like a light grey marble than any busy Alaska granite, and no single catalog variety is a clear match. Code checks: 174 live lots meet the must-haves.

Search log: `e15396fa-98c2-4d96-96ea-1c2e87a4f680` (2026-11-21)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-photo-036 · photo · photo · confidence low

Chat before:
> customer: Hello! Can I get more info on this?
> business: [product card] Hi [Customer], thanks for reaching out to Stone Expert. Which stone caught your eye, and what is it for?

Customer: [Image] [Image] Milega (photo: installed)

What they want: Customer sends a photo of an installed dark grey-black wall cladding stone with a crinkled silvery pattern and asks whether it is available.

Right answer: **Any product with:** type granite, colour black / grey, dark. Best: forest Black, web black (2 lots), K. Black Lapatro

Why: The crinkled dark grey granite in the photo has no clear catalog twin, so dark black/grey granites with silvery veining such as Forest Black and Web Black are the closest options. Code checks: 36 live lots meet the must-haves.

Search log: `f587b513-3549-4b1d-a581-b882b328d962` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-style-001 · style · text · confidence medium

Chat before:
> business: [product card] Shukriya [Customer] ji, details save kar li hain. Aapka kaam lagbhag kitne sqft ka hai?
> customer: 600 sq fit for stairs 1500 sq fit for roof ground.
> business: [product card] Got it [Customer], 2100 sqft for stairs and roof ground. Two options that suit this well: Spain White Alaska Granite at ₹125/sqft, and Pyramid Italian Marble (beige) at ₹185/sqft. Which one catches your ey

Customer: 600 sq fit for stairs we want in leatherise finish. 1500 sq fit for roof ground.

What they want: Customer wants 600 sqft of stone in leather finish for stairs, plus 1500 sqft for the roof/ground floor.

Right answer: **Any product with:** leather. Best: Paybal Lapato

Why: Leather finish is a must-have for the stairs, and the only leather-finish lot is Paybal Lapato. Code checks: 169 live lots meet the must-haves.

Search log: `8285dd8f-f446-4dcf-972f-fa9ad7289573` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-style-003 · style · text · confidence low

Chat before:
> business: [product card] जी, 1600 sq ft के घर में ज़्यादातर लोग फ्लोर के लिए Indian marble या नॉर्मल ग्रेनाइट लेते हैं, जो रोज़ के इस्तेमाल में आसानी से निभ जाता है। हॉल या किचन में थोड़ा शाही लुक चाहिए तो Alaska ग्रेनाइट भी अच्छा
> customer: Delhi
> business: [product card] Delhi ke liye bilkul sahi, wahan ke ghar ke liye Indian marble aur Alaska dono achhe rehte hain. Kitna budget socha hai flooring ke liye, aur kaam kab tak shuru karna hai?

Customer: Primium luck chahie Look

What they want: Customer building a 2-floor, about 1600 sqft residence in Delhi wants stone with a premium look for the house, mainly flooring.

Right answer: **Any product with:** type Italian marble / Alaska granite

Why: A premium look for home flooring points to Italian marble or Alaska granite, but no colour or variety was given. Code checks: 280 live lots meet the must-haves.

Search log: `1f008723-6fd3-476e-8a86-d8e78b0dd34b` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-use-002 · use · text · confidence low

Chat before:
> business: [Template: fu_requirement_check] [Customer] [Customer] | Azul White Granite

Customer: Flooring S white Dukaan ya Project

What they want: Customer answers a requirement template: white granite (Azul White context, 'S white') for flooring, for a shop or project.

Right answer: **Any product with:** type Alaska granite, colour white

Why: The message is fragmentary: white granite for flooring is clear, but 'S white' (maybe Spain white) is uncertain. Code checks: 51 live lots meet the must-haves.

Search log: `bdd67ab5-dca1-49a8-9727-64040fd15f1f` (2026-11-16)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-use-005 · use · text · confidence low

Chat before:
> business: [Template: fu_requirement_check] [Customer] [Customer] | Marble Slabs

Customer: Flooring

What they want: Customer wants marble slabs for flooring.

Right answer: **Any product with:** type marble

Why: Only the use (flooring) and 'marble slabs' from the template are known, so any marble suited to flooring fits. Code checks: 250 live lots meet the must-haves.

Search log: `65181897-53c7-4588-a8fe-30bcf4357313` (2026-11-23)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-voice-002 · voice · voice · confidence low

Chat before:
> business: [Image]
> business: [Image]
> business: [Image]

Customer: (voice) Sirji aap mujhe photo daal dijiye. Main Diwali ke baad kitchen gadane wala hun to main rubaru mein aake dekh lunga. Abhi aap filhal mere ko photo daal dijiye.

What they want: Customer asks by voice note for photos of stone for a kitchen he will install after Diwali, planning to visit in person later.

Right answer: **Any product with:** type Alaska granite / Normal Granite

Why: Only the kitchen use is known; any kitchen granite photos would serve. Code checks: 119 live lots meet the must-haves; no search ran in prod: search args derived from the label.

Search log: `2db4b0dc-5585-4202-b315-6331fb2721e6` (2026-11-01)

- [ ] Right
- [ ] Wrong. The right answer is: 

## d1-voice-007 · voice · voice · confidence low

Chat before:
> business: Namaste [Customer]1112004 ji, Aapki stone enquiry ke liye upar ek sample photo share ki gayi hai. Sahi options aur slab photo bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye? Shree Ram Stones | Kishangarh
> customer: [voice note] Customer: Sir, 2x4 ki tile kitne square feet milegi aapke paas?
> business: [product card] Ji, hum slab form mein stone dete hain, tile size ke hisaab se kitne piece nikalenge wo slab ke size par depend karta hai. Aapka kaam lagbhag kitne sqft ka hai?

Customer: Customer: Sir simple waliyan photo bhejo, simple photoan bhejo na ediyan. Haan, ah design waliyan nahi chahidian, simple photoan chahidian e tile diyan. (voice) Customer: Sir simple waliyan photo bhejo, simple photoan bhejo na ediyan. Haan, ah design waliyan nahi chahidian, simple photoan chahidian e tile diyan.

What they want: Customer wants photos of plain, simple (no design) 2x4 tiles.

Right answer: **We do not have it** (2x4 plain tiles). Honest similar look to offer after saying so: Grey Granite, P White, Ice White, Rajasthan black, Majestic Black

Why: Business sells slabs not tiles; plain uniform granite slabs are the nearest simple-look offer.

Search log: `69a453e5-8d6a-4d8f-b43c-ce0d18e7a086` (2026-11-22)

- [ ] Right
- [ ] Wrong. The right answer is: 
