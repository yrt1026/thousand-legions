import { createRoundKernel, type RoundRequest } from './roundKernel';

const run = createRoundKernel();
self.onmessage = ({ data }: MessageEvent<RoundRequest>) => self.postMessage(run(data));
