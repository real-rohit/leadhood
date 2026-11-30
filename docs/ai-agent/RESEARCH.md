# AI Agent — research notes (2 Nov 2026)

What the best AI CRM agents do (Agentforce, HubSpot Breeze, Freddy, Zia, Attio/Day.ai/Lightfield) and what
we copy cheaply with rules + gemini-3.1-flash-lite:
1. Rule-scored work queue with a one-line "why now" per lead; opening briefing ends with top 3.
2. Deal health tags (Hot / At risk / Gone cold) from simple signals; promise tracking.
3. Pre-call card in the call popup; call outcome in one voice line → stage + follow-up + note, one confirm.
4. Draft-then-send WhatsApp with matching products; best time to contact; end-of-day recap.

Voice: 4 orb states, live partial transcript, earcons, barge-in by tap (stop TTS), never listen while speaking,
hands-free stops after 2 silent turns, restart STT max 2 times on no-match, long lists → count + first item.
Web Speech: Chrome server-based, Firefox none, Safari webkit-prefixed. Android: speech_to_text 7.5.0 needs
RecognitionService + TTS_SERVICE <queries>; short phrases only; phones without Google app have no recognizer.

Nudges: batch normal items 3×/day (10/14/18); push immediately only urgent; daily alarm cap; quiet hours instead
of an all-off switch; tell the member before escalating to the manager. Streaks: light, working days, freezes.

Flash-Lite tool calling: 10–20 tools per turn, enums, "when to use / when not", IDs injected from context,
server rejects unknown IDs once, few-shot examples, confirm any send/stage change that wasn't asked for.
Sources: salesforce.com latest release, Freshworks Freddy deal insights, Zoho NBX, Google conversation design,
Gemini function-calling docs, MDN SpeechRecognition, pub.dev speech_to_text / flutter_tts, Fitz et al. 2019.
