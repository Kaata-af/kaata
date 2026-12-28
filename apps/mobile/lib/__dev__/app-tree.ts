// Whole screens in a test. uiHooks() in ui-fixture.ts plays one component; here every
// component of the tree keeps its own state and effects, as on a phone, and a list
// draws its rows. What the app's files import from each other is compiled for real.
import assert from "node:assert/strict";
import { posix } from "node:path";
import { compileUI, type UINode } from "./ui-fixture";

type Slot = { value?: any; deps?: unknown[]; cleanup?: void | (() => void) };
type Instance = { slots: Slot[]; alive: boolean };
type Element = UINode & { key?: unknown };
type Context = { values: unknown[]; Provider?: { context: Context } };

const same = (a: unknown[] | undefined, b: unknown[] | undefined) =>
  !!a && !!b && a.length === b.length && a.every((value, at) => Object.is(value, b[at]));
/** Keeps the key, which decides whether a component stays or begins again. */
export const element = (type: any, props: Record<string, any>, key?: unknown): Element => ({
  type,
  props,
  key,
});

export function uiTree() {
  const instances = new Map<string, Instance>();
  let current: Instance | undefined;
  let cursor = 0;
  let changed = false;
  let effects: (() => void)[] = [];
  let lateWrites = 0;
  let screen = (): unknown => null;
  let tree: unknown = null;

  const slot = (make: () => Slot): Slot => {
    assert.ok(current, "A hook outside of a component");
    return (current.slots[cursor++] ??= make());
  };
  const react = {
    Activity: "Activity",
    Fragment: "Fragment",
    useState(initial: any) {
      const owner = current!;
      const state = slot(() => ({ value: typeof initial === "function" ? initial() : initial }));
      const set = (next: any) => {
        if (!owner.alive) return void lateWrites++;
        const value = typeof next === "function" ? next(state.value) : next;
        if (Object.is(value, state.value)) return;
        state.value = value;
        changed = true;
      };
      return [state.value, set];
    },
    useRef: (value: any) => slot(() => ({ value: { current: value } })).value,
    useMemo(make: () => any, deps: unknown[]) {
      const memo = slot(() => ({}));
      if (!same(memo.deps, deps)) Object.assign(memo, { value: make(), deps });
      return memo.value;
    },
    createContext(value: unknown) {
      const context: Context = { values: [value] };
      context.Provider = { context };
      return context;
    },
    useContext: (context: Context) => context.values.at(-1),
    useSyncExternalStore(subscribe: (listener: () => void) => () => void, read: () => unknown) {
      const [, again] = react.useState(0);
      react.useEffect(() => subscribe(() => again((n: number) => n + 1)), [subscribe]);
      return read();
    },
    useCallback: (run: unknown, deps: unknown[]): any => react.useMemo(() => run, deps),
    useEffect(run: () => void | (() => void), deps?: unknown[]) {
      const effect = slot(() => ({}));
      if (same(effect.deps, deps)) return;
      effect.deps = deps;
      effects.push(() => {
        effect.cleanup?.();
        effect.cleanup = run();
      });
    },
  };
  const end = (id: string, instance: Instance) => {
    instance.alive = false;
    instance.slots.forEach(({ cleanup }) => cleanup?.());
    instances.delete(id);
  };

  /** Only drawn things are left in the result: components have become what they return. */
  function draw(node: any, path: string, seen: Set<string>): any {
    if (Array.isArray(node))
      return node.map((child, at) => draw(child, `${path}/${child?.key ?? at}`, seen));
    if (!node?.props) return node;
    const { type, props, key } = node as Element;
    if (!type) throw new Error("This test does not play a part of " + path);
    const { context } = type as { context?: Context };
    if (context) {
      context.values.push(props.value);
      const drawn = draw(props.children, `${path}/Provider`, seen);
      context.values.pop();
      return drawn;
    }
    if (typeof type === "function") {
      const id = `${path}<${type.name} ${key ?? ""}>`;
      const own = instances.get(id) ?? { slots: [], alive: true };
      instances.set(id, own);
      seen.add(id);
      const outer = { current, cursor };
      current = own;
      cursor = 0;
      const drawn = type(props);
      ({ current, cursor } = outer);
      return draw(drawn, id, seen);
    }
    const place = `${path}/${type}`;
    if (type === "Activity" && props.mode === "hidden") {
      // A page in the background keeps what it was, and nobody sees or reaches it.
      for (const id of instances.keys()) if (id.startsWith(place)) seen.add(id);
      return element(type, { ...props, children: null }, key);
    }
    const children = props.renderItem
      ? [
          props.ListHeaderComponent,
          props.data.length
            ? props.data.map((item: unknown, index: number) => ({
                ...props.renderItem({ item, index }),
                key: props.keyExtractor(item, index),
              }))
            : props.ListEmptyComponent,
          props.ListFooterComponent,
        ]
      : props.children;
    return element(type, { ...props, children: draw(children, place, seen) }, key);
  }

  return {
    react,
    get tree() {
      return tree;
    },
    /** Something set its state after it was gone. */
    get lateWrites() {
      return lateWrites;
    },
    render(next = screen) {
      screen = next;
      let rounds = 0;
      do {
        assert.ok(rounds++ < 20, "Effect/render loop");
        changed = false;
        const seen = new Set<string>();
        tree = draw(screen(), "", seen);
        for (const [id, instance] of instances) if (!seen.has(id)) end(id, instance);
        const due = effects;
        effects = [];
        due.forEach((run) => run());
      } while (changed);
      return tree;
    },
    unmount() {
      for (const [id, instance] of instances) end(id, instance);
    },
  };
}

/** The app's files as they import each other, by their path in apps/mobile. `played`
 *  has what the test stands in for, `real` is compiled around it, and what is left has
 *  to be plain rules from lib/, which run as they are. */
export function appModules(
  played: Record<string, unknown>,
  real: RegExp,
  globals: Record<string, unknown> = {},
) {
  const made = new Map<string, any>();
  const load = (path: string): any => {
    if (path in played) return played[path];
    if (made.has(path)) return made.get(path);
    if (!real.test(path)) {
      assert.ok(path.startsWith("lib/"), `Unexpected dependency ${path}`);
      return require("../" + path.slice(4));
    }
    const answers = new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_, name: string) =>
        load(name.startsWith(".") ? posix.join(posix.dirname(path), name) : name),
    });
    const module = compileUI("../../" + path, answers, globals);
    made.set(path, module);
    return module;
  };
  return load;
}
