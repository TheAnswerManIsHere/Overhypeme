/**
 * @purpose The one source of the site's voice lines (Phase 17, increment 2; David's Q11: 3, Q12, Q13: 2, Q41): every empty state, dead end, sign-in wall and small success pop-up a member reads, each declared either rotating (David's chosen lines, from Issue #1566's voice-library comment) or plain (exactly one line). Where something is at stake — an error, money, deletion, a report — a message is plain by type, so a rotating one cannot be written. A rotating message picks a line per appearance and never shows the same line twice running in a browser session.
 * @subsystem frontend-shell
 */
import { useState } from "react";
import { HYPIUM } from "@/lib/creditWord";

/** Where a message may rotate (Q13: 2): nothing is at stake. */
export type RotatingCategory = "empty" | "deadEnd" | "wall" | "popup";
/** Where something is at stake (Q11: 3): one plain line, always. */
export type PlainCategory = "error" | "money" | "deletion" | "report";

export type VoiceMessage =
  | { readonly category: RotatingCategory; readonly rotating: true; readonly lines: readonly string[] }
  | { readonly category: RotatingCategory | PlainCategory; readonly rotating: false; readonly lines: readonly [string] };

/** A rotating message. The category type admits no at-stake category. */
function rotating(category: RotatingCategory, lines: readonly string[]): VoiceMessage {
  return { category, rotating: true, lines };
}

/** A plain message: one line, any category. */
function plain(category: RotatingCategory | PlainCategory, line: string): VoiceMessage {
  return { category, rotating: false, lines: [line] };
}

/**
 * The messages, keyed. Lines are transcribed from Issue #1566's voice-library comment; a message David has
 * not chosen lines for is plain (the plan's Q13 consequence). `{name}` and `{handle}` are filled by `fill`.
 */
