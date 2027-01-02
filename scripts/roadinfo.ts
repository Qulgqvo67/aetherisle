import { getRoads } from '../src/game/layout';
const roads=getRoads();
for (const id of ['ridge-lane','north-road','southwark-way','hall-close','river-road']) {
  const r=roads.find(x=>x.def.id===id)!;
  console.log('\n'+id);
  for (const s of r.samples) {
    if ((id.startsWith('ridge') && s.z < -100 && s.z > -180) || (id==='southwark-way' && s.z>280 && s.z<320) || (id==='hall-close')) {
      console.log(s.x.toFixed(1), s.z.toFixed(1));
    }
  }
}
