// Tiny fuzzy match scorer. Tuned for short contact-name strings (1–4 words).
// Higher score = better match. 0 = no match (filter out).

import { toAsciiDigits } from "./digits";

// Shortest phone query worth matching on. Fewer digits than this and a
// substring search returns half the phone book. Owned here because both the
// caller's input gate (app/person/new.tsx) and the trunk-zero fallback below
// must apply the SAME floor — applying it only to the raw query let a
// mid-typing "070" collapse into a 2-digit needle.
export const PHONE_SEARCH_MIN_DIGITS = 3;

// Match keyboard/spelling variants without changing the stored name: Latin
// accents, Arabic vowel marks, Persian/Arabic Yeh and Kaf, and optional joining
// marks. ZWNJ is a word boundary, like a space typed on a different keyboard.
export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(
      /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed]/g,
      "",
    )
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u0640\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\u200c/g, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (haystack[j] === needle[i]) i++;
  }
  return i === needle.length;
}

// Tiers, in priority order:
//   exact       — query equals name (after normalization)
//   prefix      — name starts with query
//   word-start  — any whitespace-separated word in name starts with query
//   substring   — name contains query somewhere
//   subsequence — every char of query appears in name in order (handles
//                 abbreviations like "ak" → "Ahmad Khan")
// Shorter names get a tiebreaker bonus (fewer extraneous characters).
export function scoreMatch(query: string, name: string): number {
  const q = normalize(query);
  if (!q) return 0;
  return scoreNormalized(q, name);
}

// Same scorer, but the query is already normalized. Used by searchContacts so a
// big phone book isn't re-normalizing the (identical) query thousands of times
// per keystroke — only the per-item name is normalized in the loop.
function scoreNormalized(q: string, name: string): number {
  const n = normalize(name);
  if (n === q) return 10_000;
  if (n.startsWith(q)) return 5_000 - n.length;
  if (n.split(" ").some((w) => w.startsWith(q))) return 2_000 - n.length;
  if (n.includes(q)) return 1_000 - n.length;
  if (isSubsequence(q, n)) return 200 - n.length;
  return 0;
}

// Filter + sort. Stable on equal scores via name order.
export function searchPeople<T extends { name: string }>(query: string, people: T[]): T[] {
  if (!normalize(query)) return people;
  const scored = people.map((p) => ({ p, s: scoreMatch(query, p.name) })).filter((x) => x.s > 0);
  scored.sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name));
  return scored.map((x) => x.p);
}

// Boost so a FIELD match (first→first, last→last) always outranks a loose
// whole-name fallback. Larger than any scoreNormalized tier (max 10_000).
const FIELD_MATCH_BONUS = 100_000;

// Field-aware name score. The add screen has separate First / Last inputs, so a
// query typed in the LAST-name field must rank people whose LAST name matches
// ("Omar Safi", "Marwa Safi") ABOVE people whose FIRST name happens to match
// ("Safi Ullah Rahimi") — the old whole-name scorer did the opposite. fq/lq are
// already normalized. The item's stored name is split on the first space into
// (first token, rest) — good enough for "First Last(+)" names. A field that
// matches its column gets FIELD_MATCH_BONUS; if neither field matches we fall
// back to a loose whole-name match (lower, no bonus) so a contact is still
// findable, just below the precise matches.
function scoreNameFielded(fq: string, lq: string, fullName: string): number {
  const n = normalize(fullName);
  const sp = n.indexOf(" ");
  const first = sp === -1 ? n : n.slice(0, sp);
  const last = sp === -1 ? "" : n.slice(sp + 1);
  if (fq && lq) {
    const fs = scoreNormalized(fq, first);
    const ls = scoreNormalized(lq, last);
    if (fs > 0 && ls > 0) return FIELD_MATCH_BONUS + fs + ls;
    return scoreNormalized(normalize(`${fq} ${lq}`), n); // loose fallback
  }
  if (lq) {
    const ls = scoreNormalized(lq, last);
    if (ls > 0) return FIELD_MATCH_BONUS + ls;
    return scoreNormalized(lq, n); // loose fallback (e.g. matches a first name)
  }
  const fs = scoreNormalized(fq, first);
  if (fs > 0) return FIELD_MATCH_BONUS + fs;
  return scoreNormalized(fq, n);
}