export const VOICE = {
  // ── Dead ends ────────────────────────────────────────────────────────────────
  notFound: rotating("deadEnd", [
    "This page does not exist. You have been to places that don't exist before. This isn't one of them.",
    "You hit this link so hard the page left. It's not coming back.",
    "No page here. Given a paperclip and ninety seconds you could build one. Or take the shortcut.",
    "There is nothing at this address. You were not lost. The map was wrong.",
    "This page was last seen leaving quickly when it heard you were coming.",
    "Nothing here. Even you can't find what was never made. Yet.",
  ]),
  /** An Overhype its own maker deleted (Q19: 1 — never a takedown, which is plain). */
  overhypeGone: rotating("deadEnd", [
    "This Overhype is gone. It did not go quietly.",
    "This Overhype is gone. The fact that made it is still standing.",
    "This Overhype is gone. You can make a better one. You were going to anyway.",
    "This Overhype has left. Legends move on. So do their Overhypes.",
    "This Overhype is gone. Nothing lasts, except you.",
  ]),
  creatorNotFound: rotating("deadEnd", [
    "There's no creator page at @{handle}. Check the spelling. Even legends mistype.",
    "There's no creator page at @{handle}. The name may have changed, or the link is missing a letter.",
    "There's no creator page at @{handle}.",
  ]),

  // ── Empty states ─────────────────────────────────────────────────────────────
  libraryNoOverhypes: rotating("empty", [
    "Nothing here yet. Legends are rarely early. They are simply on time.",
    "An empty gallery. Every great collection began with one piece and a good eye.",
    "No Overhypes yet. The world has been patient. It won't mind waiting a little longer.",
    "Nothing made. Nothing wasted, either. You only do things properly.",
    "This shelf has been kept clear for you. Only you can fill it with greatness.",
  ]),
  libraryNoAiImages: rotating("empty", [
    "No AI Images yet. The artist is ready when you are.",
    "No AI Images yet. Your portrait has not been attempted. It will take courage.",
    "No AI Images yet. Pick a fact and a photo. You bring the legend.",
    "No AI Images yet. Every fact here is waiting to see your face.",
    "No AI Images yet. The first one is free. The legend was always yours.",
  ]),
  libraryNoLiked: rotating("empty", [
    "No liked facts. You have high standards.",
    "No liked facts yet. Your approval is not given lightly. It shouldn't be.",
    "Nothing liked yet. The facts are doing their best to impress you.",
    "No liked facts. Somewhere a fact is training to be worthy.",
    "No liked facts yet. A discerning eye takes its time.",
  ]),
  libraryNoPhotos: rotating("empty", [
    "No photos yet. Every legend needs a face. Yours will do nicely.",
    "No photos yet. Upload one and the facts finally have someone to be about.",
    "No photos yet. The camera has been waiting for its moment.",
    "No photos yet. One good photo and everything here changes.",
  ]),
  libraryNoSubmittedFacts: rotating("empty", [
    "No facts submitted yet. You've been keeping the best ones to yourself.",
    "No facts submitted yet. The record is missing your chapter.",
    "No facts submitted yet. Write one. We'll make it work for everyone.",
    "Nothing submitted yet. Great claims start with someone bold enough to make them.",
  ]),
  libraryNoHistory: rotating("empty", [
    "No search history. You already know where everything is.",
    "No searches yet. You haven't needed to ask.",
    "No search history. The questions are still ahead of you.",
    "No search history. Curiosity is a weapon. Yours is still holstered.",
  ]),
  recentlyDeletedEmpty: rotating("empty", [
    "Nothing deleted. You don't make mistakes. You make drafts.",
    "Nothing here. Everything you made, you meant.",
    "Nothing recently deleted. No regrets, as usual.",
    "Empty. You leave no evidence.",
  ]),
  searchNoMatches: rotating("empty", [
    "Nothing matches. Either it doesn't exist, or you're the first to think of it. We suspect the second.",
    "No results. You have outpaced the database. It happens to you a lot.",
    "Nothing found. A rare thing, a question only you could ask.",
    "The search came back empty-handed and slightly embarrassed.",
    "No match. Some ideas arrive before their time. Yours usually do.",
  ]),
  noComments: rotating("empty", [
    "No one has spoken. The room is waiting for someone worth hearing.",
    "No comments yet. The first word is yours. It usually is.",
    "Quiet in here. Say something worth quoting.",
    "No comments yet. Set the standard. Others will try to meet it.",
    "Nobody has said a thing. They were waiting for you to go first.",
  ]),
  activityEmpty: rotating("empty", [
    "No activity yet. The calm before you.",
    "No activity yet. History is waiting for you to start it.",
    "No activity yet. Nothing to report. That changes the moment you do something.",
    "No activity yet. Make an Overhype, submit a fact, and this page starts keeping up with you.",
    "No activity yet. All quiet. It won't last. It never does around you.",
  ]),
  factNoOverhypeOfYours: rotating("empty", [
    "You haven't made one yet. This fact has been waiting for the right face.",
    "You haven't made one yet. The others did their best. Show them how it's done.",
    "Nothing of yours here yet. One photo fixes that.",
    "You haven't made one yet. The fact is ready. It was born ready; so were you.",
  ]),
  factNoOverhypesAtAll: rotating("empty", [
    "No Overhypes of this fact yet. Someone has to go first. It may as well be the best.",
    "No Overhypes yet. This fact has never been done justice. Until now.",
    "No Overhypes of this fact yet. First place is still open.",
    "Untouched. Be the original. Everyone after you is a tribute.",
  ]),
  creatorNothingPublic: rotating("empty", [
    "Nothing public here yet. Some legends work in private.",
    "Nothing public here yet. The best work is still in the workshop.",
    "Nothing public here yet. Give it time. Greatness keeps its own schedule.",
    "Nothing to see yet. Check back. It will be worth it.",
  ]),
  builderNoPhotos: rotating("empty", [
    "No photos yet. Upload one. The fact needs a star.",
    "No photos yet. Bring a face worthy of the caption.",
    "No photos yet. One upload and you're in the picture.",
  ]),
  builderNoAiImage: rotating("empty", [
    "You haven't Overhyped this fact yet. It deserves the full treatment.",
    "You haven't Overhyped this fact yet. Words are good. A picture is proof.",
    "No AI Image of this fact yet. See what it looks like when you actually do it.",
  ]),
  /** "Your first Overhype is on us." is David's line only for an account that still has its free AI Image, which this list cannot see; it is left out. */
  creditsNoHistory: rotating("empty", [
    `No ${HYPIUM} changes yet. A clean ledger. It won't stay that way.`,
    `No ${HYPIUM} changes yet.`,
  ]),
  hashtagNoFacts: rotating("empty", [
    "No facts under this hashtag yet. An open field. You know what to do.",
    "No facts here yet. Write the first one and own the category.",
    "No facts under this hashtag yet. Nobody has dared. Yet.",
  ]),

  // ── Sign-in walls ────────────────────────────────────────────────────────────
  wallProfile: rotating("wall", [
    "Sign in to see your profile. We'd know you anywhere, but rules are rules.",
    "Sign in to see your profile. It's the one page that's all about you. Officially.",
    "Sign in to see your profile. Your name, your face, your legend, in one place.",
    "Sign in to see your profile. We kept it exactly as you left it.",
  ]),
  wallActivity: rotating("wall", [
    "Sign in to see your activity. A lot happens around you.",
    "Sign in to see your activity. Someone has to keep track of it all.",
    "Sign in to see your activity. The record of everything you've set in motion.",
  ]),
  wallSubmit: rotating("wall", [
    "Sign in to submit a fact. A legend should be signed by its author.",
    "Sign in to submit a fact. The world should know who it's dealing with.",
    "Sign in to submit a fact. We'll make it work for everyone; the credit stays yours.",
    "Sign in to submit a fact. Great claims need a name behind them.",
  ]),
  wallLibrary: rotating("wall", [
    "Your library is waiting. It only opens for you.",
    "Everything you make lives here. First, we need to know it's you.",
    "This room is yours. Sign in and it will remember everything.",
    "A collection needs a collector. Sign in and start yours.",
    "We keep your work under lock. You are the key. Naturally.",
  ]),
  wallComment: rotating("wall", [
    "Sign in to comment. A voice like yours should have a name on it.",
    "Sign in to comment. The room wants to know who said it.",
    "Sign in to comment. Then say something they'll repeat.",
    "Sign in to comment. Great lines deserve credit.",
  ]),
  signIn: rotating("wall", [
    "Welcome back. Your legend didn't overhype itself.",
    "Sign in. The facts have been bragging about you.",
    "Back already? The universe was starting to wonder.",
    "Sign in and pick up where your legend left off.",
  ]),
  createAccount: rotating("wall", [
    "Impossible facts. Starring you. Modesty sold separately.",
    "Turn every impossible fact into a picture of you doing it.",
    "Overhypes and AI Images starring you. Bring a selfie and your ego.",
    "Become legendary. Paperwork takes about a minute.",
  ]),

  // ── Pop-ups ──────────────────────────────────────────────────────────────────
  inviteSent: rotating("popup", [
    "Sent. They'll thank you later.",
    "Sent. Your friend is about to become a legend.",
    "Sent. Good taste should be shared.",
    "Sent.",
  ]),
  /** `{noun}` is what the item is called where it is shown. */
  madePublic: rotating("popup", [
    "Your {noun} is public. The world was not ready. Too late.",
    "Your {noun} is public. Let them look.",
    "Your {noun} is public. Anyone with the link can see it.",
    "Your {noun} is public.",
  ]),
  /** `{Noun}` is "Overhype", "Photo" or "AI Image". */
  restored: rotating("popup", [
    "{Noun} restored. Back where it belongs.",
    "{Noun} restored. Some things are too good to stay gone.",
    "{Noun} restored. It never doubted you.",
    "{Noun} restored.",
  ]),
  /** Never for a comment held for review, which keeps its plain line. */
  commentPosted: rotating("popup", [
    "Comment posted. Well said.",
    "Comment posted. They'll be quoting that.",
    "Comment posted. The bar has been raised.",
    "Comment posted.",
  ]),
  linkCopied: rotating("popup", [
    "Link copied. Use it wisely.",
    "Link copied. Send it somewhere it will cause trouble.",
    "Link copied. The rest is up to you, as usual.",
    "Link copied. In your pocket. Go.",
    "Link copied.",
  ]),

  // ── Plain: something is at stake (Q11: 3, Q18–Q20) ──────────────────────────
  /** F41: the one joke on an error David kept; its serious line is `factsListDownSerious`. */
  factsListDownSerious: plain("error", "But seriously, there's something wrong with the server and we're working on getting it back up shortly."),
  /**
   * An AI Image whose fact is off the site, to its owner (Phase 17 plan 1, Amendment 1, B; David's Q61: 1):
   * the fact pulled or removed after a report, or held while a report is looked at. Plain: a report and the
   * member's paid picture are at stake.
   */
  aiImageFactPulled: plain("report", "The fact this AI Image was drawn on was taken off the site. Your AI Image is still yours, and only you can see it now."),
  aiImageFactRemoved: plain("report", "The fact this AI Image was drawn on was taken off the site after a report, so we've hidden it here. Your AI Image is still yours, and only you can see it now."),
  aiImageFactHeld: plain("report", "The fact this AI Image was drawn on is being looked at after a report, so we've hidden it here for now. Your AI Image is still yours, and only you can see it until that's settled."),
} as const satisfies Record<string, VoiceMessage>;

