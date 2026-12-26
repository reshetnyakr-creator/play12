// Play12 — Кирпичики, §§16–17, approved 26.12.2026.
export const crossRows = [
  [3,1,1,'WW'],[3,1,2,'WW'],[3,1,1,'BW'],[4,1,1,'WW'],
  [4,1,1,'BW'],[4,1,2,'BW'],[2,1,2,'BW','alternative']
];
export const substitutionRows = [[2,3],[3,2],[3,4,'alternative'],[4,3,'alternative'],
  [4,5,'alternative'],[5,4,'alternative'],[2,1,'alternative']];
export const primaryBlack = key => [1,3,6,8,10].includes((key%12+12)%12);
export const primaryColors = keys => keys.map(key=>primaryBlack(key)?'B':'W').join('');

export function crossLibrary(code, hand, from, to) {
  const direction = code === 'TR02' ? (hand==='R'?1:-1) : (hand==='R'?-1:1);
  if (Math.sign(to-from)!==direction) return [];
  const distance = Math.abs(to-from);
  const color = primaryColors(code==='TR02'?[from,to]:[to,from]);
  return crossRows.flatMap(([a,b,d,c,rank='main'],i) => d===distance && c===color
    ? [{id:'§17:cross-'+(i+1),fingers:code==='TR02'?[a,b]:[b,a],rank,distance}] : []);
}

export function beginnerTransitionMap(report) {
  const {hand} = report;
  const routes = report.routes.map(route=>{
    const boundaries = route.boundaries.map(boundary=>{
      const mechanisms={...boundary.mechanisms};
      for(const code of ['TR02','TR03']){
        const existing=mechanisms[code];
        const combinations=boundary.combinations.map(({from,to,distance},i)=>{
          const base=existing.combinations[i];
          const library=crossLibrary(code,hand,from.key,to.key);
          const reasons=base.reasons.filter(r=>r!=='DISTANCE_ABOVE_FOUR_SEMITONES');
          if(distance>2) reasons.push('DISTANCE_ABOVE_TWO_SEMITONES');
          if(!reasons.length&&!library.length) reasons.push('NO_APPROVED_CROSSING_COLOR_ROW');
          return {combination:i,reasons,matchesDirectionAndDistance:reasons.length===0,library};
        });
        const indices=combinations.filter(c=>c.matchesDirectionAndDistance).map(c=>c.combination);
        mechanisms[code]={...existing,combinations,combinationIndices:indices,
          ...(!indices.length?{status:'EXCLUDED',reasons:['NO_APPROVED_BEGINNER_COMBINATION']}: {})};
      }
      mechanisms.TR04={...mechanisms.TR04,distance:0,library:substitutionRows.map(([a,b,rank='main'],i)=>(
        {id:'§17:substitution-'+(i+1),fingers:[a,b],rank})),requiresPhysicalSubstitutionEvidence:true};
      const potential=Object.keys(mechanisms).filter(code=>mechanisms[code].status==='POTENTIAL');
      return {...boundary,mechanisms,potential,problematic:!potential.length,
        hasUndeterminedChecks:Object.values(mechanisms).some(x=>x.status==='UNDETERMINED')};
    });
    const summary={...route.summary,potentialByCode:{TR01:0,TR02:0,TR03:0,TR04:0},
      uniqueMechanism:0,multipleMechanisms:0,problematic:0,withUndeterminedChecks:0};
    for(const b of boundaries){
      for(const code of b.potential)summary.potentialByCode[code]++;
      summary.uniqueMechanism+=Number(b.potential.length===1);
      summary.multipleMechanisms+=Number(b.potential.length>1);
      summary.problematic+=Number(b.problematic);
      summary.withUndeterminedChecks+=Number(b.hasUndeterminedChecks);
    }
    return {...route,boundaries,summary};
  });
  return {...report,schema:'play12.bricks.tr-beginner/1',policy:'§§16–17, 26.12.2026',routes};
}
