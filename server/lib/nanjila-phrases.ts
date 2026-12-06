/**
 * Nanjila's fixed phrases — spoken often, so their audio is generated ONCE
 * and cached permanently (pinned) by server/lib/nanjila-voice.ts.
 *
 * Keep these free of prices, counts and dates: cached audio would keep saying
 * an old figure after it changes. Anything that changes belongs in a live AI
 * reply instead.
 */
export const NANJILA_PHRASES = {
  welcome_first:
    "Hello, and welcome to WorkAbroad Hub! I'm Nanjila, your career assistant. 😊\n\nI can help you find overseas jobs, check whether a recruitment agency is licensed, improve your CV, and screen visas and job offers before you pay anyone.\n\nYou can talk to me with your voice — just tap Talk to Nanjila — or type your question below. I'm here for you!",
  welcome_returning:
    "Welcome back! It's Nanjila. 😊\n\nWhat shall we work on today? Jobs abroad, your CV, or checking an agency, a visa or a job offer? Talk to me or type — I'm listening.",
  intro_jobs:
    "Let's find you a job abroad. 🌍\n\nTell me which country you're aiming for and what work you do, and I'll point you to verified job portals for it. You always apply directly to the employer, and never pay a recruitment fee before checking the agency's licence.",
  intro_cv:
    "Let's get your CV ready. 📄\n\nStart with our free ATS CV check to see your score and exactly what to fix. If you'd like us to improve it, we can revamp your CV, or write a CV and cover letter from scratch. You can also upload your CV here with the paperclip and I'll review it.",
  intro_visa:
    "Let's check that visa. 🛂\n\nOur visa screening looks at the dates and details on the document and gives you the official link to confirm it with the issuing authority. Tell me which country issued it, or open the visa check tool.",
  intro_offer:
    "Got a job offer? Let's check it before you sign or pay anything. ✉️\n\nOur offer-letter screening flags warning signs such as a sender email that doesn't match the company, a missing signatory, or any request for money. Tell me about the offer, or open the offer-letter check tool.",
} as const;

export type NanjilaPhraseKey = keyof typeof NANJILA_PHRASES;
export const INTRO_KEYS = ["jobs", "cv", "visa", "offer"] as const;
export type IntroKey = typeof INTRO_KEYS[number];

export function isPhraseKey(k: unknown): k is NanjilaPhraseKey {
  return typeof k === "string" && Object.prototype.hasOwnProperty.call(NANJILA_PHRASES, k);
}
