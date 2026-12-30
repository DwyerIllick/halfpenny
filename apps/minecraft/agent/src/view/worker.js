import { parentPort, workerData } from 'worker_threads';
import { createRequire } from 'module';
import { Renderer } from './renderer.js';

const renderer = new Renderer(createRequire(import.meta.url)('minecraft-data')(workerData.version), workerData.width, workerData.height);
parentPort.on('message', (m) => {
    if (m.section) renderer.setSection(...m.section, m.states);
    else if (m.drop) renderer.dropColumn(...m.drop);
    else if (m.clear) renderer.clear();
    else if (m.scene) {
        const pixels = renderer.draw(m.scene);
        parentPort.postMessage({ pixels, width: renderer.width, height: renderer.height });
    }
});
