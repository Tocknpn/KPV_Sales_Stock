"""Offline preview. Never writes to the database or reads the previous workbook."""
from pathlib import Path
from decimal import Decimal as D
from hashlib import sha256
import json, re, unicodedata, sys
import openpyxl

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / 'ລາຍການຄຳ update 16-12-2026.xlsx'
UNITS = {'ບາດ': D(15), 'ຫຸນ': D('.375'), 'ສະຫຼຶງ': D('3.75'), 'ກລາມ': D(1), 'ກິໂລ': D(1000)}

def size(text):
    if not text: return None, D(0)
    def part(t):
        m = re.fullmatch(r'(\d+(?:\.\d+)?)\s*(\S+)', t.strip().replace('ກຣາມ','ກລາມ'))
        if not m or m[2] not in UNITS or D(m[1]) <= 0: raise ValueError(t)
        return {'qty': m[1], 'unit': m[2]}, D(m[1])*UNITS[m[2]]
    if '(' not in text: return part(text)
    a,b = text.split('(')
    if not b.endswith(')') or part(a)[1] != part(b[:-1])[1]: raise ValueError(text)
    return part(b[:-1])

def preview():
    wb = openpyxl.load_workbook(BOOK, data_only=False)
    if wb.sheetnames != [f'ຕູ້ {n}' for n in range(1,8)]: raise ValueError(wb.sheetnames)
    rows, types = [], ['ສາຍຄໍ','ສາຍແຂນ']
    for n, sheet in enumerate(wb,1):
        group = col = None
        seen = set()
        for line, r in enumerate(sheet.values,1):
            loc = f'{sheet.title}:{line}'
            if not any(v is not None for v in r) or line == 1: continue
            if str(r[0]).strip() == 'ລຳດັບ':
                col = 3 if n==7 else 2
                if 'ຂະ' not in str(r[col]) or not r[col+1]: raise ValueError((loc,r[:5]))
                continue
            if isinstance(r[0],str) and not any(r[1:]):
                group = r[0].strip(); col = None
                if group not in types: types.append(group)
                continue
            if not group or not col or not isinstance(r[0],int) or not str(r[1] or '').strip(): raise ValueError((loc,r[:5]))
            qty = 0 if r[col+1] is None else r[col+1]
            if type(qty) is not int or not 0 <= qty <= 99999: raise ValueError((loc,qty))
            part,g = size(str(r[col] or '').strip())
            name = unicodedata.normalize('NFC',r[1].strip())
            key = json.dumps([group,name,part],ensure_ascii=False)
            sku = 'KPV-'+sha256(key.encode()).hexdigest()[:16]
            if sku in seen: raise ValueError(('duplicate',loc))
            seen.add(sku)
            rows.append(dict(desk=f'MM-D{n:02}',line=line,sku=sku,name=name,category=group,rank=types.index(group)+1,
                             note=r[2] if n==7 else None,part=part,grams=str(g) if part else None,qty=qty))
    return rows

if __name__ == '__main__':
    rows=preview()
    for desk in sorted(set(r['desk'] for r in rows)) + ['Total']:
        items=[r for r in rows if desk=='Total' or r['desk']==desk]
        g=sum(D(r['grams'] or 0)*r['qty'] for r in items)
        print(desk,len(items),'rows',sum(not r['qty'] for r in items),'zero',sum(not r['grams'] for r in items),'unsized',sum(r['qty'] for r in items),'pcs',g,'g',g/15,'Baht')
    print('Unique',len(set(r['sku'] for r in rows)), 'SHA256',sha256(BOOK.read_bytes()).hexdigest())
    if '--sql' in sys.argv:
        if sha256(BOOK.read_bytes()).hexdigest() != '9f39b8ad0a4e4e50aa21772e7ae6e4fea9ebd79147c06ecf1c21d0bf5df75963': raise ValueError('Workbook changed: review again')
        path=ROOT/'.wrangler'/'dec16-preview.sql'
        path.parent.mkdir(exist_ok=True)
        text=(ROOT/'supabase'/'reset'/'dec16-preview.sql').read_text(encoding='utf8')
        path.write_text(text.replace('/*WORKBOOK*/',json.dumps(rows,ensure_ascii=False).replace("'","''")),encoding='utf8')
        print(path)