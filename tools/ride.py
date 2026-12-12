import sys, re, json, glob, pdfplumber
# Lector de RIDE (formato SRI) por columnas: separa cada palabra según su posición horizontal y cada fila según las líneas de la tabla
COLS_NC=[('cod',0,60),('aux',60,100),('cant',100,138),('desc',138,262),('det',262,385),('dcto',385,455),('pu',455,528),('tot',528,600)]
COLS_FA=[('cod',0,60),('aux',60,100),('cant',100,138),('desc',138,256),('det',256,325),('pu',325,378),('sub',378,428),('psub',428,478),('dcto',478,528),('tot',528,600)]
def leer(path):
    out={'clave':None,'numero':None,'lineas':[]}
    with pdfplumber.open(path) as pdf:
        for pg in pdf.pages:
            ws=pg.extract_words(x_tolerance=1.5,y_tolerance=2,keep_blank_chars=False)
            txt=' '.join(w['text'] for w in ws)
            if not out['clave']:
                m=re.search(r'\b(\d{49})\b',txt); out['clave']=m.group(1) if m else None
                m=re.search(r'\b(\d{3}-\d{3}-\d{9})\b',txt); out['numero']=m.group(1) if m else None
            hs=[w for w in ws if w['text']=='Auxiliar' and w['x0']<110]
            for h in hs:
                # la nota de crédito no tiene columnas de subsidio: otras posiciones
                nc=not any(w['text']=='Principal' and abs(w['top']-h['top'])<12 for w in ws)
                COLS=COLS_NC if nc else COLS_FA
                y0=h['bottom']+1
                fin=[w['top'] for w in ws if w['top']>y0 and (w['text'] in('Información','SUBTOTAL') or w['text']=='Principal')]
                y1=min(fin)-3 if fin else pg.height
                # bordes horizontales de fila
                ys=sorted({round(l['top'],1) for l in pg.lines if abs(l['top']-l['bottom'])<1 and y0-6<=l['top']<=y1+6 and (l['x1']-l['x0'])>300}|{round(r['top'],1) for r in pg.rects if y0-6<=r['top']<=y1+6 and r['width']>300 and r['height']<2}|{round(r['bottom'],1) for r in pg.rects if y0-6<=r['bottom']<=y1+6 and r['width']>300})
                cuerpo=[w for w in ws if y0<=w['top']<y1]
                if not cuerpo: continue
                yb=[]
                for y in ys:
                    if not yb or y-yb[-1]>3: yb.append(y)
                if len(yb)<2:   # sin líneas: se parte por la posición del precio total
                    tots=sorted(w['top'] for w in cuerpo if w['x0']>=528)
                    yb=[y0-4]+[(a+b)/2+ (0) for a,b in zip(tots,tots[1:])]+[y1+2]
                for a,b in zip(yb,yb[1:]):
                    fila=[w for w in cuerpo if a-0.5<=(w['top']+w['bottom'])/2<b+0.5]
                    if not fila: continue
                    c={k:[] for k,_,_ in COLS}; ult={}
                    for w in sorted(fila,key=lambda w:(round(w['top']),w['x0'])):
                        xm=(w['x0']+w['x1'])/2
                        for k,x0,x1 in COLS:
                            if x0<=xm<x1:
                                # palabra cortada con guion al final del renglón: se une sin espacio
                                if k in('desc','det') and c[k] and round(w['top'])!=ult.get(k) and c[k][-1].endswith('-') and len(c[k][-1])>1: c[k][-1]+=w['text']
                                else: c[k].append(w['text'])
                                ult[k]=round(w['top']); break
                    if not c['tot'] and not c['cant']: continue
                    out['lineas'].append(dict(cod=''.join(c['cod']),aux=''.join(c['aux']),cant=' '.join(c['cant']),desc=' '.join(c['desc']),det=' '.join(c['det']),pu=' '.join(c['pu']),tot=' '.join(c['tot'])))
    return out
if __name__=='__main__':
    for p in sys.argv[1:]:
        r=leer(p); print(p[-12:],r['numero'],r['clave'])
        for x in r['lineas']: print('   ',x['cod'],'|',x['aux'],'|',x['cant'],'|',x['desc'],'|',x['det'],'|',x['pu'],'|',x['tot'])
