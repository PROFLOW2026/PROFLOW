import { familyOf } from './catalog';
import { activeBoard } from './document';
import { titledSheet, type DrawingContext, type DrawMark, type DrawnPage } from './drawing';
import { CONTROL_CIRCUITS_PER_SHEET, type FeedLink, type PanelDevice, type PanelDocument } from './types';

const INK = '#111111';
const GAP = 22;

/** A conductor must not pass through a coil or lamp, horizontally or vertically. */
export function linesCrossSymbols(marks: readonly DrawMark[]): boolean {
  const circles = marks.filter((mark) => mark.t === 'circle' && mark.r >= 10);
  return marks.some((mark) => {
    if (mark.t !== 'line' || !mark.dash) return false;
    return circles.some((circle) => {
      if (circle.t !== 'circle') return false;
      const horizontal = Math.abs(mark.y1 - mark.y2) < 0.5 && Math.abs(circle.cy - mark.y1) <= 0.5;
      const vertical = Math.abs(mark.x1 - mark.x2) < 0.5 && Math.abs(circle.cx - mark.x1) < circle.r - 0.5;
      if (!horizontal && !vertical) return false;
      const left = Math.min(mark.x1, mark.x2);
      const right = Math.max(mark.x1, mark.x2);
      const top = Math.min(mark.y1, mark.y2);
      const bottom = Math.max(mark.y1, mark.y2);
      return left < circle.cx - 0.5 && right > circle.cx + 0.5 || top < circle.cy - 0.5 && bottom > circle.cy + 0.5 && vertical;
    });
  });
}

function powerFeedNote(note: string | null | undefined): boolean {
  const text = note ?? '';
  return text.includes('הזנת הכוח') || text.includes('קטבי המגען') || text.includes('המשך הכוח');
}

interface Glyph {
  kind: 'mcb' | 'no' | 'nc' | 'open' | 'coil' | 'lamp' | 'clock' | 'sensor' | 'load' | 'button' | 'switched' | 'buzzer';
  label: string;
  sub?: string;
  owner?: string;
  deviceId?: string;
  load: boolean;
  closed?: boolean;
  breakBefore?: boolean;
}

interface Placed extends Glyph {
  entry: { x: number; y: number };
  exit: { x: number; y: number };
}

interface Branch {
  glyphs: Glyph[];
  caption: string;
}

function widthOf(kind: Glyph['kind']): number {
  if (kind === 'clock' || kind === 'sensor' || kind === 'load' || kind === 'switched') return 78;
  if (kind === 'coil' || kind === 'mcb' || kind === 'buzzer') return 44;
  return 40;
}

function line(marks: DrawMark[], x1: number, y1: number, x2: number, y2: number, dash = true): void {
  if (Math.abs(x1 - x2) < 0.4 && Math.abs(y1 - y2) < 0.4) return;
  marks.push({ t: 'line', x1, y1, x2, y2, sw: 1.15, dash });
}

function dot(marks: DrawMark[], x: number, y: number): void {
  marks.push({ t: 'circle', cx: x, cy: y, r: 2.2, fill: INK, stroke: INK, sw: 0.4 });
}

function box(marks: DrawMark[], left: number, top: number, right: number, bottom: number): void {
  line(marks, left, top, right, top, false);
  line(marks, right, top, right, bottom, false);
  line(marks, right, bottom, left, bottom, false);
  line(marks, left, bottom, left, top, false);
}

