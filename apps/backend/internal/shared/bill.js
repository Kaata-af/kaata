// How a bill moves: digits that turn like a counter, light that runs across the
// graph paper, and the white tile that slides to the currency in view.
//
// This file exists twice with the same text, like the bill's stylesheet.
// apps/backend/internal/shared/bill.js is in the page that kaata.af serves, and
// apps/web/src/pages/bill-motion.js is the website's own copy.
// apps/web/scripts/bill-styles.test.mjs compares the two. The backend's page puts
// it in a plain <script>: comments stay on lines of their own, and nothing is
// imported. Whatever an old phone can't do is left out, and the bill reads the
// same without it.

const CELL = 12;
const LIGHT = 900;
const TURN = 760;
const STAY = 4600;
const QUIET = 3000;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function moves(element) {
  return (
    Boolean(element && element.animate && window.matchMedia) &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// The same squares light up for the same currency every time. A few stay lit
// near the far edge, away from the words.
function paperLight(card, name) {
  const canvas = document.createElement("canvas");
  const paint = canvas.getContext && canvas.getContext("2d");
  if (!paint || !window.ResizeObserver) return null;
  canvas.className = "paper-light";
  canvas.setAttribute("aria-hidden", "true");
  let seed = 7;
  for (const letter of name) seed = (seed * 31 + letter.charCodeAt(0)) % 2147483647;
  let cells = [];
  let columns = 0;
  let started = -Infinity;
  let frame = 0;
  function draw(now) {
    const front = ((now - started) / LIGHT) * (columns + 8);
    const mirrored = getComputedStyle(card).direction === "rtl";
    paint.clearRect(0, 0, canvas.width, canvas.height);
    cells.forEach(({ glow, rest }, index) => {
      const column = index % columns;
      const passed = front - column;
      const light = Math.max(
        passed > 0 ? glow * Math.exp(-passed / 4) : 0,
        rest * Math.min(1, Math.max(0, passed / 6)),
      );
      if (light < 0.02) return;
      paint.globalAlpha = light;
      paint.fillRect(
        (mirrored ? columns - 1 - column : column) * CELL,
        Math.floor(index / columns) * CELL,
        CELL - 1,
        CELL - 1,
      );
    });
    if (now - started < LIGHT * 2) frame = requestAnimationFrame(draw);
  }
  function fit() {
    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;
    if (!width || !height) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * scale;
    canvas.height = height * scale;
    paint.scale(scale, scale);
    paint.fillStyle = getComputedStyle(card).getPropertyValue("--paper-light").trim() || "#dedede";
    columns = Math.ceil(width / CELL);
    let next = seed;
    const random = () => (next = (next * 48271) % 2147483647) / 2147483647;
    cells = Array.from({ length: columns * Math.ceil(height / CELL) }, (_, index) => {
      const along = (index % columns) / columns;
      return {
        glow: 0.25 + random() * 0.75,
        rest: random() < Math.max(0, along - 0.58) * 0.62 ? 0.3 + random() * 0.5 : 0,
      };
    });
    cancelAnimationFrame(frame);
    draw(performance.now());
  }
  card.appendChild(canvas);
  new ResizeObserver(fit).observe(canvas);
  return () => {
    started = moves(canvas) ? performance.now() : -Infinity;
    fit();
  };
}

const lights = new WeakMap();
function lightPapers(statement) {
  statement.querySelectorAll(".paper").forEach((card, index) => {
    if (!lights.has(card))
      lights.set(card, paperLight(card, (statement.getAttribute("data-currency") || "") + index));
    const run = lights.get(card);
    if (run) run();
  });
}

// Where each digit of a number stands on the page. Its place is counted from
// the decimal point, so units turn into units whatever the length.
function readFigure(figure) {
  const text = figure.firstChild;
  if (!text || text.nodeType !== 3) return [];
  const range = document.createRange();
  const whole = text.data.split(/[.٫]/)[0].length;
  return Array.from(text.data, (mark, index) => {
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const { left, width } = range.getBoundingClientRect();
    const persian = "۰۱۲۳۴۵۶۷۸۹".indexOf(mark);
    const latin = "0123456789".indexOf(mark);
    return {
      mark,
      place: whole - 1 - index,
      left,
      width,
      digit: Math.max(persian, latin),
      persian,
    };
  });
}

// The wheels stand exactly over the digits of the page's own text, which is
// only hidden while they turn. A reader or a copy always gets the real number.
const turning = new WeakMap();
function turnFigure(figure, before) {
  if (turning.has(figure)) turning.get(figure)();
  const marks = readFigure(figure);
  if (!marks.length) return;
  const start = figure.getBoundingClientRect().left;
  const wheels = document.createElement("span");
  wheels.className = "wheels";
  wheels.setAttribute("aria-hidden", "true");
  wheels.style.color = getComputedStyle(figure).color;
  const from = new Map((before || []).map((mark) => [mark.place, mark]));
  const units = from.get(0);
  const along = units ? units.left - marks.find(({ place }) => place === 0).left : 0;
  const play = [];
  marks.forEach(({ mark, place, left, width, digit, persian }, index) => {
    const wheel = document.createElement("span");
    const old = from.get(place);
    wheel.className = digit < 0 ? "wheel mark" : "wheel";
    wheel.style.left = left - start - 4 + "px";
    wheel.style.width = width + 8 + "px";
    if (digit < 0) wheel.textContent = mark;
    else {
      const digits = document.createElement("span");
      digits.textContent = Array.from(persian < 0 ? "0123456789" : "۰۱۲۳۴۵۶۷۸۹").join("\n");
      const at = (value) => ({ transform: "translateY(" + value * -10 + "%)" });
      digits.style.transform = at(digit).transform;
      wheel.appendChild(digits);
      play.push(() =>
        digits.animate([at(old && old.digit > 0 ? old.digit : 0), at(digit)], {
          duration: TURN,
          delay: index * 28,
          easing: EASE,
          fill: "backwards",
        }),
      );
    }
    // When the length changes, each wheel glides to where it now stands.
    const shift = old ? old.left - left : along;
    if (Math.abs(shift) > 1)
      play.push(() =>
        wheel.animate([{ transform: "translateX(" + shift + "px)" }, { transform: "none" }], {
          duration: 620,
          easing: EASE,
        }),
      );
    if (before && !old) play.push(() => wheel.animate([{ opacity: 0 }, { opacity: 1 }], 280));
    wheels.appendChild(wheel);
  });
  const timer = setTimeout(done, TURN + marks.length * 28 + 60);
  // A font that arrives now moves the real digits from under the wheels.
  const fonts = document.fonts && document.fonts.addEventListener ? document.fonts : null;
  function done() {
    clearTimeout(timer);
    if (fonts) fonts.removeEventListener("loadingdone", done);
    turning.delete(figure);
    figure.classList.remove("turning");
    wheels.remove();
  }
  if (fonts) fonts.addEventListener("loadingdone", done);
  turning.set(figure, done);
  figure.classList.add("turning");
  figure.appendChild(wheels);
  play.forEach((run) => run());
}

const PAPER = ["--paper", "--paper-line", "--paper-edge", "--paper-ink"];
const all = (parent, selector) => Array.from(parent.querySelectorAll(selector));
const shownStatement = (bill) => bill.querySelector(".statement:not([hidden])");

function readStatement(bill) {
  const statement = shownStatement(bill);
  const tile = bill.querySelector('.currency[aria-selected="true"] > .tile');
  const share = statement.querySelector(".bar > i:first-child:not(:only-child)");
  return {
    tile: tile && tile.getBoundingClientRect(),
    share: share && share.offsetWidth,
    figures: all(statement, ".figure").map(readFigure),
    words: all(statement, ".stmt, .unit").map((word) => word.textContent),
    papers: all(statement, ".paper").map((card) => {
      const style = getComputedStyle(card);
      return PAPER.map((name) => style.getPropertyValue(name).trim());
    }),
  };
}

/** The first look at a bill: the digits turn up from zero and light runs by. */
export function openBill(bill) {
  const statement = bill && bill.querySelector && shownStatement(bill);
  if (!statement) return;
  lightPapers(statement);
  if (moves(statement)) all(statement, ".figure").forEach((figure) => turnFigure(figure, null));
}

/** `show` puts another currency on the page. Everything that differs moves there. */
export function turnBill(bill, show) {
  const before = moves(bill) ? readStatement(bill) : null;
  // From now on the statement stands still, and only what is on it changes.
  bill.setAttribute("data-turned", "");
  show();
  const statement = shownStatement(bill);
  lightPapers(statement);
  if (!before) return;
  const tile = bill.querySelector('.currency[aria-selected="true"] > .tile');
  if (tile && before.tile) {
    const now = tile.getBoundingClientRect();
    const slide =
      "translate(" + (before.tile.left - now.left) + "px," + (before.tile.top - now.top);
    tile.animate(
      [
        { transform: slide + "px)", width: before.tile.width + "px" },
        { transform: "none", width: now.width + "px" },
      ],
      { duration: 460, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
    );
  }
  all(statement, ".figure").forEach((figure, index) =>
    turnFigure(figure, before.figures[index] || null),
  );
  all(statement, ".stmt, .unit").forEach((word, index) => {
    if (word.textContent !== before.words[index])
      word.animate(
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 420, easing: EASE },
      );
  });
  all(statement, ".paper").forEach((card, index) => {
    const was = before.papers[index];
    if (!was) return;
    const style = getComputedStyle(card);
    const from = {};
    PAPER.forEach((name, at) => {
      if (was[at] && was[at] !== style.getPropertyValue(name).trim()) from[name] = was[at];
    });
    // A browser that can't blend these colors refuses, and changes them at once.
    try {
      if (Object.keys(from).length) card.animate([from, {}], { duration: 480, easing: "ease" });
    } catch (error) {
      return;
    }
  });
  const share = statement.querySelector(".bar > i:first-child:not(:only-child)");
  if (share && before.share !== null)
    share.animate([{ width: before.share + "px" }, { width: share.offsetWidth + "px" }], {
      duration: TURN,
      easing: EASE,
    });
}

/** The currency an arrow key leads to in the strip, or -1 for another key. */
export function currencyKey(key, shown, count, rtl) {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key !== "ArrowRight" && key !== "ArrowLeft") return -1;
  return (shown + ((key === "ArrowRight") === !rtl ? 1 : -1) + count) % count;
}

// The strip moves on by itself, as in the web app, so nobody takes the first
// currency for the whole debt. Scrolling holds it still, and so does a list that
// someone has scrolled down to. A tap or a key anywhere on the bill ends it for
// good, and so does the function this returns.
export function playBill(bill, area, next) {
  if (!moves(bill)) return () => {};
  const line = document.createElement("i");
  line.className = "time";
  let run = null;
  let timer = setTimeout(play, QUIET / 2);
  function hold() {
    clearTimeout(timer);
    if (run) {
      run.onfinish = null;
      run.cancel();
    }
    run = null;
    line.remove();
  }
  function rest() {
    hold();
    timer = setTimeout(play, QUIET);
  }
  function play() {
    hold();
    const tile = bill.querySelector('.currency[aria-selected="true"] > .tile');
    const place = area.getBoundingClientRect();
    if (!tile || document.hidden || !place.height || place.top < 0) return rest();
    line.style.transformOrigin = getComputedStyle(bill).direction === "rtl" ? "100% 50%" : "0 50%";
    tile.appendChild(line);
    run = line.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], STAY);
    run.onfinish = () => {
      next();
      play();
    };
  }
  const touches = ["pointerdown", "pointermove", "wheel", "scroll"];
  const options = { capture: true, passive: true };
  function stop() {
    hold();
    touches.forEach((name) => window.removeEventListener(name, rest, options));
    bill.removeEventListener("click", stop, true);
    bill.removeEventListener("keydown", stop, true);
  }
  touches.forEach((name) => window.addEventListener(name, rest, options));
  bill.addEventListener("click", stop, true);
  bill.addEventListener("keydown", stop, true);
  return stop;
}

