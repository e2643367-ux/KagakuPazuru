import { prepareQuestions } from './quiz.js';
import { inventory } from './inventory.js';

self.addEventListener('message', ({ data }) => {
  try {
    const result = data.kind === 'questions'
      ? prepareQuestions(data.settings, data.mode, data.count, data.history)
      : inventory(data.settings, data.mode, data.count, data.seed);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
