import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {SHEET_DEFAULT_PRESET_ID,type PrinterInfo,type PrinterMarginRequest,type PrinterMarginResult} from '@shared/models';
import {DEFAULT_LAYOUT,useAppStore} from '../store/useAppStore';
import {ipcBridge} from './ipcBridge';

const hardware = (top=4.2):PrinterMarginResult => ({status:'available',source:'hardware',marginsMm:{top,right:3,bottom:5,left:6}});
const zero:PrinterMarginResult = {status:'available',source:'virtual',marginsMm:{top:0,right:0,bottom:0,left:0}};
const tick = async()=>{await Promise.resolve();await Promise.resolve();};
const deferred = () => {let resolve!: (value:PrinterMarginResult)=>void;const promise=new Promise<PrinterMarginResult>(r=>{resolve=r});return {promise,resolve};};
beforeEach(()=>{
  vi.spyOn(ipcBridge,'getPrinterMargins').mockResolvedValue({status:'unavailable',reason:'test'});
  useAppStore.setState({selectedPrinterName:'',layout:{...DEFAULT_LAYOUT,marginMode:'printer',marginsMm:{top:10,right:10,bottom:10,left:10}}});
});
afterEach(()=>{useAppStore.setState({selectedPrinterName:''});vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('printer imageable margins',()=>{
  it('queries oriented paper and applies all four measured margins, then refreshes on size/orientation',async()=>{
    const spy=vi.mocked(ipcBridge.getPrinterMargins);spy.mockResolvedValue(hardware());
    useAppStore.getState().selectPrinter('physical');await tick();
    expect(spy).toHaveBeenLastCalledWith({printerName:'physical',paperSize:'A4',orientation:'portrait',widthMm:210,heightMm:297});
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:4.2,right:3,bottom:5,left:6});
    useAppStore.getState().updateLayout({paperSize:'Custom',customWidthMm:100,customHeightMm:200,orientation:'landscape'});await tick();
    expect(spy).toHaveBeenLastCalledWith({printerName:'physical',paperSize:'Custom',orientation:'landscape',widthMm:200,heightMm:100});
    expect(spy).toHaveBeenCalledTimes(2);
    useAppStore.getState().refreshPrinterMargins();await tick();expect(spy).toHaveBeenCalledTimes(3);
  });
  it('rejects stale printer and paper responses even when they arrive out of order',async()=>{
    const a=deferred(),b=deferred(),c=deferred();vi.mocked(ipcBridge.getPrinterMargins).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(c.promise);
    useAppStore.getState().selectPrinter('first');useAppStore.getState().selectPrinter('second');useAppStore.getState().updateLayout({orientation:'landscape'});
    c.resolve(hardware(8));await tick();b.resolve(zero);a.resolve(hardware(1));await tick();
    expect(useAppStore.getState().layout.marginsMm.top).toBe(8);expect(useAppStore.getState().printerMargins).toEqual(hardware(8));
  });
  it('does not overwrite a manual change made during a pending request; reset and undo preserve mode',async()=>{
    const req=deferred();vi.mocked(ipcBridge.getPrinterMargins).mockReturnValue(req.promise);
    useAppStore.getState().selectPrinter('physical');useAppStore.getState().updateMargins({top:12});
    req.resolve(hardware());await tick();
    expect(useAppStore.getState().layout.marginsMm.top).toBe(12);expect(useAppStore.getState().layout.marginMode).toBe('custom');
    useAppStore.getState().resetMarginsToPrinter();expect(useAppStore.getState().layout.marginsMm.top).toBe(4.2);
    useAppStore.getState().undo();expect(useAppStore.getState().layout.marginsMm.top).toBe(12);expect(useAppStore.getState().layout.marginMode).toBe('custom');
    useAppStore.getState().redo();expect(useAppStore.getState().layout.marginMode).toBe('printer');expect(useAppStore.getState().layout.marginsMm.top).toBe(4.2);
  });
  it('keeps existing values when unavailable, invalid, or a call fails; reset cannot claim a result',async()=>{
    const spy=vi.mocked(ipcBridge.getPrinterMargins);spy.mockResolvedValueOnce({status:'unavailable',reason:'no imageable area'}).mockResolvedValueOnce(hardware(-1)).mockRejectedValueOnce(new Error('offline'));
    useAppStore.getState().selectPrinter('physical');await tick();
    expect(useAppStore.getState().printerMargins.status).toBe('unavailable');useAppStore.getState().resetMarginsToPrinter();expect(useAppStore.getState().layout.marginsMm.top).toBe(10);
    useAppStore.getState().refreshPrinterMargins();await tick();expect(useAppStore.getState().printerMargins.status).toBe('unavailable');
    useAppStore.getState().refreshPrinterMargins();await tick();expect(useAppStore.getState().printerMargins.status).toBe('unavailable');expect(useAppStore.getState().layout.marginsMm.top).toBe(10);
  });
  it('uses zero virtual margins, preserves custom values on printer changes, and restores old projects as custom',async()=>{
    vi.mocked(ipcBridge.getPrinterMargins).mockResolvedValue(zero);
    useAppStore.getState().selectPrinter('virtual');await tick();expect(useAppStore.getState().layout.marginsMm).toEqual({top:0,right:0,bottom:0,left:0});
    useAppStore.getState().updateMargins({left:9});useAppStore.getState().selectPrinter('other');await tick();expect(useAppStore.getState().layout.marginsMm.left).toBe(9);
    const layout={...DEFAULT_LAYOUT,marginsMm:{top:7,right:7,bottom:7,left:7}};delete layout.marginMode;
    await useAppStore.getState().openPspProjectFile({text:async()=>JSON.stringify({layout,pages:[],documents:[]})} as File);
    expect(useAppStore.getState().layout.marginMode).toBe('custom');expect(useAppStore.getState().layout.marginsMm.top).toBe(7);
  });
  it('browser mode does not invent simulated printer measurements without Electron',async()=>{
    vi.restoreAllMocks();vi.stubGlobal('window',{});
    const req:PrinterMarginRequest={printerName:'Microsoft Print to PDF',paperSize:'A4',orientation:'portrait',widthMm:210,heightMm:297};
    expect(await ipcBridge.getPrinterMargins(req)).toMatchObject({status:'unavailable'});
    expect(await ipcBridge.getPrinterMargins({...req,printerName:'HP LaserJet'})).toMatchObject({status:'unavailable'});
  });
  it('never allows reducing margins outward past hardware printable limits, while allowing inward increases',async()=>{
    vi.mocked(ipcBridge.getPrinterMargins).mockResolvedValue(hardware(5));
    useAppStore.setState({layout:{...DEFAULT_LAYOUT,marginMode:'custom',marginsMm:{top:1,right:1,bottom:20,left:2}}});
    useAppStore.getState().selectPrinter('physical');await tick();
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:5,right:3,bottom:20,left:6});

    useAppStore.getState().updateMargins({top:1,left:0,bottom:25});
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:5,right:3,bottom:25,left:6});

    useAppStore.getState().commitLayoutGuides({marginsMm:{top:2,right:1,bottom:3,left:15}});
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:5,right:3,bottom:5,left:15});
  });
  it('rejects implausibly tiny non-zero hardware margins like 0.042mm from buggy PrintSchema drivers',async()=>{
    vi.mocked(ipcBridge.getPrinterMargins).mockResolvedValue({
      status:'available',
      source:'hardware',
      marginsMm:{top:0.042,right:0.042,bottom:0.042,left:0.042},
    });
    useAppStore.getState().selectPrinter('HP LaserJet 527');await tick();
    expect(useAppStore.getState().printerMargins.status).toBe('unavailable');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:10,right:10,bottom:10,left:10});
  });
  it('uses printer hardware margins as default on Reset and Default Profile even when paper/orientation stay unchanged',async()=>{
    vi.mocked(ipcBridge.getPrinterMargins).mockResolvedValue(hardware());
    useAppStore.getState().selectPrinter('physical');await tick();
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:4.2,right:3,bottom:5,left:6});

    useAppStore.getState().updateLayout({marginMode:'custom',marginsMm:{top:18,right:18,bottom:18,left:18},rows:2,cols:2});
    useAppStore.getState().resetAllSettings();
    expect(useAppStore.getState().layout.marginMode).toBe('printer');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:4.2,right:3,bottom:5,left:6});

    useAppStore.getState().updateLayout({marginMode:'custom',marginsMm:{top:22,right:20,bottom:22,left:20},duplexMode:'none'});
    useAppStore.getState().applySettingsPreset(SHEET_DEFAULT_PRESET_ID);
    expect(useAppStore.getState().layout.marginMode).toBe('printer');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:4.2,right:3,bottom:5,left:6});
  });
  it('refreshes and applies A4 portrait hardware margins when Reset switches paper or orientation',async()=>{
    const spy=vi.mocked(ipcBridge.getPrinterMargins);
    spy.mockImplementation(async(req)=>{
      if(req.paperSize==='A3' && req.orientation==='landscape'){
        return {status:'available',source:'hardware',marginsMm:{top:9,right:9,bottom:9,left:9}};
      }
      return hardware();
    });
    useAppStore.getState().selectPrinter('physical');await tick();
    useAppStore.getState().updateLayout({paperSize:'A3',orientation:'landscape',marginMode:'custom',marginsMm:{top:20,right:20,bottom:20,left:20}});await tick();

    useAppStore.getState().resetAllSettings();await tick();
    expect(useAppStore.getState().layout.paperSize).toBe('A4');
    expect(useAppStore.getState().layout.orientation).toBe('portrait');
    expect(useAppStore.getState().layout.marginMode).toBe('printer');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:4.2,right:3,bottom:5,left:6});
  });
  it('applies live hardware margins for printer-mode profiles and borderless printers on Reset',async()=>{
    const borderlessPrinter:PrinterInfo={
      name:'PhotoJet',
      driverName:'Photo',
      portName:'USB002',
      isDefault:true,
      isNetwork:false,
      isVirtual:false,
      status:'Ready',
      jobsInQueue:0,
      capabilities:{
        supportedPapers:['A4'],
        supportedTrays:['Auto'],
        supportedMediaTypes:['Glossy'],
        supportsDuplex:true,
        supportsColor:true,
        supportsBorderless:true,
        supportedDpi:[600],
        maxCopies:99,
      },
      activeProfile:{
        printerName:'PhotoJet',
        paperSize:'A4',
        tray:'Auto',
        mediaType:'Glossy',
        orientation:'portrait',
        duplexMode:'long-edge',
        dpi:600,
        colorMode:'color',
        quality:'high',
        borderless:true,
      },
    };
    const spy=vi.mocked(ipcBridge.getPrinterMargins);
    spy.mockResolvedValue(hardware());
    useAppStore.setState({printers:[borderlessPrinter],selectedPrinterName:''});
    useAppStore.getState().selectPrinter('PhotoJet');await tick();
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:0,right:0,bottom:0,left:0});

    const id=useAppStore.getState().saveSettingsPreset('Borderless Printer Mode') as string;
    useAppStore.getState().updateMargins({top:15,right:15,bottom:15,left:15});
    useAppStore.getState().applySettingsPreset(id);
    expect(useAppStore.getState().layout.marginMode).toBe('printer');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:0,right:0,bottom:0,left:0});

    useAppStore.getState().updateMargins({top:12});
    useAppStore.getState().resetAllSettings();
    expect(useAppStore.getState().layout.marginMode).toBe('printer');
    expect(useAppStore.getState().layout.marginsMm).toEqual({top:0,right:0,bottom:0,left:0});
  });
});
