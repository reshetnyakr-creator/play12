/* Tutorial-only adapter. TrainingZones owns the geometry; lessons own state. */
(function(G){'use strict';
function create({runtime,root}){
 const doc=root.ownerDocument,body=doc.body,view=root.querySelector('[data-onboarding-view="LISTEN_AND_CONTROL"]'),header=root.querySelector('.mvp-site-header'),page=root.querySelector('.mvp-page');
 const progress=root.querySelector('.mvp-onboarding-progress'),song=progress.querySelector('.mvp-song-card'),steps=progress.querySelector('ol'),host=root.querySelector('#onboarding-playback-host'),pianoHost=root.querySelector('#onboarding-listen-piano-host');
 const make=(tag,cls)=>{const n=doc.createElement(tag);n.className=cls;return n;};
 const homes=[],keep=n=>homes.push({n,parent:n.parentElement,next:n.nextSibling});
 const originalGeometricKeys=runtime.pianoView.useGeometricKeys;
 let shell=null,layout=null,footer=null,removeStatus=null;let progressHome=null,stepObserver=null,stepResize=null,revealGeometry=null,coachInline=null,skipObserver=null,stopSkip=null,revealedTarget=null;
 const overlays=['onboarding-listen-coach','zero-chooser','onboarding-completion','round-ok12','onboarding-confetti','returning-midi','onboarding-skip'];
 function mount(){if(shell){shell.layoutNow();return;}
  runtime.playback.tutorialProgress=true;
  const rail=doc.getElementById('round-training-progress');if(rail){progressHome={n:rail,parent:rail.parentElement,next:rail.nextSibling};rail.remove();}
  [header,progress,song,steps,host,pianoHost,runtime.stage,doc.getElementById('playline'),runtime.pianoView.mount,...overlays.map(id=>doc.getElementById(id))].filter(Boolean).forEach(keep);
  body.prepend(header);body.classList.add('tutorial-main-aligned','play12-main');root.classList.add('tutorial-aligned-root');page.classList.add('tutorial-aligned-page');view.classList.add('tutorial-aligned-view');
  layout=make('div','main-layout tutorial-training-layout');const left=make('aside','main-library'),center=make('section','playback-page'),right=make('aside','main-skill');
  const identity=make('section','main-profile tutorial-identity'),navigation=make('section','main-library-card tutorial-progress-card');identity.append(song);navigation.append(steps);left.append(identity,navigation);center.append(host);layout.append(left,center,right);header.after(layout);
  runtime.pianoView.useGeometricKeys=false;
  footer=make('section','main-footer');footer.append(pianoHost);body.append(footer);
  for(const id of overlays){const n=doc.getElementById(id);if(n){n.classList.add('tutorial-portal');body.append(n);}}
  runtime.pianoView.mount.classList.remove('is-fixed-piano-view');body.classList.remove('play12-fixed-piano-visible');
  const clearFixedPosition=()=>{for(const name of ['left','right','top','bottom','transform'])runtime.pianoView.mount.style.removeProperty(name);};clearFixedPosition();requestAnimationFrame(()=>{if(shell)clearFixedPosition();});
  shell=G.Play12TrainingZones.create({runtime,root:layout,playbackHost:host,pianoHost,footer,zones:{left,center,right},helpers:{...G.Play12TrainingShell,bindPractice:()=>()=>{},trackSuccess:()=>()=>{}}});shell.mount();
  const skip=doc.getElementById('onboarding-skip');
  const skill=right.querySelector('.training-skill-card');
  const positionSkip=()=>{
   if(!skip || !skill)return;
   const field=center.getBoundingClientRect(), panel=skill.getBoundingClientRect();
   const wide=layout.classList.contains('is-three-wide');
   skip.style.top=`${field.top + (wide ? 0 : 2)}px`;
   skip.style.right=`${G.innerWidth - (wide ? panel.right : layout.getBoundingClientRect().right)}px`;
  };
  skipObserver=new ResizeObserver(positionSkip);
  for(const node of [header,layout,right,skill].filter(Boolean))skipObserver.observe(node);
  G.addEventListener('resize',positionSkip);
  stopSkip=()=>{G.removeEventListener('resize',positionSkip);skipObserver.disconnect();skip.style.removeProperty('top');skip.style.removeProperty('right');};
  positionSkip();
  const navigationButtons=footer.querySelector('.training-zone-navigation')?.querySelectorAll('[data-zone-tab]');if(navigationButtons){const labels=G.Play12I18n?.isRu?.()?['Обучение','Музыка','Раунды']:['Tutorial','Music','Rounds'];[...navigationButtons].forEach((button,i)=>{button.textContent=labels[i];});}
  const midiStatus=make('div','main-midi tutorial-midi-status');
  const label=make('span','main-midi-status');
  label.setAttribute('role','status');
  label.setAttribute('aria-live','polite');
  const rangeAction=make('button','main-midi-range-action');
  rangeAction.type='button';
  rangeAction.textContent='MIDI';
  rangeAction.disabled=true;
  const action=make('button','');
  action.type='button';
  action.disabled=true;
  const narrowAction=action.cloneNode();
  midiStatus.append(label,narrowAction);
  footer.append(midiStatus);
  const midiPanel=G.Play12TrainingShell.mountMidiPanel(pianoHost,{rangeAction,action});
  const ru=G.Play12I18n?.isRu?.();
  const midi=runtime.midiDiagnostic;
  rangeAction.addEventListener('click',()=>G.dispatchEvent(new CustomEvent('play12:manual-recalibrate')));
  const toggleMidi=()=>midi?.currentStatus?.status==='connected' ? midi.disconnect() : midi?.enable({reacquire:true});
  action.addEventListener('click',toggleMidi);
  narrowAction.addEventListener('click',toggleMidi);
  function updateStatus() {
   const status=midi?.currentStatus?.status||'no-input';
   const connected=status==='connected';
   rangeAction.disabled=!connected;
   action.disabled=narrowAction.disabled=!midi || status==='requesting' || status==='unavailable';
   midiPanel.panel.dataset.connected=String(connected);
   label.dataset.midiStatus=status;
   label.textContent=connected?(ru?'MIDI: подключено':'MIDI: connected'):(ru?'MIDI: не подключено':'MIDI: not connected');
   action.textContent=connected?(ru?'Выключить':'Disconnect'):(ru?'Включить':'Connect');
   narrowAction.textContent=ru?'Подключить MIDI':'Connect MIDI';
   narrowAction.hidden=connected;
  }
  const offStatus=midi?.addStatusListener(updateStatus);
  removeStatus=()=>{offStatus?.();midiPanel.dispose();};
  updateStatus();
  shell.layoutNow();
  song.querySelector('strong')?.setAttribute('title',song.querySelector('strong').textContent);
  const showStep=()=>{
   if(steps.scrollHeight<=steps.clientHeight)return;
   const item=steps.querySelector('[aria-current="step"]');
   if(!item)return;
   const row=item.getBoundingClientRect(),view=steps.getBoundingClientRect();
   if(row.top<view.top)steps.scrollTop-=view.top-row.top;
   else if(row.bottom>view.bottom)steps.scrollTop+=row.bottom-view.bottom;
  };
  stepObserver=new MutationObserver(showStep);
  stepObserver.observe(steps,{subtree:true,attributes:true,attributeFilter:['aria-current']});
  stepResize=new ResizeObserver(showStep);
  stepResize.observe(steps);
  showStep();
 }
 function dockCoach(card,target,centered){if(!layout||!shell||card===coachInline)return false;const center=layout.querySelector('.training-zone-center');if(coachInline){coachInline.classList.remove('tutorial-coach-inline','tutorial-coach-side');center.classList.remove('has-inline-coach');body.append(coachInline);coachInline=null;}if(card){const landscape=G.Play12Responsive?.state==='phone-landscape',field=landscape&&target?target:runtime.stage.getBoundingClientRect(),left=Math.max(0,field.left-32),right=Math.max(0,G.innerWidth-field.right-32),available=Math.max(left,right);if((!centered&&layout.classList.contains('is-three-wide')&&available>=280)||(landscape&&available>=150)){const width=Math.min(card.offsetWidth||430,available),x=left>=right?12+width/2:G.innerWidth-12-width/2;body.append(card);card.style.setProperty('--tutorial-coach-x',x+'px');card.style.setProperty('--tutorial-coach-width',width+'px');card.classList.add('tutorial-coach-side');}else{return false;}coachInline=card;}revealGeometry=null;shell.layoutNow();return !!card;}

 function dispose(){if(!shell)return;stopSkip?.();stopSkip=null;dockCoach(null);stepObserver?.disconnect();stepObserver=null;stepResize?.disconnect();stepResize=null;delete runtime.playback.tutorialProgress;if(progressHome){const h=progressHome;if(h.next?.parentElement===h.parent)h.parent.insertBefore(h.n,h.next);else h.parent.append(h.n);progressHome=null;}removeStatus?.();removeStatus=null;shell.dispose();shell=null;runtime.pianoView.useGeometricKeys=originalGeometricKeys;for(const h of homes.reverse()){if(h.next?.parentElement===h.parent)h.parent.insertBefore(h.n,h.next);else h.parent.append(h.n);}homes.length=0;layout.remove();footer.remove();body.classList.remove('tutorial-main-aligned','play12-main');root.classList.remove('tutorial-aligned-root');page.classList.remove('tutorial-aligned-page');view.classList.remove('tutorial-aligned-view');}
 return{mount,dispose,dockCoach,resize:()=>shell?.layoutNow(),resetReveal(){revealedTarget=null;revealGeometry=null;},reveal(target, companion){if(!layout?.dataset.activeZone)return false;if(target && target===revealedTarget)return true;const zone=target?.closest?.('.training-zone');if(zone&&layout?.classList.contains('is-three-narrow')){const index=[...layout.children].filter(n=>n.classList.contains('training-zone')).indexOf(zone);const rect=target.getBoundingClientRect();if(shell.transitioning)return false;if(index>=0&&(shell.activeZone!==index||rect.left<0||rect.right>G.innerWidth)){shell.go(index,{tutorial:true});return false;}const bounds=zone.getBoundingClientRect();
 const other=companion?.getBoundingClientRect();
 const top=other?Math.min(rect.top,other.top):rect.top;
 const bottom=other?Math.max(rect.bottom,other.bottom):rect.bottom;
 if(top<bounds.top)zone.scrollTop-=bounds.top-top;
 else if(bottom>bounds.bottom&&bottom-top<=bounds.height)zone.scrollTop+=bottom-bounds.bottom;}
 const anchor=target?.closest?.('#piano-view')||target;
 if(anchor){const r=anchor.getBoundingClientRect(),bounds=layout.getBoundingClientRect(),key=[r.left,r.top,r.width,r.height,bounds.width,bounds.height].map(n=>Math.round(n*2)/2).join(','),now=G.performance?.now?.()??Date.now();if(!revealGeometry||revealGeometry.target!==anchor||revealGeometry.key!==key){revealGeometry={target:anchor,key,at:now};return false;}if(now-revealGeometry.at<48)return false;}
 revealedTarget=target;return true;}};
}
G.Play12TutorialLayout={create};
})(window);