function paintGlyph(marks: DrawMark[], glyph: Glyph, entryX: number, exitX: number, y: number): void {
  const mid = (entryX + exitX) / 2;
  if (glyph.kind === 'mcb') {
    box(marks, entryX, y - 12, exitX, y + 12);
    line(marks, entryX + 6, y + 7, exitX - 6, y - 7, false);
    marks.push({ t: 'text', x: mid, y: y + 4, text: 'מא״ז', size: 8, anchor: 'middle' });
  } else if (glyph.kind === 'coil' || glyph.kind === 'buzzer') {
    const radius = 13;
    line(marks, entryX, y, mid - radius, y, false);
    line(marks, mid + radius, y, exitX, y, false);
    marks.push({ t: 'circle', cx: mid, cy: y, r: radius, stroke: INK, sw: 1.25 });
    marks.push({ t: 'text', x: mid, y: y + 3, text: glyph.kind === 'buzzer' ? 'זמזם' : 'סליל', size: 8, anchor: 'middle' });
  } else if (glyph.kind === 'lamp') {
    const radius = 11;
    line(marks, entryX, y, mid - radius, y, false);
    line(marks, mid + radius, y, exitX, y, false);
    marks.push({ t: 'circle', cx: mid, cy: y, r: radius, stroke: INK, sw: 1.2 });
    line(marks, mid - 7, y - 7, mid + 7, y + 7, false);
    line(marks, mid + 7, y - 7, mid - 7, y + 7, false);
  } else if (glyph.kind === 'clock' || glyph.kind === 'sensor' || glyph.kind === 'load' || glyph.kind === 'switched') {
    box(marks, entryX, y - 16, exitX, y + 16);
    if (glyph.kind === 'clock') {
      marks.push({ t: 'circle', cx: mid, cy: y - 2, r: 7, stroke: INK, sw: 1 });
      line(marks, mid, y - 2, mid, y - 7, false);
      line(marks, mid, y - 2, mid + 4, y - 1, false);
    }
    const title = glyph.kind === 'load' ? 'צרכן'
      : glyph.kind === 'switched' ? 'יציאה ממותגת'
      : glyph.kind === 'clock' ? 'שעון'
      : glyph.label.includes('אור') ? 'חיישן אור'
      : glyph.label.includes('נוכחות') ? 'גלאי'
      : glyph.label.includes('מצוף') ? 'מצוף'
      : 'אביזר';
    marks.push({ t: 'text', x: mid, y: glyph.kind === 'switched' ? y - 52 : y + 12, text: title, size: 8, anchor: 'middle' });
    if (glyph.kind === 'switched') marks.push({ t: 'text', x: entryX + 4, y: y - 8, text: 'יציאה', size: 7, anchor: 'start' });
    else {
      marks.push({ t: 'text', x: entryX + 4, y: y - 8, text: 'הזנה', size: 7, anchor: 'start' });
      marks.push({ t: 'text', x: exitX - 4, y: y - 8, text: 'החזרה', size: 7, anchor: 'end' });
    }
  } else {
    const leftDot = entryX + 8;
    const rightDot = exitX - 8;
    line(marks, entryX, y, leftDot, y, false);
    line(marks, rightDot, y, exitX, y, false);
    marks.push({ t: 'circle', cx: leftDot, cy: y, r: 1.6, fill: INK, stroke: INK, sw: 0.4 });
    marks.push({ t: 'circle', cx: rightDot, cy: y, r: 1.6, fill: INK, stroke: INK, sw: 0.4 });
    if (glyph.kind === 'nc' || glyph.closed) {
      line(marks, leftDot, y, rightDot, y, false);
      line(marks, mid - 8, y - 7, mid + 8, y + 7, false);
    } else if (glyph.kind !== 'open') line(marks, leftDot, y, leftDot + 10, y - 10, false);
    if (glyph.kind === 'button') {
      marks.push({ t: 'circle', cx: mid, cy: y - 18, r: 4, stroke: INK, sw: 1 });
      line(marks, mid, y - 14, mid, y - 8, false);
      marks.push({ t: 'text', x: exitX - 2, y: y + 12, text: glyph.closed ? 'NC' : 'NO', size: 8, anchor: 'end' });
    }
  }
  if (glyph.label) marks.push({ t: 'text', x: mid, y: y - (glyph.kind === 'button' ? 34 : 26), text: glyph.label, size: 9, anchor: 'middle' });
  if (glyph.sub && glyph.sub !== 'selector' && glyph.kind !== 'coil') marks.push({ t: 'text', x: mid, y: y + 30, text: glyph.sub, size: 8, anchor: 'middle' });
}

function placeRow(marks: DrawMark[], glyphs: readonly Glyph[], left: number, y: number): Placed[] {
  const placed: Placed[] = [];
  let cursor = left;
  glyphs.forEach((glyph, index) => {
    if (index > 0) cursor += GAP;
    const entry = { x: cursor, y };
    const exit = { x: cursor + widthOf(glyph.kind), y };
    paintGlyph(marks, glyph, entry.x, exit.x, y);
    const previous = placed[placed.length - 1];
    if (previous && !glyph.breakBefore && previous.kind !== 'open') line(marks, previous.exit.x, y, entry.x, y);
    placed.push({ ...glyph, entry, exit });
    cursor = exit.x;
  });
  return placed;
}

