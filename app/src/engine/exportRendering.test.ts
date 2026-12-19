import { describe, expect, it, vi } from 'vitest';
import { Path2D, createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFStream, decodePDFRawStream, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PageItem, PageOverlay, SourceDocument } from '@shared/models';
import { DEFAULT_EFFECTS, DEFAULT_LAYOUT, useAppStore } from '../store/useAppStore';
import { getDefaultPageNumberSettings, getDefaultWatermarkSettings } from './watermarkEngine';
import { exportImposedPdf, importFilesBatch } from './pdfService';

const ptToMm = 25.4 / 72;
const layout = { ...DEFAULT_LAYOUT, paperSize: 'Custom' as const, customWidthMm: 100 * ptToMm,
  customHeightMm: 100 * ptToMm, rows: 1, cols: 1, duplexMode: 'none' as const,
  marginsMm: { top: 0, right: 0, bottom: 0, left: 0 }, horizontalGutterMm: 0, verticalGutterMm: 0,
  autoRotateToFit: false, showCellBorders: false };
const page = (rotation: PageItem['rotation']): PageItem => ({ id:'p', documentId:'d', documentName:'source', sourcePageNumber:1,
  widthMm:60*ptToMm, heightMm:100*ptToMm, rotation, selectedForPrint:true, isHighlighted:false, isBlankPage:false,
  colorProfile:'color', inkCoveragePercent:10 });
async function exportOne(doc: SourceDocument, rotation: PageItem['rotation']) {
  return exportImposedPdf({ documents: [doc], pages: [page(rotation)], layout, effects: { ...DEFAULT_EFFECTS, enabled:false },
    watermark: { ...getDefaultWatermarkSettings(), enabled:false }, pageNumbering: { ...getDefaultPageNumberSettings(), enabled:false }, userName:'test' });
}
class NodeTestCanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(pair: { canvas: ReturnType<typeof createCanvas> }, width: number, height: number) {
    pair.canvas.width = Math.max(1, Math.ceil(width));
    pair.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(pair: { canvas: unknown; context: unknown }) {
    pair.canvas = null;
    pair.context = null;
  }
}

async function render(bytes: Uint8Array) {
  (globalThis as unknown as { pdfjsWorker: unknown; Path2D: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  (globalThis as unknown as { Path2D: unknown }).Path2D = Path2D;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), CanvasFactory: NodeTestCanvasFactory as never });
  try {
    const pdf = await task.promise; const pdfPage = await pdf.getPage(1); const viewport = pdfPage.getViewport({scale: 1});
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await pdfPage.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport }).promise;
    return ctx.getImageData(0,0,canvas.width,canvas.height);
  } finally { await task.destroy(); }
}
function pixel(image: { data: Uint8ClampedArray; width: number }, x: number, y: number) {
  return Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));
}

