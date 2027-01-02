import { getRoads } from '../src/game/layout';
const roads=getRoads();
const r=roads.find(x=>x.def.id==='southwark-way')!;
console.log('southwark-way samples', r.samples.length);
for (const s of r.samples) console.log(s.x.toFixed(1), s.z.toFixed(1));
