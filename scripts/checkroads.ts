import { getRoads } from '../src/game/layout';
import * as regions from './src/game/regions/index';

const roads = getRoads();
const landmarks = [
  {id:'ridge-castle',x:26,z:-138,r:8},
  {id:'east-banner',x:150,z:-112,r:4},
  {id:'skyring',x:472,z:-318,r:11},
  {id:'frostspire',x:392,z:-398,r:3},
  {id:'north-keep',x:-24,z:-506,r:6},
  {id:'crest-lookout',x:50,z:-532,r:3},
  {id:'crest-pond',x:52,z:-480,r:8.5},
  {id:'mayor-hall',x:210,z:419,r:8},
  {id:'south-quay',x:248,z:307,r:6},
  {id:'gilden-windmill',x:-346,z:242,r:4},
  {id:'gilden-mill',x:-308,z:256,r:6.5},
  {id:'gilden-chapel',x:-290,z:249,r:5},
  {id:'gilden-barn-east',x:-250,z:192,r:5},
  {id:'gilden-barn-north',x:-270,z:166,r:5},
  {id:'willow-stones',x:-470,z:205,r:9},
];
for (const lm of landmarks) {
  for (const road of roads) {
    let min=1e9;
    for (const s of road.samples) {
      const d=Math.hypot(s.x-lm.x,s.z-lm.z);
      if (d<min) min=d;
    }
    const half=road.def.width/2;
    if (min < half + lm.r + 2) {
      console.log(`${lm.id} near ${road.def.id}: dist ${min.toFixed(1)} (half ${half.toFixed(1)}+r ${lm.r})`);
    }
  }
}
console.log('done');
