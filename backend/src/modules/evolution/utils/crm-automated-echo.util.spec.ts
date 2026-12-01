import { fromMeLooksLikeCrmAutomatedEcho } from './crm-automated-echo.util.js';

describe('fromMeLooksLikeCrmAutomatedEcho', () => {
  const holdingJson =
    '{"message":"Hi Aggarwal, I\'ve noted your request for marble. Chotu Ji from our team (WhatsApp: 917339822033) will connect with you shortly to help with the details."}';
  const holdingPlain =
    "Hi Aggarwal, I've noted your request for marble. Chotu Ji from our team (WhatsApp: 917339822033) will connect with you shortly to help with the details.";

  it('treats Evolution echo of a holding message as automated', () => {
    expect(fromMeLooksLikeCrmAutomatedEcho(holdingPlain, [holdingJson])).toBe(
      true,
    );
    expect(fromMeLooksLikeCrmAutomatedEcho(holdingJson, [holdingJson])).toBe(
      true,
    );
  });

  it('does not treat a real phone reply after holding as an echo', () => {
    const agentReply = `Hi Sir 👋
Thanks for your enquiry.
Aapki requirement thodi detail me bata denge?`;
    expect(fromMeLooksLikeCrmAutomatedEcho(agentReply, [holdingJson])).toBe(
      false,
    );
  });

  it('returns false when there is no recent automated outbound', () => {
    expect(fromMeLooksLikeCrmAutomatedEcho('Hi Sir', [])).toBe(false);
  });

  it('returns false for empty fromMe bodies', () => {
    expect(fromMeLooksLikeCrmAutomatedEcho('', [holdingJson])).toBe(false);
    expect(fromMeLooksLikeCrmAutomatedEcho('[Image]', [holdingJson])).toBe(
      false,
    );
  });
});