function deviceGlyph(device: PanelDevice, edge?: FeedLink): Glyph {
  const family = familyOf(device);
  const description = device.rating.description ?? '';
  const label = `${device.tag} ${description}`.trim();
  if (description.includes('פיקוד') || description === 'מא״ז' || description === 'מא״ז כוח' || family === 'mcb') {
    return { kind: 'mcb', label, deviceId: device.id, load: false };
  }
  if (family === 'pushbutton' || family === 'estop') {
    return { kind: 'button', label, deviceId: device.id, load: false, closed: edge?.contact === 'nc' || family === 'estop' };
  }
  if (family === 'indicator') return { kind: 'lamp', label, deviceId: device.id, load: true };
  if (family === 'timer') return { kind: 'clock', label, deviceId: device.id, load: true, owner: device.tag };
  if (family === 'photocell' || family === 'presence' || family === 'float') return { kind: 'sensor', label, deviceId: device.id, load: true, owner: device.tag };
  if (family === 'buzzer') return { kind: 'buzzer', label, deviceId: device.id, load: true };
  if (family === 'contactor' || family === 'relay' || family === 'step' || family === 'delay') {
    return { kind: 'coil', label, sub: family === 'step' ? 'step' : '', deviceId: device.id, load: true };
  }
  return { kind: edge?.contact === 'nc' ? 'nc' : edge?.contact === 'no' ? 'no' : 'open', label, deviceId: device.id, load: false, closed: edge?.contact === 'nc' };
}

function hostTag(devices: readonly PanelDevice[], role: string | null | undefined): string {
  if (!role) return '';
  const host = devices.find((device) => device.tag === role || (device.rating.description ?? '') === role);
  return host?.tag || role;
}

function insertedContact(edge: FeedLink, devices: readonly PanelDevice[]): Glyph | null {
  const tag = hostTag(devices, edge.ofCoil);
  if (edge.state === 'open') return { kind: 'open', label: 'מגע לא שויך', load: false };
  if (edge.state === 'switched' && edge.ofCoil) return { kind: 'switched', label: tag ? `${tag} יציאה` : 'יציאה ממותגת', owner: tag, load: false };
  if (edge.contact && edge.ofCoil) {
    const closed = edge.contact === 'nc';
    return { kind: closed ? 'nc' : 'no', label: `${tag} ${closed ? 'NC' : 'NO'}`, owner: tag, load: false, closed };
  }
  return null;
}

function selectorPole(selector: PanelDevice, state: string, open = false): Glyph {
  return {
    kind: open ? 'open' : 'no',
    label: open ? `${selector.tag} ${state} לא שויך` : `${selector.tag} ${state}`,
    sub: 'selector',
    deviceId: selector.id,
    owner: selector.tag,
    load: false,
  };
}

function glyphsForEdge(edge: FeedLink, devices: readonly PanelDevice[], circuitName: string, cable: string): Glyph[] {
  const target = devices.find((device) => device.id === edge.toDeviceId);
  const family = target ? familyOf(target) : '';
  const targetIsContact = family === 'pushbutton' || family === 'estop' || family === 'selector' || family === 'float';
  const glyphs: Glyph[] = [];
  if (!targetIsContact) {
    const inserted = insertedContact(edge, devices);
    if (inserted) glyphs.push(inserted);
  }
  if (edge.wireRole === 'load') {
    glyphs.push({ kind: 'load', label: 'יציאת המעגל', sub: cable || circuitName, load: true });
    return glyphs;
  }
  if (edge.state === 'open') {
    if (target && family === 'indicator') glyphs.push({ ...deviceGlyph(target, edge), breakBefore: true });
    return glyphs;
  }
  if (target) glyphs.push(deviceGlyph(target, edge));
  return glyphs;
}

