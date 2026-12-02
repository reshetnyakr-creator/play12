from pathlib import Path
import subprocess,csv,json,re
root=Path('MVP/renderer/assets/play12-v07')
colors=['red','orange','yello','green','blue','purpl','pink']
glyphs={}
for color in colors:
 path=root/f'crad_{color}.svg'
 raw=subprocess.check_output(['inkscape','--query-all',str(path)],stderr=subprocess.DEVNULL,text=True)
 text_boxes=sorted((float(x),float(x)+float(w)) for key,x,y,w,h in csv.reader(line for line in raw.splitlines() if line) if key.startswith('text') and 0<=float(x)<432)
 assert len(text_boxes)==12,(path,text_boxes)
 glyphs[color]=text_boxes
black={1:-1.6,3:1.6,6:-1.8,8:0,10:1.8}
face={}
edge=0
for midi in range(140):
 if midi%12 in black:
  t=edge+black[midi%12];face[midi]=(t-6.5,t+6.5)
 else:
  face[midi]=(edge,edge+23.5);edge+=23.5
x0=face[21][0];scale=164.5/432
# v1.5.1 uses nominal shared bounds to choose the origin; measure its
# actual visible overflow with the per-color outlines queried above.
renderer=Path('MVP/renderer/piano-view.js').read_text()
nominal=json.loads(re.search(r'const CARD_GLYPH_X = (.*?);',renderer,re.S).group(1))
ranges=[(21,108),(36,96),(40,88),(48,84),(52,76),(49,85),(53,77)]
rows=[]; cases=[]
for lo,hi in ranges:
 for zero in range(21,33):
  for cycle,color in enumerate(colors):
   start=zero+12*cycle
   if start>hi or start+11<lo:continue
   previous=[];constraints=[]
   for n,(a,b) in enumerate(glyphs[color]):
    midi=start+n; l,r=face[midi]
    anchorLeft,anchorRight=nominal[n]
    previous.append((l+r-(anchorLeft+anchorRight)*scale)/2-x0)
    if not lo<=midi<=hi:continue
    if midi%12 not in black:
     if midi>lo and (midi-1)%12 in black:l=max(l,face[midi-1][1])
     if midi<hi and (midi+1)%12 in black:r=min(r,face[midi+1][0])
    l-=x0;r-=x0
    constraints.append((n,midi,l,r,a,b,l-a*scale,r-b*scale))
   if not constraints:continue
   prev=(min(previous)+max(previous))/2
   lower=max(constraints,key=lambda c:c[-2]); upper=min(constraints,key=lambda c:c[-1])
   cases.append((lo,hi,zero,cycle,color,lower[-2],upper[-1],lower[0],upper[0]))
   for n,midi,l,r,a,b,lb,ub in constraints:
    rows.append((lo,hi,zero,cycle,color,'0123456789XY'[n],midi,a,b,l,r,prev+a*scale,prev+b*scale,max(0,lb-prev),max(0,prev-ub),lb,ub))
out=Path('card-measurements');out.mkdir(exist_ok=True)
for name,head,data in [
 ('keyboard-glyphs.csv','midi_min,midi_max,zero,cycle,color,symbol,midi,glyph_source_left,glyph_source_right,key_visible_left,key_visible_right,glyph_baseline_left,glyph_baseline_right,overflow_left,overflow_right,translation_min,translation_max',rows),
 ('keyboard-strip-constraints.csv','midi_min,midi_max,zero,cycle,color,translation_min,translation_max,min_witness_index,max_witness_index',cases)]:
 with (out/name).open('w',newline='') as fp:
  w=csv.writer(fp,lineterminator='\n'); w.writerow(head.split(','));w.writerows([[round(v,5) if isinstance(v,float) else v for v in row] for row in data])
print('rows',len(rows),'cases',len(cases),'contradictions',sum(c[5]>c[6] for c in cases))
print([c for c in cases if c[:5]==(21,108,24,0,'red')])
for sym in '237':
 sub=[r for r in rows if r[5]==sym]
 print(sym,len(sub),sum(max(r[13:15])>0 for r in sub),max(max(r[13:15]) for r in sub))
print([tuple(r) for r in rows if r[:6]==(21,108,24,0,'red','X')])