// Field-aware name-AND/OR-phone search for the add screen. The first-name and
// last-name inputs each drive matching against the corresponding part of a
// contact's name (see scoreNameFielded); the phone field (ASCII digits, "" =
// off) matches as a substring of the item's phone digits. Name filter and phone
// filter are ANDed. Empty everything → input list unchanged (caller orders by
// recency). Works over both app people and device contacts.
export function searchContacts<T extends { name: string; phone?: string | null }>(
  firstQuery: string,
  lastQuery: string,
  phoneQuery: string,
  items: T[],
): T[] {
  const fq = normalize(firstQuery);
  const lq = normalize(lastQuery);
  const rawPq = toAsciiDigits(phoneQuery ?? "").replace(/\D/g, "");
  // Stored numbers are E.164 ("+93700123456" → digits "93700123456") but the
  // shopkeeper types the number the way it's written locally, with the trunk
  // zero ("0700123456"). Those two strings share no substring, so searching
  // the number exactly as it appears on the customer's card used to find
  // nothing. Try the typed digits first, then again without the trunk zero.
  //
  // The fallback needle must clear the same 3-digit floor the caller applies
  // to the raw query — otherwise mid-typing states collapse to a 1-2 digit
  // needle ("070" → "70") that substring-matches half the phone book.
  const pq = rawPq;
  const stripped = rawPq.startsWith("0") ? rawPq.replace(/^0+/, "") : "";
  const pqNoTrunk = stripped.length >= PHONE_SEARCH_MIN_DIGITS ? stripped : "";
  if (!fq && !lq && !pq) return items;
  const scored: { item: T; s: number }[] = [];
  for (const it of items) {
    if (pq) {
      const d = toAsciiDigits(it.phone ?? "").replace(/\D/g, "");
      if (!d) continue;
      if (!d.includes(pq) && !(pqNoTrunk && d.includes(pqNoTrunk))) continue;
    }
    let nameScore = 0;
    if (fq || lq) {
      nameScore = scoreNameFielded(fq, lq, it.name);
      if (nameScore <= 0) continue;
    }
    scored.push({ item: it, s: nameScore });
  }
  scored.sort((a, b) => b.s - a.s || a.item.name.localeCompare(b.item.name));
  return scored.map((x) => x.item);
}

/** A single customer-search field matches the whole name. Add Customer keeps
 * its separate first/last-field ranking in searchContacts. Relevance is kept
 * separate from display order so the chosen sort can order equally relevant
 * customers without burying a literal name match beneath a loose abbreviation.
 * The caller parses phone queries before this helper, applying the same digit
 * floor as the other contact pickers. Phone matching shares their trunk-zero
 * and Persian/Arabic-Indic digit handling. */
export function searchCustomerMatches<
  T extends { id: string; name: string; phone?: string | null; customer_number?: string | null },
>(
  query: { first: string; last: string; phoneDigits: string; number?: string; formattedPhone?: true },
  people: T[],
): { people: T[]; relevanceById: Map<string, number> } {
  if (query.number) {
    // Exact paper labels precede whole and partial name digits and phones.
    const label = !query.formattedPhone && query.number.length <= 6
      ? query.number.replace(/^0+/, "") : "";
    const phones = new Set(
      query.phoneDigits ? searchContacts("", "", query.phoneDigits, people) : [],
    );
    const found = new Map<string, number>();
    const matches = people.filter((person) => {
      if (label && person.customer_number === label) {
        found.set(person.id, 4);
        return true;
      }
      if (!/[0-9۰-۹٠-٩]/.test(person.name)) {
        if (!phones.has(person)) return false;
        found.set(person.id, 1);
        return true;
      }
      const numbers: string[] = toAsciiDigits(person.name).match(/\d+/g) ?? [];
      const relevance = numbers.includes(query.number!)
        ? 3
        : numbers.some((number) => number.includes(query.number!))
          ? 2
          : phones.has(person)
            ? 1
            : 0;
      if (relevance) found.set(person.id, relevance);
      return relevance > 0;
    });
    // One or two digits can also be the start of a phone number. With no such
    // name, the list stays as it is.
    return { people: matches.length || query.phoneDigits ? matches : people, relevanceById: found };
  }
  // Names can contain a shop or branch number. Compare localized digits
  // consistently in Home, bill books and account pickers.
  const q = toAsciiDigits(normalize(`${query.first} ${query.last}`));
  const hasDigits = /\d/.test(q);
  const candidates = query.phoneDigits ? searchContacts("", "", query.phoneDigits, people) : people;
  const relevanceById = new Map<string, number>();
  if (!q) return { people: candidates, relevanceById };

  const matches = candidates.filter((person) => {
    // Plain ASCII words need only case folding. Keep the full normalization
    // for spacing, accents, keyboard variants and localized digits.
    const name = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/.test(person.name)
      ? person.name.toLowerCase()
      : normalize(hasDigits ? toAsciiDigits(person.name) : person.name);
    const relevance = name === q ? 3 : name.includes(q) ? 2 : isSubsequence(q, name) ? 1 : 0;
    if (!relevance) return false;
    relevanceById.set(person.id, relevance);
    return true;
  });
  return { people: matches, relevanceById };
}

// Strict equality after normalization — used to decide whether the Done key
// should open an existing person or create a new one.
export function hasExactMatch<T extends { name: string }>(
  query: string,
  people: T[],
): T | undefined {
  const q = normalize(query);
  if (!q) return undefined;
  return people.find((p) => normalize(p.name) === q);
}
