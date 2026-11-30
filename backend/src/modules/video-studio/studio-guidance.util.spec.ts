import { buildGuidance, parseProductMentions, splitScriptDirections, userScriptLines } from './studio-guidance.util.js';
import { starterSkills } from './skills/studio-skill-starters.js';
import { NEVER_COPY_RULE, buildStyleProfile } from './references/studio-style-profile.util.js';
import { buildReferenceStats } from './references/studio-reference-stats.util.js';
import { buildAiVideoPrompt } from './studio-broll-plan.util.js';

const PID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('studio guidance', () => {
  const skill = { ...starterSkills().find((s) => s.slug === 'talking-head-ai-cutaways')!, learnedRules: [{ text: 'Never put text over the face', at: 'x' }] };
  const profile = buildStyleProfile(
    buildReferenceStats({ durationMs: 20000, width: 1080, height: 1920, hasAudio: false, sceneStderr: '', audioStderr: '' }),
    null,
    { hookType: 'question', structure: [], captionPosition: 'top', transitions: ['cut'], rules: [], grade: 'warm film' },
  );

  it('joins skill rules, learned rules, variety memory and reference style', () => {
    const g = buildGuidance({
      skills: [skill],
      references: [{ title: 'Ref', profile }],
      variety: { [skill.id]: [{ theme: 'warm', music: 'products/o/m1.mp3', captionStyle: 'pop' }] },
    });
    expect(g.active).toBe(true);
    expect(g.scriptRules.join(' ')).toMatch(/Never put text over the face/);
    expect(g.scriptRules.join(' ')).toMatch(/last videos with this skill used look "warm"/);
    expect(g.scriptRules).toContain(NEVER_COPY_RULE);
    expect(g.sceneRules.join(' ')).toMatch(/warm film/);
    expect(g.sceneTemplate).toMatch(/\[SUBJECT\]/);
    expect(g.avoidMusic).toEqual(['products/o/m1.mp3']);
    expect(g.qa.map((q) => q.item)).toContain('Captions never cover the face.');
  });

  it('is empty without picks', () => {
    const g = buildGuidance({ skills: [], references: [] });
    expect(g.active).toBe(false);
    expect(g.scriptRules).toEqual([]);
  });

  it("puts the person's own request for the video into the script, scene and caption rules", () => {
    const g = buildGuidance({ skills: [], references: [], instructions: '  Add a  festive background\nand our new tiles ' });
    expect(g.active).toBe(true);
    expect(g.scriptRules[0]).toBe('The person asks for this video: Add a festive background and our new tiles');
    expect(g.sceneRules[0]).toBe('The person asks: Add a festive background and our new tiles');
    expect(g.captionRules[0]).toMatch(/festive background/);
    expect(g.qa.some((q) => q.source === "the person's request")).toBe(true);
    expect(buildGuidance({ skills: [], references: [], instructions: '   ' }).active).toBe(false);
  });

  it('reads @product chips and splits an own script into lines', () => {
    const r = parseProductMentions(`Show @[Alaska Granite](product:${PID}) in a kitchen`);
    expect(r).toEqual({ productIds: [PID], plain: 'Show Alaska Granite in a kitchen' });
    const lines = userScriptLines('1. Hello there. This is our new stone!\n- Visit us today');
    expect(lines).toEqual(['Hello there.', 'This is our new stone!', 'Visit us today']);
  });

  it('scene prompts follow the style and product scenes, and drop the showroom line', () => {
    const plain = buildAiVideoPrompt({ description: 'A kitchen', aspect: '9:16', seconds: 6, category: 'Granite' });
    expect(plain).toMatch(/showroom/);
    const software = buildAiVideoPrompt({ description: 'A telecaller headset beside a phone', aspect: '9:16', seconds: 6 });
    expect(software).not.toMatch(/stone|showroom/i);
    expect(software).toMatch(/fits this business/);
    const styled = buildAiVideoPrompt({
      description: 'A kitchen',
      productName: 'Alaska Granite',
      aspect: '9:16',
      seconds: 6,
      hasReference: true,
      productScene: 'room',
      style: { rules: ['Never draw a logo.'] },
    });
    expect(styled).not.toMatch(/premium marble and granite showroom/);
    expect(styled).toMatch(/installed in a real home/);
    expect(styled).toMatch(/Rules: Never draw a logo\./);
  });
});

describe('userScriptLines: delivery directions', () => {
  it('drops [directions] before splitting, so none is spoken even when it would span two lines', () => {
    const text =
      '[playful] "सर, पचास कॉल करी, किसी को लेना ही नहीं है।" [pause] [serious] क्या आप भी रोज़ शाम को यही सुनते हैं? [after a long pause] [lowering their voice] पर सच क्या है?';
    const lines = userScriptLines(text);
    expect(lines.join(' ')).not.toMatch(/[[\]]|lowering|pause|playful/);
    expect(lines.join(' ')).toContain('पर सच क्या है?');
  });
  it('keeps product names and strips leading timestamps as before', () => {
    expect(userScriptLines('[00:12] Hello there')).toEqual(['Hello there']);
    expect(userScriptLines('See @[Alaska Granite](product:12345678-1234-1234-1234-123456789012) now')).toEqual([
      'See Alaska Granite now',
    ]);
  });
});