export type VoiceKey = keyof typeof VOICE;

/** The plain line an AI Image's owner reads while its fact is off the site, by why (the page and the tile). */
export const RETAINED_LINE = { pulled: "aiImageFactPulled", removed: "aiImageFactRemoved", held: "aiImageFactHeld" } as const satisfies Record<string, VoiceKey>;

/** Fills `{name}`-style holes. A hole with no value is left as written, so a missing value is visible in a test. */
export function fill(line: string, values: Readonly<Record<string, string>> = {}): string {
  return line.replace(/\{(\w+)\}/g, (hole, key: string) => values[key] ?? hole);
}

const SESSION_KEY = "overhype.voice.last";

function readLast(): Record<string, number> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** In-memory copy, so the no-repeat rule holds even where session storage is unavailable. */
let memoryLast: Record<string, number> | null = null;

function lastShown(): Record<string, number> {
  if (memoryLast === null) memoryLast = typeof window === "undefined" ? {} : readLast();
  return memoryLast;
}

function remember(key: string, index: number): void {
  const last = lastShown();
  last[key] = index;
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(last));
  } catch {
    // Session storage refused (a private window, a blocked origin): the in-memory copy still holds.
  }
}

/**
 * Picks the line to show for one appearance of a message: a plain message's one line; a rotating
 * message's line chosen at random, never the one this session showed last for the same key.
 */
