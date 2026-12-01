/** Phone app text for the Video Studio recorder (teleprompter, takes, review, upload). Every key starts with `mobileStudioRecorder.`. */
import { m } from './m';

export const MESSAGES = m({
  // ── Screen and camera ──
  "mobileStudioRecorder.title": { english: "Video Studio", hinglish: "Video Studio", hindi: "वीडियो स्टूडियो" },
  "mobileStudioRecorder.opening": { english: "Starting the camera…", hinglish: "Camera chalu ho raha hai…", hindi: "कैमरा चालू हो रहा है…" },
  "mobileStudioRecorder.cameraError": { english: "Could not open the camera. Allow camera and microphone access, then try again.", hinglish: "Camera nahi khula. Camera aur mic ki permission do, phir try karo.", hindi: "कैमरा नहीं खुला। कैमरा और माइक की अनुमति दें, फिर कोशिश करें।" },
  "mobileStudioRecorder.retry": { english: "Try again", hinglish: "Phir try karo", hindi: "फिर कोशिश करें" },
  "mobileStudioRecorder.close": { english: "Close", hinglish: "Band karo", hindi: "बंद करें" },
  "mobileStudioRecorder.emptyScript": { english: "No script yet. Write the script first.", hinglish: "Abhi script nahi hai. Pehle script likho.", hindi: "अभी स्क्रिप्ट नहीं है। पहले स्क्रिप्ट लिखें।" },
  "mobileStudioRecorder.tapLineHint": { english: "Tap a line to start from it", hinglish: "Jis line se shuru karna hai us par tap karo", hindi: "जिस पंक्ति से शुरू करना है उस पर टैप करें" },
  "mobileStudioRecorder.scriptEnd": { english: "End of script. Tap Stop when you finish.", hinglish: "Script khatam. Ho jaye to Stop dabao.", hindi: "स्क्रिप्ट समाप्त। पूरा होने पर रोकें दबाएँ।" },
  "mobileStudioRecorder.framedOk": { english: "Framing looks good", hinglish: "Frame sahi hai", hindi: "फ़्रेम सही है" },

  // ── Recording ──
  "mobileStudioRecorder.record": { english: "Record", hinglish: "Record karo", hindi: "रिकॉर्ड करें" },
  "mobileStudioRecorder.recordTake": { english: "Record take {n}", hinglish: "Take {n} record karo", hindi: "टेक {n} रिकॉर्ड करें" },
  "mobileStudioRecorder.stop": { english: "Stop", hinglish: "Roko", hindi: "रोकें" },
  "mobileStudioRecorder.pause": { english: "Pause", hinglish: "Pause karo", hindi: "रोकें (कुछ देर)" },
  "mobileStudioRecorder.resume": { english: "Resume", hinglish: "Phir shuru karo", hindi: "फिर शुरू करें" },
  "mobileStudioRecorder.cancel": { english: "Cancel", hinglish: "Cancel", hindi: "रद्द करें" },
  "mobileStudioRecorder.rec": { english: "REC", hinglish: "REC", hindi: "रिकॉर्डिंग" },
  "mobileStudioRecorder.paused": { english: "Paused", hinglish: "Ruka hua", hindi: "रुका हुआ" },
  "mobileStudioRecorder.takeLabel": { english: "Take {n}", hinglish: "Take {n}", hindi: "टेक {n}" },
  "mobileStudioRecorder.takesKept": { english: "{n} of {max} takes kept", hinglish: "{max} mein se {n} takes rakhe", hindi: "{max} में से {n} टेक रखे" },
  "mobileStudioRecorder.maxTakes": { english: "You have {max} takes. Remove one to record again.", hinglish: "{max} takes ho gaye. Naya record karne ke liye ek hatao.", hindi: "{max} टेक हो गए। फिर रिकॉर्ड करने के लिए एक हटाएँ।" },
  "mobileStudioRecorder.removeTake": { english: "Remove take {n}", hinglish: "Take {n} hatao", hindi: "टेक {n} हटाएँ" },

  // ── Review ──
  "mobileStudioRecorder.reviewTitle": { english: "Review take {n}", hinglish: "Take {n} dekho", hindi: "टेक {n} देखें" },
  "mobileStudioRecorder.play": { english: "Play", hinglish: "Chalao", hindi: "चलाएँ" },
  "mobileStudioRecorder.keep": { english: "Keep", hinglish: "Rakho", hindi: "रखें" },
  "mobileStudioRecorder.redo": { english: "Redo", hinglish: "Phir se karo", hindi: "फिर से करें" },
  "mobileStudioRecorder.discard": { english: "Discard", hinglish: "Hatao", hindi: "हटाएँ" },
  "mobileStudioRecorder.lineMarks": { english: "{n} line marks", hinglish: "{n} line marks", hindi: "{n} पंक्ति चिह्न" },
  "mobileStudioRecorder.playbackError": { english: "Could not play this take.", hinglish: "Yeh take chal nahi paya.", hindi: "यह टेक नहीं चल पाया।" },

  // ── Upload ──
  "mobileStudioRecorder.finish": { english: "Use these takes", hinglish: "Yeh takes use karo", hindi: "ये टेक इस्तेमाल करें" },
  "mobileStudioRecorder.uploading": { english: "Uploading takes…", hinglish: "Takes upload ho rahe hain…", hindi: "टेक अपलोड हो रहे हैं…" },
  "mobileStudioRecorder.uploadTake": { english: "Take {n}: {pct}%", hinglish: "Take {n}: {pct}%", hindi: "टेक {n}: {pct}%" },
  "mobileStudioRecorder.uploadFailed": { english: "Upload stopped. Check the internet and continue. It picks up where it stopped.", hinglish: "Upload ruk gaya. Internet check karke continue karo. Jahan ruka tha wahin se chalega.", hindi: "अपलोड रुक गया। इंटरनेट जाँचकर जारी रखें। जहाँ रुका था वहीं से चलेगा।" },
  "mobileStudioRecorder.continueUpload": { english: "Continue upload", hinglish: "Upload continue karo", hindi: "अपलोड जारी रखें" },
  "mobileStudioRecorder.uploaded": { english: "Takes uploaded", hinglish: "Takes upload ho gaye", hindi: "टेक अपलोड हो गए" },

  // ── Prompter settings ──
  "mobileStudioRecorder.settings": { english: "Prompter settings", hinglish: "Prompter settings", hindi: "प्रॉम्प्टर सेटिंग्स" },
  "mobileStudioRecorder.speed": { english: "Speed", hinglish: "Speed", hindi: "गति" },
  "mobileStudioRecorder.speedValue": { english: "{n} words a minute", hinglish: "{n} shabd ek minute mein", hindi: "{n} शब्द प्रति मिनट" },
  "mobileStudioRecorder.fontSize": { english: "Text size", hinglish: "Text ka size", hindi: "अक्षर का आकार" },
  "mobileStudioRecorder.countdown": { english: "Countdown", hinglish: "Countdown", hindi: "उलटी गिनती" },
  "mobileStudioRecorder.countdownOff": { english: "Off", hinglish: "Band", hindi: "बंद" },
  "mobileStudioRecorder.countdownSeconds": { english: "{n} s", hinglish: "{n} sec", hindi: "{n} से." },
  "mobileStudioRecorder.voiceFollow": { english: "Follow my voice", hinglish: "Meri awaaz ke saath chalo", hindi: "मेरी आवाज़ के साथ चलें" },
  "mobileStudioRecorder.voiceFollowHelp": { english: "The script scrolls as you speak. Turn it off for a fixed speed.", hinglish: "Aap bolte jaoge, script chalti jayegi. Fixed speed ke liye band karo.", hindi: "आप बोलेंगे तो स्क्रिप्ट आगे बढ़ेगी। तय गति के लिए बंद करें।" },
  "mobileStudioRecorder.voiceUnavailable": { english: "Voice follow is not available on this phone. The script scrolls at a fixed speed.", hinglish: "Is phone par awaaz follow nahi chalta. Script fixed speed se chalegi.", hindi: "इस फ़ोन पर आवाज़ के साथ चलना उपलब्ध नहीं है। स्क्रिप्ट तय गति से चलेगी।" },

  // ── Leaving ──
  "mobileStudioRecorder.leaveTitle": { english: "Leave the studio?", hinglish: "Studio chhodna hai?", hindi: "स्टूडियो छोड़ें?" },
  "mobileStudioRecorder.leaveBody": { english: "Takes that are not uploaded will be lost.", hinglish: "Jo takes upload nahi hue, woh chale jayenge.", hindi: "जो टेक अपलोड नहीं हुए, वे हट जाएँगे।" },
  "mobileStudioRecorder.leave": { english: "Leave", hinglish: "Chhodo", hindi: "छोड़ें" },
  "mobileStudioRecorder.stay": { english: "Stay", hinglish: "Ruko", hindi: "रुकें" },

  // ── Framing, light and noise hints ──
  "mobileStudioRecorder.hint.noFace": { english: "Move into the frame", hinglish: "Frame ke andar aao", hindi: "फ़्रेम के अंदर आएँ" },
  "mobileStudioRecorder.hint.manyFaces": { english: "Only one person in the frame", hinglish: "Frame mein sirf ek insaan", hindi: "फ़्रेम में केवल एक व्यक्ति" },
  "mobileStudioRecorder.hint.moveLeft": { english: "Move a little to your left", hinglish: "Thoda apne left jao", hindi: "थोड़ा अपनी बाईं ओर जाएँ" },
  "mobileStudioRecorder.hint.moveRight": { english: "Move a little to your right", hinglish: "Thoda apne right jao", hindi: "थोड़ा अपनी दाईं ओर जाएँ" },
  "mobileStudioRecorder.hint.moveCloser": { english: "Come a little closer", hinglish: "Thoda paas aao", hindi: "थोड़ा पास आएँ" },
  "mobileStudioRecorder.hint.moveBack": { english: "Move back a little", hinglish: "Thoda peeche jao", hindi: "थोड़ा पीछे जाएँ" },
  "mobileStudioRecorder.hint.raisePhone": { english: "Raise the phone to eye level", hinglish: "Phone aankhon ki height tak upar karo", hindi: "फ़ोन को आँखों की ऊँचाई तक उठाएँ" },
  "mobileStudioRecorder.hint.lowerPhone": { english: "Lower the phone a little", hinglish: "Phone thoda neeche karo", hindi: "फ़ोन थोड़ा नीचे करें" },
  "mobileStudioRecorder.hint.lookAtCamera": { english: "Look at the camera", hinglish: "Camera ki taraf dekho", hindi: "कैमरे की ओर देखें" },
  "mobileStudioRecorder.hint.tooDark": { english: "Too dark. Face a window or a light.", hinglish: "Bahut andhera hai. Khidki ya light ki taraf face karo.", hindi: "बहुत अँधेरा है। खिड़की या रोशनी की ओर मुँह करें।" },
  "mobileStudioRecorder.hint.tooBright": { english: "Too bright. Move out of direct light.", hinglish: "Bahut roshni hai. Seedhi light se hato.", hindi: "बहुत तेज़ रोशनी है। सीधी रोशनी से हटें।" },
  "mobileStudioRecorder.hint.noisy": { english: "It is noisy here. Find a quieter spot.", hinglish: "Yahan shor hai. Shaant jagah dhundo.", hindi: "यहाँ शोर है। शांत जगह खोजें।" },
});
