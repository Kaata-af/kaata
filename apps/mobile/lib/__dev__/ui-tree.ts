// A small React for tests that render nested screens with their real effects.
// ui-fixture's uiHooks renders one component at a time. This one also mounts and
// unmounts the components inside it, which is where a form can get lost.
import assert from "node:assert/strict";

type Slot = any;
type Instance = { slots: Slot[]; children: Map<string, Instance>; seen: boolean; dead: boolean };
type Element = { type: any; props: Record<string, any>; key?: unknown };

const same = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
const instance = (): Instance => ({ slots: [], children: new Map(), seen: true, dead: false });

export function uiTree() {
  let current: Instance;
  let cursor = 0;
  let dirty = false;
  let scheduled = false;
  let effects: (() => void)[] = [];
  let element: Element;
  let tree: any;
  const root = instance();

  const react = {
    useState(initial: any) {
      const own = current,
        i = cursor++;
      if (!(i in own.slots)) own.slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        own.slots[i],
        (value: any) => {
          if (own.dead) return;
          const next = typeof value === "function" ? value(own.slots[i]) : value;
          if (Object.is(next, own.slots[i])) return;
          own.slots[i] = next;
          schedule();
        },
      ];
    },
    useRef(value: any) {
      const i = cursor++;
      return (current.slots[i] ??= { current: value });
    },
    useMemo(work: () => any, deps: unknown[]) {
      const i = cursor++,
        { slots } = current;
      if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { deps, value: work() };
      return slots[i].value;
    },
    useCallback: (work: () => any, deps: unknown[]) => react.useMemo(() => work, deps),
    useEffect(work: () => void | (() => void), deps?: unknown[]) {
      const i = cursor++,
        { slots } = current,
        before = slots[i];
      if (before && same(before.deps, deps)) return;
      const slot: Slot = (slots[i] = { deps });
      effects.push(() => {
        before?.cleanup?.();
        slot.cleanup = work();
      });
    },
  };

  function unmount(own: Instance) {
    own.children.forEach(unmount);
    own.dead = true;
    own.slots.forEach((slot) => slot?.cleanup?.());
  }
  function sweep(own: Instance) {
    own.children.forEach((child, id) => {
      if (child.seen) return;
      unmount(child);
      own.children.delete(id);
    });
  }
  function expand(node: any, parent: Instance, path: string): any {
    if (Array.isArray(node))
      return node.map((child, i) => expand(child, parent, `${path}.${child?.key ?? i}`));
    if (!node || typeof node !== "object") return node;
    const id = `${path}/${node.type.name ?? node.type}:${node.key ?? ""}`;
    if (typeof node.type !== "function")
      return {
        ...node,
        props: { ...node.props, children: expand(node.props?.children, parent, id) },
      };
    let own = parent.children.get(id);
    if (!own) parent.children.set(id, (own = instance()));
    own.seen = true;
    const outer = [current, cursor] as const;
    current = own;
    cursor = 0;
    const output = node.type(node.props);
    [current, cursor] = outer;
    own.children.forEach((child) => (child.seen = false));
    const children = expand(output, own, "");
    sweep(own);
    return { type: node.type.name, props: { ...node.props, children } };
  }
  function flush() {
    for (let count = 0; dirty; count++) {
      assert.ok(count < 50, "Effect/render loop");
      dirty = false;
      root.children.forEach((child) => (child.seen = false));
      tree = expand(element, root, "");
      sweep(root);
      const run = effects;
      effects = [];
      run.forEach((effect) => effect());
    }
  }
  function schedule() {
    dirty = true;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      flush();
    });
  }
  return {
    react,
    jsx: (type: any, props: Record<string, any>, key?: unknown): Element => ({ type, props, key }),
    get tree() {
      return tree;
    },
    mount(next: Element) {
      element = next;
      dirty = true;
      flush();
    },
    unmount: () => unmount(root),
  };
}
