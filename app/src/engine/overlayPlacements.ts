import type {ComputedSheetSide,LayoutSettings,PageItem,PageOverlay,PageOverlayImage,PageOverlayNumbering,PageOverlayShape,PageOverlayText} from '@shared/models';
import {computeImpositionSheets,stripTrailingEmptyDuplexSides} from './layoutEngine';
import {matchesOverlayScope} from './overlayRenderUtils';
import {textPlacements,type SheetScopeOverride,type TextPlacement} from './textOverlays';

export type {SheetScopeOverride};

export interface ImagePlacement {
  overlay: PageOverlayImage; image: PageOverlayImage;
  key: string; x:number;y:number;width:number;height:number;
  parentX:number;parentY:number;parentWidth:number;parentHeight:number;parentRotation:number;
  pageId?:string; sheetIndex:number;
  clip?: {x:number;y:number;width:number;height:number};
}
export type OverlayPlacement = TextPlacement | ImagePlacement | ShapePlacement;

/** The box an overlay of this kind is measured against, and what it is clipped by. */
type BoxHost = { x:number;y:number;width:number;height:number };

/**
 * One pass over the overlays for every kind that occupies a box on a side — a picture or a drawn shape.
 * Scope, rotation and clipping rules are identical between them, and having two copies of those rules is
 * how a preview and a printed sheet end up disagreeing about one of the two kinds.
 */
function boxPlacements<T extends PageOverlayImage|PageOverlayShape>(
  sheet:ComputedSheetSide,totalSheets:number,pages:PageItem[],overlays:PageOverlay[],kind:T['kind'],pageIndices?:Map<string,number>,sheetOverride?:SheetScopeOverride
):{item:T;rect:BoxHost;key:string;rotation:number;clip?:BoxHost;pageId?:string;sheetIndex:number}[] {
  const wanted=overlays.filter((o):o is T=>o.kind===kind);
  if(!wanted.length)return [];
  const indices=pageIndices ?? new Map(pages.map((page,i)=>[page.id,i+1]));
  const effectiveSheetIndex=sheetOverride?.sheetIndex ?? sheet.sideIndex;
  const effectiveTotalSheets=sheetOverride ? Math.max(1,sheetOverride.totalSheets) : totalSheets;
  const sheetPageIds=sheetOverride?.sheetPageIds ?? sheet.cells.flatMap(c=>c.page?[c.page.id]:[]);
  const result:{item:T;rect:BoxHost;key:string;rotation:number;clip?:BoxHost;pageId?:string;sheetIndex:number}[]=[];
  for(const item of wanted){
    if(item.target==='sheet'){
      if(!matchesOverlayScope(item,{pageIndex:0,total:effectiveTotalSheets,sheetIndex:effectiveSheetIndex,sheetPageIds}))continue;
      // A sheet picture is one picture across the side; only a picture that asks to be repeated is echoed into
      // every populated cell, and a picture dropped *into* a page never is — that is what made a stamp dropped
      // on one cell turn up on all of them.
      if(kind==='image' && (item as unknown as PageOverlayImage).sheetFill==='each-cell'){
        for(const cell of sheet.cells){
          if(!cell.page)continue;
          if(!indices.has(cell.page.id))continue;
          result.push({item,rect:{x:cell.contentXMm,y:cell.contentYMm,width:cell.contentWidthMm,height:cell.contentHeightMm},
            key:`${item.id}-repeat-${cell.occurrenceKey??cell.cellIndex}`,rotation:cell.transform?.rotationDeg??0,
            clip:cell.allowOverflow?undefined:{x:cell.cellXMm,y:cell.cellYMm,width:cell.cellWidthMm,height:cell.cellHeightMm},pageId:cell.page.id,sheetIndex:effectiveSheetIndex});
        }
        continue;
      }
      result.push({item,rect:{x:0,y:0,width:sheet.widthMm,height:sheet.heightMm},key:`${item.id}-sheet-${effectiveSheetIndex}`,rotation:0,sheetIndex:effectiveSheetIndex});
      continue;
    }
    for(const cell of sheet.cells){
      if(!cell.page)continue;
      if(!indices.has(cell.page.id))continue;
      if(!matchesOverlayScope(item,{pageIndex:indices.get(cell.page.id)!,total:pages.length,pageId:cell.page.id,documentId:cell.page.documentId,sheetIndex:effectiveSheetIndex,sheetPageIds}))continue;
      result.push({item,rect:{x:cell.contentXMm,y:cell.contentYMm,width:cell.contentWidthMm,height:cell.contentHeightMm},
        key:`${item.id}-${cell.occurrenceKey??cell.cellIndex}`,rotation:cell.transform?.rotationDeg??0,
        clip:cell.allowOverflow?undefined:{x:cell.cellXMm,y:cell.cellYMm,width:cell.cellWidthMm,height:cell.cellHeightMm},pageId:cell.page.id,sheetIndex:effectiveSheetIndex});
    }
  }
  return result;
}

