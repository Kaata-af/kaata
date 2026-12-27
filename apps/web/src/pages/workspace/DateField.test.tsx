import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { DateButton, DateField, DateTimeField } from "./DateField";
import {
  clampDate,
  dateMonth,
  dateText,
  isDate,
  readTypedDate,
  shiftDate,
  shiftMonth,
} from "./date-field-model";

const limits = { min: "1970-01-01", max: "2026-12-27" };

describe("a typed date", () => {
  test("reads the paper book's calendar and tells others by their year", () => {
    assert.deepEqual(readTypedDate("1403/09/12", limits), { value: "2024-12-02" });
    assert.deepEqual(readTypedDate("12/9/1403", limits), { value: "2024-12-02" });
    assert.deepEqual(readTypedDate("2024/12/02", limits), { value: "2024-12-02" });
    assert.deepEqual(readTypedDate("۱۴۰۳/۰۹/۱۲", limits), { value: "2024-12-02" });
  });
  test("says what is wrong", () => {
    assert.deepEqual(readTypedDate("1403/13/01", limits), { problem: "invalid" });
    assert.deepEqual(readTypedDate("1404/12/30", limits), { problem: "invalid" });
    assert.deepEqual(readTypedDate("1403", limits), { problem: "invalid" });
    assert.deepEqual(readTypedDate("1405/10/07", limits), { problem: "late" });
    // Not a day of the lunar year 1445, which was in 2024.
    assert.deepEqual(readTypedDate("1445/10/06", limits), { problem: "late" });
    assert.deepEqual(readTypedDate("1300/01/01", limits), { problem: "early" });
  });
  test("names the day in the other calendar", () => {
    assert.equal(dateText("2024-12-02", "en", "jalali"), "12 Qaws 1403");
    assert.equal(dateText("2024-12-02", "fa", "gregorian"), "۲ دسمبر ۲۰۲۴");
    assert.equal(dateText("", "fa", "gregorian"), "");
    assert.equal(isDate("2026-02-30"), false);
    assert.equal(isDate("+012026-02-03"), false);
  });
});

describe("the month", () => {
  test("holds every day once, in weeks from Saturday", () => {
    const month = dateMonth("2024-12-02", "fa", "jalali");
    assert.equal(month.first, "2024-11-21");
    assert.equal(month.last, "2024-12-20");
    assert.equal(month.title, "قوس ۱۴۰۳");
    assert.equal(month.weekdays[0], 6);
    const cells = month.weeks.flat();
    assert.equal(cells.length % 7, 0);
    assert.deepEqual(
      cells.flatMap((cell) => (cell ? [cell.day] : [])),
      Array.from({ length: 30 }, (_, i) => i + 1),
    );
    cells.forEach((cell, index) => {
      if (cell) assert.equal((new Date(cell.value + "T12:00:00").getDay() + 1) % 7, index % 7);
    });
    assert.equal(dateMonth("2024-12-02", "en", "gregorian").weekdays[0], 1);
  });
  test("keeps the day when it moves by months", () => {
    // 31 Asad has no 31 Mizan, and Hut is short in most years.
    assert.equal(shiftMonth("2024-09-21", 1, "jalali"), "2024-10-21");
    assert.equal(shiftMonth("2024-03-31", -1, "gregorian"), "2024-02-29");
    assert.equal(shiftMonth("2024-12-15", 1, "gregorian"), "2025-01-15");
    assert.equal(shiftDate("2024-12-31", 1), "2025-01-01");
    assert.equal(clampDate("2027-01-01", limits), "2026-12-27");
  });
});

describe("the field", () => {
  const html = (node: ReactNode) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <I18nProvider>{node}</I18nProvider>
      </MemoryRouter>,
    );
  test("shows the numbers and the same day in the other calendar", () => {
    const field = html(<DateField label="Date" required value="2024-12-02" onChange={() => {}} />);
    assert.match(field, /<label>Date<input[^>]*inputMode="numeric"[^>]*value="2024\/12\/02"/);
    assert.match(field, /12 Qaws 1403/);
    assert.match(field, /aria-label="Date · Choose from the calendar"/);
    // The button is not part of the label, or a tap on the label would open it.
    assert.ok(field.indexOf("</label>") < field.indexOf("<button"));
  });
  test("shows an example while there is no date", () => {
    const field = html(<DateField label="From" value="" onChange={() => {}} />);
    assert.match(field, /value=""/);
    assert.match(field, /For example \u2066\d{4}\/\d\d\/\d\d\u2069/);
  });
  test("a date and a time keep their one value", () => {
    const fields = html(<DateTimeField required value="2024-12-02T14:30" onChange={() => {}} />);
    assert.match(fields, /value="2024\/12\/02"/);
    assert.match(fields, /type="time"[^>]*value="14:30"/);
    assert.match(html(<DateTimeField value="" onChange={() => {}} />), /type="time"[^>]*value=""/);
  });
  test("a day button is one button", () => {
    const button = html(
      <DateButton label="Date" text="Today" value="2024-12-02" onChange={() => {}} />,
    );
    assert.equal(button.match(/<button/g)?.length, 1);
    assert.doesNotMatch(button, /<input/);
  });
});
