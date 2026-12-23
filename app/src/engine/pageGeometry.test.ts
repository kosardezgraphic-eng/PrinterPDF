import { describe, expect, it } from 'vitest';
import type { PageItem, PageRotation } from '@shared/models';
import { centeredAspectCrop, cropToMm, dragCrop, dragFullCrop, marqueeFullCrop, pageCropFractions, resizeRect, rotatedCropBoxToDisplayQuad, rotateInsets } from './pageGeometry';
import { computeImpositionSheets } from './layoutEngine';
import { DEFAULT_LAYOUT, useAppStore } from '../store/useAppStore';

const makePage = (id: string, selected = true): PageItem => ({ id, documentId:'d', documentName:'x', sourcePageNumber:1, widthMm:100, heightMm:200, rotation:0,
  selectedForPrint:true, isHighlighted:selected, isBlankPage:false, colorProfile:'color', inkCoveragePercent:10 });
describe('graphical page editing', () => {
  it('keeps the opposite edge fixed for eight resize handles', () => {
    const original = { x:10, y:20, width:100, height:200 };
    expect(resizeRect(original,'nw',10,20)).toEqual({ x:20, y:40, width:90, height:180 });
    expect(resizeRect(original,'e',20,50)).toEqual({ x:10, y:20, width:120, height:200 });
    expect(resizeRect(original,'s',20,10)).toEqual({ x:10, y:20, width:100, height:210 });
  });
  it('maps rotated crop edges to the correct original edge and clamps extreme drags', () => {
    const zero = { top:0, bottom:0, left:0, right:0 };
    const crop = dragCrop(zero, 90, 'n', 0, 30, 100, 100);
    expect(crop.left).toBeCloseTo(.3);
    for (const angle of [0,90,180,270] as PageRotation[]) {
      expect(rotateInsets(rotateInsets(crop, angle), ((360-angle)%360) as PageRotation)).toEqual(crop);
    }
    expect(dragCrop(zero,0,'w',999,0,100,100).left).toBeCloseTo(.98);
  });
  it('starts a crop marquee from any cursor position and direction across rotations', () => {
    const c0 = marqueeFullCrop(0, 30, 25, 80, 75, 100, 100);
    expect(c0.left).toBeCloseTo(0.3);
    expect(c0.top).toBeCloseTo(0.25);
    expect(c0.right).toBeCloseTo(0.2);
    expect(c0.bottom).toBeCloseTo(0.25);

    // Dragging bottom-right to top-left produces the identical crop box
    const cRev = marqueeFullCrop(0, 80, 75, 30, 25, 100, 100);
    expect(cRev).toEqual(c0);

    // With 90° page rotation, display-space crop round-trips cleanly back through rotateInsets
    const c90 = marqueeFullCrop(90, 20, 10, 70, 60, 100, 100);
    const rot90 = rotateInsets(c90, 90);
    expect(rot90.left).toBeCloseTo(0.2);
    expect(rot90.top).toBeCloseTo(0.1);
    expect(rot90.right).toBeCloseTo(0.3);
    expect(rot90.bottom).toBeCloseTo(0.4);
  });
  it('computes centered source ratios within existing asymmetric crops', () => {
    const original = {...makePage('one'),overrides:{cropBoxMm:{left:10,right:20,top:20,bottom:40}}};
    const crop = centeredAspectCrop(original, 1)!;
    const width = 100 * (1-crop.left-crop.right), height=200*(1-crop.top-crop.bottom);
    expect(width/height).toBeCloseTo(1);
    expect(crop.left).toBeCloseTo(.1); expect(crop.right).toBeCloseTo(.2);
    expect(crop.top).toBeCloseTo(.275); expect(crop.bottom).toBeCloseTo(.375);
    expect(centeredAspectCrop(original,0)).toBeNull();
    expect(centeredAspectCrop(original,Infinity)).toBeNull();
    expect(centeredAspectCrop(original,10000)).toBeNull();
  });
  it('applies each page aspect independently, resets its transforms, and undoes atomically', () => {
    const one=makePage('one'), two={...makePage('two'),widthMm:200,heightMm:100};
    useAppStore.setState({pages:[one,two,makePage('three',false)], layout:{...DEFAULT_LAYOUT,cellOverrides:{
      one:{pageId:'one',transform:{x:1,y:0,scaleX:2,scaleY:2},allowOverflow:true},
      other:{pageId:'three',transform:{x:1,y:0,scaleX:2,scaleY:2},allowOverflow:true}}}});
    expect(useAppStore.getState().applyAspectRatioCrop('one','selected',1)).toBe(true);
    const result=useAppStore.getState();
    for (const p of result.pages.slice(0,2)) {
      const c=pageCropFractions(p); expect(p.widthMm*(1-c.left-c.right)/(p.heightMm*(1-c.top-c.bottom))).toBeCloseTo(1);
    }
    expect(result.pages[2].overrides).toBeUndefined();
    expect(result.layout.cellOverrides?.one.transform).toBeUndefined();
    expect(result.layout.cellOverrides?.other.transform).toBeDefined();
    useAppStore.getState().undo();
    expect(useAppStore.getState().pages[0].overrides).toBeUndefined();
    expect(useAppStore.getState().layout.cellOverrides?.one.transform).toBeDefined();
    expect(useAppStore.getState().applyAspectRatioCrop('one','all',10000)).toBe(false);
    expect(useAppStore.getState().pages.every(p=>!p.overrides)).toBe(true);
  });
  it('fits cropped dimensions and applies per-page relative transforms', () => {
    const one = { ...makePage('one'), overrides:{ cropBoxMm:cropToMm(makePage('one'), { top:0, right:0, bottom:0, left:.5 }) } };
    const config = { ...DEFAULT_LAYOUT, rows:1, cols:1, duplexMode:'none' as const, autoRotateToFit:false, scaleMode:'original' as const };
    const cell = computeImpositionSheets([one],config)[0].cells[0];
    expect(cell.contentHeightMm).toBeCloseTo(cell.cellHeightMm);
    const transformed = computeImpositionSheets([{ ...one, overrides:{ ...one.overrides, transform:{ x:.1,y:0,scaleX:.5,scaleY:1 } } }],config)[0].cells[0];
    expect(transformed.contentWidthMm).toBeCloseTo(cell.contentWidthMm/2);
    expect(transformed.contentXMm + transformed.contentWidthMm/2 - (cell.contentXMm + cell.contentWidthMm/2)).toBeCloseTo(cell.cellWidthMm*.1);
  });
  it('applies relative crop to highlighted pages only and undo restores them', () => {
    useAppStore.setState({ pages:[makePage('one'),makePage('two'),makePage('three',false)] });
    useAppStore.getState().applyPageGeometry('one','selected',{ kind:'crop',crop:{ top:.1,right:0,bottom:0,left:.2 } });
    const result = useAppStore.getState().pages;
    expect(pageCropFractions(result[0]).left).toBeCloseTo(.2);
    expect(pageCropFractions(result[1]).top).toBeCloseTo(.1);
    expect(pageCropFractions(result[2]).left).toBe(0);
    useAppStore.getState().undo();
    expect(pageCropFractions(useAppStore.getState().pages[0]).left).toBe(0);
    useAppStore.getState().applyPageGeometry('one','current',{ kind:'transform',transform:{ x:.1,y:0,scaleX:1,scaleY:1 } });
    expect(useAppStore.getState().pages[1].overrides?.transform).toBeUndefined();
    useAppStore.getState().applyPageGeometry('one','all',{ kind:'reset' });
    expect(useAppStore.getState().pages[0].overrides?.transform).toBeUndefined();
  });

  it('locks corner, edge, and marquee crop drags to the selected source aspect ratio (including rotated views)', () => {
    const W = 400;
    const H = 300;
    const targetRatio = 16 / 9;
    const initial = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };

    // Corner drag (se) with 16:9 lock
    const afterCorner = dragFullCrop(initial, 0, 'se', -60, -10, W, H, targetRatio);
    const cw = (1 - afterCorner.left - afterCorner.right) * W;
    const ch = (1 - afterCorner.top - afterCorner.bottom) * H;
    expect(cw / ch).toBeCloseTo(targetRatio, 3);

    // Edge drag (e) with 16:9 lock
    const afterEdge = dragFullCrop(initial, 0, 'e', -80, 0, W, H, targetRatio);
    const ew = (1 - afterEdge.left - afterEdge.right) * W;
    const eh = (1 - afterEdge.top - afterEdge.bottom) * H;
    expect(ew / eh).toBeCloseTo(targetRatio, 3);

    // Rotated 90° view: source ratio 3:4 becomes display ratio 4:3
    const rotSourceRatio = 3 / 4;
    const afterRot = dragFullCrop(initial, 90, 'se', -50, -30, W, H, rotSourceRatio);
    const dispRot = rotateInsets(afterRot, 90);
    const rw = (1 - dispRot.left - dispRot.right) * W;
    const rh = (1 - dispRot.top - dispRot.bottom) * H;
    expect(rw / rh).toBeCloseTo(1 / rotSourceRatio, 3);

    // Marquee draw with 1:1 lock produces a square in display pixels
    const sq = marqueeFullCrop(0, 40, 40, 260, 140, W, H, 1);
    const sw = (1 - sq.left - sq.right) * W;
    const sh = (1 - sq.top - sq.bottom) * H;
    expect(sw / sh).toBeCloseTo(1, 3);
  });

  it('switches between portrait and landscape presets from full page without shrinking recursively and clears lock on discard', () => {
    const page: PageItem = { ...makePage('a4'), widthMm: 300, heightMm: 300 };
    useAppStore.setState({ pages: [page], layout: { ...DEFAULT_LAYOUT, cellOverrides: {} }, cropLockedAspectRatio: null });

    useAppStore.getState().setCropLockedAspectRatio(210 / 297);
    expect(useAppStore.getState().applyAspectRatioCrop('a4', 'current', 210 / 297, true)).toBe(true);
    let c = pageCropFractions(useAppStore.getState().pages[0]);
    expect((1 - c.top - c.bottom)).toBeCloseTo(1, 3);
    expect((1 - c.left - c.right)).toBeCloseTo(210 / 297, 3);

    // Switching to A4 landscape must fill the full width instead of shrinking inside the portrait box
    expect(useAppStore.getState().applyAspectRatioCrop('a4', 'current', 297 / 210, true)).toBe(true);
    c = pageCropFractions(useAppStore.getState().pages[0]);
    expect((1 - c.left - c.right)).toBeCloseTo(1, 3);
    expect((1 - c.top - c.bottom)).toBeCloseTo(210 / 297, 3);

    useAppStore.getState().discardCropDrafts();
    expect(useAppStore.getState().cropLockedAspectRatio).toBeNull();
  });

  it('maps rotated crop boxes in physical mm space without shear and manages cropAngleDrafts', () => {
    const full = { top: 0, right: 0, bottom: 0, left: 0 };
    const idQuad = rotatedCropBoxToDisplayQuad(full, 200, 100, 0);
    expect(idQuad.tl.x).toBeCloseTo(0, 6);
    expect(idQuad.tl.y).toBeCloseTo(0, 6);
    expect(idQuad.br.x).toBeCloseTo(1, 6);
    expect(idQuad.br.y).toBeCloseTo(1, 6);

    // At +15° CW preview rotation on a 200×100 mm page with a 120×60 mm centered crop box,
    // physical edge lengths must remain exactly 120 mm × 60 mm and orthogonal (no shear).
    const crop = { top: 0.2, right: 0.2, bottom: 0.2, left: 0.2 };
    const W = 200;
    const H = 100;
    const q = rotatedCropBoxToDisplayQuad(crop, W, H, 15);
    const toMm = (p: { x: number; y: number }) => ({ x: p.x * W, y: p.y * H });
    const tl = toMm(q.tl), tr = toMm(q.tr), bl = toMm(q.bl), br = toMm(q.br);
    expect(Math.hypot(tr.x - tl.x, tr.y - tl.y)).toBeCloseTo(120, 4);
    expect(Math.hypot(bl.x - tl.x, bl.y - tl.y)).toBeCloseTo(60, 4);
    expect(Math.hypot(br.x - tr.x, br.y - tr.y)).toBeCloseTo(60, 4);
    const dot = (tr.x - tl.x) * (bl.x - tl.x) + (tr.y - tl.y) * (bl.y - tl.y);
    expect(dot).toBeCloseTo(0, 4);

    // Store draft lifecycle
    const page = makePage('ang1', true);
    useAppStore.setState({ pages: [page], cropAngleDrafts: {} });
    useAppStore.getState().setCropAngleDraft('ang1', 'current', 12.345);
    expect(useAppStore.getState().cropAngleDrafts['ang1']).toBeCloseTo(12.35, 2);
    useAppStore.getState().setCropAngleDraft('ang1', 'current', 250);
    expect(useAppStore.getState().cropAngleDrafts['ang1']).toBe(180);
    useAppStore.getState().setCropAngleDraft('ang1', 'current', 0);
    expect(useAppStore.getState().cropAngleDrafts['ang1']).toBeUndefined();

    useAppStore.getState().setCropAngleDraft('ang1', 'current', -6.5);
    useAppStore.getState().discardCropDrafts();
    expect(useAppStore.getState().cropAngleDrafts).toEqual({});
  });
});