/** Placement of every image overlay on one output side, using the same scope and box rules as text. */
export function imagePlacements(sheet:ComputedSheetSide,totalSheets:number,pages:PageItem[],overlays:PageOverlay[],pageIndices?:Map<string,number>,sheetOverride?:SheetScopeOverride):ImagePlacement[] {
  const wanted=boxPlacements<PageOverlayImage>(sheet,totalSheets,pages,overlays,'image',pageIndices,sheetOverride);
  if(!wanted.length)return [];
  const result:ImagePlacement[]=[];
  const push=({item,rect,key,rotation,clip,pageId,sheetIndex}:typeof wanted[number])=>{
    if(rect.width<=0||rect.height<=0||!Number.isFinite(item.xPercent)||!Number.isFinite(item.yPercent)||!Number.isFinite(item.widthPercent)||!Number.isFinite(item.heightPercent))return;
    result.push({overlay:item,image:item,key,x:rect.x+rect.width*item.xPercent/100,y:rect.y+rect.height*item.yPercent/100,
      width:rect.width*item.widthPercent/100,height:rect.height*item.heightPercent/100,
      parentX:rect.x,parentY:rect.y,parentWidth:rect.width,parentHeight:rect.height,parentRotation:rotation,pageId,sheetIndex,clip});
  };
  wanted.forEach(push);
  return result;
}

export interface ShapePlacement {
  overlay: PageOverlayShape; shape: PageOverlayShape;
  key: string; x:number;y:number;width:number;height:number;
  parentX:number;parentY:number;parentWidth:number;parentHeight:number;parentRotation:number;
  pageId?:string; sheetIndex:number;
  clip?: {x:number;y:number;width:number;height:number};
}

/** Where each drawn shape lands on one output side — the same box rules a picture follows. */
export function shapePlacements(sheet:ComputedSheetSide,totalSheets:number,pages:PageItem[],overlays:PageOverlay[],pageIndices?:Map<string,number>,sheetOverride?:SheetScopeOverride):ShapePlacement[] {
  const wanted=boxPlacements<PageOverlayShape>(sheet,totalSheets,pages,overlays,'shape',pageIndices,sheetOverride);
  const result:ShapePlacement[]=[];
  for(const entry of wanted){
    const {item,rect}=entry;
    if(rect.width<=0||rect.height<=0||!Number.isFinite(item.xPercent)||!Number.isFinite(item.yPercent)||!Number.isFinite(item.widthPercent)||!Number.isFinite(item.heightPercent))continue;
    result.push({overlay:item,shape:item,key:entry.key,
      x:rect.x+rect.width*item.xPercent/100,y:rect.y+rect.height*item.yPercent/100,
      width:rect.width*item.widthPercent/100,height:rect.height*item.heightPercent/100,
      parentX:rect.x,parentY:rect.y,parentWidth:rect.width,parentHeight:rect.height,parentRotation:entry.rotation,
      pageId:entry.pageId,sheetIndex:entry.sheetIndex,clip:entry.clip});
  }
  return result;
}

