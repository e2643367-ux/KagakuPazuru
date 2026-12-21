import { defaults, levels } from '../generator.js';
import { inventory } from '../inventory.js';

for (const level of Object.keys(levels)) {
  const sampled = inventory(defaults(level), 'sample', 2500, 42);
  const exact = inventory(defaults(level), 'exact');
  console.log(JSON.stringify({ level, sampled, exact }));
}
