// A server that ignores the request to stop, as a site still busy closing its connections does.
import {serve} from './server.mjs';
process.on('SIGTERM', () => {});
await serve(Number(process.argv[2]));