function compileCircuit(document: PanelDocument, circuitId: string): { mcb: PanelDevice | null; branches: Branch[]; holds: FeedLink[]; devices: PanelDevice[] } {
  const board = activeBoard(document);
  const circuit = board.circuits.find((item) => item.id === circuitId);
  const devices = board.devices.filter((device) => device.circuitId === circuitId);
  const ids = new Set(devices.map((device) => device.id));
  const links = board.links.filter((link) => link.role === 'control' && link.wireRole !== 'power' && link.wireRole !== 'logic' && !powerFeedNote(link.note)
    && ids.has(link.toDeviceId));
  const described = (device: PanelDevice) => device.rating.description ?? '';
  const controlMcb = devices.find((device) => described(device).includes('פיקוד')) ?? null;
  const plainMcb = devices.find((device) => described(device) === 'מא״ז') ?? null;
  const powerMcb = devices.find((device) => described(device) === 'מא״ז כוח') ?? null;
  const externalFrom = links.find((link) => !ids.has(link.fromId))?.fromId;
  const externalMcb = externalFrom ? board.devices.find((device) => device.id === externalFrom) ?? null : null;
  const localMcb = controlMcb ?? plainMcb ?? (externalMcb ? null : powerMcb);
  const origin = localMcb?.id ?? externalMcb?.id ?? '';
  const selector = devices.find((device) => familyOf(device) === 'selector');
  const holds = links.filter((link) => link.wireRole === 'hold');
  const caption = circuit?.name ?? '';
  const cable = circuit?.cable?.trim() ?? '';
  if (selector && links.some((link) => link.fromId === selector.id && link.state)) {
    const branches: Branch[] = [];
    const hand = links.find((link) => link.fromId === selector.id && (link.state === 'ידני' || link.state === 'מקומי'));
    if (hand?.state) branches.push({ caption: `${selector.tag} ${hand.state}`, glyphs: [selectorPole(selector, hand.state), ...glyphsForEdge(hand, devices, caption, cable)] });
    const auto = links.find((link) => link.fromId === selector.id && link.state === 'אוטומטי');
    if (auto) branches.push({ caption: `${selector.tag} אוטומטי`, glyphs: [selectorPole(selector, 'אוטומטי'), ...glyphsForEdge(auto, devices, caption, cable)] });
    else {
      const remote = links.some((link) => link.state === 'מקומי');
      branches.push({ caption: `${selector.tag} ${remote ? 'מרוחק' : 'אוטומטי'}`, glyphs: [selectorPole(selector, remote ? 'מרוחק' : 'אוטומטי', true)] });
    }
    const supply = links.filter((link) => link.wireRole === 'supply');
    for (const edge of supply) branches.push({ caption, glyphs: glyphsForEdge(edge, devices, caption, cable) });
    return { mcb: localMcb ?? externalMcb, branches, holds, devices };
  }
  const outs = links.filter((link) => link.fromId === origin && link.wireRole !== 'hold');
  const seen = new Set<string>();
  const branches = outs.map((edge) => {
    const glyphs = glyphsForEdge(edge, devices, caption, cable);
    let cursor: FeedLink | undefined = edge;
    while (cursor && cursor.wireRole !== 'supply' && cursor.wireRole !== 'load' && cursor.state !== 'open' && cursor.state !== 'switched') {
      if (seen.has(cursor.toDeviceId)) break;
      seen.add(cursor.toDeviceId);
      const next: FeedLink | undefined = links.find((link) => link.fromId === cursor?.toDeviceId && link.wireRole !== 'hold');
      if (!next) break;
      glyphs.push(...glyphsForEdge(next, devices, caption, cable));
      cursor = next;
    }
    return { caption, glyphs };
  });
  return { mcb: localMcb, branches, holds, devices };
}

function withSupplyKind(voltage: string, kind: 'ac' | 'dc' | null | undefined): string {
  const text = voltage.trim();
  if (!kind) return text;
  const token = kind === 'ac' ? 'AC' : 'DC';
  if (new RegExp(`\\b${token}\\b`, 'i').test(text)) return text;
  return `${text} ${token}`;
}

function supplyText(voltage: string, kind: 'ac' | 'dc' | null | undefined): string {
  if (!voltage) return 'מתח פיקוד לא הוגדר';
  return `מתח פיקוד ${withSupplyKind(voltage, kind)}`;
}

function returnText(voltage: string, kind: 'ac' | 'dc' | null | undefined): string {
  if (!voltage) return '';
  const text = withSupplyKind(voltage, kind);
  if (kind === 'dc') return `החזרה − · ${text}`;
  if (kind === 'ac') return `החזרה N · ${text}`;
  return `החזרה · ${voltage}`;
}

function drawHold(marks: DrawMark[], hold: FeedLink, placed: readonly Placed[], ownerTag: string): void {
  const from = placed.find((glyph) => glyph.deviceId === hold.fromId);
  const to = placed.find((glyph) => glyph.deviceId === hold.toDeviceId && glyph.kind === 'coil');
  if (!from || !to) return;
  const y = from.exit.y + 46;
  const right = Math.max(from.exit.x, to.entry.x);
  const left = Math.min(from.exit.x, to.entry.x);
  const contactRight = (left + right) / 2 + 20;
  const contactLeft = contactRight - 40;
  dot(marks, from.exit.x, from.exit.y);
  dot(marks, to.entry.x, to.entry.y);
  line(marks, from.exit.x, from.exit.y, from.exit.x, y);
  line(marks, to.entry.x, to.entry.y, to.entry.x, y);
  line(marks, right, y, contactRight, y);
  line(marks, contactLeft, y, left, y);
  paintGlyph(marks, { kind: 'no', label: '', load: false }, contactLeft, contactRight, y);
  marks.push({ t: 'text', x: (contactLeft + contactRight) / 2, y: y + 22, text: `מגע עזר NO של ${ownerTag || hold.ofCoil || 'המגען'}`, size: 8, anchor: 'middle' });
}

function drawLogic(marks: DrawMark[], placed: readonly Placed[]): void {
  for (const glyph of placed) {
    if (!glyph.owner || glyph.sub === 'selector' || (glyph.kind !== 'no' && glyph.kind !== 'nc' && glyph.kind !== 'switched')) continue;
    const host = placed.find((item) => item !== glyph && (item.owner === glyph.owner || item.label.includes(glyph.owner ?? '—')));
    if (!host) continue;
    const logicY = glyph.entry.y + (glyph.kind === 'switched' ? 30 : 18);
    marks.push({ t: 'text', x: (glyph.entry.x + glyph.exit.x) / 2, y: logicY, text: 'לוגי · לא מוליך', size: 7, anchor: 'middle' });
  }
}