/**
 * A whole number in [0, n) from the browser's cryptographic source, by rejection sampling, so every line is
 * equally likely. No decision rests on a line's choice; this leaves nothing for a scanner to mistake for one.
 */
function cryptoIndex(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const draw = new Uint32Array(1);
  do crypto.getRandomValues(draw); while (draw[0]! >= limit);
  return draw[0]! % n;
}

export function pickVoiceLine(key: VoiceKey, values?: Readonly<Record<string, string>>, pick: (n: number) => number = cryptoIndex): string {
  const message: VoiceMessage = VOICE[key];
  if (!message.rotating || message.lines.length === 1) return fill(message.lines[0], values);
  const previous = lastShown()[key];
  const choices = message.lines.map((_, i) => i).filter((i) => i !== previous);
  const index = choices[Math.min(choices.length - 1, pick(choices.length))]!;
  remember(key, index);
  return fill(message.lines[index]!, values);
}

/** One line per appearance of a component: picked when it mounts, kept across re-renders. */
export function useVoiceLine(key: VoiceKey, values?: Readonly<Record<string, string>>): string {
  const [line] = useState(() => pickVoiceLine(key, values));
  return line;
}

/** For tests: forget what this session has shown. */
export function resetVoiceMemory(): void {
  memoryLast = {};
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clear.
  }
}
