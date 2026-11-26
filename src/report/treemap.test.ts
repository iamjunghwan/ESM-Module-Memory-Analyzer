import assert from "node:assert/strict";
import { test } from "node:test";
import { squarify, type Rect } from "./treemap.ts";

const BOX: Rect = { x: 10, y: 20, w: 600, h: 400 };
const VALUES = [500, 300, 120, 80, 80, 40, 10, 5, 1];
const EPS = 1e-6;
const area = (r: Rect) => r.w * r.h;

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

test("넓이가 값에 비례한다", () => {
  const rects = squarify(VALUES, BOX);
  const total = VALUES.reduce((s, v) => s + v, 0);
  rects.forEach((r, i) => {
    const expected = ((VALUES[i] as number) / total) * area(BOX);
    assert.ok(Math.abs(area(r) - expected) < area(BOX) * EPS, `${i}: ${area(r)} ≠ ${expected}`);
  });
});

test("모든 사각형이 영역 안에 있고 서로 겹치지 않는다", () => {
  const rects = squarify(VALUES, BOX);
  for (const r of rects) {
    assert.ok(r.x >= BOX.x - EPS && r.y >= BOX.y - EPS);
    assert.ok(r.x + r.w <= BOX.x + BOX.w + EPS && r.y + r.h <= BOX.y + BOX.h + EPS);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      assert.ok(overlap(rects[i] as Rect, rects[j] as Rect) < EPS, `${i}와 ${j}가 겹친다`);
    }
  }
});

test("정렬되지 않은 입력도 입력 순서대로 돌려준다", () => {
  const rects = squarify([1, 500, 30], BOX);
  const areas = rects.map(area);
  assert.ok((areas[1] as number) > (areas[2] as number) && (areas[2] as number) > (areas[0] as number));
});

test("0과 음수는 넓이 0이고 나머지가 영역을 채운다", () => {
  const rects = squarify([0, 10, -5, 10], BOX);
  assert.equal(area(rects[0] as Rect), 0);
  assert.equal(area(rects[2] as Rect), 0);
  assert.ok(Math.abs(area(rects[1] as Rect) + area(rects[3] as Rect) - area(BOX)) < area(BOX) * EPS);
});

test("빈 입력이나 넓이 0인 영역도 처리한다", () => {
  assert.deepEqual(squarify([], BOX), []);
  assert.deepEqual(squarify([1, 2], { x: 0, y: 0, w: 0, h: 100 }).map(area), [0, 0]);
});

test("같은 값들은 정사각형에 가깝게 놓는다", () => {
  const rects = squarify(Array.from({ length: 16 }, () => 1), { x: 0, y: 0, w: 400, h: 400 });
  for (const r of rects) assert.ok(Math.max(r.w / r.h, r.h / r.w) <= 2, `비율 ${r.w}x${r.h}`);
});
