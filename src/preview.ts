import { startSandbox } from './server.ts';

const server = await startSandbox();
console.log(`Healthy checkout: ${server.open('healthy')}`);
