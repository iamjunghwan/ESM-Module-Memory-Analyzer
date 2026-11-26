export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Bruls 등의 squarified treemap. 결과는 values와 같은 순서.
 * 브라우저 스크립트에 toString()으로 들어가므로 바깥 스코프를 참조하지 않는다.
 */
export function squarify(values: number[], rect: Rect): Rect[] {
  const out: Rect[] = values.map(() => ({ x: rect.x, y: rect.y, w: 0, h: 0 }));
  const total = values.reduce((s, v) => s + (v > 0 ? v : 0), 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) return out;

  const scale = (rect.w * rect.h) / total;
  const order = values
    .map((_, i) => i)
    .filter((i) => (values[i] as number) > 0)
    .sort((a, b) => (values[b] as number) - (values[a] as number));
  const areaOf = (i: number) => (values[i] as number) * scale;

  let x = rect.x;
  let y = rect.y;
  let w = rect.w;
  let h = rect.h;
  let row: number[] = [];
  let rowArea = 0;

  const worst = (sum: number, min: number, max: number, side: number) => {
    const s2 = sum * sum;
    const side2 = side * side;
    return Math.max((side2 * max) / s2, s2 / (side2 * min));
  };

  const layoutRow = () => {
    if (w >= h) {
      const stripW = h > 0 ? rowArea / h : 0;
      let cy = y;
      for (const i of row) {
        const rh = stripW > 0 ? areaOf(i) / stripW : 0;
        out[i] = { x, y: cy, w: stripW, h: rh };
        cy += rh;
      }
      x += stripW;
      w = Math.max(0, w - stripW);
    } else {
      const stripH = w > 0 ? rowArea / w : 0;
      let cx = x;
      for (const i of row) {
        const rw = stripH > 0 ? areaOf(i) / stripH : 0;
        out[i] = { x: cx, y, w: rw, h: stripH };
        cx += rw;
      }
      y += stripH;
      h = Math.max(0, h - stripH);
    }
    row = [];
    rowArea = 0;
  };

  let k = 0;
  while (k < order.length) {
    const i = order[k] as number;
    const a = areaOf(i);
    if (row.length === 0) {
      row.push(i);
      rowArea = a;
      k++;
      continue;
    }
    const side = Math.min(w, h);
    const first = areaOf(row[0] as number); // order가 내림차순이라 행의 첫째가 가장 크다
    const last = areaOf(row[row.length - 1] as number);
    if (worst(rowArea + a, Math.min(last, a), first, side) <= worst(rowArea, last, first, side)) {
      row.push(i);
      rowArea += a;
      k++;
    } else {
      layoutRow();
    }
  }
  if (row.length > 0) layoutRow();
  return out;
}