describe('real output rendering', () => {
  it.each([
    [0, 30, 10], [90, 90, 30], [180, 70, 90], [270, 10, 70],
  ] as const)('places a rotated PDF accurately at %i degrees', async (angle, x, y) => {
    const source = await PDFDocument.create(); const p = source.addPage([60,100]);
    p.drawRectangle({x:0,y:80,width:20,height:20,color:rgb(1,0,0)});
    const doc = { id:'d', fileType:'pdf', rawBytes:await source.save() } as SourceDocument;
    const image = await render(await exportOne(doc, angle));
    const [r,g,b] = pixel(image,x,y);
    expect(r).toBeGreaterThan(240); expect(g).toBeLessThan(20); expect(b).toBeLessThan(20);
  });
  it.each([[45,50,22],[90,70,30]] as const)('exports extra clockwise %s° rotation around the content center', async (angle,x,y) => {
    const source=await PDFDocument.create(); const sourcePage=source.addPage([100,100]);
    sourcePage.drawRectangle({x:20,y:60,width:20,height:20,color:rgb(1,0,0)});
    const doc={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const input={...page(0),widthMm:100*ptToMm,overrides:{transform:{x:0,y:0,scaleX:1,scaleY:1,rotationDeg:angle}}};
    const output=await exportImposedPdf({documents:[doc],pages:[input],layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    const image=await render(output);
    expect(pixel(image,x,y)).toEqual([255,0,0]);
    expect(pixel(image,30,30)).toEqual([255,255,255]);
  });
  it('uses the same rotation matrix for content and its inversion overlay', async () => {
    const source=await PDFDocument.create();const sourcePage=source.addPage([60,100]);
    sourcePage.drawRectangle({x:0,y:0,width:60,height:100,color:rgb(1,0,0)});
    const doc={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const input={...page(0),overrides:{transform:{x:0,y:0,scaleX:1,scaleY:1,rotationDeg:45}}};
    const output=await exportImposedPdf({documents:[doc],pages:[input],layout,effects:{...DEFAULT_EFFECTS,enabled:true,scope:'all',invert:true},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    const pdf=await PDFDocument.load(output);const contents=pdf.getPage(0).node.Contents() as PDFArray;
    const decoded=Array.from({length:contents.size()},(_,i)=>new TextDecoder().decode(decodePDFRawStream(pdf.context.lookup(contents.get(i)) as PDFRawStream).decode())).join('\n');
    const rotations=decoded.split('\n').filter(line=>line.includes(' cm') && line.includes('0.707106'));
    expect(rotations.length).toBe(2);
    expect(rotations[0]).toEqual(rotations[1]);
  });
  it.each([0,90] as const)('crops PDF content and refits it for rotation %i', async angle => {
    const source = await PDFDocument.create(); const p = source.addPage([100,100]);
    p.drawRectangle({x:0,y:0,width:50,height:100,color:rgb(1,0,0)});
    p.drawRectangle({x:50,y:0,width:50,height:100,color:rgb(0,0,1)});
    const doc = { id:'d', fileType:'pdf', rawBytes:await source.save() } as SourceDocument;
    const input = { ...page(angle), widthMm:100*ptToMm, heightMm:100*ptToMm,
      overrides:{ cropBoxMm:{left:50*ptToMm, top:0, right:0, bottom:0} } };
    const output = await exportImposedPdf({ documents:[doc], pages:[input], layout:{...layout,scaleMode:'original'},
      effects:{...DEFAULT_EFFECTS, enabled:false}, watermark:{...getDefaultWatermarkSettings(),enabled:false},
      pageNumbering:{...getDefaultPageNumberSettings(),enabled:false}, userName:'test' });
    const image = await render(output);
    expect(pixel(image,50,50)).toEqual([0,0,255]);
    if (angle === 0) expect(pixel(image,10,50)).toEqual([255,255,255]);
    else expect(pixel(image,50,10)).toEqual([255,255,255]);
  });
  it('exports only pages enabled by a group print selection change', async () => {
    const source=await PDFDocument.create();
    for (const color of [rgb(1,0,0),rgb(0,1,0),rgb(0,0,1)]) source.addPage([100,100]).drawRectangle({x:0,y:0,width:100,height:100,color});
    const doc={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const pages=[1,2,3].map(n=>({...page(0),id:`p${n}`,sourcePageNumber:n,widthMm:100*ptToMm,isHighlighted:n!==2,selectedForPrint:n!==3}));
    useAppStore.setState({pages,documents:[doc],layout});
    useAppStore.getState().togglePageSelectedForPrint('p1');
    expect(useAppStore.getState().pages.map(p=>p.selectedForPrint)).toEqual([false,true,false]);
    const output=await exportImposedPdf({documents:[doc],pages:useAppStore.getState().pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    expect((await PDFDocument.load(output)).getPageCount()).toBe(1);
    expect(pixel(await render(output),50,50)).toEqual([0,255,0]);
  });
  it('exports reordered multi-page selections in the new global sequence', async () => {
    const source=await PDFDocument.create();
    for (const color of [rgb(1,0,0),rgb(0,1,0),rgb(0,0,1)]) source.addPage([100,100]).drawRectangle({x:0,y:0,width:100,height:100,color});
    const doc={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const pages=[1,2,3].map((n)=>({...page(0),id:`p${n}`,sourcePageNumber:n,widthMm:100*ptToMm,isHighlighted:n!==2}));
    useAppStore.setState({pages,documents:[doc],layout});
    useAppStore.getState().reorderPages(['p1','p3'],'p2','after');
    const ordered=useAppStore.getState().pages;
    expect(ordered.map(p=>p.sourcePageNumber)).toEqual([2,1,3]);
    const output=await exportImposedPdf({documents:[doc],pages:ordered,layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    expect((await PDFDocument.load(output)).getPageCount()).toBe(3);
    expect(pixel(await render(output),50,50)).toEqual([0,255,0]);
  });
  it('exports a ratio crop of the source rather than merely changing its preview', async () => {
    const source = await PDFDocument.create(); const p=source.addPage([200,100]);
    p.drawRectangle({x:0,y:0,width:50,height:100,color:rgb(1,0,0)});
    p.drawRectangle({x:50,y:0,width:100,height:100,color:rgb(0,1,0)});
    p.drawRectangle({x:150,y:0,width:50,height:100,color:rgb(0,0,1)});
    const doc={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const input={...page(0),widthMm:200*ptToMm,heightMm:100*ptToMm,isHighlighted:true};
    useAppStore.setState({pages:[input],documents:[doc],layout});
    expect(useAppStore.getState().applyAspectRatioCrop(input.id,'current',1)).toBe(true);
    const output=await exportImposedPdf({documents:[doc],pages:useAppStore.getState().pages,layout,
      effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},
      pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    const image=await render(output);
    expect(pixel(image,10,50)).toEqual([0,255,0]);
    expect(pixel(image,50,50)).toEqual([0,255,0]);
    expect(pixel(image,90,50)).toEqual([0,255,0]);
  });
  it('honors a nonzero source CropBox when cropping the PDF', async () => {
    const source = await PDFDocument.create(); const p = source.addPage([120,100]);
    p.drawRectangle({x:0,y:0,width:60,height:100,color:rgb(1,0,0)});
    p.drawRectangle({x:60,y:0,width:60,height:100,color:rgb(0,0,1)});
    p.setCropBox(20,10,80,80);
    const input = { ...page(0), widthMm:80*ptToMm, heightMm:80*ptToMm,
      overrides:{ cropBoxMm:{left:40*ptToMm, top:0, right:0, bottom:0} } };
    const output = await exportImposedPdf({ documents:[{id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument],
      pages:[input], layout, effects:{...DEFAULT_EFFECTS,enabled:false}, watermark:{...getDefaultWatermarkSettings(),enabled:false},
      pageNumbering:{...getDefaultPageNumberSettings(),enabled:false}, userName:'test' });
    const image = await render(output);
    expect(pixel(image,50,50)).toEqual([0,0,255]);
    expect(pixel(image,10,50)).toEqual([255,255,255]);
  });
  it('exports moved and resized PDF content at its transformed position', async () => {
    const source = await PDFDocument.create();
    source.addPage([100,100]).drawRectangle({x:0,y:0,width:100,height:100,color:rgb(1,0,0)});
    const input = { ...page(0), widthMm:100*ptToMm, overrides:{transform:{x:.25,y:0,scaleX:.5,scaleY:.5}} };
    const output = await exportImposedPdf({ documents:[{id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument],
      pages:[input],layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},
      pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test' });
    const image = await render(output);
    expect(pixel(image,75,50)).toEqual([255,0,0]);
    expect(pixel(image,25,50)).toEqual([255,255,255]);
  });
  it('clips fill-mode content to its cell, leaving the adjacent empty cell white', async () => {
    const source = await PDFDocument.create();
    source.addPage([100,100]).drawRectangle({ x:0, y:0, width:100, height:100, color:rgb(1,0,0) });
    const doc = { id:'d', fileType:'pdf', rawBytes:await source.save() } as SourceDocument;
    const output = await exportImposedPdf({ documents:[doc], pages:[{ ...page(0), widthMm:100*ptToMm }],
      layout:{ ...layout, cols:2, sheetOrder:'ltr', scaleMode:'fill' }, effects:{ ...DEFAULT_EFFECTS, enabled:false },
      watermark:{ ...getDefaultWatermarkSettings(), enabled:false }, pageNumbering:{ ...getDefaultPageNumberSettings(), enabled:false }, userName:'test' });
    const bitmap = await render(output);
    expect(pixel(bitmap, 25, 50)).toEqual([255, 0, 0]);
    expect(pixel(bitmap, 60, 50)).toEqual([255, 255, 255]);
  });
  it('keeps the paper orientation and exports a manually rotated page even with auto-fit enabled', async () => {
    const source = await PDFDocument.create(); const p = source.addPage([60,100]);
    p.drawRectangle({x:0,y:80,width:20,height:20,color:rgb(1,0,0)});
    const doc = {id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const portrait = {...layout,customWidthMm:100*ptToMm,customHeightMm:160*ptToMm,autoRotateToFit:true};
    useAppStore.setState({pages:[page(0)],documents:[doc],layout:portrait});
    useAppStore.getState().rotatePages(['p'],90);
    const output = await exportImposedPdf({ documents:[doc],pages:useAppStore.getState().pages,layout:portrait,
      effects:{...DEFAULT_EFFECTS,enabled:false}, watermark:{...getDefaultWatermarkSettings(),enabled:false},
      pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test' });
    const outputPdf = await PDFDocument.load(output);
    expect(outputPdf.getPage(0).getWidth()).toBeCloseTo(100);
    expect(outputPdf.getPage(0).getHeight()).toBeCloseTo(160);
    const image = await render(output);
    expect(pixel(image,90,60)).toEqual([255,0,0]);
    expect(pixel(image,50,20)).toEqual([255,255,255]);
  });
  it('exports the adjusted margins and uniform gutter at the preview cell bounds', async () => {
    const source = await PDFDocument.create();
    source.addPage([100,100]).drawRectangle({x:0,y:0,width:100,height:100,color:rgb(1,0,0)});
    const adjusted = {...layout, orientation:'landscape' as const, customWidthMm:200*ptToMm, customHeightMm:100*ptToMm,
      marginsMm:{left:10*ptToMm,right:10*ptToMm,top:10*ptToMm,bottom:10*ptToMm}, horizontalGutterMm:20*ptToMm,
      cols:2, placementMode:'step-and-repeat' as const};
    const output = await exportImposedPdf({ documents:[{id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument],
      pages:[{...page(0),widthMm:100*ptToMm}],layout:adjusted,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test' });
    const image = await render(output);
    expect(pixel(image,5,50)).toEqual([255,255,255]);
    expect(pixel(image,40,50)).toEqual([255,0,0]);
    expect(pixel(image,100,50)).toEqual([255,255,255]);
    expect(pixel(image,160,50)).toEqual([255,0,0]);
  });
  it('renders overlapping moved cells in the chosen layer order without cell clipping', async () => {
    const source = await PDFDocument.create();
    source.addPage([50,100]).drawRectangle({x:0,y:0,width:50,height:100,color:rgb(1,0,0)});
    source.addPage([50,100]).drawRectangle({x:0,y:0,width:50,height:100,color:rgb(0,0,1)});
    const doc = {id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const pages = [{...page(0),id:'red',widthMm:50*ptToMm},{...page(0),id:'blue',sourcePageNumber:2,widthMm:50*ptToMm}];
    const matrix = {...layout,cols:2,sheetOrder:'ltr' as const};
    useAppStore.setState({pages,documents:[doc],layout:matrix});
    const {computeImpositionSheets} = await import('./layoutEngine');
    const red = computeImpositionSheets(pages,matrix)[0].cells[0];
    useAppStore.getState().applyCellTransform('red',red.occurrenceKey!,{x:.6,y:0,scaleX:1,scaleY:1});
    const generate = () => exportImposedPdf({documents:[doc],pages,layout:useAppStore.getState().layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    let bitmap = await render(await generate());
    expect(pixel(bitmap,35,50)).toEqual([255,0,0]);
    expect(pixel(bitmap,65,50)).toEqual([0,0,255]);
    useAppStore.getState().reorderCellLayer(0,red.occurrenceKey!,'front');
    bitmap = await render(await generate());
    expect(pixel(bitmap,65,50)).toEqual([255,0,0]);
    expect(pixel(bitmap,90,50)).toEqual([0,0,255]);
    useAppStore.getState().undo();
    bitmap = await render(await generate());
    expect(pixel(bitmap,65,50)).toEqual([0,0,255]);
  });
  it('renders an overlapping PDF page with the same white paper backing as its preview thumbnail', async () => {
    const source = await PDFDocument.create();
    source.addPage([50,100]).drawRectangle({x:0,y:0,width:50,height:100,color:rgb(1,0,0)});
    source.addPage([50,100]).drawRectangle({x:0,y:0,width:10,height:10,color:rgb(0,0,1)});
    const doc = {id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const pages = [{...page(0),id:'red',widthMm:50*ptToMm},{...page(0),id:'blue',sourcePageNumber:2,widthMm:50*ptToMm}];
    const matrix = {...layout,cols:2,sheetOrder:'ltr' as const};
    useAppStore.setState({pages,documents:[doc],layout:matrix});
    const {computeImpositionSheets} = await import('./layoutEngine');
    const red = computeImpositionSheets(pages,matrix)[0].cells[0];
    useAppStore.getState().applyCellTransform('red',red.occurrenceKey!,{x:.6,y:0,scaleX:1,scaleY:1});
    const output = await exportImposedPdf({documents:[doc],pages,layout:useAppStore.getState().layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    const image = await render(output);
    expect(pixel(image,35,50)).toEqual([255,0,0]);
    expect(pixel(image,65,50)).toEqual([255,255,255]);
  });
  it('embeds PNG as an image resource in exported PDF', async () => {
    const canvas = createCanvas(60,100); const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0,0,60,100); ctx.fillStyle = 'red'; ctx.fillRect(0,0,20,20);
    const png = new Uint8Array(await canvas.encode('png'));
    const input = await importFilesBatch([new File([png], 'image.png', {type:'image/png'})]);
    expect(input.errors).toEqual([]);
    expect(input.pages[0].widthMm / input.pages[0].heightMm).toBeCloseTo(0.6);
    const doc = { ...input.documents[0], id:'d' };
    const output = await PDFDocument.load(await exportOne(doc,90));
    const resources = output.getPage(0).node.Resources();
    const xobjects = resources?.lookup(PDFName.of('XObject'), PDFDict);
    expect(xobjects?.keys().length).toBe(1);
    const image = xobjects!.lookup(xobjects!.keys()[0], PDFStream);
    expect(image.dict.get(PDFName.of('Subtype'))?.toString()).toBe('/Image');
    expect(image.dict.get(PDFName.of('Width'))?.toString()).toBe('60');
    expect(image.dict.get(PDFName.of('Height'))?.toString()).toBe('100');
  });
  it('exports a rotated cropped PNG with an additional rotation matrix', async () => {
    const canvas=createCanvas(60,100);const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,60,100);
    const png=new Uint8Array(await canvas.encode('png'));
    const doc={id:'d',fileType:'image',mimeType:'image/png',rawBytes:png} as SourceDocument;
    const input={...page(90),overrides:{cropBoxMm:{top:0,right:0,bottom:0,left:10*ptToMm},
      transform:{x:0,y:0,scaleX:1,scaleY:1,rotationDeg:45}}};
    const output=await exportImposedPdf({documents:[doc],pages:[input],layout,effects:{...DEFAULT_EFFECTS,enabled:false},
      watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'});
    const pdf=await PDFDocument.load(output);const contents=pdf.getPage(0).node.Contents() as PDFArray;
    const decoded=Array.from({length:contents.size()},(_,i)=>new TextDecoder().decode(decodePDFRawStream(pdf.context.lookup(contents.get(i)) as PDFRawStream).decode())).join('\n');
    expect(decoded).toContain('0.707106');expect(decoded).toContain(' cm');expect(decoded).toContain('W');
    const xobjects=pdf.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'),PDFDict);
    expect(xobjects?.keys().length).toBe(1);
  });
  it('imports and embeds JPEG without changing its aspect ratio', async () => {
    const canvas = createCanvas(80,40);
    const jpeg = new Uint8Array(await canvas.encode('jpeg'));
    const result = await importFilesBatch([new File([jpeg], 'photo.jpg', { type:'image/jpeg' })]);
    expect(result.errors).toEqual([]);
    expect(result.pages[0].widthMm / result.pages[0].heightMm).toBeCloseTo(2);
    const output = await PDFDocument.load(await exportOne({ ...result.documents[0], id:'d' }, 0));
    const xobjects = output.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    const image = xobjects!.lookup(xobjects!.keys()[0], PDFStream);
    expect(image.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
  });
  it('does not include non-printing ruler guides in PDF output', async () => {
    const source=await PDFDocument.create();source.addPage([100,100]).drawRectangle({x:0,y:0,width:100,height:100,color:rgb(1,0,0)});
    const params={documents:[{id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument],pages:[{...page(0),widthMm:100*ptToMm}],effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},userName:'test'};
    const outputWithout=await render(await exportImposedPdf({...params,layout}));
    const outputWith=await render(await exportImposedPdf({...params,layout:{...layout,rulerGuides:[{id:'x',axis:'x',positionMm:10},{id:'y',axis:'y',positionMm:10}]}}));
    expect(outputWith.width).toEqual(outputWithout.width);expect(outputWith.height).toEqual(outputWithout.height);
    expect(outputWith.data).toEqual(outputWithout.data);
  });

  async function extractPdfTextAndOps(bytes: Uint8Array, pageIndexZero = 0) {
    (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    const pdf = await PDFDocument.load(bytes);
    const pageOut = pdf.getPage(pageIndexZero);
    const contents = pageOut.node.Contents();
    let decoded = '';
    if (contents instanceof PDFArray) {
      decoded = Array.from({ length: contents.size() }, (_, i) =>
        new TextDecoder().decode(decodePDFRawStream(pdf.context.lookup(contents.get(i)) as PDFRawStream).decode())
      ).join('\n');
    } else if (contents) {
      decoded = new TextDecoder().decode(decodePDFRawStream(pdf.context.lookup(contents) as PDFRawStream).decode());
    }
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), CanvasFactory: NodeTestCanvasFactory as never });
    let extracted = '';
    try {
      const doc = await task.promise;
      const p = await doc.getPage(pageIndexZero + 1);
      const tc = await p.getTextContent();
      extracted = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ');
    } finally {
      await task.destroy();
    }
    return { pdf, pageOut, decoded, extracted };
  }

  it('embeds text overlays as true vector PDF fonts at the matching sheet location (zero image XObjects)', async () => {
    const source=await PDFDocument.create();source.addPage([100,100]);
    const original={id:'d',fileType:'pdf',rawBytes:await source.save()} as SourceDocument;
    const overlay={id:'t',kind:'text' as const,target:'sheet' as const,targetScope:'all' as const,targetPageIds:[],targetSheetIndex:1,xPercent:25,yPercent:25,widthPercent:50,heightPercent:50,opacity:1,rotation:0,text:'hello',fontSize:18,fontFamily:'Arial',color:'#000000',backgroundColor:'#ff0000',bold:false,italic:false,underline:true,align:'left' as const};
    const bytes=await exportImposedPdf({documents:[original],pages:[{...page(0),widthMm:100*ptToMm}],layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[overlay],userName:'test'});
    const { pageOut, decoded, extracted } = await extractPdfTextAndOps(bytes, 0);
    // Zero raster Image XObjects for text overlays; text is emitted in /Font + BT ... ET vector operators
    let imageXObjects = 0;
    const xobjects = pageOut.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    if (xobjects) {
      for (const k of xobjects.keys()) {
        const st = xobjects.lookup(k, PDFStream);
        if (st?.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') imageXObjects++;
      }
    }
    expect(imageXObjects).toBe(0);
    const fontsDict = pageOut.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    expect(fontsDict?.keys().length ?? 0).toBeGreaterThanOrEqual(1);
    expect(decoded).toMatch(/1 0 0 1 24\.\d+ 24\.\d+ cm/);
    expect(decoded).toContain('BT');
    expect(decoded).toContain('ET');
    expect(extracted).toContain('hello');
    // Verify red vector background and dark text glyphs render visibly
    const img = await render(bytes);
    const bgSample = pixel(img, 30, 68);
    expect(bgSample[0]).toBeGreaterThan(220);
    expect(bgSample[1]).toBeLessThan(30);
    let darkPixels = 0;
    for (let y = 26; y < 74; y++) {
      for (let x = 25; x < 75; x++) {
        const [r, g, b] = pixel(img, x, y);
        if (r < 50 && g < 50 && b < 50) darkPixels++;
      }
    }
    expect(darkPixels).toBeGreaterThan(15);
  });

  it('uses original page ordering for page-targeted text scopes in PDF export',async()=>{
    const src=await PDFDocument.create();src.addPage([100,100]);src.addPage([100,100]);src.addPage([100,100]);
    const pages=[1,2,3].map(n=>({...page(0),id:`p${n}`,sourcePageNumber:n,widthMm:100*ptToMm,selectedForPrint:n!==1}));
    const text={id:'t',kind:'text' as const,target:'page' as const,targetScope:'even' as const,targetPageIds:[],targetSheetIndex:1,xPercent:25,yPercent:25,widthPercent:50,heightPercent:50,opacity:1,rotation:0,text:'abc',fontSize:18,fontFamily:'Arial',color:'#000000',bold:false,italic:false,underline:false,align:'left' as const};
    const bytes=await exportImposedPdf({documents:[{id:'d',fileType:'pdf',rawBytes:await src.save()} as SourceDocument],pages,allPages:pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[text],userName:'test'});
    const page1 = await extractPdfTextAndOps(bytes, 0);
    const page2 = await extractPdfTextAndOps(bytes, 1);
    expect(page1.pdf.getPageCount()).toBe(2);
    expect(page1.extracted).toContain('abc');
    expect(page2.extracted.trim()).toBe('');
    expect(page2.pageOut.node.Resources()?.lookup(PDFName.of('Font'), PDFDict)?.keys().length ?? 0).toBe(0);
  });

  it('resolves dynamic text separately for each PDF page as vectors and rejects unsafe formulas',async()=>{
    const src=await PDFDocument.create();src.addPage([100,100]);src.addPage([100,100]);
    const pages=[1,2].map(n=>({...page(0),id:`p${n}`,sourcePageNumber:n,widthMm:100*ptToMm}));
    const overlay={id:'t',kind:'text' as const,target:'page' as const,targetScope:'all' as const,targetPageIds:[],targetSheetIndex:1,xPercent:15,yPercent:25,widthPercent:70,heightPercent:50,opacity:1,rotation:0,text:'{page}/{total}={=page * 2} {page+1000}',fontSize:14,fontFamily:'Arial',color:'#000',bold:false,italic:false,underline:false,align:'left' as const};
    const params={documents:[{id:'d',fileType:'pdf',rawBytes:await src.save()} as SourceDocument],pages,allPages:pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[overlay],userName:'test'};
    const bytes=await exportImposedPdf(params);
    const p1 = await extractPdfTextAndOps(bytes, 0);
    const p2 = await extractPdfTextAndOps(bytes, 1);
    expect(p1.extracted.replace(/\s+/g,' ')).toContain('1/2=2 1001');
    expect(p2.extracted.replace(/\s+/g,' ')).toContain('2/2=4 1002');
    await expect(exportImposedPdf({...params,overlays:[{...overlay,text:'{=page / 0}'}]})).rejects.toThrow('Invalid text formula');
  });

  it('exports editable numbering overlays as vector PDF glyphs without rasterizing Canvas images',async()=>{
    const src=await PDFDocument.create();src.addPage([100,100]);src.addPage([100,100]);src.addPage([100,100]);
    const pages=[1,2,3].map(n=>({...page(0),id:`p${n}`,sourcePageNumber:n,widthMm:100*ptToMm}));
    const numbering={id:'n',kind:'numbering' as const,enabled:true,target:'page' as const,targetScope:'odd' as const,targetPageIds:[],targetSheetIndex:1,xPercent:20,yPercent:80,widthPercent:60,heightPercent:14,opacity:1,rotation:0,fontSize:14,fontFamily:'Vazirmatn',color:'#000000',bold:false,italic:false,align:'center' as const,format:'english' as const,template:'{page} / {total}',startOffset:1,padZeros:0,customScript:'page+1000'};
    const params={documents:[{id:'d',fileType:'pdf',rawBytes:await src.save()} as SourceDocument],pages,allPages:pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[numbering],userName:'test'};
    const bytes=await exportImposedPdf(params);
    const p1 = await extractPdfTextAndOps(bytes, 0);
    const p2 = await extractPdfTextAndOps(bytes, 1);
    const p3 = await extractPdfTextAndOps(bytes, 2);
    expect(p1.pdf.getPageCount()).toBe(3);
    expect(p1.extracted.replace(/\s+/g, '')).toContain('1001/3');
    expect(p2.extracted.trim()).toBe('');
    expect(p3.extracted.replace(/\s+/g, '')).toContain('1003/3');
    expect(p1.pageOut.node.Resources()?.lookup(PDFName.of('XObject'),PDFDict)?.keys().length ?? 0).toBe(0);
    await expect(exportImposedPdf({...params,pageNumbering:{...getDefaultPageNumberSettings(),enabled:true},overlays:[{...numbering,customScript:'page-'}]})).rejects.toThrow('Invalid numbering formula');
  });

  it('exports the base document plus chosen pages, and restores the base when disabled',async()=>{
    const pages=[1,2,3].map((n)=>({...page(0),id:`p${n}`,documentId:n===1?'a':'b',sourcePageNumber:0,widthMm:100*ptToMm,isBlankPage:true}));
    const overlay={id:'t',kind:'text' as const,target:'page' as const,targetScope:'document' as const,targetDocumentIds:['a'],targetPageIds:[],targetSheetIndex:1,xPercent:25,yPercent:25,widthPercent:50,heightPercent:50,opacity:1,rotation:0,text:'{page+1000}',fontSize:18,fontFamily:'Arial',color:'#000',bold:false,italic:false,underline:false,align:'left' as const,coverageMode:'selected' as const,coveragePageIds:['p3']};
    const params={documents:[],pages,allPages:pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[overlay],userName:'test'};
    const bytes1=await exportImposedPdf(params);
    expect((await extractPdfTextAndOps(bytes1,0)).extracted).toContain('1001');
    expect((await extractPdfTextAndOps(bytes1,1)).extracted.trim()).toBe('');
    expect((await extractPdfTextAndOps(bytes1,2)).extracted).toContain('1003');
    const bytes2=await exportImposedPdf({...params,overlays:[{...overlay,coverageMode:undefined}]});
    expect((await extractPdfTextAndOps(bytes2,0)).extracted).toContain('1001');
    expect((await extractPdfTextAndOps(bytes2,2)).extracted.trim()).toBe('');
  });

  it('exports only the original page of a new text in a multi-page document unless expanded',async()=>{
    const pages=[1,2,3].map(n=>({...page(0),id:`p${n}`,documentId:'same-document',sourcePageNumber:0,widthMm:100*ptToMm,isBlankPage:true}));
    const overlay={id:'t',kind:'text' as const,target:'page' as const,targetScope:'current' as const,targetPageIds:['p2'],targetSheetIndex:1,xPercent:25,yPercent:25,widthPercent:50,heightPercent:50,opacity:1,rotation:0,text:'{page}',fontSize:18,fontFamily:'Arial',color:'#000',bold:false,italic:false,underline:false,align:'left' as const};
    const params={documents:[],pages,allPages:pages,layout,effects:{...DEFAULT_EFFECTS,enabled:false},watermark:{...getDefaultWatermarkSettings(),enabled:false},pageNumbering:{...getDefaultPageNumberSettings(),enabled:false},overlays:[overlay],userName:'test'};
    const b1=await exportImposedPdf(params);
    expect((await extractPdfTextAndOps(b1,0)).extracted.trim()).toBe('');
    expect((await extractPdfTextAndOps(b1,1)).extracted).toContain('2');
    expect((await extractPdfTextAndOps(b1,2)).extracted.trim()).toBe('');
    const bAll=await exportImposedPdf({...params,overlays:[{...overlay,coverageMode:'all'}]});
    expect((await extractPdfTextAndOps(bAll,0)).extracted).toContain('1');
    expect((await extractPdfTextAndOps(bAll,1)).extracted).toContain('2');
    expect((await extractPdfTextAndOps(bAll,2)).extracted).toContain('3');
    const bSel=await exportImposedPdf({...params,overlays:[{...overlay,coverageMode:'selected',coveragePageIds:['p3']}]});
    expect((await extractPdfTextAndOps(bSel,0)).extracted.trim()).toBe('');
    expect((await extractPdfTextAndOps(bSel,1)).extracted).toContain('2');
    expect((await extractPdfTextAndOps(bSel,2)).extracted).toContain('3');
  });

  it('renders Persian RTL text, mixed Persian/ASCII digits, bold/italic, vector shapes, and Persian watermarks as true vectors', async () => {
    const pages: PageItem[] = [{ ...page(0), id: 'rtl-p1', documentId: 'blank', sourcePageNumber: 0, widthMm: 100 * ptToMm, isBlankPage: true }];
    const persianText: PageOverlay = {
      id: 'fa-txt',
      kind: 'text',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 80,
      heightPercent: 25,
      opacity: 1,
      rotation: 0,
      text: 'شماره ۵۰ از 100',
      fontSize: 16,
      fontFamily: 'Vazirmatn',
      color: '#111827',
      bold: true,
      italic: true,
      underline: true,
      align: 'right',
    };
    const vectorShape: PageOverlay = {
      id: 'vec-star',
      kind: 'shape',
      type: 'star',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 25,
      yPercent: 50,
      widthPercent: 50,
      heightPercent: 35,
      opacity: 1,
      rotation: 0,
      fillColor: '#2563eb',
      strokeColor: '#1e3a8a',
      strokeWidth: 1.5,
      strokeStyle: 'solid',
      borderRadius: 4,
    };
    const bytes = await exportImposedPdf({
      documents: [],
      pages,
      allPages: pages,
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: true, text: 'محرمانه', opacity: 0.35, fontFamily: 'Vazirmatn' },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [vectorShape, persianText],
      userName: 'test',
    });
    const { pageOut, decoded, extracted } = await extractPdfTextAndOps(bytes, 0);
    // Entire sheet (Persian RTL text, mixed Persian/English numerals, Persian watermark, and star shape) uses ZERO bitmap images!
    expect(pageOut.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0).toBe(0);
    expect(decoded).toContain('BT');
    expect(extracted).toContain('50'.replace('50', '۵'));
    expect(extracted).toContain('100');
    // Blue star shape vector pixels + dark Persian text pixels both render onto the page
    const img = await render(bytes);
    const centerBlue = pixel(img, 50, 67);
    expect(centerBlue[2]).toBeGreaterThan(200);
    let darkTextPixels = 0;
    for (let y = 10; y < 35; y++) {
      for (let x = 10; x < 90; x++) {
        const [r, g, b] = pixel(img, x, y);
        if (r < 80 && g < 80 && b < 80) darkTextPixels++;
      }
    }
    expect(darkTextPixels).toBeGreaterThan(20);
  });

class TestOffscreenCanvas {
  private canvas;
  constructor(width: number, height: number) { this.canvas = createCanvas(width, height); }
  get width() { return this.canvas.width; }
  set width(value: number) { this.canvas.width = value; }
  get height() { return this.canvas.height; }
  set height(value: number) { this.canvas.height = value; }
  getContext() { return this.canvas.getContext('2d'); }
  async convertToBlob() { return new Blob([new Uint8Array(await this.canvas.encode('png'))], { type: 'image/png' }); }
}

  it('applies brightness, grayscale, 1-bit B&W threshold, and combined invert to exported images', async () => {
    // Left half light gray (200,200,200), right half dark red (180,20,20) whose luminance is ~56
    const srcCanvas = createCanvas(100, 100);
    const srcCtx = srcCanvas.getContext('2d');
    srcCtx.fillStyle = 'rgb(200, 200, 200)';
    srcCtx.fillRect(0, 0, 50, 100);
    srcCtx.fillStyle = 'rgb(180, 20, 20)';
    srcCtx.fillRect(50, 0, 50, 100);
    const pngBytes = new Uint8Array(await srcCanvas.encode('png'));
    const doc = { id: 'img-doc', fileType: 'image', mimeType: 'image/png', rawBytes: pngBytes } as SourceDocument;
    const imgPage: PageItem = { ...page(0), documentId: 'img-doc', widthMm: 100 * ptToMm, heightMm: 100 * ptToMm };

    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas);
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
      const img = await loadImage(Buffer.from(await blob.arrayBuffer()));
      return Object.assign(img, { close: () => {} });
    });

    try {
      // 1. Grayscale + brightness boost on dark red
      const grayBytes = await exportImposedPdf({
        documents: [doc],
        pages: [imgPage],
        layout,
        effects: { ...DEFAULT_EFFECTS, enabled: true, scope: 'all', grayscale: true, brightness: 20 },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        userName: 'test',
      });
      const grayImg = await render(grayBytes);
      const [lr, lg, lb] = pixel(grayImg, 25, 50);
      const [rr, rg, rb] = pixel(grayImg, 75, 50);
      expect(lr).toBe(lg);
      expect(lg).toBe(lb);
      expect(lr).toBeGreaterThan(240); // 200 + 51 = 251 -> clamped near 255
      expect(rr).toBe(rg);
      expect(rg).toBe(rb);
      expect(rr).toBeGreaterThan(95); // lifted above raw ~56 lum

      // 2. 1-Bit B&W Threshold (threshold: 128) -> left becomes pure white, right becomes pure black
      const bwBytes = await exportImposedPdf({
        documents: [doc],
        pages: [imgPage],
        layout,
        effects: { ...DEFAULT_EFFECTS, enabled: true, scope: 'all', blackAndWhite: true, threshold: 128 },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        userName: 'test',
      });
      const bwImg = await render(bwBytes);
      expect(pixel(bwImg, 25, 50)).toEqual([255, 255, 255]);
      expect(pixel(bwImg, 75, 50)).toEqual([0, 0, 0]);

      // 3. Threshold + Invert must not double-invert: left becomes pure black, right becomes pure white
      const bwInvBytes = await exportImposedPdf({
        documents: [doc],
        pages: [imgPage],
        layout,
        effects: { ...DEFAULT_EFFECTS, enabled: true, scope: 'all', blackAndWhite: true, threshold: 128, invert: true },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        userName: 'test',
      });
      const bwInvImg = await render(bwInvBytes);
      expect(pixel(bwInvImg, 25, 50)).toEqual([0, 0, 0]);
      expect(pixel(bwInvImg, 75, 50)).toEqual([255, 255, 255]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('applies B&W threshold, contrast, scope, and per-page overrides to PDF pages', async () => {
    const source = await PDFDocument.create();
    // Page 1: left half dark green (0, 100, 0 -> lum ~71), right half light yellow (240, 240, 180 -> lum ~235)
    const p1 = source.addPage([100, 100]);
    p1.drawRectangle({ x: 0, y: 0, width: 50, height: 100, color: rgb(0, 100 / 255, 0) });
    p1.drawRectangle({ x: 50, y: 0, width: 50, height: 100, color: rgb(240 / 255, 240 / 255, 180 / 255) });
    // Page 2: bright red (255, 0, 0)
    const p2 = source.addPage([100, 100]);
    p2.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 0, 0) });

    const doc = { id: 'd', fileType: 'pdf', rawBytes: await source.save() } as SourceDocument;
    const pages: PageItem[] = [
      { ...page(0), id: 'p1', sourcePageNumber: 1, widthMm: 100 * ptToMm, isHighlighted: true },
      { ...page(0), id: 'p2', sourcePageNumber: 2, widthMm: 100 * ptToMm, isHighlighted: false },
    ];

    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas);

    try {
      // Global effects scoped to 'selected' (p1 highlighted, p2 not highlighted -> p2 stays pure red)
      const bytes = await exportImposedPdf({
        documents: [doc],
        pages,
        layout: { ...layout, orientation: 'landscape' as const, cols: 2, rows: 1, customWidthMm: 200 * ptToMm, sheetOrder: 'ltr' },
        effects: { ...DEFAULT_EFFECTS, enabled: true, scope: 'selected', blackAndWhite: true, threshold: 135 },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        userName: 'test',
      });
      const outImg = await render(bytes);
      expect(pixel(outImg, 25, 50)).toEqual([0, 0, 0]);
      expect(pixel(outImg, 75, 50)).toEqual([255, 255, 255]);
      expect(pixel(outImg, 150, 50)).toEqual([255, 0, 0]);

      // Per-page override grayscale on unhighlighted p2 even when global effects are disabled
      const overrideBytes = await exportImposedPdf({
        documents: [doc],
        pages: [
          { ...pages[0], isHighlighted: false },
          { ...pages[1], overrides: { grayscale: true } },
        ],
        layout: { ...layout, orientation: 'landscape' as const, cols: 2, rows: 1, customWidthMm: 200 * ptToMm, sheetOrder: 'ltr' },
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        userName: 'test',
      });
      const ovImg = await render(overrideBytes);
      // p1 untouched (dark green)
      expect(pixel(ovImg, 25, 50)).toEqual([0, 100, 0]);
      // p2 turned grayscale (~54, 54, 54 from red 255*0.2126)
      const [pr, pg, pb] = pixel(ovImg, 150, 50);
      expect(pr).toBe(pg);
      expect(pg).toBe(pb);
      expect(pr).toBeGreaterThan(45);
      expect(pr).toBeLessThan(65);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('omits trailing auto-padded duplex blank pages in export/print while preserving explicit blank pages', async () => {
    const source = await PDFDocument.create();
    for (let i = 0; i < 3; i++) {
      source.addPage([100, 100]).drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 0, 0) });
    }
    const doc = { id: 'd', fileType: 'pdf', rawBytes: await source.save() } as SourceDocument;
    const threePages = [1, 2, 3].map((n) => ({
      ...page(0),
      id: `p${n}`,
      sourcePageNumber: n,
      widthMm: 100 * ptToMm,
      heightMm: 100 * ptToMm,
    }));

    // 3 pages with duplex long-edge + watermark/pageNumbering must export 3 pages (not 4 with a blank last page)
    const exported3 = await exportImposedPdf({
      documents: [doc],
      pages: threePages,
      layout: { ...layout, duplexMode: 'long-edge' },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: true, text: 'DRAFT' },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: true },
      userName: 'test',
    });
    expect((await PDFDocument.load(exported3)).getPageCount()).toBe(3);

    // Explicit user-added blank page as the 4th page must be preserved
    const explicitBlank: PageItem = {
      ...page(0),
      id: 'blank-4',
      documentId: 'blank',
      sourcePageNumber: 0,
      isBlankPage: true,
      widthMm: 100 * ptToMm,
      heightMm: 100 * ptToMm,
    };
    const exported4 = await exportImposedPdf({
      documents: [doc],
      pages: [...threePages, explicitBlank],
      layout: { ...layout, duplexMode: 'long-edge' },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'test',
    });
    expect((await PDFDocument.load(exported4)).getPageCount()).toBe(4);
  });

  it('reuses embedded Form XObjects when the same PDF form repeats across many tickets/sheets', async () => {
    const source = await PDFDocument.create();
    const formPage = source.addPage([100, 100]);
    formPage.drawRectangle({ x: 10, y: 10, width: 80, height: 80, color: rgb(0.1, 0.4, 0.8) });
    const doc = { id: 'ticket-form', fileType: 'pdf', rawBytes: await source.save() } as SourceDocument;

    const repeatedPages: PageItem[] = Array.from({ length: 16 }, (_, idx) => ({
      ...page(0),
      id: `tk-${idx + 1}`,
      documentId: 'ticket-form',
      sourcePageNumber: 1,
      widthMm: 100 * ptToMm,
      heightMm: 100 * ptToMm,
    }));

    const outBytes = await exportImposedPdf({
      documents: [doc],
      pages: repeatedPages,
      layout: { ...layout, rows: 2, cols: 2, duplexMode: 'none' },
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      userName: 'test',
    });

    const loaded = await PDFDocument.load(outBytes);
    expect(loaded.getPageCount()).toBe(4);

    // Every exported sheet should reference the exact same cached Form XObject ref for the embedded ticket form
    const formRefs = new Set<string>();
    for (let i = 0; i < loaded.getPageCount(); i++) {
      const xobjects = loaded.getPage(i).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
      expect(xobjects?.keys().length).toBe(4);
      for (const key of xobjects!.keys()) {
        formRefs.add(String(xobjects!.get(key)));
      }
    }
    expect(formRefs.size).toBe(1);
  });

  it('caches ticket background and reuses prefix/digit glyph atlas across hundreds of numbered tickets for small fast PDFs', async () => {
    const ticketCanvas = createCanvas(120, 60);
    const tCtx = ticketCanvas.getContext('2d');
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, 120, 60);
    tCtx.strokeStyle = '#0284c7';
    tCtx.lineWidth = 2;
    tCtx.strokeRect(2, 2, 116, 56);
    const ticketPng = new Uint8Array(await ticketCanvas.encode('png'));

    const doc: SourceDocument = {
      id: 'ticket-img',
      name: 'ticket.png',
      filePath: 'ticket.png',
      fileSize: ticketPng.byteLength,
      fileType: 'image',
      mimeType: 'image/png',
      pageCount: 1,
      createdAt: new Date().toISOString(),
      rawBytes: ticketPng,
    };

    const { buildTicketStudioLayout, buildTicketStudioOverlays, createDefaultTicketConfig, generateTicketPages } =
      await import('./ticketNumbering');
    const cfg = {
      ...createDefaultTicketConfig(),
      rows: 2,
      cols: 2,
      quantityMode: 'tickets' as const,
      ticketCount: 120, // 30 A4 sheets, 240 number slots (1001..1120 twice per ticket)
      startNumber: 1001,
      orderingMode: 'cut-stack' as const,
    };
    const basePage: PageItem = {
      ...page(0),
      id: 'src-ticket',
      documentId: 'ticket-img',
      documentName: 'ticket.png',
      sourcePageNumber: 1,
      widthMm: 95,
      heightMm: 50,
    };
    const pages = generateTicketPages(basePage, 120);
    const ticketLayout = buildTicketStudioLayout(DEFAULT_LAYOUT, cfg);
    const overlays = buildTicketStudioOverlays(cfg, ticketLayout, pages);

    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'canvas') return createCanvas(1, 1);
        throw new Error(`Unexpected element: ${tag}`);
      },
    });

    try {
      const outBytes = await exportImposedPdf({
        documents: [doc],
        pages,
        allPages: pages,
        layout: ticketLayout,
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        overlays,
        userName: 'test',
      });

      const loaded = await PDFDocument.load(outBytes);
      expect(loaded.getPageCount()).toBe(30);

      // Count non-SMask Image XObjects across the entire 30-sheet / 120-ticket / 240-slot PDF:
      // 1 source ticket background + 1 prefix ("شماره") + 10 digits ('0'..'9') = <= 14 total images, NOT 241!
      let imageXObjectCount = 0;
      const smaskRefs = new Set<string>();
      for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
          const smask = obj.dict.get(PDFName.of('SMask'));
          if (smask) smaskRefs.add(String(smask));
          imageXObjectCount++;
        }
      }
      const primaryImages = imageXObjectCount - smaskRefs.size;
      expect(primaryImages).toBeLessThanOrEqual(16);

      // First exported sheet should render cleanly without throwing
      const sheet1Pixels = await render(outBytes);
      expect(sheet1Pixels.width).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reuses token glyph atlas for Studio multi-number RTL/Persian numbering and skips unused documents', async () => {
    const formCanvas = createCanvas(120, 80);
    const fCtx = formCanvas.getContext('2d');
    fCtx.fillStyle = '#ffffff';
    fCtx.fillRect(0, 0, 120, 80);
    fCtx.fillStyle = '#0f172a';
    fCtx.fillRect(8, 8, 104, 64);
    const formPng = new Uint8Array(await formCanvas.encode('png'));

    const usedDoc: SourceDocument = {
      id: 'used-form',
      name: 'form.png',
      filePath: 'form.png',
      fileSize: formPng.byteLength,
      fileType: 'image',
      mimeType: 'image/png',
      pageCount: 1,
      createdAt: new Date().toISOString(),
      rawBytes: formPng,
    };

    // Unreferenced document with invalid bytes — must be skipped instead of parsed/embedded
    const unusedDoc: SourceDocument = {
      id: 'unused-corrupt',
      name: 'unused.pdf',
      filePath: 'unused.pdf',
      fileSize: 4,
      fileType: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      createdAt: new Date().toISOString(),
      rawBytes: new Uint8Array([0, 1, 2, 3]),
    };

    const studioPages: PageItem[] = Array.from({ length: 60 }, (_, idx) => ({
      ...page(0),
      id: `studio-p-${idx + 1}`,
      documentId: 'used-form',
      documentName: 'form.png',
      sourcePageNumber: 1,
      widthMm: 100,
      heightMm: 70,
    }));

    const rtlPageNumberingOverlay: PageOverlay = {
      id: 'studio-num-rtl',
      kind: 'numbering',
      enabled: true,
      target: 'page',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 20,
      yPercent: 85,
      widthPercent: 60,
      heightPercent: 10,
      opacity: 1,
      rotation: 0,
      fontSize: 12,
      fontFamily: 'Vazirmatn',
      color: '#0f172a',
      bold: false,
      italic: false,
      align: 'center',
      format: 'persian',
      template: 'صفحه {page} از {total}',
      startOffset: 1,
      padZeros: 0,
      customScript: '',
    };

    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'canvas') return createCanvas(1, 1);
        throw new Error(`Unexpected element: ${tag}`);
      },
    });

    try {
      const progressSteps: number[] = [];
      let reportedSheets = 0;
      const outBytes = await exportImposedPdf({
        documents: [usedDoc, unusedDoc],
        pages: studioPages,
        allPages: studioPages,
        layout: { ...layout, rows: 2, cols: 1, duplexMode: 'none' },
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        overlays: [rtlPageNumberingOverlay],
        userName: 'test',
        onProgress: (pct) => progressSteps.push(pct),
        onMeta: ({ sheetCount }) => {
          reportedSheets = sheetCount;
        },
      });

      expect(reportedSheets).toBe(30);
      expect(progressSteps[progressSteps.length - 1]).toBe(100);

      const loaded = await PDFDocument.load(outBytes);
      expect(loaded.getPageCount()).toBe(30);

      // 1 form image + 2 cached words ("صفحه", "از") + <= 10 Persian digits = <= 16 primary images (not 61!)
      let imageXObjectCount = 0;
      const smaskRefs = new Set<string>();
      for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
          const smask = obj.dict.get(PDFName.of('SMask'));
          if (smask) smaskRefs.add(String(smask));
          imageXObjectCount++;
        }
      }
      const primaryImages = imageXObjectCount - smaskRefs.size;
      expect(primaryImages).toBeLessThanOrEqual(16);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('converts ICC-profiled page PNGs to sRGB via Canvas even when preserve + lossless options are active', async () => {
    const srcCanvas = createCanvas(40, 40);
    const sCtx = srcCanvas.getContext('2d');
    sCtx.fillStyle = 'rgb(12, 180, 95)';
    sCtx.fillRect(0, 0, 40, 40);
    const rawPng = new Uint8Array(await srcCanvas.encode('png'));
    const { pngChunk } = await import('./imageFixtures');
    const iccpChunk = Uint8Array.from(pngChunk('iCCP', [0x50, 0x33, 0, 0, 0x78, 0x9c]));
    const iendOffset = rawPng.length - 12;
    const withIcc = new Uint8Array(rawPng.length + iccpChunk.length);
    withIcc.set(rawPng.subarray(0, 33), 0);
    withIcc.set(iccpChunk, 33);
    withIcc.set(rawPng.subarray(33, iendOffset + 12), 33 + iccpChunk.length);

    let decodeCalled = 0;
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas);
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
      decodeCalled++;
      const img = await loadImage(Buffer.from(await blob.arrayBuffer()));
      return Object.assign(img, { close: () => {} });
    });

    try {
      const doc: SourceDocument = {
        id: 'icc-img',
        name: 'p3.png',
        filePath: 'p3.png',
        fileSize: withIcc.byteLength,
        fileType: 'image',
        mimeType: 'image/png',
        pageCount: 1,
        createdAt: new Date().toISOString(),
        rawBytes: withIcc,
      };
      const outBytes = await exportImposedPdf({
        documents: [doc],
        pages: [{ ...page(0), documentId: 'icc-img', widthMm: 40 * ptToMm, heightMm: 40 * ptToMm }],
        layout,
        effects: { ...DEFAULT_EFFECTS, enabled: false },
        watermark: { ...getDefaultWatermarkSettings(), enabled: false },
        pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
        exportOptions: { imageHandling: 'preserve', compression: 'lossless' },
        userName: 'test',
      });
      expect(decodeCalled).toBeGreaterThan(0);
      const rendered = await render(outBytes);
      expect(pixel(rendered, 20, 20)).toEqual([12, 180, 95]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('honors unified cross-type overlay z-order in PDF export (shape after image covers image)', async () => {
    const source = await PDFDocument.create();
    source.addPage([100, 100]).drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 1) });
    const doc = { id: 'd', fileType: 'pdf', rawBytes: await source.save() } as SourceDocument;

    const blueCanvas = createCanvas(40, 40);
    const bCtx = blueCanvas.getContext('2d');
    bCtx.fillStyle = '#0000ff';
    bCtx.fillRect(0, 0, 40, 40);
    const blueDataUrl = `data:image/png;base64,${Buffer.from(await blueCanvas.encode('png')).toString('base64')}`;

    const imageOverlay: PageOverlay = {
      id: 'img-1',
      kind: 'image',
      name: 'blue',
      src: blueDataUrl,
      naturalWidth: 40,
      naturalHeight: 40,
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 10,
      widthPercent: 80,
      heightPercent: 80,
      opacity: 1,
      rotation: 0,
    };
    const shapeOverlay: PageOverlay = {
      id: 'shp-1',
      kind: 'shape',
      type: 'rectangle',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 20,
      yPercent: 20,
      widthPercent: 60,
      heightPercent: 60,
      opacity: 1,
      rotation: 0,
      fillColor: '#ff0000',
      strokeColor: '#ff0000',
      strokeWidth: 0,
      strokeStyle: 'solid',
      borderRadius: 0,
    };

    const shapeOnTop = await exportImposedPdf({
      documents: [doc],
      pages: [{ ...page(0), widthMm: 100 * ptToMm }],
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [imageOverlay, shapeOverlay],
      allPages: [{ ...page(0), widthMm: 100 * ptToMm }],
      userName: 'test',
    });
    const imgTop = await render(shapeOnTop);
    expect(pixel(imgTop, 50, 50)[0]).toBeGreaterThan(230);
    expect(pixel(imgTop, 50, 50)[2]).toBeLessThan(25);
    // Border ring outside the shape still shows the blue image beneath
    expect(pixel(imgTop, 15, 50)[2]).toBeGreaterThan(230);

    const imageOnTop = await exportImposedPdf({
      documents: [doc],
      pages: [{ ...page(0), widthMm: 100 * ptToMm }],
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [shapeOverlay, imageOverlay],
      allPages: [{ ...page(0), widthMm: 100 * ptToMm }],
      userName: 'test',
    });
    const imgBottom = await render(imageOnTop);
    expect(pixel(imgBottom, 50, 50)[2]).toBeGreaterThan(230);
    expect(pixel(imgBottom, 50, 50)[0]).toBeLessThan(25);
  });

  it('applies stroke borderOpacity and default round lineCap for stroked-only shapes in PDF export', async () => {
    const source = await PDFDocument.create();
    source.addPage([100, 100]).drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 1) });
    const doc = { id: 'd', fileType: 'pdf', rawBytes: await source.save() } as SourceDocument;

    const lineOverlay: PageOverlay = {
      id: 'line-1',
      kind: 'shape',
      type: 'line',
      target: 'sheet',
      targetScope: 'all',
      targetPageIds: [],
      targetSheetIndex: 1,
      xPercent: 10,
      yPercent: 40,
      widthPercent: 80,
      heightPercent: 20,
      opacity: 0.45,
      rotation: 0,
      fillColor: 'transparent',
      strokeColor: '#ff0000',
      strokeWidth: 4,
      strokeStyle: 'solid',
      borderRadius: 0,
    };

    const output = await exportImposedPdf({
      documents: [doc],
      pages: [{ ...page(0), widthMm: 100 * ptToMm }],
      layout,
      effects: { ...DEFAULT_EFFECTS, enabled: false },
      watermark: { ...getDefaultWatermarkSettings(), enabled: false },
      pageNumbering: { ...getDefaultPageNumberSettings(), enabled: false },
      overlays: [lineOverlay],
      allPages: [{ ...page(0), widthMm: 100 * ptToMm }],
      userName: 'test',
    });

    const pdf = await PDFDocument.load(output);
    const pdfPage = pdf.getPage(0);
    const resources = pdfPage.node.Resources();
    const extGState = resources?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    expect(extGState).toBeDefined();
    let hasStrokeAlpha = false;
    if (extGState) {
      for (const [, val] of extGState.entries()) {
        const dict = pdf.context.lookup(val);
        if (dict instanceof PDFDict) {
          const caUpper = dict.lookupMaybe(PDFName.of('CA'), PDFNumber)?.asNumber();
          if (caUpper !== undefined && caUpper > 0 && caUpper < 0.5) hasStrokeAlpha = true;
        }
      }
    }
    expect(hasStrokeAlpha).toBe(true);

    const contentsRef = pdfPage.node.Contents();
    const streamObjs = contentsRef instanceof PDFArray
      ? Array.from({ length: contentsRef.size() }, (_, i) => pdf.context.lookup(contentsRef.get(i)))
      : [pdf.context.lookup(contentsRef)];
    const decoded = streamObjs
      .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
      .map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode()))
      .join('\n');
    expect(decoded).toContain('1 J');
  });

  it('targets addTextOverlay to the active sheet sideIndex', () => {
    const pages = [1, 2].map((n) => ({
      ...page(0),
      id: `p${n}`,
      sourcePageNumber: n,
      widthMm: 100 * ptToMm,
      isHighlighted: n === 2,
    }));
    useAppStore.setState({
      pages,
      documents: [],
      layout,
      overlays: [],
      activeSheetIndex: 1,
      activePageId: 'p2',
    });
    useAppStore.getState().addTextOverlay();
    const created = useAppStore.getState().overlays[0];
    expect(created?.kind).toBe('text');
    expect(created?.targetSheetIndex).toBe(2);
  });
});


