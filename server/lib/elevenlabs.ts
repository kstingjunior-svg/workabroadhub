/**
 * WhatsApp voice notes — thin wrapper over Nanjila's central voice
 * (server/lib/nanjila-voice.ts) so WhatsApp uses the SAME voice, model and
 * settings as the website, with the same cache, limits and monitoring.
 *
 * 2026-12-06: removed the hard-coded fallback voice ("Lily") and the separate
 * model/settings that lived here — Nanjila has exactly one voice, configured
 * by NANJIRA_VOICE_ID. If voice is unavailable this throws and callers fall
 * back to text.
 */
import fs from "fs";
import path from "path";
import { synthesizeToBuffer } from "./nanjila-voice";

/**
 * Converts text → MP3 file in /tmp (served at /audio/:file for Twilio media).
 * Returns the filename. Auto-deletes after 5 minutes.
 */
export async function generateVoiceFile(text: string): Promise<string> {
  const audio = await synthesizeToBuffer(text, "whatsapp");
  const filename = `wa_voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp3`;
  const filepath = path.join("/tmp", filename);
  await fs.promises.writeFile(filepath, audio);
  setTimeout(() => fs.unlink(filepath, () => {}), 5 * 60 * 1000);
  return filename;
}
