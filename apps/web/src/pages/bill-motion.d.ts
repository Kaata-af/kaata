export function openBill(bill: HTMLElement): void;
export function turnBill(bill: HTMLElement, show: () => void): void;
export function currencyKey(key: string, shown: number, count: number, rtl: boolean): number;
export function playBill(bill: HTMLElement, next: () => void): () => void;
export function turnSide(bill: HTMLElement, list: HTMLElement, show: () => void): void;
export function swipeBill(
  area: HTMLElement,
  turn: (by: 1 | -1) => void,
  able?: () => boolean,
): () => void;
