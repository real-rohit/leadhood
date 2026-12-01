/**
 * Words the studio agent's API sends that the chat shows: step labels (by `step.tool`), plan titles
 * (by `plan.kind`), system lines (by `message.kind`), plan card buttons and the default persona.
 * Contract: side-session note studio-agent.md. Every key starts with `webStudioAgentApi.`.
 * {language} is a language code the UI turns into a name; {title}/{what}/{tone} are filled as sent.
 */
import { m } from './m';

export const MESSAGES = m({
  // --- persona (default "Leadhood · Your AI Employee"; a custom name is shown as written) ---
  "webStudioAgentApi.persona.name": { english: "Leadhood · Your AI Employee", hinglish: "Leadhood · Aapka AI Employee", hindi: "Leadhood · आपका AI कर्मचारी" },
  "webStudioAgentApi.persona.role": { english: "Video director", hinglish: "Video director", hindi: "वीडियो डायरेक्टर" },
  "webStudioAgentApi.persona.bio": { english: "Your AI Employee in the Video Studio. Tell me what to change; I edit, show you the plan, and keep every version.", hinglish: "Video Studio mein aapka AI Employee. Bataiye kya badalna hai; main edit karta hoon, plan dikhata hoon, aur har version sambhal ke rakhta hoon.", hindi: "वीडियो स्टूडियो में आपका AI कर्मचारी। बताइए क्या बदलना है; मैं एडिट करता हूँ, प्लान दिखाता हूँ, और हर वर्ज़न संभाल कर रखता हूँ।" },
  "webStudioAgentApi.persona.greeting": { english: "Hi, I'm {name}. Tell me what to change: language, length, hook, a scene, the voice or the music.", hinglish: "Namaste, main {name} hoon. Bataiye kya badalna hai: language, length, hook, koi scene, awaaz ya music.", hindi: "नमस्ते, मैं {name} हूँ। बताइए क्या बदलना है: भाषा, लंबाई, हुक, कोई सीन, आवाज़ या संगीत।" },
  // --- steps (by step.tool) ---
  "webStudioAgentApi.step.studio_get_project": { english: "Reading the project", hinglish: "Project padh raha hoon", hindi: "प्रोजेक्ट पढ़ रहा हूँ" },
  "webStudioAgentApi.step.studio_estimate_cost": { english: "Checking the cost", hinglish: "Kharcha check kar raha hoon", hindi: "खर्च जाँच रहा हूँ" },
  "webStudioAgentApi.step.studio_write_script": { english: "Writing the script", hinglish: "Script likh raha hoon", hindi: "स्क्रिप्ट लिख रहा हूँ" },
  "webStudioAgentApi.step.studio_update_script": { english: "Saving the script", hinglish: "Script save kar raha hoon", hindi: "स्क्रिप्ट सेव कर रहा हूँ" },
  "webStudioAgentApi.step.studio_update_project": { english: "Updating the project", hinglish: "Project update kar raha hoon", hindi: "प्रोजेक्ट अपडेट कर रहा हूँ" },
  "webStudioAgentApi.step.studio_set_project_voice": { english: "Setting the voice", hinglish: "Awaaz set kar raha hoon", hindi: "आवाज़ सेट कर रहा हूँ" },
  "webStudioAgentApi.step.studio_set_project_avatar": { english: "Setting the avatar", hinglish: "Avatar set kar raha hoon", hindi: "अवतार सेट कर रहा हूँ" },
  "webStudioAgentApi.step.studio_set_project_build": { english: "Changing how the video is made", hinglish: "Video banane ka tareeka badal raha hoon", hindi: "वीडियो बनाने का तरीका बदल रहा हूँ" },
  "webStudioAgentApi.step.studio_update_timeline": { english: "Saving the edit", hinglish: "Edit save kar raha hoon", hindi: "एडिट सेव कर रहा हूँ" },
  "webStudioAgentApi.step.studio_swap_broll": { english: "Swapping the scene", hinglish: "Scene badal raha hoon", hindi: "सीन बदल रहा हूँ" },
  "webStudioAgentApi.step.studio_save_version": { english: "Saving a version", hinglish: "Version save kar raha hoon", hindi: "वर्ज़न सेव कर रहा हूँ" },
  "webStudioAgentApi.step.studio_restore_version": { english: "Restoring a version", hinglish: "Version wapas la raha hoon", hindi: "वर्ज़न वापस ला रहा हूँ" },
  "webStudioAgentApi.step.studio_process_project": { english: "Re-making the voice, captions and scenes", hinglish: "Awaaz, captions aur scenes dobara bana raha hoon", hindi: "आवाज़, कैप्शन और सीन फिर से बना रहा हूँ" },
  "webStudioAgentApi.step.studio_render_project": { english: "Rendering", hinglish: "Render kar raha hoon", hindi: "रेंडर कर रहा हूँ" },
  "webStudioAgentApi.step.studio_regenerate_broll": { english: "Making a new AI scene", hinglish: "Naya AI scene bana raha hoon", hindi: "नया AI सीन बना रहा हूँ" },
  "webStudioAgentApi.step.studio_generate_broll": { english: "Making the scene", hinglish: "Scene bana raha hoon", hindi: "सीन बना रहा हूँ" },
  "webStudioAgentApi.step.studio_make_avatar_clip": { english: "Making the avatar clip", hinglish: "Avatar clip bana raha hoon", hindi: "अवतार क्लिप बना रहा हूँ" },
  "webStudioAgentApi.step.studio_translate_video": { english: "Dubbing the video into {language}", hinglish: "Video ko {language} mein dub kar raha hoon", hindi: "वीडियो को {language} में डब कर रहा हूँ" },
  "webStudioAgentApi.step.studio_translate_quote": { english: "Pricing the {language} copy", hinglish: "{language} copy ka kharcha dekh raha hoon", hindi: "{language} कॉपी का खर्च देख रहा हूँ" },
  "webStudioAgentApi.step.studio_list_tts_voices": { english: "Looking at voices", hinglish: "Awaazein dekh raha hoon", hindi: "आवाज़ें देख रहा हूँ" },
  "webStudioAgentApi.step.studio_run_critic": { english: "Watching the video", hinglish: "Video dekh raha hoon", hindi: "वीडियो देख रहा हूँ" },
  "webStudioAgentApi.step.studio_run_qa": { english: "Checking the video", hinglish: "Video check kar raha hoon", hindi: "वीडियो जाँच रहा हूँ" },
  "webStudioAgentApi.step.agent_edit_script": { english: "Editing the script", hinglish: "Script edit kar raha hoon", hindi: "स्क्रिप्ट एडिट कर रहा हूँ" },
  "webStudioAgentApi.step.agent_edit_script.translate": { english: "Translating the script to {language}", hinglish: "Script ko {language} mein translate kar raha hoon", hindi: "स्क्रिप्ट का {language} में अनुवाद कर रहा हूँ" },
  "webStudioAgentApi.step.agent_match_voice": { english: "Picking a {language} voice", hinglish: "{language} awaaz chun raha hoon", hindi: "{language} आवाज़ चुन रहा हूँ" },
  "webStudioAgentApi.step.agent_fix_caption": { english: "Fixing the caption", hinglish: "Caption theek kar raha hoon", hindi: "कैप्शन ठीक कर रहा हूँ" },
  "webStudioAgentApi.step.agent_set_music": { english: "Changing the music", hinglish: "Music badal raha hoon", hindi: "संगीत बदल रहा हूँ" },
  "webStudioAgentApi.step.agent_inspect_scene": { english: "Looking at the scene", hinglish: "Scene dekh raha hoon", hindi: "सीन देख रहा हूँ" },
  "webStudioAgentApi.step.agent_propose_plan": { english: "Preparing the plan", hinglish: "Plan bana raha hoon", hindi: "प्लान बना रहा हूँ" },
  "webStudioAgentApi.step.agent_show_choices": { english: "Showing the options", hinglish: "Options dikha raha hoon", hindi: "विकल्प दिखा रहा हूँ" },
  "webStudioAgentApi.step.agent_undo": { english: "Undoing the last change", hinglish: "Pichla badlav hata raha hoon", hindi: "पिछला बदलाव हटा रहा हूँ" },
  "webStudioAgentApi.step.working": { english: "Working on it", hinglish: "Kaam chal raha hai", hindi: "काम चल रहा है" },
  "webStudioAgentApi.step.waiting": { english: "Waiting for your OK", hinglish: "Aapke OK ka intezaar", hindi: "आपकी मंज़ूरी का इंतज़ार" },
  // --- plans (by plan.kind) ---
  "webStudioAgentApi.plan.language": { english: "Make it {language}: script, captions and voice, then re-render", hinglish: "{language} mein banao: script, captions aur awaaz, phir dobara render", hindi: "{language} में बनाएँ: स्क्रिप्ट, कैप्शन और आवाज़, फिर दोबारा रेंडर" },
  "webStudioAgentApi.plan.shorten": { english: "Shorten the script and re-make the video", hinglish: "Script chhoti karke video dobara banao", hindi: "स्क्रिप्ट छोटी करके वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.lengthen": { english: "Lengthen the script and re-make the video", hinglish: "Script lambi karke video dobara banao", hindi: "स्क्रिप्ट लंबी करके वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.hook": { english: "Write a stronger hook and re-make the video", hinglish: "Behtar hook likhkar video dobara banao", hindi: "बेहतर हुक लिखकर वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.cta": { english: "Write a new call to action and re-make the video", hinglish: "Naya call to action likhkar video dobara banao", hindi: "नया कॉल टू एक्शन लिखकर वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.tone": { english: "Change the tone and re-make the video", hinglish: "Tone badalkar video dobara banao", hindi: "टोन बदलकर वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.render_final": { english: "Render the final 1080p video", hinglish: "Final 1080p video render karo", hindi: "फ़ाइनल 1080p वीडियो रेंडर करें" },
  "webStudioAgentApi.plan.make_video": { english: "Make the video from the new script", hinglish: "Nayi script se video banao", hindi: "नई स्क्रिप्ट से वीडियो बनाएँ" },
  "webStudioAgentApi.plan.remake": { english: "Re-make the video with the change", hinglish: "Badlav ke saath video dobara banao", hindi: "बदलाव के साथ वीडियो फिर से बनाएँ" },
  "webStudioAgentApi.plan.custom": { english: "Plan", hinglish: "Plan", hindi: "प्लान" },
  "webStudioAgentApi.plan.cost": { english: "{credits} credits", hinglish: "{credits} credits", hindi: "{credits} क्रेडिट" },
  "webStudioAgentApi.plan.free": { english: "No AI credits", hinglish: "Koi AI credit nahi", hindi: "कोई AI क्रेडिट नहीं" },
  "webStudioAgentApi.plan.dryRun": { english: "Test mode: nothing is really spent", hinglish: "Test mode: asal mein kuch kharch nahi hota", hindi: "टेस्ट मोड: असल में कुछ खर्च नहीं होता" },
  "webStudioAgentApi.plan.confirm": { english: "Confirm", hinglish: "Confirm karein", hindi: "पुष्टि करें" },
  "webStudioAgentApi.plan.cancel": { english: "Cancel", hinglish: "Cancel", hindi: "रद्द करें" },
  "webStudioAgentApi.plan.confirmed": { english: "Confirmed", hinglish: "Confirm ho gaya", hindi: "पुष्टि हो गई" },
  "webStudioAgentApi.plan.cancelled": { english: "Cancelled", hinglish: "Cancel ho gaya", hindi: "रद्द हो गया" },
  "webStudioAgentApi.plan.expired": { english: "No longer open", hinglish: "Ab khula nahi hai", hindi: "अब खुला नहीं है" },
  // --- system lines (by message.kind) ---
  "webStudioAgentApi.system.recreated": { english: "Recreated from \"{title}\" with the new studio.", hinglish: "\"{title}\" ko naye studio ke saath dobara banaya.", hindi: "\"{title}\" को नए स्टूडियो के साथ फिर से बनाया।" },
  "webStudioAgentApi.system.undone": { english: "Undid: {what}", hinglish: "Undo kiya: {what}", hindi: "वापस किया: {what}" },
  // --- scoped asks ---
  "webStudioAgentApi.focus.about": { english: "About: {label}", hinglish: "Iske baare mein: {label}", hindi: "इसके बारे में: {label}" },
  "webStudioAgentApi.focus.changed": { english: "{label} changed", hinglish: "{label} badal gaya", hindi: "{label} बदल गया" },
  "webStudioAgentApi.step.agent_edit_line": { english: "Editing the line", hinglish: "Line edit kar raha hoon", hindi: "लाइन एडिट कर रहा हूँ" },
  "webStudioAgentApi.form.fillByChat": { english: "Tell {name} what to fill", hinglish: "{name} ko bataiye kya bharna hai", hindi: "{name} को बताइए क्या भरना है" },
  // --- actions ---
  "webStudioAgentApi.action.undo": { english: "Undo last change", hinglish: "Pichla badlav undo karo", hindi: "पिछला बदलाव वापस करें" },
  "webStudioAgentApi.action.recreate": { english: "Recreate with the new studio", hinglish: "Naye studio ke saath dobara banao", hindi: "नए स्टूडियो के साथ फिर से बनाएँ" },
  "webStudioAgentApi.action.versionSaved": { english: "Saved as v{n}", hinglish: "v{n} ke roop mein save hua", hindi: "v{n} के रूप में सेव हुआ" },
});