/** A sideways swipe over the statement turns to the next currency, as in the app. */
export function swipeBill(area, turn) {
  let from = null;
  let offset = 0;
  function settle() {
    from = null;
    offset = 0;
    area.style.removeProperty("--pull");
    area.removeAttribute("data-pulling");
  }
  function down(event) {
    if (event.pointerType !== "mouse" && event.isPrimary)
      from = { x: event.clientX, id: event.pointerId };
  }
  function move(event) {
    if (!from || event.pointerId !== from.id) return;
    offset = event.clientX - from.x;
    if (Math.abs(offset) < 8) return;
    area.setAttribute("data-pulling", "");
    area.style.setProperty(
      "--pull",
      Math.sign(offset) * Math.min(28, Math.abs(offset) * 0.32) + "px",
    );
  }
  function up(event) {
    if (!from || event.pointerId !== from.id) return;
    const far = event.type === "pointerup" && Math.abs(offset) > 44;
    const forward = getComputedStyle(area).direction === "rtl" ? offset > 0 : offset < 0;
    settle();
    if (far) turn(forward ? 1 : -1);
  }
  const events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up };
  Object.keys(events).forEach((name) => area.addEventListener(name, events[name]));
  return () => {
    settle();
    Object.keys(events).forEach((name) => area.removeEventListener(name, events[name]));
  };
}
