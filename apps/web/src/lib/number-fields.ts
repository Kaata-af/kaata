import { toAsciiDigits } from "../../../mobile/lib/digits";

// Hawala numbers and lists of phone numbers may hold letters, so they ask for this by name.
const NUMBER_FIELD =
  "input:is([inputmode=decimal], [inputmode=numeric], [inputmode=tel], [type=tel], [data-latin-digits])";

/** Numbers read 123 in every field, also when the keyboard writes ۱۲۳. */
export function keepDigitsLatin() {
  const setText = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const convert = (event: Event) => {
    const field = event.target;
    // Changing the text while a keyboard still builds it would end its word early.
    if ((event as InputEvent).isComposing) return;
    if (!(field instanceof HTMLInputElement) || !field.matches(NUMBER_FIELD)) return;
    const text = toAsciiDigits(field.value).replace(/٫/g, ".");
    if (text === field.value) return;
    const { selectionStart, selectionEnd } = field;
    // React keeps its own setter on each field and would not see this change through it.
    setText.call(field, text);
    field.setSelectionRange(selectionStart, selectionEnd);
    if (event.type !== "input") field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Capturing on the page runs before React hands the text to the form.
  for (const type of ["input", "compositionend"]) document.addEventListener(type, convert, true);
}