interface Body { left: number; right: number; top: number; bottom: number }

function bodyOf(glyph: Placed): Body {
  const half = glyph.kind === 'clock' || glyph.kind === 'sensor' || glyph.kind === 'load' || glyph.kind === 'switched' ? 16 : 14;
  return {
    left: Math.min(glyph.entry.x, glyph.exit.x),
    right: Math.max(glyph.entry.x, glyph.exit.x),
    top: glyph.entry.y - half,
    bottom: glyph.entry.y + half,
  };
}

function segmentCrosses(x1: number, y1: number, x2: number, y2: number, body: Body): boolean {
  const left = body.left + 2;
  const right = body.right - 2;
  const top = body.top + 2;
  const bottom = body.bottom - 2;
  if (right <= left || bottom <= top) return false;
  if (Math.abs(y1 - y2) < 0.5) {
    if (y1 <= top || y1 >= bottom) return false;
    const a = Math.min(x1, x2);
    const b = Math.max(x1, x2);
    return Math.min(b, right) - Math.max(a, left) > 1;
  }
  if (Math.abs(x1 - x2) < 0.5) {
    if (x1 <= left || x1 >= right) return false;
    const a = Math.min(y1, y2);
    const b = Math.max(y1, y2);
    return Math.min(b, bottom) - Math.max(a, top) > 1;
  }
  return false;
}

let routeFaults: string[] = [];

/** Conductors that still pass through a symbol after routing. */
export function controlRouteFaults(): readonly string[] {
  return routeFaults;
}

function drawSelectorLink(marks: DrawMark[], placed: readonly Placed[]): void {
  const poles = placed.filter((glyph) => glyph.sub === 'selector').sort((a, b) => a.entry.y - b.entry.y);
  if (poles.length === 0) return;
  if (poles.length >= 2) {
    const x = poles[0]!.entry.x - 11;
    line(marks, x, poles[0]!.entry.y + 16, x, poles[poles.length - 1]!.entry.y - 16, true);
  }
  const y = poles.length >= 2 ? (poles[0]!.entry.y + poles[poles.length - 1]!.entry.y) / 2 : poles[0]!.entry.y + 20;
  marks.push({ t: 'text', x: poles[0]!.exit.x + 8, y, text: `${poles[0]!.owner ?? ''} קשר מכני. באפס שני המגעים פתוחים.`, size: 8, anchor: 'start' });
}

function separateCrossings(marks: DrawMark[]): void {
  const conductors = marks.flatMap((mark, index) => (mark.t === 'line' && mark.dash && !mark.chrome ? [{ mark, index }] : []));
  const hops = new Map<number, number[]>();
  for (const vertical of conductors) {
    if (vertical.mark.t !== 'line' || Math.abs(vertical.mark.x1 - vertical.mark.x2) > 0.6) continue;
    const x = vertical.mark.x1;
    const top = Math.min(vertical.mark.y1, vertical.mark.y2);
    const bottom = Math.max(vertical.mark.y1, vertical.mark.y2);
    for (const horizontal of conductors) {
      if (horizontal.mark.t !== 'line' || Math.abs(horizontal.mark.y1 - horizontal.mark.y2) > 0.6) continue;
      const y = horizontal.mark.y1;
      const left = Math.min(horizontal.mark.x1, horizontal.mark.x2);
      const right = Math.max(horizontal.mark.x1, horizontal.mark.x2);
      if (y <= top + 2 || y >= bottom - 2 || x <= left + 2 || x >= right - 2) continue;
      const joined = marks.some((item) => item.t === 'circle' && item.r >= 2 && Math.hypot(item.cx - x, item.cy - y) < 3.5);
      if (joined) continue;
      const list = hops.get(vertical.index) ?? [];
      list.push(y);
      hops.set(vertical.index, list);
    }
  }
  const replacements = [...hops.entries()].sort((a, b) => b[0] - a[0]);
  for (const [index, ys] of replacements) {
    const mark = marks[index];
    if (!mark || mark.t !== 'line') continue;
    const start = Math.min(mark.y1, mark.y2);
    const end = Math.max(mark.y1, mark.y2);
    const points = [...new Set(ys.map((y) => Math.round(y)))].filter((y) => y - 6 > start && y + 6 < end).sort((a, b) => a - b);
    const parts: DrawMark[] = [];
    let cursor = start;
    for (const y of points) {
      if (y - 5 > cursor) parts.push({ t: 'line', x1: mark.x1, y1: cursor, x2: mark.x1, y2: y - 5, sw: mark.sw, dash: true });
      parts.push({ t: 'line', x1: mark.x1, y1: y - 5, x2: mark.x1 - 7, y2: y - 5, sw: mark.sw, dash: true });
      parts.push({ t: 'line', x1: mark.x1 - 7, y1: y - 5, x2: mark.x1 - 7, y2: y + 5, sw: mark.sw, dash: true });
      parts.push({ t: 'line', x1: mark.x1 - 7, y1: y + 5, x2: mark.x1, y2: y + 5, sw: mark.sw, dash: true });
      cursor = y + 5;
    }
    if (end > cursor) parts.push({ t: 'line', x1: mark.x1, y1: cursor, x2: mark.x2, y2: end, sw: mark.sw, dash: true });
    marks.splice(index, 1, ...parts);
  }
}

