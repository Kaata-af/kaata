import assert from "node:assert/strict";
import { setQamariOffsetDays } from "../jalali";
import { calendarDay, localDayStart, shiftLocalDay } from "../tally-date-filter";
import { maskTypedDate, parseTypedDate, typedDate, typedDateIsWhole } from "../typed-date";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

// Every day of many years comes back in all three calendars, also with the
// Qamari dates moved by hand.
for (const offset of [0, 2, -2]) {
  setQamariOffsetDays(offset);
  for (const calendar of ["gregorian", "jalali", "qamari"] as const) {
    if (offset && calendar !== "qamari") continue;
    let ms = day(1990, 1, 1);
    for (let i = 0; i < 20000; i += 1) {
      const text = typedDate(ms, calendar);
      assert.equal(parseTypedDate(text, calendar), ms, `${calendar} ${text}`);
      assert.equal(maskTypedDate(text), text);
      assert.ok(typedDateIsWhole(text));
      ms = shiftLocalDay(ms, 1);
    }
  }
}
setQamariOffsetDays(0);

const shamsi = day(2024, 12, 2);
assert.deepEqual(calendarDay(shamsi, "jalali"), {
  year: 1403,
  month: 9,
  day: 12,
  calendar: "jalali",
});
for (const text of [
  "1403/09/12",
  "1403-9-12",
  "12/9/1403",
  "12.09.1403",
  "۱۴۰۳/۰۹/۱۲",
  "١٤٠٣/٩/١٢",
  " 1403 9 12 ",
])
  for (const calendar of ["jalali", "gregorian"] as const)
    assert.equal(parseTypedDate(text, calendar), shamsi, `${text} in ${calendar}`);
// A Gregorian year is understood in every calendar.
for (const calendar of ["gregorian", "jalali", "qamari"] as const)
  assert.equal(parseTypedDate("2024/12/02", calendar), shamsi);
assert.equal(typedDate(shamsi, "jalali"), "1403/09/12");
assert.equal(typedDate(parseTypedDate("1446/06/01", "gregorian")!, "qamari"), "1446/06/01");

for (const text of [
  "",
  "1403",
  "1403/09",
  "1403/13/01",
  "1403/00/10",
  "1403/07/31", // Mizan has 30 days.
  "1402/12/30", // Not a leap year.
  "2023/02/29",
  "2024/04/31",
  "03/09/12", // Which one is the year?
  "1403/09/12/4",
  "14030/9/12",
])
  assert.equal(parseTypedDate(text, "jalali"), null, text);
assert.notEqual(parseTypedDate("1403/12/30", "jalali"), null, "1403 is a leap year");
assert.notEqual(parseTypedDate("2024/02/29", "jalali"), null);

// Typing: the slashes come by themselves, and deleting walks back over them.
let typed = "";
const seen: string[] = [];
for (const key of "14030912") seen.push((typed = maskTypedDate(typed + key)));
assert.deepEqual(seen, ["1", "14", "140", "1403", "1403/0", "1403/09", "1403/09/1", "1403/09/12"]);
assert.equal(maskTypedDate(typed + "5"), "1403/09/12", "nothing after the last digit");
for (const shorter of ["1403/09/1", "1403/09/", "1403/09", "1403/0", "1403/", "1403", "140"])
  assert.equal(maskTypedDate(shorter), shorter);
assert.equal(maskTypedDate("۱۴۰۳۰۹۱۲"), "1403/09/12");
assert.equal(maskTypedDate("1403/9/12"), "1403/9/12");
assert.equal(maskTypedDate("12/9/1403"), "12/9/1403");
assert.equal(maskTypedDate("1403-09-12"), "1403/09/12");
assert.equal(maskTypedDate("//"), "");
assert.equal(typedDateIsWhole("1403/9/12"), false);
assert.equal(localDayStart(shamsi), shamsi);
console.log("PASS typed dates: three calendars, both orders, all digits and the slashes");
