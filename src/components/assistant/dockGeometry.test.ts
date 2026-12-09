import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BOX_WIDTH, BTN, DEFAULT_BOTTOM, EDGE, MIN_BOTTOM, PEEK, buttonLeftInBox, clampBottom, defaultDock, panelBox, parseDock, snapSide,
} from "./dockGeometry";

test("a never-moved button sits on the right above the page's own Add note button, tucked on a phone", () => {
  assert.deepEqual(defaultDock(1440), { side: "right", bottom: DEFAULT_BOTTOM, hidden: false });
  assert.equal(defaultDock(390).hidden, true);
  // The site page's Add note button is fixed 32px from the bottom and about 44px tall.
  assert.ok(DEFAULT_BOTTOM >= 32 + 44 + 8);
});

test("a stored position is trusted only when it is whole", () => {
  assert.deepEqual(parseDock('{"side":"left","bottom":200,"hidden":true}'), { side: "left", bottom: 200, hidden: true });
  for (const bad of [null, "", "{", '{"side":"top","bottom":1}', '{"side":"left","bottom":"x"}']) assert.equal(parseDock(bad), null, String(bad));
});

test("the button never leaves the window vertically", () => {
  assert.equal(clampBottom(-50, 800), MIN_BOTTOM);
  assert.equal(clampBottom(5000, 800), 800 - BTN - MIN_BOTTOM);
  assert.equal(clampBottom(Number.NaN, 800), DEFAULT_BOTTOM);
});

test("a release snaps to the nearer side", () => {
  assert.equal(snapSide(100, 1000), "left");
  assert.equal(snapSide(900, 1000), "right");
});

test("tucked, exactly PEEK pixels of the button stay on screen on either side", () => {
  // The box is flush with the screen edge; the screen edge is at BOX_WIDTH on the right, 0 on the left.
  const right = buttonLeftInBox("right", true);
  assert.equal(BOX_WIDTH - right, PEEK);
  const left = buttonLeftInBox("left", true);
  assert.equal(left + BTN, PEEK);
  // At rest the button is EDGE from the screen edge.
  assert.equal(BOX_WIDTH - (buttonLeftInBox("right", false) + BTN), EDGE);
});

test("the window opens above the button when there is room, otherwise along the side", () => {
  const tall = panelBox({ side: "right", bottom: 108, hidden: false }, { width: 1440, height: 1000 });
  assert.equal(tall.bottom, 108 + BTN + EDGE);
  assert.ok(tall.height > 0 && tall.bottom + tall.height <= 1000);
  const short = panelBox({ side: "left", bottom: 500, hidden: false }, { width: 1440, height: 700 });
  assert.equal(short.bottom, EDGE);
  assert.equal(short.side, "left");
  // Dragged high: the window opens under the button and never covers it.
  const high = panelBox({ side: "left", bottom: 624, hidden: false }, { width: 1440, height: 900 });
  assert.equal(high.bottom, EDGE);
  assert.ok(high.bottom + high.height <= 624 - EDGE, "the window reaches the button");
  const phone = panelBox({ side: "right", bottom: 108, hidden: true }, { width: 360, height: 700 });
  assert.equal(phone.width, 360 - 2 * EDGE);
});
