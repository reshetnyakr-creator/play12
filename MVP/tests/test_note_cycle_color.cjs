const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
class Element {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.style = {}; this.dataset = {}; this.classList = {add(){}}; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  querySelector() { return null; }
  querySelectorAll(selector) { return this.children.filter(node => node.attrs.class === selector.slice(1)); }
  setAttribute(k,v) { this.attrs[k] = String(v); }
  appendChild(e) { this.children.push(e); }
  replaceChildren(...children) { this.children = children; }
  addEventListener() {}
}
const window = {document:{createElementNS:(_,tag)=>new Element(tag)}};
const context = vm.createContext({window});
for (const file of ['play12-renderer.js','piano-view.js','play12-playback.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'),context);
const score = JSON.parse(fs.readFileSync(path.join(__dirname,'../examples/when_the_saints_manual.play12.json')));
const notes = score.score.parts[0].measures.flatMap(m=>m.events).filter(e=>e.kind==='note');
function render(){return window.Play12Renderer.render(score,new Element('div'),{zeroNote:'C',measureCount:9,gridResolution:'1/4',dynamicsOpacity:{mf:1}});}
const blocks = render().children.filter(e=>e.attrs['data-event-id']);
function color(id){return blocks.find(e=>e.attrs['data-event-id']===id).children.find(e=>e.tag==='rect').attrs.fill.toUpperCase();}
test('Second LH chord is yellow / yellow / green, with original physical MIDI',()=>{
  assert.equal(color('manual.m1.e7'),'#FBD12C');
  assert.equal(color('manual.m1.e8'),'#FBD12C');
  assert.equal(color('manual.m1.e9'),'#009640');
  assert.equal(blocks.find(e=>e.attrs['data-event-id']==='manual.m1.e8').attrs['data-midi'],'57');
  assert.equal(blocks.find(e=>e.attrs['data-event-id']==='manual.m1.e9').attrs['data-midi'],'60');
});
test('All rendered LH/RH notes agree with Piano View at all 12 runtime zero pitch classes',()=>{
  const colors=window.Play12Renderer.defaults.colors;
  for(let pitchClass=0;pitchClass<12;pitchClass++){
    const runtimeZero=window.Play12PianoView.layoutZeroForMidi(pitchClass,21);
    for(const note of notes){
      const effective=window.Play12Playback.effectiveMidiPitch(note.pitch.midi,score.play12.reference_zero_midi,runtimeZero);
      const mapping=window.Play12PianoView.mappingForMidi(effective,runtimeZero,colors);
      assert.equal(color(note.id),mapping.color.toUpperCase(),`${note.id}, zero=${runtimeZero}`);
      assert.equal(mapping.symbol,note.play12_symbol.value);
    }
  }
});
test('Penultimate Y uses orange B2, with LH finger 5 preserved',()=>{
  const note=notes.find(e=>e.id==='manual.m7.e52');
  assert.equal(note.pitch.midi,47);assert.equal(note.pitch.octave,2);
  assert.equal(note.play12_symbol.value,'Y');assert.equal(note.method.finger,5);assert.equal(note.source_fingering,5);
  assert.equal(color(note.id),'#FC7B00');
});
test('Display grid cycles subdivisions and returns to composition minimum',()=>{
  const next=window.Play12Playback.nextGridResolution;
  let grid='1/4';
  for(const expected of ['1/8','1/16','1/32','1/64','1/4']){grid=next(grid,'1/4');assert.equal(grid,expected);}
  assert.equal(next('1/64','1/8'),'1/8');
  assert.equal(next('1/64','1/16'),'1/16');
  assert.equal(next('1/64','invalid'),'1/4');
});
test('Renderer adds one left-side Round marker per runtime Round and includes it in combined width',()=>{
  const svg=render(),markers=svg.children.filter(e=>e.attrs['data-round-marker']);
  assert.equal(markers.length,9);assert.deepEqual(markers.map(e=>e.attrs['data-round-marker']),['1','2','3','4','5','6','7','8','9']);
  assert(markers.every(marker=>marker.children[0].tag==='circle'));
  assert.equal(Number(svg.dataset.roundMarkerDiameter),22);assert.equal(Number(svg.dataset.roundMarkerGap),10);
  assert.equal(Number(svg.style.width.replace('px','')),Number(svg.dataset.noteFieldWidth)+32);
  assert(markers.every(marker=>Number(marker.attrs.transform.match(/translate\(([-\d.]+)/)[1])<0));
});

test('imported 6/8 keeps all six beat labels at ×1 and ×2',()=>{
  const doc=structuredClone(score);
  const first=doc.score.parts[0].measures[0];
  first.attributes.time={beats:6,beat_type:8};
  first.events=[];
  first.editor_duration_q='3';
  doc.editor={rounds:[{start:0,end:3,measureStart:0,beats:6,beatQuarters:.5}]};
  for(const gridResolution of ['1/4','1/8']){
    const svg=window.Play12Renderer.render(doc,new Element('div'),{
      zeroNote:'C',measureCount:1,editorTimeline:true,gridResolution,
      countWords:{1:'ONE',2:'TWO',3:'THREE',4:'FOUR'}
    });
    assert.equal(svg.dataset.totalQuarters,'3');
    const beats=svg.children.filter(e=>e.attrs.class?.startsWith('play12-count ')&&!e.attrs.class.includes('-and'));
    assert.deepEqual(beats.map(e=>e.textContent),['ONE','TWO','THREE','FOUR','5','6']);
    assert(beats.every((e,i)=>i===0||+e.attrs.y < +beats[i-1].attrs.y));
  }
});

test('windowed renderer keeps global coordinates and bounds SVG nodes as the score grows',()=>{
  const render = (doc, windowed) => window.Play12Renderer[windowed?'renderWindowed':'render'](doc,new Element('div'),{
    zeroNote:'C',measureCount:doc.editor.rounds.length,editorTimeline:true,gridResolution:'1/4',
    wrapCycles:true,unassignedDisplay:true
  });
  const counts=[];
  for(const quantity of [100,500,1000,2500,10000,20000]){
    const doc=structuredClone(score),part=doc.score.parts[0],source=notes[0];
    part.measures=Array.from({length:quantity/4},(_,index)=>({
      index,attributes:{time:{beats:4,beat_type:4}},editor_duration_q:'4',
      events:Array.from({length:4},(_,i)=>({...source,id:String(index*4+i),start_quarters:String(i),
        editor_onset_q:String(index*4+i),duration_quarters:'1'}))
    }));
    doc.score.parts=[part];
    doc.editor={rounds:part.measures.map((_,i)=>({start:i*4,end:i*4+4,measureStart:i*4,beats:4,beatType:4,beatQuarters:1}))};
    const svg=render(doc,true);
    const initial=svg.children.length;
    assert(svg.ensureScoreWindow(quantity-8,5));
    const last=svg.children.find(n=>n.attrs['data-event-id']===String(quantity-1));
    assert.equal(last.attrs['data-global-start-quarters'],String(quantity-1));
    assert.equal(last.children[0].attrs.y,'0');
    assert(!svg.children.some(n=>n.attrs['data-event-id']==='0'));
    assert(svg.ensureScoreWindow(0,5));
    const first=svg.children.find(n=>n.attrs['data-event-id']==='0');
    assert.equal(first.children[0].attrs.y,String((quantity-1)*32));
    const ids=svg.children.map(n=>n.attrs['data-event-id']).filter(Boolean);
    assert.equal(new Set(ids).size,ids.length);
    counts.push(initial);
  }
  assert.equal(new Set(counts).size,1);
});

test('windowed mixed meter uses the actual measure boundaries on both Graph levels',()=>{
  const doc=structuredClone(score),part=doc.score.parts[0];
  const meters=[3,4,3];
  let offset=0;
  doc.editor={rounds:meters.map(beats=>{
    const start=offset;
    offset+=beats;
    return {start,end:offset,measureStart:start,beats,beatType:4,beatQuarters:1};
  })};
  part.measures=meters.map((beats,index)=>({
    index,attributes:{time:{beats,beat_type:4}},editor_duration_q:String(beats),events:[]
  }));
  doc.score.parts=[part];
  for(const gridResolution of ['1/4','1/8']){
    const svg=window.Play12Renderer.renderWindowed(doc,new Element('div'),{
      zeroNote:'C',measureCount:3,editorTimeline:true,gridResolution,
      countWords:{1:'ONE',2:'TWO',3:'THREE',4:'FOUR'}
    });
    const labels=svg.children.filter(e=>e.attrs.class?.startsWith('play12-count ')&&!e.attrs.class.includes('-and'));
    assert.deepEqual(labels.map(e=>e.textContent),['ONE','TWO','THREE','ONE','TWO','THREE','FOUR','ONE','TWO','THREE']);
    const marks=svg.children.filter(e=>e.attrs['data-round-marker']);
    assert.deepEqual(marks.map(e=>Number(e.attrs['data-round-top-y'])),gridResolution==='1/4'?[224,96,0]:[448,192,0]);
  }
});

test('metric rows ignore internal note boundaries in simple and compound meter at both Grab levels',()=>{
  for(const [beats,beatType,pulse,divisions,expected] of [[4,4,1,1,8],[12,8,1.5,3,12]]){
    const doc=structuredClone(score);
    const measure=doc.score.parts[0].measures[0],length=beats*4/beatType;
    measure.attributes.time={beats,beat_type:beatType};
    measure.editor_duration_q=String(length);
    const first=structuredClone(notes[0]);
    measure.events=[{...first,id:'a',editor_onset_q:'0',duration_quarters:'1/4'},
      {...first,id:'b',editor_onset_q:'1/4',duration_quarters:'1/4'}];
    doc.editor={rounds:[{start:0,end:length,measureStart:0,beats,beatType}],
      metricMap:{rounds:[{start:0,end:length,pulseUnit:pulse,defaultSubdivisions:divisions,
        counts:Array.from({length:length/pulse},(_,index)=>({index,start:index*pulse,duration:pulse,
          pulse:true,accent:index?'WEAK':'PRIMARY',subdivisions:[]}))}]}};
    for(const [gridResolution,scale] of [['1/4',1],['1/8',2]]){
      const render=()=>window.Play12Renderer.render(doc,new Element('div'),{
        zeroNote:'C',measureCount:1,editorTimeline:true,gridResolution
      });
      const rows=svg=>svg.children.filter(e=>e.attrs.class==='play12-count-space')
        .map(e=>[Number(e.attrs.y),Number(e.attrs.height)]);
      const unchanged=rows(render());
      doc.editor.metricMap.rounds[0].counts[0].subdivisions=[{position:0,duration:0.25,count:true},
        {position:0.25,duration:pulse-0.25}];
      const svg=render();
      assert.equal(unchanged.length,expected);
      assert(unchanged.every(([,height])=>height===16*scale));
      assert.deepEqual(rows(svg),unchanged);
      const [a,b]=svg.children.filter(e=>e.attrs['data-event-id']).map(e=>e.children[0]);
      assert.equal(Number(a.attrs.height),8*scale);
      assert.equal(Number(b.attrs.height),8*scale);
      assert.equal(Number(b.attrs.y)+8*scale,Number(a.attrs.y));
      assert.equal(Number(b.attrs.y),unchanged[0][0]);
    }
  }
});

test('Main moves round markers between gutters without changing round or note geometry',()=>{
  const svg=window.Play12Renderer.renderWindowed(score,new Element('div'),{
    zeroNote:'C',measureCount:9,gridResolution:'1/4',roundMarkerPlacement:'left-top'
  });
  const originalBox=svg.attrs.viewBox;
  const notes=svg.children.filter(e=>e.attrs['data-event-id']);
  svg.setRoundMarkerSide(true);
  assert.equal(Number(svg.attrs.viewBox.split(' ')[0])-Number(originalBox.split(' ')[0]),32);
  const check=svg=>assert(svg.querySelectorAll('.play12-round-marker').every(marker=>
    marker.attrs.transform===`translate(${marker.attrs['data-round-right-x']} ${marker.attrs['data-round-top-y']})`));
  check(svg);
  assert.deepEqual(svg.children.filter(e=>e.attrs['data-event-id']),notes);
  assert(svg.ensureScoreWindow(30,2));
  check(svg);
  svg.setRoundMarkerSide(false);
  assert(svg.querySelectorAll('.play12-round-marker').every(marker=>
    marker.attrs.transform.startsWith(`translate(${marker.attrs['data-round-left-x']} `)));
});

test('Main Grab refines simple and compound meter without changing note time',()=>{
  const levels=['1/4','1/8','1/16'];
  for(const [beats,beatType,pulse,divisions] of [[4,4,1,1],[3,4,1,1],[3,8,.5,1],[12,8,1.5,3]]){
    const doc=structuredClone(score);
    const measure=doc.score.parts[0].measures[0],length=beats*4/beatType;
    measure.attributes.time={beats,beat_type:beatType};
    measure.editor_duration_q=String(length);
    measure.events=[{...structuredClone(notes[0]),id:'grab-note',editor_onset_q:'0',duration_quarters:String(pulse)}];
    const counts=Array.from({length:length/pulse},(_,index)=>({index,start:index*pulse,duration:pulse,
      pulse:true,accent:index?'WEAK':'PRIMARY',subdivisions:[]}));
    doc.editor={rounds:[{start:0,end:length,measureStart:0,beats,beatType}],
      metricMap:{rounds:[{start:0,end:length,pulseUnit:pulse,defaultSubdivisions:divisions,counts}]}};
    for(const [level,gridResolution] of levels.entries())for(const countAnd of ['И','AND']){
      const svg=window.Play12Renderer.render(doc,new Element('div'),{
        zeroNote:'C',measureCount:1,editorTimeline:true,grabMetricDetail:true,gridResolution,countAnd
      });
      const cells=svg.children.filter(child=>child.attrs.class==='play12-count-space');
      const labels=svg.children.filter(child=>child.attrs.class?.startsWith('play12-count '));
      const slots=(divisions===3?[1,3,6]:[1,2,4])[level];
      const span=slots===6?2:1, row=Number(svg.dataset.fingerColumnWidth)*8.67/8;
      const fingerCells=svg.children.filter(child=>child.attrs.class==='play12-cell');
      assert.equal(fingerCells.length,10*counts.length*slots);
      assert(fingerCells.every(cell=>Math.abs(Number(cell.attrs.height)-row)<1e-8));
      assert.equal(cells.length,counts.length*slots/span);
      assert(cells.every(cell=>Math.abs(Number(cell.attrs.height)-row*span)<1e-8));
      assert(cells.every(cell=>Number(cell.attrs.width)===Number(svg.dataset.fingerColumnWidth)*26/8));
      const words=countAnd==='И'?['РАЗ','ДВА','ТРИ','ЧЕ']:['ONE','TWO','THREE','FOUR'];
      const expected=counts.flatMap(({index})=>[words[index],...({
        2:[countAnd],3:[countAnd,countAnd==='И'?'А':'A'],
        4:countAnd==='И'?['И','И','А']:['E','AND','A']
      })[slots/span]??[]]);
      assert.deepEqual(labels.map(node=>node.textContent),expected);
      assert.deepEqual(cells.map(cell=>{
        const center=Number(cell.attrs.y)+Number(cell.attrs.height)/2;
        return labels.find(node=>Math.abs(Number(node.attrs.y)-center)<1e-8)?.textContent;
      }),expected);
      if(level===1){
        assert.equal(labels[0].attrs.style,'font-size:9px');
        assert.equal(labels[1].attrs.style,'font-size:7px');
      }
      const note=svg.children.find(child=>child.attrs['data-event-id']==='grab-note');
      assert.equal(note.attrs['data-global-start-quarters'],'0');
      assert.equal(note.attrs['data-duration-quarters'],String(pulse));
    }
    measure.events[0].duration_quarters='1/32';
    const short=window.Play12Renderer.render(doc,new Element('div'),{
      zeroNote:'C',measureCount:1,editorTimeline:true,grabMetricDetail:true,gridResolution:'1/4'
    });
    assert.equal(short.children.filter(child=>child.attrs.class==='play12-count-space').length,counts.length);
    const binary=divisions===1;
    if(!binary)continue;
    const denominator=String(3/pulse);
    counts[0].subdivisions=[{position:'1/'+denominator,labelRU:'ignored'},{position:'2/'+denominator,labelRU:'ignored'}];
    const svg=window.Play12Renderer.render(doc,new Element('div'),{
      zeroNote:'C',measureCount:1,editorTimeline:true,grabMetricDetail:true,gridResolution:'1/8'
    });
    const rows=svg.children.filter(child=>child.attrs.class==='play12-count-space');
    assert.equal(rows.length, counts.length * 2 + 1);
    assert(rows.slice(0,3).every(row=>Math.abs(Number(row.attrs.height)-Number(svg.dataset.cellHeight))<1e-8));
    assert(!svg.children.some(child=>child.tag==='text'&&child.textContent==='ignored'));
  }
});
