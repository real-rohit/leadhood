'use client';

/**
 * Every sound of the AI Agent on the web goes through this file (WebAudio, no audio files).
 *
 * Owner rule: alerts, nudges and suggestions NEVER make a sound. Only two things do:
 *  - the mic's start / end earcon (the member's own tap on the mic), and
 *  - a soft tap sound on the member's own Save outcome / Confirm / Done / Send, and only when
 *    their Sounds switch (`aiAgentSounds`) is on. Call `tapSound()` inside the click or key
 *    handler itself, never after an await and never from a socket or push event.
 */

let soundsOn = false;

/** The member's Sounds switch (`aiAgentSounds`), set by the dashboard layout. Off until known. */
export function setSoundsEnabled(on: boolean) {
  soundsOn = on;
}

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) ctx = new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(ac: AudioContext, freq: number, start: number, length: number, volume: number, type: OscillatorType) {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

/** Unlock audio on a user gesture (browsers block sound until one happens). */
export function primeSounds() {
  audio();
}

/** True only while the browser still counts a tap / key press of the member as "just happened". */
function ownTap(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return ua ? ua.isActive : true;
}

/**
 * Soft sound for the member's own tap: 'commit' (Send, Save outcome, Confirm) or 'done' (Done).
 * Silent unless the Sounds switch is on and a tap of theirs is in progress.
 */
export function tapSound(kind: 'commit' | 'done' = 'commit') {
  if (!soundsOn || typeof navigator === 'undefined' || !ownTap()) return;
  const ac = audio();
  if (!ac) return;
  const now = ac.currentTime + 0.01;
  if (kind === 'done') {
    tone(ac, 660, now, 0.07, 0.04, 'sine');
    tone(ac, 880, now + 0.06, 0.1, 0.04, 'sine');
  } else {
    tone(ac, 740, now, 0.08, 0.035, 'sine');
  }
}

/** Short earcon when listening starts (rising) or ends (falling). */
export function playEarcon(kind: 'start' | 'end') {
  const ac = audio();
  if (!ac) return;
  const now = ac.currentTime + 0.01;
  if (kind === 'start') {
    tone(ac, 660, now, 0.09, 0.07, 'sine');
    tone(ac, 990, now + 0.08, 0.12, 0.07, 'sine');
  } else {
    tone(ac, 880, now, 0.09, 0.05, 'sine');
    tone(ac, 587, now + 0.08, 0.12, 0.05, 'sine');
  }
}
