/* Compact round controls reuse the production player's position and loop inputs. */
(function(global){
  'use strict';
  const t=(key,params)=>global.Play12I18n?.t?.(key,params)??key;
  const clamp=(value,lo,hi)=>Math.max(lo,Math.min(hi,value));
  const normalizeRange=(total,from,to)=>{
    if(total<2)return {from:0,to:0};
    const nextFrom=clamp(Number(from)||0,0,total-2);
    const nextTo=clamp(Number(to)||0,nextFrom+1,total-1);
    return {from:nextFrom,to:nextTo};
  };
  const editRange=(total,from,to,which,direction)=>{
    const current=normalizeRange(total,from,to);
    if(which==='from'){
      const nextFrom=clamp(current.from+direction,0,Math.max(0,total-2));
      return normalizeRange(total,nextFrom,nextFrom>=current.to?nextFrom+1:current.to);
    }
    return normalizeRange(total,current.from,clamp(current.to+direction,current.from+1,Math.max(0,total-1)));
  };
  const roundIndex=(rounds,position)=>Math.max(0,rounds.findIndex(round=>position>=round.start-1e-7&&position<round.end-1e-7));
  const stripOffset=(timelineWidth,positionUnits,blockWidth)=>timelineWidth*.5-positionUnits*blockWidth;
  const ribbonFor=(repetitions,hand,number)=>repetitions.segments.find(segment=>segment.hand===hand&&segment.occurrences.some(o=>number>=o.measure_start&&number<=o.measure_end))?.display_color;
  // Main-only repeat provenance. Inputs remain the sole source of loop bounds.
  function createRepeatPolicy(c){
    const state=c.repeatSelection={kind:'neutral'};
    const write=(from,to)=>{c.loopStartInput.value=String(from);c.loopEndInput.value=String(to);};
    return{state,manual(){state.kind='manual';},clear(){state.kind='neutral';write(0,c.rounds.length>1?1:0);},
      pause(position){
        if(state.kind==='manual'||c.loopInput.checked||!c.rounds.length||!Number.isFinite(position))return false;
        if(position<c.rounds[0].start||position>c.rounds[c.rounds.length-1].end)return false;
        const round=c.signatureAt?.(position),found=round?c.rounds.indexOf(round):c.rounds.findIndex(r=>position>=r.start-1e-7&&position<r.end-1e-7),index=found>=0?found:c.rounds.length-1;
        write(index,Math.min(c.rounds.length-1,index+1));state.kind='auto';return true;
      }};
  }
  const mainRange=(total,from,to)=>{const start=clamp(Number(from)||0,0,Math.max(0,total-1));return{from:start,to:clamp(Number(to)||0,start,Math.max(0,total-1))};};
  function create({root,playback:c,repetitions,title,tutorial=false}){
    const element=id=>root.querySelector('#'+id)||document.getElementById(id), total=c.rounds.length;
    const timeline=element('round-timeline'),strip=element('round-strip'),head=element('round-playhead'),frame=element('round-loop-frame');
    const trainingProgress=element('round-training-progress'),successTrack=element('round-success-track');
    const loop=element('round-loop-toggle'),precount=element('round-precount-toggle');
    const key=tutorial?"play12.tutorial.round-loop.v1":`play12.round-loop.v1:${title}`,policy=createRepeatPolicy(c),validRange=mainRange;
    c.loopGapInput.value='direct';
    try{
      const saved=JSON.parse(localStorage.getItem(key));
      if(saved&&Number.isInteger(saved.from)&&Number.isInteger(saved.to)&&saved.from>=1&&saved.to<=total){
        const range=validRange(total,saved.from-1,saved.to-1);
        c.loopStartInput.value=String(range.from);c.loopEndInput.value=String(range.to);if(saved.rangeKind==='manual'||saved.loop===true)policy.manual();c.loopInput.checked=saved.loop===true;c.countInInput.checked=saved.precount===true;
      }
    }catch(_){}
    const initialRange=validRange(total,c.loopStartInput.value,c.loopEndInput.value);
    c.loopStartInput.value=String(initialRange.from);c.loopEndInput.value=String(initialRange.to);
    const controlState=()=>({currentRound:Number(root.dataset.currentRound)||1,from:Number(c.loopStartInput.value)+1,to:Number(c.loopEndInput.value)+1,loop:c.loopInput.checked,precount:c.countInInput.checked});
    const publish=action=>{const detail={action,...controlState()};try{localStorage.setItem(key,JSON.stringify({from:detail.from,to:detail.to,loop:detail.loop,precount:detail.precount,...(policy?{rangeKind:policy.state.kind}:{})}));}catch(_){}global.dispatchEvent(new CustomEvent('play12:round-control',{detail}));};
    c.rounds.forEach((round,index)=>{
      const block=document.createElement('span');block.className='round-mini-block';block.textContent=String(index+1);block.dataset.round=String(index+1);
      for(const [hand,edge] of [['L','top'],['R','bottom']]){const color=ribbonFor(repetitions,hand,index+1);if(color){const ribbon=document.createElement('i');ribbon.className='round-mini-ribbon is-'+edge;ribbon.style.backgroundColor=color;ribbon.dataset.hand=hand;block.appendChild(ribbon);}}
      strip.insertBefore(block,frame);
    });
    const pc=document.createElement('span');pc.className='round-mini-block round-mini-pc';pc.setAttribute('aria-label',t('Pre-count'));
    const sticks=document.createElement('i');sticks.className='precount-sticks';sticks.setAttribute('aria-hidden','true');pc.appendChild(sticks);
    const syncGeometry=()=>{
      const control=document.getElementById('metronome-toggle');
      if(root.hidden || !control)return;
      const h=control.getBoundingClientRect().height;
      if(h>0)root.style.setProperty('--round-mini-height',`${h}px`);
    };
    let lessonRange = null;
    const update=position=>{
      if(!Number.isFinite(position))return;
      syncGeometry();
      if(!total){element('round-from').textContent='—';element('round-to').textContent='—';loop.disabled=true;frame.hidden=true;return;}
      const musicalPosition=c.countIn?.selected ?? position;
      const index=musicalPosition>=c.rounds[total-1].end?total-1:roundIndex(c.rounds,Math.max(0,musicalPosition));
      root.dataset.currentRound=String(index+1);
      if(policy.state.kind!=='manual'&&!c.loopInput.checked){
        const value=String(index);
        if(c.loopStartInput.value!==value)c.loopStartInput.value=value;
        if(c.loopEndInput.value!==value)c.loopEndInput.value=value;
      }
      // Equal-width blocks require interpolation inside the actual current measure.
      const round=c.rounds[index],fraction=clamp((position-round.start)/(round.end-round.start),0,1);
      const width=Number.parseFloat(getComputedStyle(root).getPropertyValue('--mini-round-width')) || 62;
      const count=c.countIn;
      let pcUnits=0,pcIndex=-1,stripPosition=index+fraction;
      if(count){
        pcIndex=roundIndex(c.rounds,count.selected);pcUnits=1;
        pc.style.width=`${pcUnits*width}px`;pc.style.flexBasis=`${pcUnits*width}px`;
        const target=strip.querySelector(`[data-round="${pcIndex+1}"]`);if(pc.nextSibling!==target)strip.insertBefore(pc,target);
        const elapsed=clamp(c.audioContext.currentTime-count.startedAt,0,count.endsAt-count.startedAt);
        stripPosition=pcIndex+elapsed/(count.endsAt-count.startedAt);
        root.dataset.precountVisible='true';
      }else{pc.remove();root.dataset.precountVisible='false';}
      if (lessonRange) stripPosition = (lessonRange.from + lessonRange.to + 1) / 2;
      strip.style.transform=`translateX(${stripOffset(timeline.clientWidth,stripPosition,width)}px)`;
      root.dataset.stripPosition=String(stripPosition);
      const from=lessonRange?.from ?? Number(c.loopStartInput.value),to=lessonRange?.to ?? Number(c.loopEndInput.value);
      element('round-from').textContent=String(from+1);element('round-to').textContent=String(to+1);
      loop.setAttribute('aria-pressed',String(c.loopInput.checked));precount.setAttribute('aria-pressed',String(c.countInInput.checked));
      frame.hidden=!lessonRange&&!c.loopInput.checked;frame.style.left=`${(from+(pcIndex>=0&&pcIndex<=from?pcUnits:0))*width}px`;frame.style.width=`${(to-from+1+(pcIndex>from&&pcIndex<=to?pcUnits:0))*width}px`;
      element('round-from-minus').disabled=(!policy&&!c.loopInput.checked)||from===0;
      element('round-from-plus').disabled=(!policy&&!c.loopInput.checked)||from>=Math.max(0,total-(policy?1:2));
      element('round-to-minus').disabled=(!policy&&!c.loopInput.checked)||to<=from+(policy?0:1);
      element('round-to-plus').disabled=(!policy&&!c.loopInput.checked)||to>=total-1;
      element('round-range-controls').classList.toggle('is-disabled',!policy&&!c.loopInput.checked);
    };
    const navigate=direction=>{c.moveRound(direction);update(c.clock.position);publish('navigate');};
    loop.addEventListener('click',()=>{
      const valid=validRange(total,c.loopStartInput.value,c.loopEndInput.value);
      c.loopStartInput.value=String(valid.from);c.loopEndInput.value=String(valid.to);
      c.loopInput.checked=!c.loopInput.checked;
      if(c.loopInput.checked)policy.manual();
      c.loopInput.dispatchEvent(new Event('change'));
      const range=c.currentLoop();
      c.pauseImmediate(range&&(c.clock.position<range.start||c.clock.position>=range.end)?range.start:c.clock.position);
      update(c.clock.position);if(tutorial||!policy||c.loopInput.checked)publish(c.loopInput.checked?'loop-on':'loop-off');
    });
    for(const [id,input,direction] of [['round-from-minus',c.loopStartInput,-1],['round-from-plus',c.loopStartInput,1],['round-to-minus',c.loopEndInput,-1],['round-to-plus',c.loopEndInput,1]])element(id).addEventListener('click',()=>{
      if(!c.loopInput.checked&&!policy)return;
      const before=validRange(total,c.loopStartInput.value,c.loopEndInput.value);
      const after=policy?mainRange(total,before.from+(input===c.loopStartInput?direction:0),before.to+(input===c.loopEndInput?direction:0)):editRange(total,before.from,before.to,input===c.loopStartInput?'from':'to',direction);
      if(after.from===before.from&&after.to===before.to)return;
      policy?.manual();c.loopStartInput.value=String(after.from);c.loopEndInput.value=String(after.to);
      const range=c.currentLoop();if(range)c.pauseImmediate(c.clock.position>=range.start&&c.clock.position<range.end?c.clock.position:range.start);
      update(c.clock.position);publish('range');
    });
    for(const input of [c.loopStartInput,c.loopEndInput])input.addEventListener('change',()=>{
      policy?.manual();
      const range=validRange(total,c.loopStartInput.value,c.loopEndInput.value);
      c.loopStartInput.value=String(range.from);c.loopEndInput.value=String(range.to);
      if(!c.loopInput.checked){update(c.clock.position);if(policy)publish('range');return;}
      const loopRange=c.currentLoop();c.pauseImmediate(c.clock.position>=loopRange.start&&c.clock.position<loopRange.end?c.clock.position:loopRange.start);
      update(c.clock.position);publish('range');
    });
    precount.addEventListener('click',()=>{c.countInInput.checked=!c.countInInput.checked;if(!c.countInInput.checked&&c.countIn)c.pauseImmediate(c.countIn.selected);update(c.clock.position);publish('precount');});
    const pulse=()=>{if(root.hidden||!c.metronomeInput.checked)return;head.classList.remove('is-beat');void head.offsetWidth;head.classList.add('is-beat');};
    const resetRange=element('round-range-reset');
    resetRange.textContent=t('Reset range');
    resetRange.addEventListener('click',()=>{
      c.loopInput.checked=false;
      c.loopInput.dispatchEvent(new Event('change'));
      policy.clear();
      c.pauseImmediate(c.clock.position);
      update(c.clock.position);
      publish('loop-off');
    });
    const reset=()=>{
      policy?.clear();
      c.loopInput.checked=false;c.countInInput.checked=false;c.loopStartInput.value='0';c.loopEndInput.value=total>1?'1':'0';
      try{localStorage.removeItem(key);}catch(_){}
      c.pauseImmediate(0);update(0);
    };
    const blocks=()=>[...strip.querySelectorAll('.round-mini-block[data-round]')];
    const showLessonRange = (first, last) => {
      if (!tutorial || (first == null && !lessonRange) || (lessonRange?.from === first - 1 && lessonRange?.to === last - 1)) return;
      lessonRange = first == null ? null : {from:first - 1,to:last - 1};
      root.toggleAttribute('data-lesson-range', Boolean(lessonRange));
      root.inert = Boolean(lessonRange);
      for (const block of blocks()) {
        const number = Number(block.dataset.round);
        block.toggleAttribute('data-lesson-boundary', Boolean(lessonRange) && (number === first || number === last));
      }
      update(c.clock.position);
    };
    const startLessonRange = () => {
      if (!tutorial) return;
      showLessonRange();
      policy.clear();
      policy.manual();
      c.loopInput.checked = true;
      c.loopInput.dispatchEvent(new Event('change'));
      c.pauseImmediate(c.rounds[0].start);
      update(c.clock.position);
      publish('lesson-setup');
    };

    let taskRounds=[],successfulRounds=new Set(),showingTrack=false,trainingActive=false;
    const usesNumberMarkers=()=>global.__PLAY12_MAIN__===true&&
      document.documentElement.dataset.deviceMode==='desktop'&&
      !document.body.classList.contains('tutorial-main-aligned');
    const marker=number=>c.svg?.querySelector?.(`[data-round-marker="${number}"]`);
    const trackDot=number=>successTrack?.querySelector?.(`[data-round="${number}"]`);
    const applySuccess=(number,success,pulse=false)=>{
      const targets=[strip.querySelector(`[data-round="${number}"]`),marker(number),trackDot(number)].filter(Boolean);
      for(const target of targets){target.classList.toggle('is-round-success',success);if(c.tutorialProgress&&target===marker(number)){target.setAttribute('role','img');target.setAttribute('aria-label',t(success?'Round {number} completed correctly':'Round {number}',{number}));}target.classList.remove('is-round-success-pulse');if(success&&pulse){void target.offsetWidth;target.classList.add('is-round-success-pulse');}}
    };
    const renderTrack=()=>{
      if(!successTrack)return;successTrack.replaceChildren();if(!showingTrack)return;
      for(const number of taskRounds){const dot=document.createElement('span');dot.className='round-success-dot';dot.dataset.round=String(number);dot.setAttribute('aria-label',t('Round {number}',{number}));successTrack.appendChild(dot);}
      for(const number of successfulRounds)applySuccess(number,true,false);
    };
    const syncProgressPresentation=(refresh=false)=>{
      const show=trainingActive&&!c.tutorialProgress&&!usesNumberMarkers();
      if(trainingProgress)trainingProgress.hidden=!show;
      c.stage.classList.toggle('has-round-progress',show);
      if(refresh||show!==showingTrack){showingTrack=show;renderTrack();}
    };
    const clearTrainingSuccess=()=>{if(c.tutorialProgress||usesNumberMarkers())for(const number of successfulRounds)applySuccess(number,false,false);successfulRounds.clear();for(const number of taskRounds)applySuccess(number,false,false);for(const block of blocks())block.classList.remove('is-chain-complete');successTrack?.classList.remove('is-chain-complete');};
    const setRoundSuccess=(number,success=true)=>{if(success)successfulRounds.add(number);else successfulRounds.delete(number);applySuccess(number,success,success);};
    const pulseCompleteChain=()=>{for(const block of blocks().filter(block=>block.classList.contains('is-round-success')))block.classList.add('is-chain-complete');successTrack?.classList.add('is-chain-complete');global.setTimeout(()=>{for(const block of blocks())block.classList.remove('is-chain-complete');successTrack?.classList.remove('is-chain-complete');},600);};
    const setTraining=(active,passes=0,options={})=>{
      trainingActive=active;
      root.classList.toggle('is-training',active);root.dataset.trainingPasses=String(passes);
      if(active){if(c.tutorialProgress)clearTrainingSuccess();taskRounds=options.rounds||Array.from({length:Number(c.loopEndInput.value)-Number(c.loopStartInput.value)+1},(_,index)=>Number(c.loopStartInput.value)+index+1);successfulRounds=new Set();}
      else{clearTrainingSuccess();taskRounds=[];}
      syncProgressPresentation(true);
      update(c.clock.position);global.requestAnimationFrame?.(()=>c.layoutCoreGeometry?.());
    };
    const setPasses=passes=>{root.dataset.trainingPasses=String(passes);};
    const syncSuccess=()=>{for(const number of successfulRounds)applySuccess(number,true,false);};
    update(c.clock.position);
    return {root,showLessonRange,startLessonRange,suggestRepeatAtPause(position){update(position);},notifyNavigation(){publish('navigate');},update(position){update(position);syncSuccess();},navigate,pulse,reset,syncGeometry,setTraining,syncProgressPresentation,setPasses,setRoundSuccess,clearTrainingSuccess,pulseCompleteChain,controlState,taskRounds:()=>[...taskRounds],successfulRounds:()=>[...successfulRounds]};
  }
  global.Play12RoundBoard={create,roundIndex,stripOffset,ribbonFor,normalizeRange,editRange,createRepeatPolicy,mainRange};
})(window);
