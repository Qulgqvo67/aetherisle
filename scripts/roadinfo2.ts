import { getRoads } from '../src/game/layout';
const roads=getRoads();
for (const id of ['north-road','ridge-lane','castle-way','meadow-lane']) {
  const r=roads.find(x=>x.def.id===id);
  if(!r) continue;
  console.log('\n'+id, 'samples', r.samples.length);
  for (const s of r.samples) {
    if (s.z > -200 && s.z < -80) console.log(s.x.toFixed(1), s.z.toFixed(1));
  }
}