function drawPowerReference(marks: DrawMark[], coil: Placed, powerTag: string, top: number): void {
  const mid = (coil.entry.x + coil.exit.x) / 2;
  const left = mid - 85;
  const right = mid + 85;
  box(marks, left, top, right, top + 36);
  marks.push({ t: 'text', x: (left + right) / 2, y: top + 14, text: 'מגע כוח של אותו ממסר', size: 8, anchor: 'middle' });
  marks.push({ t: 'text', x: (left + right) / 2, y: top + 28, text: powerTag ? `הפניה לחד־קווי ${powerTag}` : 'הפניה לחד־קווי', size: 8, anchor: 'middle' });
  marks.push({ t: 'text', x: (left + right) / 2, y: top - 8, text: 'קשר לוגי. לא מוליך.', size: 8, anchor: 'middle' });
}

/** One compact ladder. Supply enters on the left and the path runs right. */
function drawLadder(
  marks: DrawMark[],
  document: PanelDocument,
  circuitIds: readonly string[],
  top: number,
  left: number,
): { width: number; height: number } {
  const board = activeBoard(document);
  const compiled = circuitIds.map((id) => ({ id, ...compileCircuit(document, id) }));
  const circuit = board.circuits.find((item) => item.id === circuitIds[0]);
  const voltage = circuit?.controlVoltage?.trim() ?? '';
  const kind = circuit?.controlSupplyKind ?? null;
  const coilVoltage = circuit?.coilVoltage?.trim() ?? '';
  const names = circuitIds.map((id) => board.circuits.find((item) => item.id === id)?.name ?? '').filter(Boolean);
  let far = left + 160;
  const bump = (x: number) => { if (x > far) far = x; };
  marks.push({ t: 'text', x: left, y: top, text: names.join(' · '), size: 11, anchor: 'start' });
  marks.push({ t: 'text', x: left, y: top + 16, text: supplyText(voltage, kind), size: 10, anchor: 'start' });
  if (coilVoltage) marks.push({ t: 'text', x: left, y: top + 32, text: `מתח סליל ${withSupplyKind(coilVoltage, kind)}`, size: 10, anchor: 'start' });
  const powers = [...new Set(compiled.flatMap((item) => item.devices).filter((device) => familyOf(device) === 'mcb' && !(device.rating.description ?? '').includes('פיקוד')).map((device) => device.tag))];
  const coils = [...new Set(compiled.flatMap((item) => item.devices).filter((device) => familyOf(device) === 'contactor' || familyOf(device) === 'step').map((device) => device.tag))];
  const reference = [powers.length ? `מא״ז ${powers.join(', ')}` : null, coils.length ? `סליל ${coils.join(', ')}` : null].filter(Boolean).join(' · ');
  const sharedHeader = circuitIds.length > 1;
  if (reference) marks.push({ t: 'text', x: left, y: top + (coilVoltage ? 48 : 32), text: `הפניה לחד־קווי: ${reference}`, size: 9, anchor: 'start' });
  if (sharedHeader) marks.push({ t: 'text', x: left, y: top + (coilVoltage ? 64 : 48), text: 'הזנת פיקוד משותפת', size: 10, anchor: 'start' });
  const mcb = compiled.find((item) => item.mcb)?.mcb ?? null;
  const yMcb = top + (sharedHeader ? 118 : 100);
  let distributionX = left;
  if (mcb) {
    const glyph = deviceGlyph(mcb);
    const placedMcb = placeRow(marks, [glyph], left, yMcb)[0];
    if (placedMcb) {
      line(marks, placedMcb.entry.x - 18, yMcb, placedMcb.entry.x, yMcb);
      marks.push({ t: 'text', x: placedMcb.entry.x - 4, y: yMcb - 14, text: 'הזנה', size: 9, anchor: 'end' });
      distributionX = placedMcb.exit.x;
      bump(placedMcb.exit.x);
    }
  }
  const branches = compiled.flatMap((item) => item.branches.filter((branch) => branch.glyphs.length > 0));
  let branchY = yMcb + 70;
  const placed: Placed[] = [];
  const closers: { x: number; y: number }[] = [];
  const coilAt = new Map<string, Placed>();
  const branchYs: number[] = [];
  const coilLane = distributionX + 210;
  for (const branch of branches) {
    const coilGlyph = branch.glyphs.find((glyph) => glyph.kind === 'coil' && glyph.deviceId);
    const rest = branch.glyphs.filter((glyph) => glyph !== coilGlyph);
    const open = rest.some((glyph) => glyph.kind === 'open' || glyph.breakBefore);
    dot(marks, distributionX, branchY);
    const row = rest.length > 0 ? placeRow(marks, rest, distributionX + GAP, branchY) : [];
    if (row[0]) line(marks, distributionX, branchY, row[0].entry.x, branchY);
    const from = row.length > 0 ? row[row.length - 1]!.exit : { x: distributionX, y: branchY };
    bump(from.x);
    let coil = coilGlyph?.deviceId ? coilAt.get(coilGlyph.deviceId) : undefined;
    if (coilGlyph && !coil && !open) {
      const coilX = Math.max(coilLane, from.x + GAP);
      coil = placeRow(marks, [coilGlyph], coilX, branchY)[0];
      if (coil?.deviceId) coilAt.set(coil.deviceId, coil);
      if (coil) {
        line(marks, from.x, from.y, coil.entry.x, coil.entry.y);
        dot(marks, coil.entry.x, coil.entry.y);
        bump(coil.exit.x);
      }
    } else if (coil && !open) {
      line(marks, from.x, from.y, coil.entry.x, from.y);
      line(marks, coil.entry.x, from.y, coil.entry.x, coil.entry.y);
      dot(marks, from.x, from.y);
      dot(marks, coil.entry.x, coil.entry.y);
      bump(Math.max(from.x, coil.exit.x));
    }
    placed.push(...row);
    if (coil && !placed.includes(coil)) placed.push(coil);
    const loadedHere = row.some((glyph) => glyph.load) && !open;
    if (coil && voltage && !open && !closers.some((point) => point.x === coil.exit.x && point.y === coil.exit.y)) closers.push(coil.exit);
    else if (loadedHere && voltage && row.length > 0) closers.push(row[row.length - 1]!.exit);
    else if (!open && !coil && row.length > 0 && !/פתוח|לא שויך/.test(row[row.length - 1]!.label)) {
      marks.push({ t: 'text', x: from.x + 4, y: branchY + 16, text: 'אין סגירה להחזרה', size: 8, anchor: 'start' });
    }
    branchYs.push(branchY);
    branchY += rest.some((glyph) => glyph.kind === 'button') || coilGlyph ? 96 : 88;
  }
  const lastBranch = branchYs[branchYs.length - 1];
  if (lastBranch != null) line(marks, distributionX, yMcb, distributionX, lastBranch);
  const holds = compiled.flatMap((item) => item.holds);
  for (const hold of holds) {
    const owner = compiled.flatMap((item) => item.devices).find((device) => device.id === hold.toDeviceId);
    drawHold(marks, hold, placed, owner?.tag ?? '');
    branchY += 36;
  }
  drawLogic(marks, placed);
  drawSelectorLink(marks, placed);
  let bottom = branchY;
  if (closers.length > 0 && voltage) {
    const bodies = placed.map(bodyOf);
    const lane = Math.max(...bodies.map((body) => body.right), ...closers.map((point) => point.x)) + 28;
    const returnY = branchY + 22;
    for (const point of closers) {
      line(marks, point.x, point.y, lane, point.y);
      dot(marks, point.x, point.y);
      dot(marks, lane, point.y);
    }
    const topReturn = Math.min(...closers.map((point) => point.y));
    line(marks, lane, topReturn, lane, returnY);
    marks.push({ t: 'text', x: lane, y: returnY + 16, text: returnText(voltage, kind), size: 10, anchor: 'start' });
    bump(lane + 120);
    bottom = returnY + 28;
  } else if (!voltage && branches.length > 0) {
    marks.push({ t: 'text', x: left, y: branchY, text: 'החזרה לא הוגדרה', size: 10, anchor: 'start' });
    bottom = branchY + 16;
  }
  const step = placed.find((glyph) => glyph.sub === 'step');
  if (step) {
    drawPowerReference(marks, step, powers[0] ?? '', bottom + 16);
    bump(step.exit.x + 90);
    bottom += 70;
  }
  separateCrossings(marks);
  for (const mark of marks) {
    if (mark.t !== 'line' || !mark.dash || mark.chrome) continue;
    if (placed.some((glyph) => segmentCrosses(mark.x1, mark.y1, mark.x2, mark.y2, bodyOf(glyph)))) routeFaults.push('wire-through-symbol');
  }
  return { width: far - left + 24, height: bottom - top + 24 };
}

