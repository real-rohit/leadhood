import { bt, botLangName, runInBotLang } from './group-bot-lang.js';
import { shortQuestionText } from './group-action-flow.util.js';
import { GROUP_BOT_MESSAGES } from './i18n/group-bot.messages.js';

describe('group bot replies in the group language', () => {
  it('uses English outside a job', () => {
    expect(bt('gb.change.kept')).toBe('👍 OK, nothing changed.');
    expect(botLangName()).toBe('English');
  });

  it('writes the same reply in Hinglish and Hindi inside a job', () => {
    expect(runInBotLang('hinglish', () => bt('gb.change.kept'))).toBe('👍 Theek hai, kuch nahi badla.');
    expect(runInBotLang('hindi', () => bt('gb.change.kept'))).toBe('👍 ठीक है, कुछ नहीं बदला।');
  });

  it('puts the subject where each language wants it', () => {
    const ask = () => shortQuestionText('Rahul', 'EMG 2641', ['Thickness']);
    expect(ask()).toBe('Rahul, please send the thickness for EMG 2641');
    expect(runInBotLang('hinglish', ask)).toBe('Rahul ji, EMG 2641 ki thickness bata do');
    expect(runInBotLang('hindi', ask)).toBe('Rahul जी, EMG 2641 की thickness बताएँ');
  });

  it('keeps the language across awaits in one job', async () => {
    const out = await runInBotLang('hindi', async () => {
      await new Promise((r) => setTimeout(r, 1));
      return bt('gb.undo.form');
    });
    expect(out).toBe('↩️ आख़िरी फ़ॉर्म एंट्री हटा दी।');
  });

  it('has every reply in all three languages with the same placeholders', () => {
    const holes = (t: string) => (t.match(/\{\w+\}/g) || []).sort().join(',');
    for (const [key, m] of Object.entries(GROUP_BOT_MESSAGES)) {
      expect([key, !!m.english && !!m.hinglish && !!m.hindi]).toEqual([key, true]);
      expect([key, holes(m.hinglish)]).toEqual([key, holes(m.english)]);
      expect([key, holes(m.hindi)]).toEqual([key, holes(m.english)]);
    }
  });
});