/**
 * Single z-ordered placement list for both preview and export. Text, numbering, shapes and images are
 * emitted in overlay-array order so what the user sees stacked is also what the export stacks.
 */
export function overlayPlacements(sheet:ComputedSheetSide,totalSheets:number,pages:PageItem[],overlays:PageOverlay[],pageIndices?:Map<string,number>,sheetOverride?:SheetScopeOverride):OverlayPlacement[] {
  const texts=textPlacements(sheet,totalSheets,pages,overlays,pageIndices,sheetOverride);
  const images=imagePlacements(sheet,totalSheets,pages,overlays,pageIndices,sheetOverride);
  const shapes=shapePlacements(sheet,totalSheets,pages,overlays,pageIndices,sheetOverride);
  const order=new Map(overlays.map((item,index)=>[item.id,index]));
  const indexOf=(item:PageOverlayText|PageOverlayNumbering|PageOverlayImage|PageOverlayShape)=>order.get(item.id)??0;
  return [...texts.map(p=>({p,key:indexOf(p.text),order:0})),...shapes.map(p=>({p,key:indexOf(p.overlay),order:1})),...images.map(p=>({p,key:indexOf(p.overlay),order:2}))]
    .sort((a,b)=>a.key-b.key || a.order-b.order)
    .map(entry=>entry.p);
}

/**
 * Maps each sheet side produced from a filtered page subset back to its original workspace sheet
 * index, total sheet count, and page IDs so sheet-targeted overlays remain intact on subset exports.
 */
export function buildSheetScopeOverrides(allPages:PageItem[],exportPages:PageItem[],layout:LayoutSettings):SheetScopeOverride[] {
  const effectiveDuplex=layout.booklet?.enabled
    ? layout.booklet.duplexMode
    : layout.poster?.enabled
      ? 'none'
      : layout.duplexMode;
  const fullSheets=stripTrailingEmptyDuplexSides(computeImpositionSheets(allPages,layout),effectiveDuplex);
  const subsetSheets=stripTrailingEmptyDuplexSides(computeImpositionSheets(exportPages,layout),effectiveDuplex);
  const totalFull=Math.max(1,fullSheets.length);
  const byPageId=new Map<string,SheetScopeOverride>();
  for(const s of fullSheets){
    const sheetPageIds=s.cells.flatMap(c=>c.page?[c.page.id]:[]);
    const info:SheetScopeOverride={sheetIndex:s.sideIndex,totalSheets:totalFull,sheetPageIds};
    for(const id of sheetPageIds){
      if(!byPageId.has(id))byPageId.set(id,info);
    }
  }
  return subsetSheets.map((s)=>{
    const firstId=s.cells.find(c=>c.page)?.page?.id;
    const mapped=firstId?byPageId.get(firstId):undefined;
    if(mapped)return mapped;
    return {
      sheetIndex:s.sideIndex,
      totalSheets:Math.max(1,subsetSheets.length),
      sheetPageIds:s.cells.flatMap(c=>c.page?[c.page.id]:[]),
    };
  });
}

/** The rectangle of the picture inside its box in mm, honouring `contain` letterboxing. */
export function imageDrawRect(item:PageOverlayImage,boxWidth:number,boxHeight:number):{x:number;y:number;width:number;height:number} {
  const natural=item.fit==='contain' && item.naturalWidth>0 && item.naturalHeight>0
    ? item.naturalWidth/item.naturalHeight : 0;
  if(natural>0 && boxWidth>0 && boxHeight>0){
    const boxAspect=boxWidth/boxHeight;
    if(natural>boxAspect){const w=boxWidth,h=w/natural;return {x:0,y:(boxHeight-h)/2,width:w,height:h};}
    const h=boxHeight,w=h*natural;return {x:(boxWidth-w)/2,y:0,width:w,height:h};
  }
  return {x:0,y:0,width:boxWidth,height:boxHeight};
}