describe("splitScriptDirections: a pasted production brief", () => {
  // The Stone eXpert draft of 2026-11-22: brief + voiceover + Scene/SFX notes, one row each.
  const BRIEF = [
  "Create a high-energy,",
  "fast-paced 30-second vertical promotional video in 9:16 aspect ratio with a bright, clean,",
  "well-lit modern business aesthetic and crisp camera movement.",
  "Avoid slow motion; keep every cut snappy, dynamic, and engaging.",
  "Speak in natural, confident Hindi matching this voiceover script:",
  "Kya aap bhi YouTube videos aur Telegram tips dekh kar",
  "apne Demat account se trading ya investing kar rahe hain,",
  "par end mein profit ki jagah sirf confusion aur loss ho raha hai?",
  "Free tips aur random apps aapko sirf buy-sell ka button deti hain,",
  "sahi risk management aur timing nahi.",
  "Aur jab market girta hai,",
  "toh koi batane wala nahi hota ki hold karein ya exit.",
  "Jab aap humare saath—TradeSwift ke authorized partner ke through—apna Demat account open karte hain,",
  "toh aapko milta hai best of both worlds: Number 1: 2003 se trusted legacy,",
  "SEBI-registered compliance aur CDSL ki poori safety.",
  "Number 2: Dedicated personal support—koi bhi order, margin, ya technical doubt ho,",
  "aap seedha humse connect kar sakte hain.",
  "Number 3: Structured research aur wealth guidance—Stocks, IPOs, Mutual Funds,",
  "aur PMS ke curated options ek hi jagah.",
  "Apni mehnat ki kamai ko tukke aur tips ke bharose mat chhodiye.",
  "Free portfolio review aur Demat account opening ke liye niche",
  "diye gaye link par click karein ya humein DM karein!",
  "Visualize every 3-second segment with distinct scenes, transitions, animated 3D pop-up icons,",
  "and fresh sound effects every 3 seconds:",
  "Scene: Bright modern desk; young Indian",
  "investor watching phone videos with a puzzled expression.",
  "Pop-up Icon: Animated floating Thinking / Question icon bounces next to head.",
  "Transition: Fast whip-pan right.",
  "SFX: Crisp notification chime + whoosh.",
  "Scene: Phone screen showing chat alerts and trading charts dipping red.",
  "Pop-up Icon: Animated Money / Down Arrow coin",
  "icon pops up with a red flash.",
  "Transition: Zoom-in punch cut.",
  "SFX: Subtle alert ping + downward slide tone.",
  "Scene: Investor rubbing forehead at",
  "a bright workspace looking stressed over charts.",
  "Pop-up Icon: Animated Confusion / Warning icon pops with a spring bounce.",
  "Transition: Swipe left wipe.",
  "SFX: Light paper rustle + soft pop.",
  "Scene: Close-up of a smartphone",
  "screen showing cluttered buy/sell buttons in bright daylight.",
  "Pop-up Icon: Animated Cross / No-Tips badge icon pops up cleanly.",
  "Transition: Quick push-in transition.",
  "SFX: UI tap click + crisp swoosh.",
  "Scene: Market chart line dropping sharply on a bright tablet screen.",
  "Pop-up Icon: Animated Falling Market / Red Graph icon pops up and shakes lightly.",
  "Transition: Diagonal slide transition.",
  "SFX: Quick descending whistle + whoosh.",
  "Scene: Person looking around at a",
  "bright office desk wondering what to do next.",
  "Pop-up Icon: Animated Hold or Exit split arrow icon pops up with a bounce.",
  "Transition: Fast spin-blur transition.",
  "SFX: Soft clock tick + air whoosh.",
  "Scene: Bright,",
  "welcoming modern advisory studio; confident advisor smiling with TradeSwift branding displayed cleanly.",
  "Pop-up Icon: Animated Badge / Authorized Partner seal icon pops up.",
  "Transition: Snap zoom transition.",
  "SFX: Bright uplifting chord + crisp pop.",
  "Scene: Clean visual of a vault/shield motif",
  "in bright daylight tones representing long-term trust since 2003."
].join("\n");

  it("keeps only the voiceover as spoken words (about 30 s, not 193 s)", () => {
    const { spoken, directions } = splitScriptDirections(BRIEF);
    expect(spoken.startsWith("Kya aap bhi YouTube videos")).toBe(true);
    expect(spoken).toContain("diye gaye link par click karein ya humein DM karein!");
    expect(spoken).not.toMatch(/Scene:|SFX:|Transition:|Pop-up Icon:|Visualize|Create a high-energy|voiceover script|bright daylight|investor watching/);
    expect(directions).toContain("Create a high-energy,");
    expect(directions).toContain("Scene: Bright modern desk; young Indian");
    expect(directions).toContain("in bright daylight tones representing long-term trust since 2003.");
    const words = spoken.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThan(200);
    expect(userScriptLines(BRIEF).join(" ")).not.toMatch(/Scene:|SFX:/);
  });

  it("works on the brief pasted as one paragraph", () => {
    const one = "Create a 30-second vertical video in 9:16. Avoid slow motion; keep every cut snappy. Speak in Hindi matching this voiceover script: Kya aap pareshan hain? Humse judiye aaj hi. Scene: Bright desk with a phone. SFX: Whoosh. Transition: Whip-pan right.";
    const { spoken, directions } = splitScriptDirections(one);
    expect(spoken).toBe("Kya aap pareshan hain? Humse judiye aaj hi.");
    expect(directions).toContain("SFX: Whoosh.");
  });

  it("leaves a normal script alone", () => {
    const plain = "Namaste dosto\naaj hum baat karenge granite ki\nMake your kitchen shine with our new stone.\nCall us today!";
    expect(splitScriptDirections(plain)).toEqual({ spoken: plain, directions: "" });
    expect(splitScriptDirections("Script:\nHello there. Visit us today!").directions).toBe("");
  });
});