function sheetWiringOpen(sheet: { connectionsDefined?: boolean; sourceNote: string }): boolean {
  return sheet.connectionsDefined === false || sheet.sourceNote.includes('החיבורים טרם הוגדרו');
}

/** Page number used by the single-line cross-reference. Two defined circuits share one sheet. */
export function controlSheetNumber(document: PanelDocument, circuitId: string): number {
  const sheets = activeBoard(document).sheets ?? [];
  const defined = sheets.filter((sheet) => !sheetWiringOpen(sheet));
  const index = defined.findIndex((sheet) => sheet.circuitId === circuitId);
  if (index >= 0) return Math.floor(index / CONTROL_CIRCUITS_PER_SHEET) + 1;
  if (sheets.some((sheet) => sheet.circuitId === circuitId && sheetWiringOpen(sheet))) {
    return Math.floor(defined.length / CONTROL_CIRCUITS_PER_SHEET) + (defined.length % CONTROL_CIRCUITS_PER_SHEET === 0 ? 0 : 1) + 1;
  }
  return -1;
}

function sharedGroups(document: PanelDocument, circuitIds: readonly string[]): string[][] {
  const board = activeBoard(document);
  const groups: string[][] = [];
  const used = new Set<string>();
  for (const id of circuitIds) {
    if (used.has(id)) continue;
    const linked = circuitIds.filter((other) => other !== id && board.links.some((link) => {
      const from = board.devices.find((device) => device.id === link.fromId);
      const to = board.devices.find((device) => device.id === link.toDeviceId);
      if (!from || !to || link.role !== 'control') return false;
      return (from.circuitId === id && to.circuitId === other) || (from.circuitId === other && to.circuitId === id);
    }));
    const group = [id, ...linked];
    group.forEach((item) => used.add(item));
    groups.push(group);
  }
  return groups;
}

