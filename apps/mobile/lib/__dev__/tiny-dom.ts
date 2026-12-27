// Just enough of a document for React's own renderer, so a test can see what React
// really does: which parts it draws again, what stays, when effects run. The parts of
// React Native are drawn as plain elements. Nothing here is a claim about a phone.
import { createElement, type ReactNode } from "react";

class TinyNode {
  childNodes: TinyNode[] = [];
  parentNode: TinyNode | null = null;
  ownerDocument: any;
  data = "";
  attributes: Record<string, string> = {};
  /** What the part of React Native was given last. */
  props: Record<string, any> = {};
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style: Record<string, any> = {
    setProperty(name: string, value: string) {
      this[name] = value;
    },
  };
  constructor(
    public nodeType: number,
    public nodeName: string,
  ) {}
  get tagName() {
    return this.nodeName;
  }
  get firstChild(): TinyNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): TinyNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): TinyNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(value: string) {
    this.childNodes = [];
    if (value) this.appendChild(text(value));
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(value: string) {
    this.data = value;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  removeChild(node: TinyNode) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    return node;
  }
  appendChild(node: TinyNode) {
    return this.insertBefore(node, null);
  }
  insertBefore(node: TinyNode, before: TinyNode | null) {
    node.remove();
    if (before) this.childNodes.splice(this.childNodes.indexOf(before), 0, node);
    else this.childNodes.push(node);
    node.parentNode = this;
    return node;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
  addEventListener() {}
  removeEventListener() {}
  /** Everything below with this test id. */
  all(id: string): TinyNode[] {
    return this.childNodes.flatMap((node) => [
      ...(node.attributes["data-id"] === id ? [node] : []),
      ...node.all(id),
    ]);
  }
  /** The only one with this test id. */
  one(id: string): TinyNode {
    const found = this.all(id);
    if (found.length !== 1) throw new Error(`${found.length} parts with the id ${id}`);
    return found[0];
  }
  /** Not under something that takes no space. */
  get shown(): boolean {
    return this.style.display !== "none" && (this.parentNode?.shown ?? true);
  }
}

const document: any = new TinyNode(9, "#document");
const element = (name: string) => {
  const node = new TinyNode(1, name);
  node.ownerDocument = document;
  return node;
};
const text = (value: string) => {
  const node = new TinyNode(3, "#text");
  node.data = value;
  node.ownerDocument = document;
  return node;
};
Object.assign(document, {
  createElement: element,
  createElementNS: (_space: string, name: string) => element(name),
  createTextNode: text,
  documentElement: element("html"),
  body: element("body"),
  activeElement: null,
});
class Frame {}
const window: any = {
  document,
  HTMLIFrameElement: Frame,
  addEventListener() {},
  removeEventListener() {},
  getSelection: () => null,
  event: undefined,
};
document.defaultView = window;

/** Before react-dom is loaded: it looks for these once. */
export function installTinyDom() {
  Object.assign(globalThis as any, {
    window,
    document,
    HTMLIFrameElement: Frame,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = require("react-dom/client") as {
    createRoot(node: unknown): { render(what: ReactNode): void; unmount(): void };
  };
  const box = element("div");
  document.body.appendChild(box);
  return { root: createRoot(box), box };
}

const flat = (style: any): Record<string, any> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {};
/** One part of React Native. Its last props stay on the node: node.props.onPress(). */
export const part = (name: string) =>
  function TinyPart(props: Record<string, any>) {
    const { children, testID, style } = props;
    const { display } = flat(typeof style === "function" ? style({ pressed: false }) : style);
    return createElement(
      name,
      {
        "data-id": testID,
        style: display ? { display } : undefined,
        ref: (node: any) => void (node && (node.props = props)),
      },
      children,
    );
  };
export const tinyNative = {
  View: part("div"),
  Text: part("span"),
  Pressable: part("button"),
  StyleSheet: { create: (styles: unknown) => styles, flatten: flat, hairlineWidth: 1 },
};
