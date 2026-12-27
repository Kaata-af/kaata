// What is asked and said when somebody leaves a kaata while changes on this
// phone aren't sent yet. The first question ("Leave this Kaata?") and the words
// for the last owner stay in lib/i18n.ts.
import { bidiIsolate } from "./direction";
import { getLocale, type LocaleCode } from "./i18n";

/** Dari says one and several the same way. */
type Words = string | { one: string; many: string };

const en = {
  notSent: { one: "1 change hasn't been sent yet", many: "{count} changes haven't been sent yet" },
  /** Asked again, because more came in meanwhile. */
  moreNotSent: "Now {count} changes haven't been sent yet",
  tried: {
    one: "It couldn't be sent just now. If you leave now, it will be lost.",
    many: "They couldn't be sent just now. If you leave now, they will be lost.",
  },
  offline: {
    one: "You're offline, so it can't be sent. If you leave now, it will be lost. Connect to the internet and try again.",
    many: "You're offline, so they can't be sent. If you leave now, they will be lost. Connect to the internet and try again.",
  },
  signedOut: {
    one: "You're signed out, so it can't be sent. If you leave now, it will be lost. Sign in first.",
    many: "You're signed out, so they can't be sent. If you leave now, they will be lost. Sign in first.",
  },
  sendFirst: "Send first, then leave",
  lose: { one: "Leave and lose 1 change", many: "Leave and lose {count} changes" },
  /** For somebody who already went on to another page. */
  notLeft: {
    one: "You didn't leave the kaata. 1 change hasn't been sent yet.",
    many: "You didn't leave the kaata. {count} changes haven't been sent yet.",
  },
  otherAccount: "Another account is signed in now. You didn't leave the kaata.",
  leftOffline: "You left the kaata. The others see it when this phone is online.",
  leftSignedOut: "You left the kaata. The others see it when you sign in again.",
} satisfies Record<string, Words>;

export type LeaveKey = keyof typeof en;

const fa: Record<LeaveKey, Words> = {
  notSent: "{count} تغییر هنوز فرستاده نشده",
  moreNotSent: "حالا {count} تغییر هنوز فرستاده نشده",
  tried: "فعلاً فرستاده نشد. اگر حالا خارج شوید، از بین می‌رود.",
  offline:
    "انترنت ندارید و فرستاده نمی‌شود. اگر حالا خارج شوید، از بین می‌رود. به انترنت وصل شوید و دوباره تلاش کنید.",
  signedOut:
    "وارد حساب نشده‌اید و فرستاده نمی‌شود. اگر حالا از کاتا خارج شوید، از بین می‌رود. اول وارد حساب شوید.",
  sendFirst: "اول فرستادن، بعد خروج",
  lose: "خروج، {count} تغییر از بین می‌رود",
  notLeft: "از کاتا خارج نشدید. {count} تغییر هنوز فرستاده نشده.",
  otherAccount: "حالا حساب دیگری وارد شده است. از کاتا خارج نشدید.",
  leftOffline: "از کاتا خارج شدید. وقتی این تلفون آنلاین شود، دیگران هم می‌بینند.",
  leftSignedOut: "از کاتا خارج شدید. وقتی دوباره وارد حساب شوید، دیگران هم می‌بینند.",
};

const ps: Record<LeaveKey, Words> = {
  notSent: { one: "1 بدلون لا نه دی لېږل شوی", many: "{count} بدلونونه لا نه دي لېږل شوي" },
  moreNotSent: "اوس {count} بدلونونه لا نه دي لېږل شوي",
  tried: {
    one: "اوس ونه لېږل شو. که همدا اوس ووځئ، له منځه ځي.",
    many: "اوس ونه لېږل شول. که همدا اوس ووځئ، له منځه ځي.",
  },
  offline:
    "انټرنېټ نه لرئ او نه لېږل کېږي. که اوس ووځئ، له منځه ځي. له انټرنېټ سره وصل شئ او بیا هڅه وکړئ.",
  signedOut:
    "حساب ته نه یاست ننوتلي او نه لېږل کېږي. که اوس له کاټې ووځئ، له منځه ځي. لومړی حساب ته ننوځئ.",
  sendFirst: "لومړی لېږل، بیا وتل",
  lose: { one: "ووځئ، 1 بدلون له منځه ځي", many: "ووځئ، {count} بدلونونه له منځه ځي" },
  notLeft: {
    one: "له کاټې ونه وتئ. 1 بدلون لا نه دی لېږل شوی.",
    many: "له کاټې ونه وتئ. {count} بدلونونه لا نه دي لېږل شوي.",
  },
  otherAccount: "اوس بل حساب ننوتلی دی. له کاټې ونه وتئ.",
  leftOffline: "له کاټې ووتئ. چې دا ټیلیفون آنلاین شي، نور یې هم ویني.",
  leftSignedOut: "له کاټې ووتئ. چې بیا حساب ته ننوځئ، نور یې هم ویني.",
};

export const leaveCopy: Record<LocaleCode, Record<LeaveKey, Words>> = { en, fa, ps };

export function leaveText(key: LeaveKey, count = 0): string {
  const words = leaveCopy[getLocale()][key];
  const text = typeof words === "string" ? words : count === 1 ? words.one : words.many;
  return text.replace("{count}", bidiIsolate(String(count)));
}