/** Ladder schematic. Wires stop at symbol terminals. A shared feed never meets a return rail. */
export function controlPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const width = 1191;
  const height = 842;
  const sheets = board.sheets ?? [];
  const defined = sheets.filter((sheet) => !sheetWiringOpen(sheet));
  const open = sheets.filter(sheetWiringOpen);
  const pages: (typeof sheets)[] = [];
  for (let index = 0; index < defined.length; index += CONTROL_CIRCUITS_PER_SHEET) pages.push(defined.slice(index, index + CONTROL_CIRCUITS_PER_SHEET));
  routeFaults = [];
  const total = pages.length + (open.length > 0 ? 1 : 0);
  if (total === 0) return [];
  const drawn = pages.map((group, pageIndex) => {
    const title = group.length === 1 ? group[0]!.title : 'סכמות פיקוד';
    const marks: DrawMark[] = [
      ...titledSheet(document, context, title, pageIndex + 1, total, 'טיוטה', width, height),
      { t: 'text', x: width - 36, y: 36, text: 'תרשים פונקציונלי. טיוטה. אינו חיווט מאומת.', size: 11, anchor: 'end' },
    ];
    let x = 56;
    let y = 58;
    let rowBottom = y;
    for (const bundle of sharedGroups(document, group.map((sheet) => sheet.circuitId))) {
      if (x > 80 && x > width - 520) {
        x = 56;
        y = rowBottom + 8;
        rowBottom = y;
      }
      const used = drawLadder(marks, document, bundle, y, x);
      x += used.width + 28;
      rowBottom = Math.max(rowBottom, y + used.height);
    }
    return { width, height, marks, hits: [] };
  });
  if (open.length === 0) return drawn;
  const marks: DrawMark[] = [
    ...titledSheet(document, context, 'תבניות ללא סכמת פיקוד מוגדרת', drawn.length + 1, total, 'טיוטה', width, height),
    { t: 'text', x: width - 36, y: 36, text: 'הרכב ציוד בלבד. הקשרים לא הוגדרו, ולא הומצא חיווט.', size: 11, anchor: 'end' },
  ];
  open.forEach((sheet, index) => {
    const circuit = board.circuits.find((item) => item.id === sheet.circuitId);
    const number = circuit?.circuitNumber?.trim();
    const label = [number, sheet.title].filter(Boolean).join(' · ');
    marks.push({ t: 'text', x: 56, y: 78 + index * 18, text: `${label} — הרכב ציוד בלבד. הקשרים לא הוגדרו.`, size: 11, anchor: 'start' });
  });
  return [...drawn, { width, height, marks, hits: [] }];
}
