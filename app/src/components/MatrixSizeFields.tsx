import { useEffect, useState } from 'react';
import { formatLocalizedNumber } from '../i18n/shamsi';

/** Only the two matrix dimensions are editable; preserve an empty draft while typing. */
export function MatrixSizeFields({ rows, cols, language, onChange }: {
  rows:number; cols:number; language:string; onChange:(rows:number,cols:number)=>void;
}) {
  const [rowDraft,setRowDraft] = useState(String(rows));
  const [colDraft,setColDraft] = useState(String(cols));
  useEffect(() => setRowDraft(String(rows)),[rows]);
  useEffect(() => setColDraft(String(cols)),[cols]);
  const fa = language === 'fa';
  const parsedRow = Number(rowDraft);
  const parsedCol = Number(colDraft);
  const liveRows = rowDraft !== '' && Number.isInteger(parsedRow) && parsedRow >= 1 && parsedRow <= 100 ? parsedRow : rows;
  const liveCols = colDraft !== '' && Number.isInteger(parsedCol) && parsedCol >= 1 && parsedCol <= 100 ? parsedCol : cols;
  const totalCells = liveRows * liveCols;
  const fields = [
    { id:'rows', label:fa?'تعداد ردیف':'Rows', value:rowDraft, set:setRowDraft, current:rows },
    { id:'cols', label:fa?'تعداد ستون':'Columns', value:colDraft, set:setColDraft, current:cols },
  ] as const;
  return <div className="flex items-center gap-2" aria-label={fa?'اندازه ماتریس':'Matrix size'}>
    {fields.map(field => {
      const commit = (value:number) => {
        const v = Math.max(1,Math.min(100,Math.floor(value)));
        if (field.id === 'rows') { field.set(String(v)); if (v !== rows) onChange(v,cols); }
        else { field.set(String(v)); if (v !== cols) onChange(rows,v); }
      };
      return <label key={field.id} className="flex flex-col gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-400">
        <span>{field.label}</span>
        <input aria-label={field.label} type="number" inputMode="numeric" min={1} max={100} step={1} value={field.value}
          onChange={e => {
            const raw=e.target.value; field.set(raw); const number=Number(raw);
            if (raw !== '' && Number.isInteger(number) && number>=1 && number<=100 && number!==field.current) commit(number);
          }}
          onBlur={() => { const v=Number(field.value); if (field.value === '' || !Number.isFinite(v)) field.set(String(field.current)); else commit(v); }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
      </label>;
    })}
    <div
      data-matrix-total-cells
      className="flex flex-col gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-400"
    >
      <span>{fa ? 'تعداد کل سلول' : 'Total cells'}</span>
      <div
        dir="ltr"
        className="flex h-[30px] min-w-[3.25rem] items-center justify-center rounded-lg border border-sky-200 bg-sky-50/80 px-2 text-xs font-bold text-sky-700 tabular-nums dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300"
      >
        {formatLocalizedNumber(totalCells, fa ? 'fa' : 'en')}
      </div>
    </div>
  </div>;
}
