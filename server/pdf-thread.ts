import {parentPort,workerData} from 'node:worker_threads'
import {pdfText} from './pdf-text.ts'

// Reads one PDF in a thread of its own, which server/pdf.ts ends when it takes too long.
parentPort?.postMessage(await pdfText(workerData.bytes as Uint8Array,workerData.until as number))
