/**
 * Which language a member wrote in. Kept out of assistant-agent.service so services the MCP
 * executor loads (AI employees) can use it without importing the agent (that import loop left
 * McpExecutorService undefined at boot, 2026-11-10).
 */
import type { AssistantLanguage } from './assistant.types.js';

const HINGLISH_WORDS =
  /\b(hai|hain|karo|kar|kya|kyu|kyun|nahi|nahin|bhejo|bhej|aaj|kal|ko|ka|ki|ke|mujhe|mera|meri|unko|usko|isko|wala|wali|dikhao|batao|bolo|chahiye|abhi|sab|kitna|kaise|jaldi|agla|pehle|baad|hua|hui|tha|thi|ho|hoga|hogi|jayega|jayegi|gaya|gayi|raha|rahi|rahe|tak|subah|shaam|aur|bhi|toh|yeh|woh|aap|hum|apna|kuch|koi|bahut|accha|acha|theek|thik|haan|lekin|liye|wapas|kab|kahan|kyon|mein|se)\b/gi;

/** The language the member just wrote in: Devanagari → hindi, Roman Hindi words → hinglish, else null. */
export function writtenLanguage(text: string): AssistantLanguage | null {
  if (/[\u0900-\u097F]/.test(text)) return 'hindi';
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const hits = (text.match(HINGLISH_WORDS) || []).length;
  if (hits >= 2 || (hits >= 1 && words <= 4)) return 'hinglish';
  return null;
}
