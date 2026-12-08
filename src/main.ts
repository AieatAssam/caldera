import { World } from './sim/world';
import { hash } from './sim/sim';

const world = new World(64, 40, 64, 1);
console.log('CALDERA world hash', hash(world));
