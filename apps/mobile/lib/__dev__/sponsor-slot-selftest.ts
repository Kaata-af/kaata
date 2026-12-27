import assert from "node:assert/strict";
import { createListRest } from "../list-rest";
import { sponsorPictures } from "./sponsor-pictures-fixture";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function checkSlot() {
  let now = 0;
  const rest = createListRest(() => now);
  const hooks = uiHooks();
  const pictures = sponsorPictures(hooks.react);
  const { SponsorSlot } = compileUI("../../components/SponsorSlot", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      View: "View",
      StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: "absolute" } },
    },
    "../lib/sponsor-pictures": pictures.api,
  }) as typeof import("../../components/SponsorSlot");
  const file = "file:///sponsor-artwork/one.img";
  const ad = jsx("Ad", { slides: [{ image_url: file }] }) as never;
  const space = jsx("Template", {}) as never;
  const render = (present = true, cut = false) => hooks.render(() =>
    SponsorSlot({ rest, space, cut, children: present ? ad : null }) as any);
  const check = (tree: any, live: boolean) => {
    const [template, overlay] = tree.props.children;
    assert.equal(template.props.children, space);
    assert.equal(template.props.pointerEvents, "none");
    assert.equal(template.props.accessibilityElementsHidden, true);
    assert.equal(flattenStyle(template.props.style).opacity, 0);
    assert.equal(nodes(tree).some(node => node.type === "Ad"), live);
    if (live) assert.equal(flattenStyle(overlay.props.style).position, "absolute");
    assert.equal(tree.props.pointerEvents, live ? "auto" : "none");
  };
  check(render(false), false);
  now += 5000;
  check(render(), true);
  assert.equal(rest.canPress(), false);
  rest.held(true);
  now += 1000;
  rest.held(false);
  assert.equal(rest.canPress(), false, "A touch starting during layout stays unsafe");
  rest.held(true);
  assert.equal(rest.canPress(), true);
  render().props.onLayout();
  now += 1000;
  rest.held(false);
  assert.equal(rest.canPress(), false, "A layout change cancels an existing touch");
  rest.held(true);
  rest.held(false);
  assert.equal(rest.canPress(), true);
  check(render(true, true), false);
  check(render(false), false);
  check(render(), true);
  pictures.offline();
  pictures.api.pictureFailed(file);
  check(render(), false);
  pictures.openHome();
  await settleUI();
  check(render(), false);
  pictures.connect();
  await settleUI();
  check(render(), true);
  hooks.unmount();
}
void checkSlot().then(() => console.log("PASS sponsor slot: fixed space, withdrawal, Gold, failed artwork, retry and touch safety"));
